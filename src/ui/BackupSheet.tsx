import { useEffect, useState } from 'react'
import {
  BACKUP_PASS_MIN,
  backupFileName,
  looksLikeBackupName,
  parseBackup,
  type BackupSummary,
  type RestoreMode,
} from '../lib/backup'
import { pickTextFile, saveTargetLabel, saveTextFile } from '../lib/savefile'
import { copyTextResult } from '../lib/clipboard'
import { davReady, davUpload, type DavConfig, type DavTransport } from '../lib/webdav'
import type { DavLoaded } from '../lib/dav-config'
import { DavPanel } from './DavPanel'
import { Icon } from './icons'

interface Props {
  version: string
  login: string | null
  accountName: string | null
  accountCount: number
  native: boolean
  onClose: () => void
  onToast: (msg: string) => void
  /** 组装备份文本（读设置、解密钥、按密码封起来都在 App 里做） */
  onExport: (o: { withSecrets: boolean; passphrase: string }) => Promise<{ fileName: string; text: string }>
  /** 写回本机并返回一句结果；成功后 App 自己负责重载 */
  onRestore: (o: { text: string; passphrase: string; mode: RestoreMode }) => Promise<string>
  /** 「已选文件」「导出成功」都是面板内的一层：返回键先回表单，再关面板 */
  registerBack?: (fn: () => boolean) => () => void
  /**
   * 云盘（WebDAV）。三个壳的传输方式不同，由 App 选好再传进来；
   * 没配置时 `loaded` 为 null，面板里就是一张空表单。
   */
  dav: {
    loaded: DavLoaded | null
    transport: DavTransport
    onSave: (cfg: DavConfig) => Promise<void>
    onClear: () => Promise<void>
  }
}

type Tab = 'export' | 'restore' | 'dav'

function prettyTime(iso: string): string {
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return '时间未知'
  const d = new Date(t)
  const p = (n: number) => (n < 10 ? `0${n}` : String(n))
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

function sizeText(text: string): string {
  const bytes = new TextEncoder().encode(text).length
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}

/**
 * 复制到剪贴板的体积上限。
 *
 * 备份正常 10–60 KB，远不到这里。设这条线是因为 execCommand 兜底要整段塞进
 * 一个 textarea 再选中 —— 几百 KB 在低端机上会明显卡一下，上 MB 直接假死。
 * 真超了让用户走文件，别为一个「顺手复制」把界面搞僵。
 */
const COPY_MAX_BYTES = 256 * 1024

/**
 * 备份与恢复。
 *
 * 两块内容放在同一个面板里：上面导出、下面恢复。用户的心智是「备份这件事」，
 * 拆成两个入口反而要多找一次。
 *
 * 导出：
 * - 文件名固定带账号与时间，存进云盘后也认得出是哪台手机哪一天；
 * - 不勾密钥就是一份纯配置 + 账号清单（不含敏感串）；
 * - 勾了密钥必须给导出密码，整块 AES-256-GCM 加密，文件里看不到明文。
 *
 * 恢复：
 * - 选文件 → 先解析并展示「谁的、什么时候的、几个账号、带不带密钥」；
 * - 带密钥才要密码，密码错在提交时才报，不在选文件阶段打扰；
 * - 合并 / 覆盖两种口径写清楚，默认合并不动本机已有偏好。
 */
export function BackupSheet(p: Props) {
  const [tab, setTab] = useState<Tab>('export')

  const [withSecrets, setWithSecrets] = useState(true)
  const [pass, setPass] = useState('')
  const [busy, setBusy] = useState<'export' | 'restore' | 'cloud' | 'copy' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<{ name: string; size: string } | null>(null)
  /** 已复制到剪贴板的体积；与 saved 分开，两个动作各有各的回执 */
  const [copied, setCopied] = useState<string | null>(null)
  /** 已经传到云盘的那一份（留在屏幕上，避免用户重复点） */
  const [cloudSaved, setCloudSaved] = useState<string | null>(null)

  /** 恢复：已选中的文件 */
  const [picked, setPicked] = useState<{
    name: string
    text: string
    summary: BackupSummary
    needsPass: boolean
  } | null>(null)
  const [restorePass, setRestorePass] = useState('')
  const [mode, setMode] = useState<RestoreMode>('merge')
  const [restored, setRestored] = useState<string | null>(null)

  useEffect(() => {
    if ((!picked && !saved) || !p.registerBack) return
    return p.registerBack(() => {
      if (picked) {
        setPicked(null)
        setRestorePass('')
        setRestored(null)
        setError(null)
        return true
      }
      setSaved(null)
      return true
    })
  }, [picked, saved, p.registerBack])

  const passTooShort = withSecrets && pass.length > 0 && pass.length < BACKUP_PASS_MIN
  const filePreview = backupFileName({ login: p.login, name: p.accountName })

  async function doExport() {
    if (busy) return
    if (withSecrets && pass.length < BACKUP_PASS_MIN) {
      setError(`连同密钥导出需要先设一个至少 ${BACKUP_PASS_MIN} 位的导出密码`)
      return
    }
    setError(null)
    setBusy('export')
    try {
      const { fileName, text } = await p.onExport({ withSecrets, passphrase: withSecrets ? pass : '' })
      const r = await saveTextFile({ fileName, text })
      if (!r.ok) {
        if (r.cancelled) {
          p.onToast('已取消保存')
        } else {
          setError(r.error || '保存失败')
        }
        return
      }
      setSaved({ name: fileName, size: sizeText(text) })
      p.onToast(r.via === 'native' ? '备份已写入所选位置' : '备份已开始下载')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(null)
    }
  }

  /**
   * 复制备份文本到剪贴板。
   *
   * 用在「不落盘、也不传云盘，只是临时换台机器粘过去」这种一次性的场合 ——
   * 手机复制、电脑备忘录里粘贴，立刻就是一份完整的 JSON。
   * 带密钥导出时这里拿到的仍是 AES 密文，剪贴板里没有令牌明文，
   * 但这份文本依旧等于密码本，面板底部那句提醒对它同样成立。
   */
  async function doCopy() {
    if (busy) return
    if (withSecrets && pass.length < BACKUP_PASS_MIN) {
      setError(`连同密钥导出需要先设一个至少 ${BACKUP_PASS_MIN} 位的导出密码`)
      return
    }
    setError(null)
    setCopied(null)
    setBusy('copy')
    try {
      const { text } = await p.onExport({ withSecrets, passphrase: withSecrets ? pass : '' })
      const bytes = new TextEncoder().encode(text).length
      if (bytes > COPY_MAX_BYTES) {
        setError(`备份有 ${sizeText(text)}，超过剪贴板上限 256 KB，请改用「${saveTargetLabel()}」`)
        return
      }
      const r = await copyTextResult(text)
      if (!r.ok) {
        setError(`复制失败：${r.error ?? '剪贴板不可用'}`)
        return
      }
      setCopied(sizeText(text))
      p.onToast('备份内容已复制到剪贴板')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(null)
    }
  }

  async function chooseFile() {    if (busy) return
    setError(null)
    try {
      const file = await pickTextFile('application/json')
      if (!file) return
      if (!looksLikeBackupName(file.name)) {
        setError(`「${file.name}」不像备份文件，请选 .json`)
        return
      }
      const parsed = parseBackup(file.text)
      if (!parsed.ok) {
        setError(parsed.error)
        setPicked(null)
        return
      }
      setPicked({
        name: file.name,
        text: file.text,
        summary: parsed.summary,
        needsPass: parsed.summary.secrets > 0,
      })
      setRestorePass('')
      setRestored(null)
    } catch (err) {
      setError((err as Error).message)
    }
  }

  /** 把刚组装的备份直接 PUT 到云盘，不再经过系统文件选择器 */
  async function uploadToCloud() {
    if (busy) return
    if (!p.dav.loaded || !davReady(p.dav.loaded.cfg)) {
      setError('还没配云盘：先到「云盘」页填地址与应用密码')
      return
    }
    if (withSecrets && pass.length < BACKUP_PASS_MIN) {
      setError(`连同密钥上传需要先设一个至少 ${BACKUP_PASS_MIN} 位的导出密码`)
      return
    }
    setError(null)
    setCloudSaved(null)
    setBusy('cloud')
    try {
      const { fileName, text } = await p.onExport({ withSecrets, passphrase: withSecrets ? pass : '' })
      await davUpload(p.dav.loaded.cfg, fileName, text, p.dav.transport)
      setCloudSaved(fileName)
      p.onToast('已存到云盘')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(null)
    }
  }

  /**
   * 云端选中一份备份。
   *
   * 不在这里直接写回：摘要、密码、合并/覆盖这些判断要和选文件走同一套，
   * 所以只把文本塞进 picked，然后切到「恢复」页让用户确认。
   */
  function pickFromCloud(entry: { name: string; text: string }) {
    const parsed = parseBackup(entry.text)
    if (!parsed.ok) {
      setError(`云端这份「${entry.name}」不是有效的备份：${parsed.error}`)
      return
    }
    setPicked({
      name: entry.name,
      text: entry.text,
      summary: parsed.summary,
      needsPass: parsed.summary.secrets > 0,
    })
    setRestorePass('')
    setRestored(null)
    setError(null)
    setTab('restore')
  }

  async function doRestore() {
    if (busy || !picked) return
    if (picked.needsPass && !restorePass) {
      setError('这份备份带着密钥，需要输入导出时设的密码')
      return
    }
    setError(null)
    setBusy('restore')
    try {
      const msg = await p.onRestore({
        text: picked.text,
        passphrase: picked.needsPass ? restorePass : '',
        mode,
      })
      // 不清 picked：摘要与「已写回」要留在屏幕上，紧接着页面就会重载
      setRestored(msg)
      p.onToast(msg)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(null)
    }
  }

  return (
    <>
      <div className="mask" onClick={p.onClose} />
      <div className="sheet bk-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="grab" />
        <div className="bk-head">
          <div style={{ minWidth: 0, flex: 1 }}>
            <h3>备份与恢复</h3>
            <div className="sheet-sub">设置、账号、置顶仓库；密钥可选择性带走</div>
          </div>
          <button className="icon-btn" onClick={p.onClose} aria-label="关闭">
            <Icon name="close" size={16} />
          </button>
        </div>

        <div className="seg" style={{ margin: '12px 0 0' }}>
          <button className={tab === 'export' ? 'on' : ''} onClick={() => setTab('export')}>
            导出
          </button>
          <button className={tab === 'restore' ? 'on' : ''} onClick={() => setTab('restore')}>
            恢复
          </button>
          <button className={tab === 'dav' ? 'on' : ''} onClick={() => setTab('dav')}>
            云盘
          </button>
        </div>

        {tab === 'export' && (
          <>
            <div className="bk-file">
              <Icon name="file" size={14} />
              <div style={{ minWidth: 0 }}>
                <b className="ellipsis">{filePreview}</b>
                <i>
                  {p.accountCount} 个账号 · 偏好设置 · 扩展名 .json
                </i>
              </div>
            </div>

            <button
              className="bk-check"
              onClick={() => {
                setWithSecrets((v) => !v)
                setError(null)
                setCopied(null)
              }}
            >
              <span className={`multi-box${withSecrets ? ' on' : ''}`} aria-hidden>
                {withSecrets && <Icon name="check" size={11} />}
              </span>
              <span style={{ textAlign: 'left' }}>
                <b>连同令牌密钥一起导出</b>
                <i>换机不用重新粘贴令牌；密钥用下面的密码加密，文件里看不到明文</i>
              </span>
            </button>

            {withSecrets && (
              <div className="field">
                <label htmlFor="bkpass">导出密码（至少 {BACKUP_PASS_MIN} 位）</label>
                <input
                  id="bkpass"
                  type="password"
                  value={pass}
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  onChange={(e) => {
                    setPass(e.target.value)
                    setError(null)
                    setCopied(null)
                  }}
                  placeholder="恢复时要输同一个密码"
                />
                {passTooShort && <div className="err">密码至少 {BACKUP_PASS_MIN} 位</div>}
              </div>
            )}

            {error && <div className="err">{error}</div>}
            {saved && (
              <div className="bk-done">
                <Icon name="check" size={13} />
                <span>
                  已保存 <b>{saved.name}</b> · {saved.size}
                </span>
              </div>
            )}

            <button
              className="btn primary block"
              style={{ marginTop: 12 }}
              disabled={busy !== null}
              onClick={() => void doExport()}
            >
              <Icon name={busy === 'export' ? 'refresh' : 'download'} size={14} />
              {busy === 'export' ? '正在生成…' : saveTargetLabel()}
            </button>

            {cloudSaved && (
              <div className="bk-done" style={{ marginTop: 8 }}>
                <Icon name="check" size={13} />
                <span>
                  已存到云盘 <b>{cloudSaved}</b>
                </span>
              </div>
            )}

            <button
              className="btn ghost block"
              style={{ marginTop: 8 }}
              disabled={busy !== null}
              onClick={() => void doCopy()}
            >
              <Icon name={busy === 'copy' ? 'refresh' : 'copy'} size={14} />
              {busy === 'copy' ? '正在复制…' : '复制备份内容'}
            </button>

            {copied && (
              <div className="bk-done" style={{ marginTop: 8 }}>
                <Icon name="check" size={13} />
                <span>
                  已复制 <b>{copied}</b> 到剪贴板，可直接粘贴
                </span>
              </div>
            )}

            <button
              className="btn ghost block"
              style={{ marginTop: 8 }}
              disabled={busy !== null}
              onClick={() => {
                if (!p.dav.loaded) {
                  // 没配过就别给一句「先配云盘」然后原地不动，直接把人带到表单
                  setTab('dav')
                  return
                }
                void uploadToCloud()
              }}
            >
              <Icon name={busy === 'cloud' ? 'refresh' : 'cloud'} size={14} />
              {busy === 'cloud' ? '正在上传…' : p.dav.loaded ? '直接存到云盘' : '配置云盘同步'}
            </button>

            <div className="hint" style={{ marginTop: 8 }}>
              {p.native
                ? '会打开系统的「保存到」面板：选 Google 云端硬盘就存到云盘，选下载目录就存到本机。不需要给本应用任何存储权限。'
                : '浏览器会把它存到下载目录；手机上也可以直接在系统面板里选云端硬盘。'}
            </div>
            <div className="hint" style={{ marginTop: 6 }}>
              备份不含设备密钥、审计日志、翻译缓存与热门快照 —— 那些是本机数据，带出去没有意义，
              还会把仓库名写进云盘。
            </div>
          </>
        )}

        {tab === 'restore' && (
          <>
            {!picked && (
              <>
                <button className="btn ghost block" style={{ marginTop: 14 }} onClick={() => void chooseFile()}>
                  <Icon name="file" size={14} />
                  选择备份文件
                </button>
                <div className="hint" style={{ marginTop: 8 }}>
                  从下载目录或云端硬盘里选一个 ghx 备份（.json）。选完先显示内容摘要，确认后才写入。
                </div>
              </>
            )}

            {picked && (
              <>
                <div className="bk-file">
                  <Icon name="file" size={14} />
                  <div style={{ minWidth: 0 }}>
                    <b className="ellipsis" title={picked.name}>
                      {picked.name}
                    </b>
                    <i>
                      {prettyTime(picked.summary.exportedAt)} 导出 · v{picked.summary.appVersion}
                    </i>
                  </div>
                  <button className="icon-btn" onClick={() => void chooseFile()} aria-label="重新选择">
                    <Icon name="refresh" size={14} />
                  </button>
                </div>

                <div className="bk-grid">
                  <div>
                    <b>{picked.summary.accounts}</b>
                    <i>个账号</i>
                  </div>
                  <div>
                    <b>{picked.summary.settings}</b>
                    <i>项设置</i>
                  </div>
                  <div>
                    <b>{picked.summary.secrets > 0 ? '有' : '无'}</b>
                    <i>密钥</i>
                  </div>
                </div>

                {picked.summary.labels.length > 0 && (
                  <div className="bk-labels">
                    {picked.summary.labels.slice(0, 8).map((l) => (
                      <span className="chip" key={l}>
                        {l}
                      </span>
                    ))}
                    {picked.summary.labels.length > 8 && (
                      <span className="chip">+{picked.summary.labels.length - 8}</span>
                    )}
                  </div>
                )}

                {picked.needsPass && (
                  <div className="field" style={{ marginTop: 12 }}>
                    <label htmlFor="bkres">导出密码</label>
                    <input
                      id="bkres"
                      type="password"
                      value={restorePass}
                      autoComplete="off"
                      autoCapitalize="off"
                      spellCheck={false}
                      onChange={(e) => {
                        setRestorePass(e.target.value)
                        setError(null)
                      }}
                      placeholder="导出这份备份时设的密码"
                    />
                  </div>
                )}

                <div className="tgl-label" style={{ marginTop: 14 }}>
                  写回方式
                </div>
                <div className="seg" style={{ margin: 0 }}>
                  <button className={mode === 'merge' ? 'on' : ''} onClick={() => setMode('merge')}>
                    合并
                  </button>
                  <button className={mode === 'replace' ? 'on' : ''} onClick={() => setMode('replace')}>
                    覆盖
                  </button>
                </div>
                <div className="hint" style={{ marginTop: 6 }}>
                  {mode === 'merge'
                    ? '只补本机没有的账号与偏好，已经调过的设置不动 —— 换机首次恢复选这个。'
                    : '同名偏好以备份为准；本机多出来的账号与设置不会被删除。'}
                </div>

                {error && <div className="err">{error}</div>}
                {restored && (
                  <div className="bk-done">
                    <Icon name="check" size={13} />
                    <span>{restored}</span>
                  </div>
                )}

                <button
                  className="btn primary block"
                  style={{ marginTop: 12 }}
                  disabled={busy !== null}
                  onClick={() => void doRestore()}
                >
                  {busy === 'restore' ? '正在写回…' : `开始恢复（${picked.summary.accounts} 个账号）`}
                </button>
              </>
            )}

            {!picked && error && <div className="err">{error}</div>}
          </>
        )}

        {tab === 'dav' && (
          <DavPanel
            loaded={p.dav.loaded}
            transport={p.dav.transport}
            onSave={p.dav.onSave}
            onClear={p.dav.onClear}
            onPick={pickFromCloud}
            onToast={p.onToast}
          />
        )}

        <div className="bk-foot">
          <Icon name="lock" size={11} />
          <span>备份文件由你保管；带密钥的那份请当密码本对待，别丢也别随手转发。</span>
        </div>
      </div>
    </>
  )
}

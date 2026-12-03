import { useCallback, useEffect, useState } from 'react'
import type { DavLoaded } from '../lib/dav-config'
import {
  davDelete,
  davDownload,
  davList,
  davTest,
  davReady,
  normalizeDavConfig,
  sizeLabel,
  type DavConfig,
  type DavFile,
  type DavTransport,
} from '../lib/webdav'
import { Icon } from './icons'

interface Props {
  /** 已保存的配置（密码已解密）；null 表示还没配 */
  loaded: DavLoaded | null
  transport: DavTransport
  onSave: (cfg: DavConfig) => Promise<void>
  onClear: () => Promise<void>
  /** 选中云端的某份备份，交给父面板走「摘要 → 密码 → 写回」同一套流程 */
  onPick: (entry: { name: string; text: string }) => void
  onToast: (msg: string) => void
}

type Busy = 'test' | 'save' | 'list' | 'pick' | 'delete' | null

function prettyTime(raw: string): string {
  const t = Date.parse(raw)
  if (Number.isNaN(t)) return '时间未知'
  const d = new Date(t)
  const p = (n: number) => (n < 10 ? `0${n}` : String(n))
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

/**
 * 云盘（WebDAV）面板。
 *
 * 和篡改猴的「云备份」是同一个心智：填一次地址与应用密码，之后
 * 「备份到云盘」「从云盘恢复」都是一下点击，不用再经过系统的文件选择器。
 *
 * 这一块只管配置与远端列表；生成备份文本、密码校验、写回本机仍在 BackupSheet 里 ——
 * 三条恢复路径（选文件 / 云盘 / 将来的粘贴）必须走同一段代码，不然口径一松就出事故。
 */
export function DavPanel(p: Props) {
  const [form, setForm] = useState<DavConfig>({ url: '', user: '', pass: '', dir: 'ghx' })
  const [editing, setEditing] = useState(!p.loaded)
  const [busy, setBusy] = useState<Busy>(null)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [files, setFiles] = useState<DavFile[] | null>(null)

  /** 已保存的配置变化（保存 / 清除）时，把表单同步过去 */
  useEffect(() => {
    if (p.loaded) {
      setForm(p.loaded.cfg)
      setEditing(false)
    } else {
      setEditing(true)
    }
  }, [p.loaded])

  const refresh = useCallback(
    async (cfg: DavConfig) => {
      setBusy('list')
      setError(null)
      try {
        const list = await davList(cfg, p.transport)
        setFiles(list)
      } catch (err) {
        setFiles(null)
        setError((err as Error).message)
      } finally {
        setBusy(null)
      }
    },
    [p.transport],
  )

  /** 已配置且密码在手上时，进来就拉一次列表 */
  useEffect(() => {
    if (p.loaded && davReady(p.loaded.cfg) && files === null) {
      void refresh(p.loaded.cfg)
    }
  }, [p.loaded, files, refresh])

  const cfgPreview = normalizeDavConfig(form)
  const canSubmit = davReady(cfgPreview)

  async function testAndSave() {
    if (!canSubmit || busy) return
    setBusy('test')
    setError(null)
    setNote(null)
    try {
      await davTest(cfgPreview, p.transport)
      await p.onSave(cfgPreview)
      setNote('连上了，配置已保存')
      p.onToast('云盘已连接')
      setEditing(false)
      setFiles(null)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(null)
    }
  }

  async function pickFile(f: DavFile) {
    if (busy || !p.loaded) return
    setBusy('pick')
    setError(null)
    try {
      const text = await davDownload(p.loaded.cfg, f, p.transport)
      p.onPick({ name: f.name, text })
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(null)
    }
  }

  async function removeFile(f: DavFile) {
    if (busy || !p.loaded) return
    setBusy('delete')
    setError(null)
    try {
      await davDelete(p.loaded.cfg, f, p.transport)
      setFiles((prev) => (prev ? prev.filter((x) => x.href !== f.href) : prev))
      p.onToast('已删除')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(null)
    }
  }

  async function clear() {
    if (busy) return
    setBusy('save')
    try {
      await p.onClear()
      setFiles(null)
      setForm({ url: '', user: '', pass: '', dir: 'ghx' })
      setEditing(true)
      setNote(null)
      p.onToast('已清除云盘配置')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(null)
    }
  }

  return (
    <>
      {!editing && p.loaded && (
        <>
          {note && (
            <div className="bk-done" style={{ marginTop: 10 }}>
              <Icon name="check" size={13} />
              <span>{note}</span>
            </div>
          )}

          <div className="bk-file">
            <Icon name="cloud" size={14} />
            <div style={{ minWidth: 0, flex: 1 }}>
              <b className="ellipsis">{p.loaded.cfg.user}</b>
              <i className="ellipsis">{p.loaded.cfg.url}</i>
            </div>
            <button className="linkbtn" onClick={() => setEditing(true)}>
              修改
            </button>
          </div>

          {p.loaded.passBroken && (
            <div className="err">这台设备解不开已存的应用密码（换过设备或重建过保险库），点「修改」重填一次。</div>
          )}

          <div className="list-head" style={{ padding: '14px 0 6px' }}>
            <span>云端备份</span>
            <button className="linkbtn" disabled={busy !== null} onClick={() => void refresh(p.loaded!.cfg)}>
              {busy === 'list' ? '刷新中…' : '刷新'}
            </button>
          </div>

          {files === null && busy !== 'list' && !error && <div className="hint">还没有读到列表。</div>}
          {files !== null && files.length === 0 && (
            <div className="hint">云盘目录里还没有 ghx 备份。回到「导出」，点下面的「存到云盘」。</div>
          )}

          {files !== null && files.length > 0 && (
            <div className="rows">
              {files.map((f) => (
                <div className="row" key={f.href}>
                  <span className="row-ic">
                    <Icon name="file" size={15} />
                  </span>
                  <button className="row-hit" disabled={busy !== null} onClick={() => void pickFile(f)}>
                    <span className="row-l1">
                      <span className="row-name">{f.name}</span>
                    </span>
                    <span className="row-meta">
                      <span>{prettyTime(f.modified)}</span>
                      <span>{sizeLabel(f.size)}</span>
                    </span>
                  </button>
                  <button
                    className="icon-btn"
                    aria-label={`删除 ${f.name}`}
                    disabled={busy !== null}
                    onClick={() => void removeFile(f)}
                  >
                    <Icon name="trash" size={15} />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="hint" style={{ marginTop: 10 }}>
            点一份备份就进入恢复流程：先看摘要（谁的、几个账号、带不带密钥），确认后才写回本机。
          </div>
          <button className="btn ghost block" style={{ marginTop: 12 }} onClick={() => void clear()} disabled={busy !== null}>
            清除云盘配置
          </button>
        </>
      )}

      {editing && (
        <>
          {/*
           * 「为什么没有 Google 云端硬盘」——这个问题在设置里被问过不止一次。
           * Drive 的 API 要 OAuth，取 token 得带 client_secret；纯前端把它写进包里
           * 等于公开，项目也不做后端，所以应用内同步只走 WebDAV。
           * 但 Drive 并不需要在这里配：安卓的系统「保存到」面板本身就列出 Drive
           * （DocumentsProvider），走「下载备份文件」就能直接存进去，连授权都不用。
           */}
          <div className="hint" style={{ marginTop: 12 }}>
            这里只配 WebDAV（坚果云 / Nextcloud / InfiniCLOUD / 群晖）。想存 Google 云端硬盘不用在这里配：
            回「导出」点「下载备份文件」，在系统的「保存到」面板里选 Drive 即可，不需要账号授权。
          </div>

          <div className="field" style={{ marginTop: 14 }}>
            <label htmlFor="davurl">服务器地址</label>
            <input
              id="davurl"
              value={form.url}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              placeholder="https://dav.jianguoyun.com/dav/"
              onChange={(e) => {
                setForm({ ...form, url: e.target.value })
                setError(null)
              }}
            />
          </div>
          <div className="field">
            <label htmlFor="davuser">账号</label>
            <input
              id="davuser"
              value={form.user}
              autoCapitalize="off"
              spellCheck={false}
              placeholder="坚果云登录邮箱 / Nextcloud 用户名"
              onChange={(e) => {
                setForm({ ...form, user: e.target.value })
                setError(null)
              }}
            />
          </div>
          <div className="field">
            <label htmlFor="davpass">应用密码</label>
            <input
              id="davpass"
              type="password"
              value={form.pass}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              placeholder={p.loaded ? '不改就留空' : '坚果云：账户信息 → 安全 → 应用密码'}
              onChange={(e) => {
                setForm({ ...form, pass: e.target.value })
                setError(null)
              }}
            />
          </div>
          <div className="field">
            <label htmlFor="davdir">目录（可选）</label>
            <input
              id="davdir"
              value={form.dir}
              autoCapitalize="off"
              spellCheck={false}
              placeholder="ghx"
              onChange={(e) => {
                setForm({ ...form, dir: e.target.value })
                setError(null)
              }}
            />
          </div>

          {error && <div className="err">{error}</div>}
          {note && (
            <div className="bk-done">
              <Icon name="check" size={13} />
              <span>{note}</span>
            </div>
          )}

          <button
            className="btn primary block"
            style={{ marginTop: 12 }}
            disabled={!canSubmit || busy !== null}
            onClick={() => void testAndSave()}
          >
            <Icon name={busy === 'test' ? 'refresh' : 'cloud'} size={14} />
            {busy === 'test' ? '正在连接…' : '测试连接并保存'}
          </button>
          {p.loaded && (
            <button className="btn ghost block" style={{ marginTop: 8 }} onClick={() => setEditing(false)}>
              取消
            </button>
          )}

          <div className="hint" style={{ marginTop: 10 }}>
            支持任何标准 WebDAV：坚果云、Nextcloud、InfiniCLOUD、群晖、Alist 都行。
            坚果云要填「应用密码」（账户信息 → 安全 → 添加应用），不是登录密码。
            安卓只放行 https（系统默认禁止明文流量），局域网 NAS 请走 https 或反代；
            浏览器里直连会被同源策略拦住，手机 App 与 Windows 版走原生请求，不受影响。
          </div>
        </>
      )}

      {error && !editing && <div className="err">{error}</div>}
    </>
  )
}

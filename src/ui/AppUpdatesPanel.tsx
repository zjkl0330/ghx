import { useEffect, useMemo, useRef, useState } from 'react'
import type { GitHubClient } from '../lib/api'
import {
  APP_CATALOG,
  APP_UPDATE_LABEL,
  CUSTOM_APP_STORAGE_KEY,
  appUpdateState,
  buildCustomApp,
  parseCustomApps,
  pickApkAsset,
  serializeCustomApps,
  splitRepo,
  type AppCatalogEntry,
} from '../lib/app-updates'
import {
  canReadInstalledApps,
  readInstalledApps,
  readLauncherApps,
  type InstalledAppInfo,
} from '../lib/installed-apps'
import type { ApkApp } from '../lib/apkstore'
import type { KV } from '../lib/storage'
import type { Release, ReleaseAsset } from '../lib/types'
import { formatBytes } from '../lib/update'
import { Icon } from './icons'

interface LatestState {
  release: Release | null
  asset: ReleaseAsset | null
  loading?: boolean
  error?: string
}

function catalogApp(entry: AppCatalogEntry): ApkApp {
  const r = splitRepo(entry.repo)
  return {
    fullName: entry.repo,
    // ApkApp.name 会被 apkAppToRepo 当成仓库名；目录里的 entry.name 是展示名，
    // 不能直接拿来拼 /repos/{owner}/{name}（例如 DSH Go 的仓库名是 dsh-go）。
    name: r?.name ?? entry.name,
    owner: r?.owner ?? '',
    avatarUrl: '',
    description: entry.note,
    language: null,
    stars: 0,
    forks: 0,
    latestTag: null,
    pushedAt: null,
    topics: [],
    platforms: ['android'],
  }
}

/**
 * 可选的本机应用更新检测。
 *
 * 预置目录 + 用户自己添加的 GitHub 应用（存本机 KV）。读取本机时只查询
 * 目录里列出的包名；「选择已安装应用」只列出有启动图标的应用供用户挑选，
 * 不会在后台扫描或上传应用列表。
 */
export function AppUpdatesPanel(p: {
  client: GitHubClient | null
  kv?: KV | null
  onOpenApp: (app: ApkApp) => void
  onDownload?: (entry: AppCatalogEntry, release: Release, asset: ReleaseAsset) => void
}) {
  const [installed, setInstalled] = useState<Record<string, InstalledAppInfo>>({})
  const [readState, setReadState] = useState<'idle' | 'reading' | 'done' | 'error'>('idle')
  const [readError, setReadError] = useState<string | null>(null)
  const [latest, setLatest] = useState<Record<string, LatestState>>({})
  const [checking, setChecking] = useState(false)
  const [custom, setCustom] = useState<AppCatalogEntry[]>([])
  const [customLoaded, setCustomLoaded] = useState(false)
  const seq = useRef(0)
  const alive = useRef(true)

  /** 添加表单 */
  const [adding, setAdding] = useState(false)
  const [formRepo, setFormRepo] = useState('')
  const [formPackage, setFormPackage] = useState('')
  const [formName, setFormName] = useState('')
  const [formKeywords, setFormKeywords] = useState('')
  const [formError, setFormError] = useState<string | null>(null)

  /** 选择本机应用 */
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerApps, setPickerApps] = useState<InstalledAppInfo[] | null>(null)
  const [pickerLoading, setPickerLoading] = useState(false)
  const [pickerError, setPickerError] = useState<string | null>(null)
  const [pickerQuery, setPickerQuery] = useState('')

  const entries = useMemo(() => [...custom, ...APP_CATALOG], [custom])

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      seq.current += 1
    }
  }, [])

  useEffect(() => {
    let on = true
    if (!p.kv) {
      setCustomLoaded(true)
      return () => {
        on = false
      }
    }
    void p.kv
      .get(CUSTOM_APP_STORAGE_KEY)
      .then((raw) => {
        if (!on) return
        setCustom(parseCustomApps(raw))
        setCustomLoaded(true)
      })
      .catch(() => {
        if (on) setCustomLoaded(true)
      })
    return () => {
      on = false
    }
  }, [p.kv])

  function persistCustom(next: AppCatalogEntry[]) {
    setCustom(next)
    if (p.kv) void p.kv.set(CUSTOM_APP_STORAGE_KEY, serializeCustomApps(next))
  }

  async function checkLatest(list: AppCatalogEntry[] = entries) {
    if (!p.client || checking) return
    const mine = ++seq.current
    setChecking(true)
    setLatest(Object.fromEntries(list.map((e) => [e.id, { release: null, asset: null, loading: true }])))
    let index = 0
    async function worker() {
      while (index < list.length) {
        const entry = list[index]
        index += 1
        const r = splitRepo(entry.repo)
        if (!r) continue
        try {
          const { data } = await p.client!.latestRelease(r.owner, r.name)
          if (!alive.current || seq.current !== mine) return
          setLatest((prev) => ({
            ...prev,
            [entry.id]: {
              release: data,
              asset: data ? pickApkAsset(entry, data.assets) : null,
              loading: false,
            },
          }))
        } catch (err) {
          if (!alive.current || seq.current !== mine) return
          setLatest((prev) => ({
            ...prev,
            [entry.id]: { release: null, asset: null, loading: false, error: (err as Error).message },
          }))
        }
      }
    }
    await Promise.all([worker(), worker()])
    if (alive.current && seq.current === mine) setChecking(false)
  }

  async function readInstalled(list: AppCatalogEntry[] = entries) {
    if (readState === 'reading') return
    setReadError(null)
    if (!canReadInstalledApps()) {
      setReadState('error')
      setReadError('当前环境不支持读取本机应用；可以直接点「检测最新版」查看目录应用在 GitHub 上的发行版。')
      return
    }
    setReadState('reading')
    try {
      const packages = list.map((e) => e.packageName).filter(Boolean)
      const found = await readInstalledApps(packages)
      const map: Record<string, InstalledAppInfo> = {}
      for (const a of found) map[a.packageName] = a
      if (!alive.current) return
      setInstalled(map)
      setReadState('done')
      void checkLatest(list)
    } catch (err) {
      if (!alive.current) return
      setReadState('error')
      setReadError((err as Error).message)
    }
  }

  async function saveCustom() {
    const built = buildCustomApp({
      repo: formRepo,
      packageName: formPackage,
      name: formName,
      assetKeywords: formKeywords,
    })
    if (!built.entry) {
      setFormError(built.error ?? '请检查填写内容')
      return
    }
    if (entries.some((e) => e.id === built.entry!.id)) {
      setFormError('这个应用已经在列表里了')
      return
    }
    const next = [built.entry, ...custom]
    persistCustom(next)
    setAdding(false)
    setFormError(null)
    setFormRepo('')
    setFormPackage('')
    setFormName('')
    setFormKeywords('')
    // 新条目立即查一次本机版本 / 最新发行版
    if (canReadInstalledApps()) void readInstalled(next)
    else void checkLatest(next)
  }

  function removeCustom(id: string) {
    const next = custom.filter((e) => e.id !== id)
    persistCustom(next)
    setLatest((prev) => {
      const copy = { ...prev }
      delete copy[id]
      return copy
    })
  }

  async function openPicker() {
    setPickerOpen(true)
    setPickerError(null)
    setPickerQuery('')
    if (!canReadInstalledApps()) {
      setPickerError('当前环境不支持读取本机应用')
      return
    }
    setPickerLoading(true)
    setPickerApps(null)
    try {
      const list = await readLauncherApps()
      if (alive.current) setPickerApps(list)
    } catch (err) {
      if (alive.current) setPickerError((err as Error).message)
    } finally {
      if (alive.current) setPickerLoading(false)
    }
  }

  function statusOf(entry: AppCatalogEntry): { text: string; tone: string } {
    const lat = latest[entry.id]
    if (!lat) return { text: '待检测', tone: '' }
    if (lat.loading) return { text: '检测中…', tone: '' }
    if (lat.error) return { text: '检测失败', tone: 'bad' }
    if (!lat.release) return { text: '没有发行版', tone: '' }
    if (readState !== 'done') return { text: '可查看最新版', tone: '' }
    const inst = installed[entry.packageName]
    if (!inst) return { text: '未安装', tone: '' }
    if (!inst.versionName) return { text: '版本未知', tone: '' }
    const st = appUpdateState(inst.versionName, lat.release.tag_name)
    return {
      text: APP_UPDATE_LABEL[st],
      tone: st === 'current' ? 'on' : '',
    }
  }

  const pickerShown = useMemo(() => {
    const kw = pickerQuery.trim().toLowerCase()
    return (pickerApps ?? [])
      .filter(
        (a) =>
          !kw ||
          a.label.toLowerCase().includes(kw) ||
          a.packageName.toLowerCase().includes(kw),
      )
      .slice(0, 120)
  }, [pickerApps, pickerQuery])

  return (
    <div>
      <div className="panel" style={{ marginTop: 8 }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            className="btn primary"
            disabled={!customLoaded || readState === 'reading' || checking}
            onClick={() => void readInstalled()}
          >
            {readState === 'reading' ? '读取中…' : '读取本机应用'}
          </button>
          <button
            className="btn ghost"
            disabled={!customLoaded || checking || !p.client}
            onClick={() => void checkLatest()}
          >
            {checking ? '检测中…' : '检测最新版'}
          </button>
          <button
            className="btn ghost"
            disabled={!customLoaded}
            onClick={() => {
              setAdding((v) => !v)
              setFormError(null)
            }}
          >
            <Icon name="plus" size={12} />
            添加应用
          </button>
        </div>
        <div className="hint" style={{ marginTop: 8, lineHeight: 1.6 }}>
          可选功能：只读取预置目录或你添加的应用包名和版本号；点「选择已安装应用」时会列出本机有启动图标的应用供挑选，不读取其它应用数据，也不会上传。
          自定义应用保存在本机，可随时删除。
        </div>
        {readError && (
          <div className="errline" style={{ marginTop: 8 }}>
            {readError}
          </div>
        )}
        {readState === 'done' && Object.keys(installed).length === 0 && (
          <div className="hint" style={{ marginTop: 6 }}>
            本机没有检测到目录中的应用。
          </div>
        )}

        {adding && (
          <div className="panel" style={{ marginTop: 10, background: 'var(--bg-deep)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <b style={{ fontSize: 13 }}>添加 GitHub 应用</b>
              <span className="spacer" />
              <button className="btn ghost tiny" onClick={() => void openPicker()}>
                选择已安装应用
              </button>
            </div>
            <div className="field">
              <label htmlFor="au-repo">GitHub 仓库（owner/name）</label>
              <input
                id="au-repo"
                value={formRepo}
                onChange={(e) => setFormRepo(e.target.value)}
                placeholder="例如 2dust/v2rayNG"
                autoCapitalize="off"
                spellCheck={false}
              />
            </div>
            <div className="field">
              <label htmlFor="au-pkg">Android 包名</label>
              <input
                id="au-pkg"
                value={formPackage}
                onChange={(e) => setFormPackage(e.target.value)}
                placeholder="例如 com.v2ray.ang"
                autoCapitalize="off"
                spellCheck={false}
              />
            </div>
            <div className="field">
              <label htmlFor="au-name">显示名称（可选）</label>
              <input
                id="au-name"
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                placeholder="留空则用仓库名"
              />
            </div>
            <div className="field">
              <label htmlFor="au-kw">APK 文件名包含（可选）</label>
              <input
                id="au-kw"
                value={formKeywords}
                onChange={(e) => setFormKeywords(e.target.value)}
                placeholder="例如 arm64-v8a, release"
                autoCapitalize="off"
                spellCheck={false}
              />
              <div className="hint">多个关键字用逗号或空格分隔；留空时优先选 arm64 / universal 的 APK。</div>
            </div>
            {formError && (
              <div className="errline" style={{ marginTop: 8 }}>
                {formError}
              </div>
            )}
            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
              <button
                className="btn ghost"
                style={{ flex: 1 }}
                onClick={() => {
                  setAdding(false)
                  setFormError(null)
                }}
              >
                取消
              </button>
              <button className="btn primary" style={{ flex: 1 }} onClick={() => void saveCustom()}>
                保存
              </button>
            </div>

            {pickerOpen && (
              <div className="panel" style={{ marginTop: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <b style={{ fontSize: 12.5 }}>选择已安装应用</b>
                  <span className="spacer" />
                  <button className="btn ghost tiny" onClick={() => setPickerOpen(false)}>
                    关闭
                  </button>
                </div>
                <div className="field">
                  <input
                    value={pickerQuery}
                    onChange={(e) => setPickerQuery(e.target.value)}
                    placeholder="搜索应用名或包名"
                    autoCapitalize="off"
                    spellCheck={false}
                  />
                </div>
                {pickerLoading && <div className="hint">正在读取已安装应用…</div>}
                {pickerError && (
                  <div className="errline" style={{ marginTop: 6 }}>
                    {pickerError}
                  </div>
                )}
                {pickerApps && (
                  <div
                    className="multi-list"
                    style={{ marginTop: 8, maxHeight: 240, overflowY: 'auto' }}
                  >
                    {pickerShown.length === 0 && <div className="hint">没有匹配的应用</div>}
                    {pickerShown.map((a) => (
                      <button
                        key={a.packageName}
                        className="multi-row"
                        style={{ width: '100%', textAlign: 'left' }}
                        onClick={() => {
                          setFormPackage(a.packageName)
                          setFormName((prev) => prev || a.label)
                          setPickerOpen(false)
                        }}
                      >
                        <span className="multi-main">
                          <b className="ellipsis">{a.label}</b>
                          <i className="ellipsis">
                            {a.packageName}
                            {a.versionName ? ` · ${a.versionName}` : ''}
                          </i>
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {entries.map((entry) => {
        const inst = installed[entry.packageName]
        const lat = latest[entry.id]
        const st = statusOf(entry)
        return (
          <div className="panel" key={entry.id} style={{ marginTop: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <b style={{ fontSize: 13.5 }}>{entry.name}</b>
              {entry.custom && <span className="multi-tag">自定义</span>}
              <span className={`multi-tag${st.tone ? ' ' + st.tone : ''}`}>{st.text}</span>
              <span className="spacer" />
              {lat?.release && lat.asset && p.onDownload && (
                <button
                  className="btn primary tiny"
                  onClick={() => p.onDownload?.(entry, lat.release as Release, lat.asset as ReleaseAsset)}
                >
                  <Icon name="download" size={12} />
                  下载最新版
                </button>
              )}
              <button className="btn ghost tiny" onClick={() => p.onOpenApp(catalogApp(entry))}>
                仓库
              </button>
              {entry.custom && (
                <button className="btn ghost tiny" onClick={() => removeCustom(entry.id)}>
                  删除
                </button>
              )}
            </div>
            <div className="hint" style={{ marginTop: 4 }}>
              {entry.packageName} · {entry.repo}
            </div>
            <div className="hint">{entry.note}</div>
            <div className="hint" style={{ marginTop: 4 }}>
              {inst
                ? `本机 ${inst.versionName || '版本未知'}`
                : readState === 'done'
                  ? '本机未安装'
                  : '未读取本机版本'}
              {lat?.release ? ` · GitHub 最新 ${lat.release.tag_name}` : lat?.loading ? ' · 正在查询 GitHub…' : ''}
            </div>
            {lat?.asset && (
              <div className="hint" style={{ marginTop: 2 }}>
                安装包：{lat.asset.name} · {formatBytes(lat.asset.size)}
              </div>
            )}
            {lat?.release && !lat.asset && (
              <div className="hint" style={{ marginTop: 2 }}>
                这个发行版里没有找到可用的 APK，检查一下文件名关键字。
              </div>
            )}
            {lat?.error && (
              <div className="errline" style={{ marginTop: 6 }}>
                {lat.error}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

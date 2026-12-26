import { useEffect, useRef, useState } from 'react'
import type { GitHubClient } from '../lib/api'
import {
  APP_CATALOG,
  APP_UPDATE_LABEL,
  appUpdateState,
  pickApkAsset,
  splitRepo,
  type AppCatalogEntry,
} from '../lib/app-updates'
import { canReadInstalledApps, readInstalledApps, type InstalledAppInfo } from '../lib/installed-apps'
import type { ApkApp } from '../lib/apkstore'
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
 * 只查预置目录里的包名；不枚举整机应用，也不提供用户提交新应用入口。
 * 点「读取本机应用」时读取本机版本，然后查询这些仓库的 GitHub 最新发行版；
 * 网页/桌面环境没有原生读取能力，仍可手动点「检测最新版」查看目录应用的发行版。
 */
export function AppUpdatesPanel(p: {
  client: GitHubClient | null
  onOpenApp: (app: ApkApp) => void
  onDownload?: (entry: AppCatalogEntry, release: Release, asset: ReleaseAsset) => void
}) {
  const [installed, setInstalled] = useState<Record<string, InstalledAppInfo>>({})
  const [readState, setReadState] = useState<'idle' | 'reading' | 'done' | 'error'>('idle')
  const [readError, setReadError] = useState<string | null>(null)
  const [latest, setLatest] = useState<Record<string, LatestState>>({})
  const [checking, setChecking] = useState(false)
  const seq = useRef(0)
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      seq.current += 1
    }
  }, [])

  async function checkLatest() {
    if (!p.client || checking) return
    const mine = ++seq.current
    setChecking(true)
    setLatest(Object.fromEntries(APP_CATALOG.map((e) => [e.id, { release: null, asset: null, loading: true }])))
    let index = 0
    async function worker() {
      while (index < APP_CATALOG.length) {
        const entry = APP_CATALOG[index]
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

  async function readInstalled() {
    if (readState === 'reading') return
    setReadError(null)
    if (!canReadInstalledApps()) {
      setReadState('error')
      setReadError('当前环境不支持读取本机应用；可以直接点「检测最新版」查看目录应用在 GitHub 上的发行版。')
      return
    }
    setReadState('reading')
    try {
      const list = await readInstalledApps(APP_CATALOG.map((e) => e.packageName))
      const map: Record<string, InstalledAppInfo> = {}
      for (const a of list) map[a.packageName] = a
      if (!alive.current) return
      setInstalled(map)
      setReadState('done')
      void checkLatest()
    } catch (err) {
      if (!alive.current) return
      setReadState('error')
      setReadError((err as Error).message)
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
    const st = appUpdateState(inst?.versionName ?? null, lat.release.tag_name)
    return {
      text: APP_UPDATE_LABEL[st],
      tone: st === 'current' ? 'on' : '',
    }
  }

  return (
    <div>
      <div className="panel" style={{ marginTop: 8 }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            className="btn primary"
            disabled={readState === 'reading' || checking}
            onClick={() => void readInstalled()}
          >
            {readState === 'reading' ? '读取中…' : '读取本机应用'}
          </button>
          <button
            className="btn ghost"
            disabled={checking || !p.client}
            onClick={() => void checkLatest()}
          >
            {checking ? '检测中…' : '检测最新版'}
          </button>
        </div>
        <div className="hint" style={{ marginTop: 8, lineHeight: 1.6 }}>
          可选功能：只读取预置目录中的应用包名和版本号，不读取其他应用，也不会上传数据。
          目录固定维护，不接受用户提交新应用。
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
      </div>

      {APP_CATALOG.map((entry) => {
        const inst = installed[entry.packageName]
        const lat = latest[entry.id]
        const st = statusOf(entry)
        return (
          <div className="panel" key={entry.id} style={{ marginTop: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <b style={{ fontSize: 13.5 }}>{entry.name}</b>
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

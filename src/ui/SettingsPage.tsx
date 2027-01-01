import { useEffect, useState } from 'react'
import {
  applyThemePack,
  clearThemePack,
  loadThemePack,
  storePack,
  THEME_PRESETS,
  type ThemePack,
} from '../lib/theme-pack'
import { DEFAULT_BASE_URL } from '../lib/api'
import { formatBytes } from '../lib/format'
import { formatSpeed, mirrorLabel } from '../lib/mirrors'
import { clearDlFiles, listDlFiles, type DlDirInfo } from '../lib/native-download'
import {
  dlSaveDirHint,
  DL_SAVE_LABEL,
  modeHint,
  PARTS_LABEL,
  type DlSaveDir,
  type DownloadMode,
  type DlParts,
} from '../lib/download'
import {
  ACCENTS,
  accentSwatch,
  type Appearance,
  type TabLabelMode,
  type TabbarShape,
} from '../lib/appearance'
import type { ResolvedTheme, ThemePref } from '../lib/theme'
import type { FontPref } from '../lib/font'
import { isMini } from '../lib/edition'
import { openExternal, UPDATE_OWNER, UPDATE_REPO } from '../lib/update'
import { TAB_DEFS, type TabKey } from '../lib/tabs'
import {
  TARGET_LANGS,
  TRANSLATE_CHANNELS,
  type TargetLang,
  type TranslateChannel,
  type TranslateScope,
} from '../lib/translate'
import type { UpdateMode } from '../lib/update-pref'
import { MULTI_COUNT_LABEL, type AccountPref, type MultiCount } from '../lib/account-pref'
import { Icon } from './icons'

interface Props {
  baseUrl: string
  login: string | null
  /** 无令牌模式：不读本机令牌，走 GitHub 匿名接口 */
  guestMode: boolean
  onGuestMode: (on: boolean) => void
  tokenCount: number
  repoCount: number
  auditCount: number
  version: string
  mirror: string
  updateCheckedAt: number | null
  latestVersion: string | null
  hasUpdate: boolean
  /** 账号偏好：切回某个账号时是否接着上次的页面 */
  acctPref: AccountPref
  onAcctPref: (p: AccountPref) => void
  /** 更新通道：stable 只提示正式版，beta 连预发布，off 关掉 */
  updateMode: UpdateMode
  onUpdateMode: (m: UpdateMode) => void
  /** 当前查到的可更新版本是不是预发布，用来在文案里标「测试版」 */
  latestIsBeta?: boolean
  themePref: ThemePref
  resolvedTheme: ResolvedTheme
  onTheme: (pref: ThemePref) => void
  fontPref: FontPref
  onFont: (pref: FontPref) => void
  appearance: Appearance
  onAppearance: (patch: Partial<Appearance>, hint: string) => void
  /** 是否跑在原生壳里。全屏开关只在原生端有意义 */
  native: boolean
  /** 沉浸式全屏：藏掉状态栏 */
  fullscreen: boolean
  onFullscreen: (on: boolean) => void
  /** 下载方式：应用内自己下并调安装器，还是交给系统浏览器 */
  downloadMode: DownloadMode
  onDownloadMode: (m: DownloadMode) => void
  /** 应用内下载要不要切片并行；线路不认 Range 时原生侧自动退回单线程 */
  dlParts: DlParts
  onDlParts: (v: DlParts) => void
  /** 下完之后把成品放哪儿：App 私有 / 系统下载 / 每次询问 */
  dlSaveDir: DlSaveDir
  onDlSaveDir: (v: DlSaveDir) => void
  /**
   * 装完之后是否保留 App 私有目录里的安装包。
   * 默认 false（装完就删）—— 那个目录 Android 11 起文件管理器进不去，留着就只是占地方。
   */
  dlKeepApk: boolean
  onDlKeepApk: (keep: boolean) => void
  /**
   * 通知栏进度能不能看见。null 表示还没查到 —— 查不到就别吓唬用户，
   * 只有明确 false 时才显示「去开启」。
   */
  notifyVisible?: boolean | null
  onOpenNotifySettings?: () => void
  /** 切回前台时读剪贴板，认出 GitHub 地址就直接跳过去 */
  clipOpen: boolean
  onClipOpen: (on: boolean) => void
  /** 哪些内容需要机翻 */
  scope: TranslateScope
  onScope: (next: TranslateScope) => void
  /** 译文语言 */
  target: TargetLang
  onTarget: (t: TargetLang) => void
  translateChannel: TranslateChannel
  onTranslateChannel: (ch: TranslateChannel) => void
  /** 微软翻译密钥，空串表示没配 */
  azureKey: string
  onAzureKey: (key: string) => void
  /** 底栏显示哪几个页签 */
  tabs: TabKey[]
  onToggleTab: (key: TabKey) => void
  secureMode: 'device' | 'passphrase'
  guarded: boolean
  onSetGuard: () => void
  onChangeGuard: () => void
  onClearGuard: () => void
  onMigrate: () => void
  /** 主密钥查看密码：只在本机存盐与哈希 */
  revealSet: boolean
  onSetReveal: () => void
  onClearReveal: () => void
  /** 备份与恢复（导出设置+账号，可含密钥；支持存到云盘） */
  onOpenBackup: () => void
  onSaveBaseUrl: (url: string) => void
  mirrorAuto: boolean
  mirrorSpeed: number | null
  mirrorCheckedAt: number | null
  /** 用户自己加的站点数 */
  mirrorCustom: number
  /** 改过地址的内置站点数 */
  mirrorChanged: number
  /** 本机下载记录条数 */
  dlCount: number
  onOpenHistory: () => void
  onOpenMirrors: () => void
  onOpenTokens: () => void
  onBack: () => void
  onCheckUpdate: () => void
  onLock: () => void
  onOpenAudit: () => void
  onClearAudit: () => void
}

function ago(ts: number | null): string {
  if (!ts) return '尚未检查'
  const diff = Date.now() - ts
  if (diff < 60_000) return '刚刚检查'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前检查`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前检查`
  return `${Math.floor(diff / 86_400_000)} 天前检查`
}

/** 开关行：整行可点，右侧一个滑动开关 */
function SwitchRow(p: {
  label: string
  hint: string
  on: boolean
  onChange: (on: boolean) => void
}) {
  return (
    <label className="tglrow">
      <span className="tgl-main">
        <b>{p.label}</b>
        <i>{p.hint}</i>
      </span>
      <input
        type="checkbox"
        className="tgl"
        checked={p.on}
        onChange={(e) => p.onChange(e.target.checked)}
      />
    </label>
  )
}

export function SettingsPage(p: Props) {
  /* 桌面壳（Electron）会在 preload 里写这个标记；安卓与网页上没有 */
  const desktop = typeof window !== 'undefined' && window.ghxDesktop?.desktop === true
  const [url, setUrl] = useState(p.baseUrl)
  /*
   * 自定义主题的三个本地状态：地址、忙、结果。
   *
   * 不走 props 上报是为了让这一块自成一体 —— 应用/恢复只改 document 上的
   * CSS 变量与一条 localStorage，App 那边没有任何状态需要知道。
   */
  const [packUrl, setPackUrl] = useState('')
  const [packBusy, setPackBusy] = useState(false)
  const [packMsg, setPackMsg] = useState<string | null>(null)

  async function applyPack() {
    if (packBusy) return
    if (!packUrl.trim()) {
      setPackMsg('先填主题 JSON 的地址')
      return
    }
    setPackBusy(true)
    setPackMsg(null)
    const r = await loadThemePack(packUrl)
    setPackBusy(false)
    if (!r.ok) {
      setPackMsg(r.error)
      return
    }
    applyThemePack(r.pack)
    storePack(r.pack)
    setPackMsg(`已应用「${r.pack.name}」`)
  }

  function clearPack() {
    clearThemePack()
    storePack(null)
    setPackMsg('已恢复默认配色')
  }

  function applyPreset(preset: (typeof THEME_PRESETS)[number]) {
    const pack: ThemePack = { name: preset.name, vars: preset.vars }
    applyThemePack(pack)
    storePack(pack)
    setPackMsg(`已应用「${preset.name}」预设`)
  }
  const [key, setKey] = useState(p.azureKey)
  const [showKey, setShowKey] = useState(false)
  /** 私有下载目录的占用；null 表示还没查到 */
  const [dlUsage, setDlUsage] = useState<DlDirInfo | null>(null)
  /** 清理是破坏性操作：第一下只把按钮变成「确认清理」，三秒内再点才真删 */
  const [clearArmed, setClearArmed] = useState(false)
  const [clearMsg, setClearMsg] = useState('')

  useEffect(() => {
    if (!p.native) return
    let alive = true
    void listDlFiles().then((r) => {
      if (alive) setDlUsage(r)
    })
    return () => {
      alive = false
    }
  }, [p.native, clearMsg])

  async function clearDownloads() {
    if (!clearArmed) {
      setClearArmed(true)
      window.setTimeout(() => setClearArmed(false), 3000)
      return
    }
    setClearArmed(false)
    const r = await clearDlFiles()
    if (r.error) {
      setClearMsg(`清理失败：${r.error}`)
      return
    }
    setClearMsg(
      r.skipped > 0
        ? `已删 ${r.removed} 个，释放 ${formatBytes(r.bytes)}；${r.skipped} 个正在使用，没动`
        : `已删 ${r.removed} 个，释放 ${formatBytes(r.bytes)}`,
    )
  }
  const changed = url.trim() !== p.baseUrl
  const keyChanged = key.trim() !== p.azureKey.trim()
  const azureRelevant = p.translateChannel === 'auto' || p.translateChannel === 'azure'

  return (
    <>
      <div className="topbar">
        <button className="icon-btn" onClick={p.onBack} aria-label="返回">
          <Icon name="back" size={18} />
        </button>
        <div style={{ minWidth: 0 }}>
          <div className="page-title">设置</div>
          <div className="page-sub ellipsis">{p.login ? `已连接 @${p.login}` : '未连接账号'}</div>
        </div>
      </div>

      <div className="page">
        <div style={{ padding: '4px 16px 0' }}>
          <div className="section-title">外观</div>
          <div className="panel">
            {/*
              外观预览：这里渲染的是一个真的 .tabbar，只是位置从 fixed 改成绝对定位。
              玻璃底色、镜面环、圆角、选中药丸、只留图标时的高度，全部继承同一套 CSS 变量 ——
              所以它不会有「预览和真机不一样」的漂移，改了哪一项当场就能看见。
            */}
            <div className="look-preview" aria-hidden="true">
              <nav className="tabbar">
                {p.tabs.slice(0, 4).map((key, i) => {
                  const def = TAB_DEFS.find((t) => t.key === key)
                  if (!def) return null
                  return (
                    <button key={key} className={i === 0 ? 'on' : ''}>
                      <Icon name={def.icon} size={22} />
                      <span className="tab-label">{def.label}</span>
                    </button>
                  )
                })}
              </nav>
              <span className="look-preview-tag">实时预览</span>
            </div>
            <div className="seg" style={{ margin: 0 }}>
              <button
                className={p.themePref === 'system' ? 'on' : ''}
                onClick={() => p.onTheme('system')}
              >
                跟随系统
              </button>
              <button
                className={p.themePref === 'light' ? 'on' : ''}
                onClick={() => p.onTheme('light')}
              >
                浅色
              </button>
              <button className={p.themePref === 'dark' ? 'on' : ''} onClick={() => p.onTheme('dark')}>
                深色
              </button>
            </div>
            <div className="hint" style={{ marginTop: 9 }}>
              当前显示{p.resolvedTheme === 'dark' ? '深色' : '浅色'}
              {p.themePref === 'system' ? '（跟随系统）' : ''}。切换立即生效，不用重启。
            </div>

            <div className="tgl-label" style={{ marginTop: 16 }}>
              强调色
            </div>
            <div className="swatches">
              {ACCENTS.map((a) => (
                <button
                  key={a.key}
                  className={`swatch${p.appearance.accent === a.key ? ' on' : ''}`}
                  aria-label={a.label}
                  aria-pressed={p.appearance.accent === a.key}
                  onClick={() => p.onAppearance({ accent: a.key }, `强调色：${a.label}`)}
                >
                  <i style={{ background: accentSwatch(a, p.resolvedTheme) }} />
                </button>
              ))}
            </div>
            <div className="hint" style={{ marginTop: 4 }}>
              按钮、链接、选中页签和玻璃背后的环境光会一起换，深浅两套主题各有一档。
            </div>

            {/*
              自定义主题（④ 的窄版）：只吃颜色变量，不执行任何脚本。
              输入框贴第三方 git 的 raw 地址；校验在 theme-pack.ts 里，
              不通过就不应用，也不会留下半套样式。
            */}
            <div className="tgl-label" style={{ marginTop: 16 }}>
              自定义主题（CSS 变量）
            </div>
            <div className="chips" style={{ padding: '6px 0' }}>
              {THEME_PRESETS.map((preset) => (
                <button key={preset.id} className="chip" onClick={() => applyPreset(preset)}>
                  {preset.name}
                </button>
              ))}
            </div>
            <div className="hint" style={{ marginTop: 2 }}>
              内置色板直接套用；下面的地址可以加载自己的主题 JSON，恢复按钮回到默认配色。
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
              <input
                className="field-input"
                style={{ flex: 1, minWidth: 0 }}
                placeholder="https://…/theme.json"
                value={packUrl}
                onChange={(e) => setPackUrl(e.target.value)}
              />
              <button className="btn ghost" onClick={() => void applyPack()} disabled={packBusy}>
                应用
              </button>
              <button className="btn ghost" onClick={clearPack}>
                恢复
              </button>
            </div>
            {packMsg && (
              <div className="hint" style={{ marginTop: 6 }}>{packMsg}</div>
            )}
            <div className="hint" style={{ marginTop: 6 }}>
              只支持颜色变量（#hex / rgb / hsl），会拒绝 url()、var() 与脚本；
              主题里的其它键会被忽略。第三方仓库请确认 raw 地址开了跨域。
            </div>

            <div className="tgl-label" style={{ marginTop: 16 }}>
              底栏形态
            </div>
            <div className="seg" style={{ margin: 0 }}>
              {(
                [
                  ['float', '悬浮胶囊'],
                  ['dock', '贴底通栏'],
                  ['ios', 'iOS'],
                ] as [TabbarShape, string][]
              ).map(([key, label]) => (
                <button
                  key={key}
                  className={p.appearance.tabbar === key ? 'on' : ''}
                  onClick={() =>
                    p.onAppearance(
                      { tabbar: key },
                      key === 'float'
                        ? '底栏改为悬浮胶囊'
                        : key === 'dock'
                          ? '底栏贴底，内容区让出整块高度'
                          : 'iOS 风格：贴边毛玻璃，选中只变色',
                    )
                  }
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="hint" style={{ marginTop: 6 }}>
              iOS 档贴住屏幕底边，去掉选中药丸：高透材质 + 顶部发丝线，背后滚动的内容能看见轮廓。
            </div>

            <div className="tgl-label" style={{ marginTop: 14 }}>
              底栏文字
            </div>
            <div className="seg" style={{ margin: 0 }}>
              {(
                [
                  ['both', '图标 + 文字'],
                  ['icon', '仅图标'],
                ] as [TabLabelMode, string][]
              ).map(([key, label]) => (
                <button
                  key={key}
                  className={p.appearance.tabLabel === key ? 'on' : ''}
                  onClick={() =>
                    p.onAppearance(
                      { tabLabel: key },
                      key === 'both' ? '底栏恢复文字' : '底栏只留图标，高度收窄',
                    )
                  }
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="tgl-label" style={{ marginTop: 14 }}>
              背景
            </div>
            <div className="seg" style={{ margin: 0 }}>
              <button
                className={p.appearance.bg === 'plain' ? 'on' : ''}
                onClick={() => p.onAppearance({ bg: 'plain' }, '背景：纯色')}
              >
                纯色
              </button>
              <button
                className={p.appearance.bg === 'glow' ? 'on' : ''}
                onClick={() => p.onAppearance({ bg: 'glow' }, '背景：顶部一层氛围光')}
              >
                氛围光
              </button>
            </div>
            <div className="hint" style={{ marginTop: 6 }}>
              氛围光用的是当前强调色，很淡；滚动时固定不动，不会跟着列表晃。
            </div>

            <div className="tgl-label" style={{ marginTop: 14 }}>
              底栏玻璃
            </div>
            <div className="seg" style={{ margin: 0 }}>
              {(
                [
                  ['clear', '通透'],
                  ['normal', '标准'],
                  ['thick', '厚实'],
                ] as [Appearance['glass'], string][]
              ).map(([key, label]) => (
                <button
                  key={key}
                  className={p.appearance.glass === key ? 'on' : ''}
                  onClick={() =>
                    p.onAppearance(
                      { glass: key },
                      key === 'clear'
                        ? '玻璃更透，靠背后内容撑住可读性'
                        : key === 'thick'
                          ? '玻璃更厚，正文几乎被完全糊掉'
                          : '玻璃回到标准厚度',
                    )
                  }
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="hint" style={{ marginTop: 6 }}>
              通透档背景几乎全透，字会靠玻璃后的压暗层兜底；iOS 档不用压暗层，靠材质与发丝线分界。
            </div>

            <div className="tgl-label" style={{ marginTop: 14 }}>
              动效
            </div>
            <div className="seg" style={{ margin: 0 }}>
              <button
                className={p.appearance.motion === 'snappy' ? 'on' : ''}
                onClick={() =>
                  p.onAppearance({ motion: 'snappy' }, '动效：跟手，按下即时反馈，过渡压到最短')
                }
              >
                跟手
              </button>
              <button
                className={p.appearance.motion === 'full' ? 'on' : ''}
                onClick={() => p.onAppearance({ motion: 'full' }, '动效：标准')}
              >
                标准
              </button>
              <button
                className={p.appearance.motion === 'calm' ? 'on' : ''}
                onClick={() => p.onAppearance({ motion: 'calm' }, '动效：精简，过渡与呼吸动画已关闭')}
              >
                精简
              </button>
            </div>
            <div className="hint" style={{ marginTop: 6 }}>
              跟手把过渡压到 0.06–0.13 秒，按下零延迟；标准保留舒展的节奏；精简全部关掉，
              省电、低端机少掉帧。
            </div>

            {/*
              手表包（mini）没有内置字体，字体开关在这里只会给出一个无效选项。
              与其让人点了没反应，不如直接说明为什么只有系统字体。
            */}
            {isMini ? (
              <>
                <div className="tgl-label" style={{ marginTop: 14 }}>
                  界面字体
                </div>
                <div className="hint" style={{ marginTop: 6 }}>
                  手表版不含内置字体，始终使用系统字体 —— 这样安装包能小一个数量级。
                  需要 OPPO Sans 请安装完整版。
                </div>
              </>
            ) : (
              <>
                <div className="tgl-label" style={{ marginTop: 14 }}>
                  界面字体
                </div>
                <div className="seg" style={{ margin: 0 }}>
                  <button
                    className={p.fontPref === 'sans' ? 'on' : ''}
                    onClick={() => p.onFont('sans')}
                  >
                    OPPO Sans
                  </button>
                  <button
                    className={p.fontPref === 'system' ? 'on' : ''}
                    onClick={() => p.onFont('system')}
                  >
                    系统字体
                  </button>
                </div>
                <div className="hint" style={{ marginTop: 6 }}>
                  默认是 OPPO Sans 4.0，随包内置、不联网也能用；换系统字体则跟随手机本身的字形。
                  字体版权归 OPPO 广东移动通信有限公司所有，按 OPPO Sans 字体许可随本软件原样分发。
                </div>
              </>
            )}

            {p.native && (
              <SwitchRow
                label="沉浸式全屏"
                hint="连状态栏一起藏掉，内容顶到屏幕最上沿；从屏幕边缘上滑可临时唤出系统栏"
                on={p.fullscreen}
                onChange={p.onFullscreen}
              />
            )}

            <div className="section-title" style={{ marginTop: 18 }}>
              底栏显示
            </div>
            <div className="chips" style={{ padding: '0 0 2px' }}>
              {TAB_DEFS.map((t) => (
                <button
                  key={t.key}
                  className={`chip${p.tabs.includes(t.key) ? ' on' : ''}`}
                  onClick={() => p.onToggleTab(t.key)}
                >
                  {p.tabs.includes(t.key) ? '✓ ' : ''}
                  {t.label}
                </button>
              ))}
            </div>
            <div className="hint" style={{ marginTop: 6 }}>
              只影响底栏入口，功能都在。至少保留一个；流水线也随时能从仓库详情里进。
            </div>
          </div>

          <div className="section-title">翻译</div>
          <div className="panel">
            <div className="tgl-label">译成</div>
            <div className="chips" style={{ padding: '2px 0 0' }}>
              {TARGET_LANGS.map((t) => (
                <button
                  key={t.key}
                  className={`chip${p.target === t.key ? ' on' : ''}`}
                  onClick={() => p.onTarget(t.key)}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="tgl-label" style={{ marginTop: 14 }}>
              翻译哪些内容
            </div>
            <SwitchRow
              label="项目自述"
              hint="打开 README 时自动翻，边翻边显示"
              on={p.scope.readme}
              onChange={(v) => p.onScope({ ...p.scope, readme: v })}
            />
            <SwitchRow
              label="仓库简介"
              hint="列表与详情里的描述翻成中文，缓存后不再请求"
              on={p.scope.desc}
              onChange={(v) => p.onScope({ ...p.scope, desc: v })}
            />
            <SwitchRow
              label="发行版说明"
              hint="展开某条发行版时翻它的更新说明，Markdown 排版保留"
              on={p.scope.release}
              onChange={(v) => p.onScope({ ...p.scope, release: v })}
            />
            <SwitchRow
              label="Issue 与 PR"
              hint="正文、评论、通知直读里的回复一起翻，链接照样点得动"
              on={p.scope.issue}
              onChange={(v) => p.onScope({ ...p.scope, issue: v })}
            />

            <div className="tgl-label" style={{ marginTop: 14 }}>
              翻译通道
            </div>
            <div className="seg" style={{ margin: 0, flexWrap: 'wrap' }}>
              {TRANSLATE_CHANNELS.map((c) => (
                <button
                  key={c.key}
                  className={p.translateChannel === c.key ? 'on' : ''}
                  onClick={() => p.onTranslateChannel(c.key)}
                >
                  {c.label}
                </button>
              ))}
            </div>
            <div className="hint" style={{ marginTop: 9 }}>
              {TRANSLATE_CHANNELS.find((c) => c.key === p.translateChannel)?.hint ?? ''}
            </div>
            {p.translateChannel === 'edge' && (
              <div className="hint" style={{ marginTop: 4 }}>
                Edge 是微软浏览器自带的翻译接口，免密钥也不用注册，实测国内可直连。它不是公开 API，微软随时可能关掉；
                真关了就切回「自动」（会自动降级到别的通道），或填一个微软密钥。
              </div>
            )}

            {azureRelevant && (
              <div className="field" style={{ marginTop: 12 }}>
                <label htmlFor="azure">微软翻译密钥</label>
                <div className="keyrow">
                  <input
                    id="azure"
                    type={showKey ? 'text' : 'password'}
                    value={key}
                    onChange={(e) => setKey(e.target.value)}
                    placeholder="Azure 翻译资源的密钥，可留空"
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                  />
                  <button
                    className="icon-btn"
                    onClick={() => setShowKey((v) => !v)}
                    aria-label={showKey ? '隐藏密钥' : '显示密钥'}
                  >
                    <Icon name={showKey ? 'eyeOff' : 'eye'} size={16} />
                  </button>
                </div>
                <div className="hint">
                  在 Azure 门户创建「翻译」资源后可拿到密钥，免费 F0 档每月 200 万字符。填了之后
                  它是 Edge 之后的第二选择：Edge 被关掉或不通时自动接上，也可在上面手动选「微软」只用它。
                </div>
                <button
                  className="btn ghost block"
                  style={{ marginTop: 8 }}
                  disabled={!keyChanged}
                  onClick={() => p.onAzureKey(key.trim())}
                >
                  保存密钥
                </button>
              </div>
            )}
          </div>

          <div className="section-title">账号与网络</div>
          <div className="panel">
            <div className="tgl-label">使用模式</div>
            <SwitchRow
              label="无令牌模式"
              hint="不读取本机令牌，用 GitHub 匿名接口浏览公开仓库、用户与 Issue；Star 只存本机收藏。匿名配额 60 次/小时，代码搜索与写操作需要令牌。"
              on={p.guestMode}
              onChange={p.onGuestMode}
            />

            <button className="linkrow" style={{ marginTop: 8 }} onClick={p.onOpenTokens}>
              <span className="linkrow-main">
                <b>令牌保险库</b>
                <i>{p.tokenCount > 0 ? `${p.tokenCount} 个凭据 · 点此切换或校验` : '还没有令牌'}</i>
              </span>
              <Icon name="chevron" size={13} className="linkrow-arrow" />
            </button>

            <div className="tgl-label" style={{ marginTop: 14 }}>
              多账号
            </div>
            <SwitchRow
              label="切回账号时接着上次看"
              hint="每个账号各自记住停在哪个页面、搜索词、筛选、排序与置顶，切回来原样恢复，重启也在。关掉则每次切换都回首页。"
              on={p.acctPref.keepWorkspace}
              onChange={(on) => p.onAcctPref({ ...p.acctPref, keepWorkspace: on })}
            />

            <div className="tgl-label" style={{ marginTop: 14 }}>
              Star / 复刻默认勾几个账号
            </div>
            <div className="seg sm multi-count-seg" style={{ margin: 0 }}>
              {([0, 1, 2, 3] as MultiCount[]).map((n) => (
                <button
                  key={n}
                  className={p.acctPref.multiCount === n ? 'on' : ''}
                  onClick={() => p.onAcctPref({ ...p.acctPref, multiCount: n })}
                >
                  {MULTI_COUNT_LABEL[n]}
                </button>
              ))}
            </div>
            <div className="hint" style={{ marginTop: 8 }}>
              点 Star 或复刻时，面板默认勾选几个账号。当前账号永远排在第一位，
              所以选「1 个」就是只对正在用的这个账号动手；「全部」= 所有可用账号。面板里还能临时改。
            </div>

            <div className="field" style={{ marginTop: 12 }}>
              <label htmlFor="base">API 地址</label>
              <input
                id="base"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder={DEFAULT_BASE_URL}
                autoCapitalize="off"
                spellCheck={false}
              />
              <div className="hint">
                默认 {DEFAULT_BASE_URL}。github.com 网页打不开时该域名通常仍可用；如遇污染可改为可信镜像地址，只影响请求域名，令牌仍只发给你填的地址。
              </div>
            </div>
            <button
              className="btn ghost block"
              style={{ marginTop: 10 }}
              disabled={!changed}
              onClick={() => p.onSaveBaseUrl(url.trim() || DEFAULT_BASE_URL)}
            >
              保存并重连
            </button>
          </div>

          <div className="section-title">打开方式</div>
          <div className="panel">
            <div className="tgl-label">剪贴板直达</div>
            <div className="seg" style={{ margin: 0 }}>
              <button className={p.clipOpen ? 'on' : ''} onClick={() => p.onClipOpen(true)}>
                开启
              </button>
              <button className={!p.clipOpen ? 'on' : ''} onClick={() => p.onClipOpen(false)}>
                关闭
              </button>
            </div>
            <div className="hint" style={{ marginTop: 6 }}>
              开启后，从浏览器或聊天里复制一个 GitHub 仓库地址，切回 App 会自动跳到那个仓库；
              issue、PR、代码目录、单次提交的链接也能认。同一条内容只跳一次，正在编辑或弹层开着时不会打断你。
            </div>
            <div className="hint" style={{ marginTop: 6 }}>
              Android 10 起系统不允许后台应用读剪贴板，所以读的时机是「切回前台那一下」，不是常驻监听。
              系统会在读取时提示「已粘贴」，那是系统行为，App 关不掉。凭据类内容（ghp_ 开头等）一律不读不留。
            </div>
          </div>

          <div className="section-title">安全</div>
          <div className="panel">
            <div className="kv-row">
              <span>解锁方式</span>
              <b>{p.secureMode === 'device' ? '免密，打开即用' : '口令（旧版保险库）'}</b>
            </div>
            <div className="kv-row">
              <span>启动验证</span>
              <b style={{ color: p.guarded ? 'var(--green)' : 'var(--text-dim)' }}>
                {p.secureMode === 'passphrase' ? '口令本身即验证' : p.guarded ? '已开启' : '关闭'}
              </b>
            </div>

            {p.secureMode === 'passphrase' ? (
              <>
                <div className="hint" style={{ marginTop: 6 }}>
                  旧版保险库的密钥由口令派生，所以每次启动都要输入。迁移后密钥改由本机保管，令牌会重新加密一遍，原文不变。
                </div>
                <button className="btn block" style={{ marginTop: 10 }} onClick={p.onMigrate}>
                  <Icon name="key" size={14} />
                  迁移为免密解锁
                </button>
              </>
            ) : p.guarded ? (
              <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                <button className="btn ghost" style={{ flex: 1 }} onClick={p.onChangeGuard}>
                  修改口令
                </button>
                <button className="btn ghost" style={{ flex: 1 }} onClick={p.onClearGuard}>
                  关闭验证
                </button>
              </div>
            ) : (
              <button className="btn block" style={{ marginTop: 10 }} onClick={p.onSetGuard}>
                <Icon name="lock" size={14} />
                开启启动验证
              </button>
            )}

            <div className="hint" style={{ marginTop: 10 }}>
              令牌一律 AES-256-GCM 加密落盘。免密模式下设备密钥也放在本机，能防住「数据文件被单独拷走或上传」，防不住拿到已解锁手机的人；需要后者就开启启动验证。
            </div>

            <div className="tgl-label" style={{ marginTop: 16 }}>
              主密钥查看密码
            </div>
            <div className="kv-row">
              <span>状态</span>
              <b style={{ color: p.revealSet || p.guarded ? 'var(--green)' : 'var(--text-dim)' }}>
                {p.guarded ? '跟随启动验证' : p.revealSet ? '已设置' : '未设置（首次查看时设）'}
              </b>
            </div>
            <div className="hint" style={{ marginTop: 4 }}>
              副密钥在令牌面板里直接展示；主密钥必须先输这道密码。它只是界面闸门，
              不会重新加密令牌 —— 忘了可以清掉重设。
            </div>
            {!p.guarded && (
              <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                <button className="btn ghost" style={{ flex: 1 }} onClick={p.onSetReveal}>
                  {p.revealSet ? '修改密码' : '设置密码'}
                </button>
                {p.revealSet && (
                  <button className="btn ghost" style={{ flex: 1 }} onClick={p.onClearReveal}>
                    清除
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="section-title">备份与恢复</div>
          <div className="panel">
            <button className="linkrow" onClick={p.onOpenBackup}>
              <span className="linkrow-main">
                <b>导出 / 恢复</b>
                <i>
                  {p.tokenCount} 个账号 · 全部偏好设置 · 可存本地，也可直传云盘
                </i>
              </span>
              <Icon name="chevron" size={13} className="linkrow-arrow" />
            </button>
            <div className="hint" style={{ marginTop: 8 }}>
              导出的文件名带账号与时间（如 ghx-backup-zjkl0330-20261128-1830.json），存进云盘也认得出。
              原生端会打开系统「保存到」面板，可以直接选 Google 云端硬盘；带密钥的备份用你设的导出密码
              AES-256-GCM 加密，文件本身看不出任何令牌。
            </div>
          </div>

          <div className="section-title">版本与更新</div>
          <div className="panel">
            {desktop ? (
              /*
               * 桌面版不自动更新：新版是换一个 exe，进程没法覆盖自己，也没有安装器。
               * 「更新通道」是安卓 stable/beta 的概念，桌面上只会让人以为点一下就能升，
               * 所以整段换成去 Release 的入口。
               */
              <>
                <div className="kv-row">
                  <span>当前版本</span>
                  <b className="mono">v{p.version} · Windows 桌面版</b>
                </div>
                <div className="hint" style={{ marginTop: 8 }}>
                  换新版：到 Releases 下载 ghx-x.y.z-win-x64.exe，关掉旧窗口后用新文件覆盖即可。
                  令牌、保险库与设置都存在用户目录，换包不会丢。
                </div>
                <button
                  className="btn ghost block"
                  style={{ marginTop: 10 }}
                  onClick={() =>
                    void openExternal(`https://github.com/${UPDATE_OWNER}/${UPDATE_REPO}/releases`)
                  }
                >
                  <Icon name="download" size={14} />
                  打开 Releases
                </button>
              </>
            ) : (
              <>
                <div className="kv-row">
                  <span>当前版本</span>
                  <b className="mono">v{p.version}</b>
                </div>
                <div className="kv-row">
                  <span>状态</span>
                  <b style={{ color: p.hasUpdate ? 'var(--green)' : 'var(--text-dim)' }}>
                    {p.hasUpdate
                      ? `可更新至 v${p.latestVersion}${p.latestIsBeta ? '（测试版）' : ''}`
                      : ago(p.updateCheckedAt)}
                  </b>
                </div>
                <button
                  className={`btn block ${p.hasUpdate ? 'primary' : 'ghost'}`}
                  style={{ marginTop: 10 }}
                  onClick={p.onCheckUpdate}
                >
                  <Icon name={p.hasUpdate ? 'download' : 'refresh'} size={14} />
                  {p.hasUpdate
                    ? `发现新版本 v${p.latestVersion}${p.latestIsBeta ? '（测试版）' : ''}`
                    : '检查更新'}
                </button>

                <div className="tgl-label" style={{ marginTop: 14 }}>
                  更新通道
                </div>
                <div className="seg" style={{ margin: 0 }}>
                  <button
                    className={p.updateMode === 'stable' ? 'on' : ''}
                    onClick={() => p.onUpdateMode('stable')}
                  >
                    正式版
                  </button>
                  <button className={p.updateMode === 'beta' ? 'on' : ''} onClick={() => p.onUpdateMode('beta')}>
                    测试版
                  </button>
                  <button className={p.updateMode === 'off' ? 'on' : ''} onClick={() => p.onUpdateMode('off')}>
                    关掉
                  </button>
                </div>
                <div className="hint" style={{ marginTop: 8 }}>
                  {p.updateMode === 'beta'
                    ? '测试版连预发布一起提示，能先用到新功能，但不保证稳定；装回正式版只要切回上一档再更新一次。两个通道同一个签名，可以互相覆盖安装。'
                    : p.updateMode === 'off'
                      ? '已关闭启动检查：不会再出现红点和更新横幅；想升级时点上面的「检查更新」即可。'
                      : '只提示正式版：标了 Pre-release 的包不会催你升级。想先试新功能，可以切到「测试版」。'}
                </div>
              </>
            )}

            <div className="tgl-label" style={{ marginTop: 14 }}>
              下载方式
            </div>
            <div className="seg" style={{ margin: 0 }}>
              <button
                className={p.downloadMode === 'inner' ? 'on' : ''}
                disabled={!p.native}
                onClick={() => p.onDownloadMode('inner')}
              >
                应用内下载
              </button>
              <button
                className={p.downloadMode === 'outer' ? 'on' : ''}
                onClick={() => p.onDownloadMode('outer')}
              >
                交给浏览器
              </button>
            </div>
            <div className="hint" style={{ marginTop: 6 }}>
              {modeHint(p.downloadMode, p.native)}
            </div>

            {p.downloadMode === 'inner' && (
              <>
                <div className="tgl-label" style={{ marginTop: 14 }}>
                  保存位置
                </div>
                <div className="seg sm dl-savedir-seg" style={{ margin: 0, flexWrap: 'wrap' }}>
                  {(['inner', 'system', 'ask'] as DlSaveDir[]).map((k) => (
                    <button
                      key={k}
                      className={p.dlSaveDir === k ? 'on' : ''}
                      onClick={() => p.onDlSaveDir(k)}
                    >
                      {DL_SAVE_LABEL[k]}
                    </button>
                  ))}
                </div>
                <div className="hint" style={{ marginTop: 8 }}>
                  {dlSaveDirHint(p.dlSaveDir, p.native)}
                </div>

                <div className="tgl-label" style={{ marginTop: 14 }}>
                  下载文件
                </div>
                <div className="linkrow dl-usage">
                  <span className="linkrow-main">
                    <b>
                      {!p.native
                        ? '网页版没有本地下载目录'
                        : dlUsage
                          ? `${dlUsage.count} 个文件 · ${formatBytes(dlUsage.totalBytes)}`
                          : '正在统计…'}
                    </b>
                    <i>
                      {p.native
                        ? 'App 私有目录，文件管理器进不去。装完的包默认删掉，可在下面关掉。'
                        : '这一项只在装进手机后生效。'}
                    </i>
                  </span>
                  {p.native && dlUsage != null && dlUsage.count > 0 && (
                    <button
                      className="btn ghost"
                      style={{ flex: 'none', padding: '6px 10px', fontSize: 12 }}
                      onClick={() => void clearDownloads()}
                    >
                      {clearArmed ? '确认清理' : '清理'}
                    </button>
                  )}
                </div>
                {clearMsg && (
                  <div className="hint" style={{ marginTop: 6 }}>
                    {clearMsg}
                  </div>
                )}

                <SwitchRow
                  label="装完删掉安装包"
                  hint="只删 App 私有目录里的那份；另存到「下载/ghx」的副本不动。关掉就留着，方便重装或传给别人。"
                  on={!p.dlKeepApk}
                  onChange={(v) => p.onDlKeepApk(!v)}
                />

                <div className="tgl-label" style={{ marginTop: 14 }}>
                  分片下载 · 最高 32 路
                </div>
                <div className="seg sm dl-parts-seg" style={{ margin: 0, flexWrap: 'wrap' }}>
                  {(['auto', '4', '8', '16', '32', 'single'] as DlParts[]).map((k) => (
                    <button key={k} className={p.dlParts === k ? 'on' : ''} onClick={() => p.onDlParts(k)}>
                      {PARTS_LABEL[k]}
                    </button>
                  ))}
                </div>
                <div className="hint" style={{ marginTop: 8 }}>
                  「自动」按文件大小切：每片至少 2 MB，5 MB 的包切 3 片，21 MB 切 11 片。线路不认 Range
                  时自动退回单线程，不会下坏。带宽已经跑满时开太多路反而会被站点限流 —— 那时选 4 路或单线程。
                </div>

                <div className="tgl-label" style={{ marginTop: 14 }}>
                  通知栏进度
                </div>
                <div className="hint" style={{ marginTop: 6 }}>
                  下载时在消息栏实时显示文件名、已下 / 总量、速度与剩余时间，可以直接在通知上取消，
                  下完也能从那里点「安装」。
                </div>
                {p.native && p.notifyVisible === false && (
                  <button
                    className="btn block ghost"
                    style={{ marginTop: 8 }}
                    onClick={p.onOpenNotifySettings}
                  >
                    <Icon name="warn" size={14} />
                    通知被关闭了，去开启
                  </button>
                )}
              </>
            )}

            <div className="field" style={{ marginTop: 14 }}>
              <label>下载加速</label>
              <button className="linkrow" onClick={p.onOpenMirrors}>
                <span className="linkrow-main">
                  <b>{mirrorLabel(p.mirror)}</b>
                  <i>
                    {p.mirrorAuto ? '自动选最快' : '手动指定'}
                    {p.mirrorSpeed != null ? ` · ${formatSpeed(p.mirrorSpeed)}` : ''}
                    {p.mirrorCheckedAt ? ` · ${ago(p.mirrorCheckedAt).replace('检查', '测速')}` : ''}
                    {p.mirrorCustom > 0 ? ` · ${p.mirrorCustom} 个自定义站点` : ''}
                    {p.mirrorChanged > 0 ? ` · ${p.mirrorChanged} 个已改地址` : ''}
                  </i>
                </span>
                <Icon name="chevron" size={13} className="linkrow-arrow" />
              </button>
              <div className="hint">
                内置多个实测可用的公共加速站；也可自己添加自己的站，全部存本机、换包不丢。
                安装包、发行版附件、源码 ZIP 与自述图片使用同一份站点表与测速；设置里有的站点都会出现在下载线路中。
                站点域名换了不用重装 App：进页面点站点右边的铅笔直接改地址，改完立即全局生效。
              </div>
            </div>
          </div>

          <div className="section-title">本机数据</div>
          <div className="panel">
            <button className="linkrow" onClick={p.onOpenHistory}>
              <span className="linkrow-main">
                <b>下载记录</b>
                <i>仅存本机 · {p.dlCount} 条 · 可跳回仓库</i>
              </span>
              <Icon name="chevron" size={13} className="linkrow-arrow" />
            </button>
            <button className="linkrow" style={{ marginTop: 8 }} onClick={p.onOpenAudit}>
              <span className="linkrow-main">
                <b>审计日志</b>
                <i>仅存本机 · {p.auditCount} 条记录</i>
              </span>
              <Icon name="chevron" size={13} className="linkrow-arrow" />
            </button>
            <button className="btn danger block" style={{ marginTop: 10 }} onClick={p.onClearAudit}>
              <Icon name="trash" size={14} />
              清空审计日志
            </button>
          </div>

          {/*
            「关于 ghx」不在这里 —— 它跟着版本号，已经挪到「我的 → 版本」那一组。
            设置页只留「改了会怎样」的开关，别再分叉出第二条去同一个地方的路。
          */}

          <div style={{ marginTop: 20 }}>
            <button className="btn ghost block" onClick={p.onLock}>
              <Icon name="lock" size={14} />
              锁定保险库
            </button>
          </div>

          <div className="profile-foot" style={{ marginTop: 26 }}>
            ghx v{p.version} · 无后端、无遥测
            <br />
            令牌只在发起请求时于内存中解密，请求直连你配置的 API 地址。
            <br />
            受 GitHub 限制，令牌只能在网页端生成；令牌保险库里有直达创建页的入口。
          </div>
        </div>
      </div>
    </>
  )
}

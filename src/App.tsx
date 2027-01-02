import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { GitHubClient, GitHubError } from './lib/api'
import { appendAudit, clearAudit, readAudit } from './lib/audit'
import {
  CLIP_OPEN_KEY,
  CLIP_SEEN_KEY,
  clipBlockedByRoute,
  clipFingerprint,
  clipRouteLabel,
  looksSecret,
  parseClipOpen,
  parseClipRoute,
  serializeClipOpen,
} from './lib/clipboard-link'
import { pickDescItems } from './lib/desc'
import {
  exitDecision,
  resolveBack,
  restsOnReturn,
  softKeyboardOpen,
  type BackState,
  type SheetName,
} from './lib/backnav'
import {
  applySettings,
  backupFileName,
  buildBackup,
  mergePins,
  newAccounts,
  openSecrets,
  parseBackup,
  readSettings,
  sealSecrets,
  serializeBackup,
  type BackupAccount,
  type BackupSecretEntry,
  type RestoreMode,
  type SealedSecrets,
} from './lib/backup'
import { checkRevealPass, clearRevealPass, hasRevealPass, setRevealPass } from './lib/reveal'
import {
  DEFAULT_ACCEL_MIRROR,
  DEFAULT_MIRROR,
  EMPTY_STORE,
  ensureDefaultAccels,
  effectiveMirrors,
  isPrivateDefaultMirror,
  mirrorCandidates,
  mirrorDefFor,
  hasOnlyLocked,
  mirrorKnown,
  mirrorLabel,
  migrateLegacyMirrorStore,
  nextMirrorAfterProbe,
  normalizeBase,
  parseMirrorStore,
  parseSnapshot,
  pickFastest,
  probeAll,
  rawUrlAt,
  releaseDownloadUrl,
  serializeMirrorStore,
  setMirrorRegistry,
  snapshotFresh,
  snapshotOf,
  stripPrivateDefaultMirrors,
  type MirrorStore,
  type ProbeResult,
} from './lib/mirrors'
import {
  planBatch,
  runBatchActions,
  countBy,
  filterRepos,
  type BatchAction,
  type BatchPlanItem,
  type RepoFilterVisibility,
} from './lib/repos'
import {
  canReadInPlace,
  codeRouteOf,
  popRoute,
  pushRoute,
  replaceTop,
  repoOf,
  restorableStack,
  routeKey,
  type DocRef,
  type Route,
  withListTab,
  withScroll,
} from './lib/routes'
import { sameRepoDoc } from './lib/mdlink'
import { listBranches } from './lib/refs'
import { findPrTemplate, listIssueTemplates, type IssueTemplate } from './lib/templates'
import { createIssue } from './lib/issues'
import { createPull } from './lib/pulls'
import {
  canUseNotifications,
  listNotifications,
  markThreadDone,
  unreadCount,
  type NotificationThread,
} from './lib/notifications'
import { loadSnapshot, saveSnapshot, type Snapshot } from './lib/snapshot'
import { GUEST_ID, clearHotCache, warmHotCache } from './lib/hotCache'
import { can, exitApp, onAppStateChange, onBackPressed, readClipboardText } from './lib/platform'
import { isHarmony, isNativeShell } from './lib/shell'
import { shouldPoll } from './lib/pollgate'
import { clearStarsSnapshot, forgetStarsSnapshot, primeStarsSnapshot } from './lib/starsCache'
import { clearDashSnapshot, forgetDashSnapshot, primeDashSnapshot } from './lib/dashCache'
import { clearSavedSearchMemory, clearSavedSearches } from './lib/saved-search'
import { clearSnoozeMemory, clearSnoozes } from './lib/notif-snooze'
import { clearPrViewed, clearPrViewedMemory } from './lib/pr-viewed'
import { clearOutbox, clearOutboxMemory } from './lib/outbox'
import { apkAppToRepo } from './lib/apkstore'
import { DEFAULT_SORT, normalizeSort, sortRepos, type RepoSort } from './lib/sort'
import { applyPins, isPinned, parsePins, pinKey, serializePins, togglePin } from './lib/pins'
import {
  BADGE_RELEASE_PAGE,
  loadBadges,
  readCachedBadges,
  runBadgeQueue,
  saveBadges,
  type PkgKind,
} from './lib/rel-badge'
import { queryRepoPkgs } from './lib/graphql'
import {
  dropWorkspace,
  emptyWorkspace,
  restoreWorkspace,
  saveWorkspace,
  type Workspace,
  type WorkspaceTable,
} from './lib/workspace'
import {
  ACCOUNT_PREF_KEY,
  DEFAULT_ACCOUNT_PREF,
  dropWorkspaceKV,
  loadWorkspace,
  parseAccountPref,
  persistWorkspace,
  writeAccountPref,
  type AccountPref,
} from './lib/account-pref'
import { createKV, type KV } from './lib/storage'
import {
  applyTheme,
  readFullscreen,
  readThemePref,
  resolveTheme,
  syncStatusBar,
  watchSystemTheme,
  writeFullscreen,
  writeThemePref,
  type ResolvedTheme,
  type ThemePref,
} from './lib/theme'
import { applyFont, readFontPref, writeFontPref, type FontPref } from './lib/font'
import { readGuestMode, writeGuestMode } from './lib/guest'
import {
  localStarNames,
  readLocalStars,
  toggleLocalStar,
  writeLocalStars,
  exportStarsJson,
  mergeStars,
  parseStarsFile,
  type LocalStar,
} from './lib/local-stars'
import { pickTextFile, saveTextFile } from './lib/savefile'
import { daysUntil, probeToken } from './lib/tokens'
import { dismissBoot } from './lib/boot'
import { applyAppearance, readAppearance, writeAppearance, type Appearance } from './lib/appearance'
import { motionProfile } from './lib/motion'
import { setImmersive, syncInsets } from './lib/immersive'
import {
  DEFAULT_TABS,
  TAB_DEFS,
  fallbackTab,
  moveTab,
  normalizeTabs,
  toggleTab,
  type TabKey,
} from './lib/tabs'
import { forgetAll, forgetPrefix } from './lib/sheetstate'
import {
  DEFAULT_CHANNEL,
  DEFAULT_SCOPE,
  DEFAULT_TARGET,
  kvStore,
  normalizeAutoTranslate,
  normalizeChannel,
  normalizeTarget,
  parseScope,
  type TargetLang,
  type TranslateChannel,
  type TranslateScope,
  type TranslationStore,
} from './lib/translate'
import {
  APP_VERSION,
  checkForUpdate,
  openExternal,
  UPDATE_OWNER,
  UPDATE_REPO,
  type UpdateCheckResult,
} from './lib/update'
import { FINE_TOKEN_URL, classicTokenUrl } from './lib/token-links'
import {
  NOTICE_ACK_KEY,
  NOTICE_FETCH_KEY,
  activeNotices,
  fetchNotices,
  parseAck,
  serializeAck,
  shouldAck,
  shouldFetch,
  type Notice,
} from './lib/notice'
import {
  readUpdateMode,
  updateModeEnabled,
  writeUpdateMode,
  type UpdateChannel,
  type UpdateMode,
} from './lib/update-pref'
import {
  apkTarget,
  archiveTarget,
  artifactTarget,
  assetTarget,
  DOWNLOAD_MODE_KEY,
  parseDownloadMode,
  serializeDownloadMode,
  parseDlParts,
  serializeDlParts,
  DL_PARTS_KEY,
  parseDlSaveDir,
  serializeDlSaveDir,
  DL_SAVE_DIR_KEY,
  parseDlKeepApk,
  DL_KEEP_APK_KEY,
  PARTS_OF,
  type DownloadMode,
  type DlParts,
  type DlSaveDir,
  type DownloadTarget,
} from './lib/download'
import { appendRecord, clearHistory, readHistory, recordFromPending, type DlRecord } from './lib/dl-history'
import {
  downloadStatus,
  filesExist,
  installApk,
  nativeDownloadAvailable,
  openNotifySettings,
  readNotifyState,
  shareApk,
  takePendingDownload,
} from './lib/native-download'
import { bgDownloadView } from './lib/download'
import type {
  AuditEntry,
  BatchResult,
  CompareResult,
  Fork,
  Repo,
  TokenRecord,
  Workflow,
  WorkflowRun,
} from './lib/types'
import { Vault } from './lib/vault'
import { buildAccounts, accountLabel, switchMessage } from './lib/accounts'
import { collectAllPages } from './lib/star-sync'
import {
  baselineReleases,
  diffReleases,
  type RepoReleaseSnapshot,
  type SeenReleases,
} from './lib/release-alerts'
import { parseFeedEvents } from './lib/home-feed'
import { OFFLINE_STORAGE_KEY, offlineKey, putOfflineFile, type OfflineRepo } from './lib/offline-repo'
import { HomeFeedPage } from './ui/HomeFeedPage'
import { OfflineReposPage } from './ui/OfflineReposPage'
import type { StarSyncPlan } from './lib/star-sync'
import { forkSyncStateFromCompare, type ForkSyncState } from './lib/fork-update'
import { mergeUpstreamToast } from './lib/repo-meta'
import { buildForkReminders, pickForkCheckTargets } from './lib/fork-reminder'
import { splitRepo } from './lib/app-updates'
import {
  moveToken as moveTokenOrder,
  normalizeOrder,
  orderRecords,
  pickDefaultToken,
  readTokenOrder,
  skippedNotice,
  writeTokenOrder,
} from './lib/token-order'
import {
  accountUnusableReason,
  defaultSelection,
  forkOwners,
  planMultiTasks,
  runMultiTasks,
  summarize,
  toggleAllSelection,
  toggleSelection,
  type AccountState,
  type MultiAccount,
  type MultiKind,
  type MultiResult,
} from './lib/multi'
import { FORK_IGNORE_KEY, parseForkIgnore, serializeForkIgnore } from './lib/fork-ignore'
import { currentWatchForm, isWatch } from './lib/watch'
import { copyText } from './lib/clipboard'
import { slidePageIn } from './ui/slidePage'
import { useWatchDock } from './ui/useWatchDock'
import { useWatchSwipe } from './ui/useWatchSwipe'
import { AccountSheet } from './ui/AccountSheet'
import { AboutPage } from './ui/AboutPage'
import { PageHeader } from './ui/PageHeader'
import { AddTokenSheet } from './ui/AddTokenSheet'
import { AuditLog } from './ui/AuditLog'
import { BackupSheet } from './ui/BackupSheet'
import { clearDavConfig, loadDavConfig, saveDavConfig, type DavLoaded } from './lib/dav-config'
import { pickDavTransport } from './lib/dav-send'
import type { DavConfig } from './lib/webdav'
import { RevealSheet, type RevealMode } from './ui/RevealSheet'
import { SecretSheet } from './ui/SecretSheet'
import { AuthImageProvider } from './ui/AuthImage'
import { BackToTop } from './ui/BackToTop'
import { CodePage, FileEditor } from './ui/CodePage'
import { CommitPage, CommitsPage } from './ui/CommitsPage'
import { ComposeSheet, type ComposeMode, type ComposeSubmit } from './ui/ComposeSheet'
import { CreateRepoSheet } from './ui/CreateRepoSheet'
import { ForksSheet } from './ui/ForksSheet'
import { MultiAccountSheet } from './ui/MultiAccountSheet'
import { GuardSheet, type GuardMode } from './ui/GuardSheet'
import { Boundary } from './ui/Boundary'
import { DashboardPage } from './ui/DashboardPage'
import { GistPage } from './ui/GistPage'
import { WebOnlyPage } from './ui/WebOnlyPage'
import { GistsPage } from './ui/GistsPage'
import { HotPage } from './ui/HotPage'
import { IssuePage } from './ui/IssuePage'
import { LockedScreen } from './ui/LockedScreen'
import { LogSheet } from './ui/LogSheet'
import { MirrorSheet, type MirrorProbeState } from './ui/MirrorSheet'
import { PipelinesPage } from './ui/PipelinesPage'
import { NotificationsPage, targetRoute } from './ui/NotificationsPage'
import { ThreadSheet } from './ui/ThreadSheet'
import { ProfilePage } from './ui/ProfilePage'
import { PullPage } from './ui/PullsPage'
import { RefsPage } from './ui/RefsPage'
import { ComparePage } from './ui/ComparePage'
import { ReleasesSheet } from './ui/ReleasesSheet'
import { StargazersSheet } from './ui/StargazersSheet'
import { RepoAdminPage } from './ui/RepoAdminPage'
import { RepoPage } from './ui/RepoPage'
import { SearchPage } from './ui/SearchPage'
import { UserPage } from './ui/UserPage'
import { ReadmeSheet } from './ui/ReadmeSheet'
import { RepoDetailSheet } from './ui/RepoDetailSheet'
import { RepoList } from './ui/RepoList'
import { RepoPickerSheet } from './ui/RepoPickerSheet'
import { RunSheet } from './ui/RunSheet'
import { SettingsPage } from './ui/SettingsPage'
import { SortSheet } from './ui/SortSheet'
import { StarsPage } from './ui/StarsPage'
import { LocalStarsPage } from './ui/LocalStarsPage'
import { TokenVault } from './ui/TokenVault'
import { UnlockScreen } from './ui/UnlockScreen'
import { UpdateSheet, type UpdatePhase } from './ui/UpdateSheet'
import { DownloadSheet } from './ui/DownloadSheet'
import { ZipConfirmSheet } from './ui/ZipConfirmSheet'
import { DlHistorySheet } from './ui/DlHistorySheet'
import { NoticeSheet } from './ui/NoticeSheet'
import { FeedbackSheet } from './ui/FeedbackSheet'
import { ApkStoreSheet } from './ui/ApkStoreSheet'
import { BatchSheet } from './ui/BatchSheet'
import { BatchPickSheet } from './ui/BatchPickSheet'
import { WorkflowSheet } from './ui/WorkflowSheet'
import { useDescTranslation, type DescOptions } from './ui/useDescTranslation'
import { TabMetaball } from './ui/TabMetaball'
import { Icon } from './ui/icons'
import './styles/theme.css'

/** 底栏页签：只有仓库 / 星标 / 热门，用户可在设置里勾掉其中几个 */
type Tab = TabKey
/** 弹层类型与返回栈共用一套定义，避免两边漏改 */
type Sheet = SheetName

const MIRROR_KEY = 'ghx.mirror'
const MIRROR_AUTO_KEY = 'ghx.mirror.auto'
const MIRROR_SPEED_KEY = 'ghx.mirror.speed'
/** 站点表的「改地址 + 自定义站」，与当前选中的是哪台分开存 */
const MIRROR_STORE_KEY = 'ghx.mirror.store'
/**
 * 旧版加速站只接回一次。
 *
 * 不设这个标记的话，用户手动删掉继承来的站，下次启动又会被测速快照
 * 里的地址补回来 —— 删除操作必须算数。
 */
const MIRROR_RESTORED_KEY = 'ghx.mirror.restored'
/** 默认加速站只补一次：用户主动删掉后不再反复加回来 */
const MIRROR_DEFAULT_ACCEL_KEY = 'ghx.mirror.default.accels.v2'
const SORT_KEY = 'ghx.sort'
const AUTO_TRANSLATE_KEY = 'ghx.readme.auto'
const TRANSLATE_CHANNEL_KEY = 'ghx.readme.channel'
const TRANSLATE_TARGET_KEY = 'ghx.tr.target'
const TRANSLATE_SCOPE_KEY = 'ghx.tr.scope'
const AZURE_KEY = 'ghx.tr.azure'
const TABS_KEY = 'ghx.tabs'

/** 深链进来的仓库可能不在当前列表里（比如从搜索点进来），给它造一个最小对象 */
function makeRepo(owner: string, name: string): Repo {
  return {
    id: 0,
    name,
    full_name: `${owner}/${name}`,
    owner,
    private: false,
    visibility: 'public',
    archived: false,
    disabled: false,
    description: null,
    language: null,
    stargazers_count: 0,
    forks_count: 0,
    pushed_at: '',
    default_branch: 'main',
  }
}

export default function App() {
  const kvRef = useRef<KV | null>(null)
  const vaultRef = useRef<Vault | null>(null)
  /** 按账号缓存客户端实例：请求缓存跟着实例走，切回来第一屏立刻有数据 */
  const clientsRef = useRef<Record<string, GitHubClient>>({})
  /** 按账号缓存的界面现场 */
  const wsRef = useRef<WorkspaceTable>({})
  /** 当前账号 id 的即时值，给异步回调判断「有没有切走」用 */
  const activeIdRef = useRef<string | null>(null)
  /** 列表请求序号：切账号或连点刷新时丢弃过期响应，避免旧列表覆盖新账号 */
  const loadSeq = useRef(0)
  const toastTimer = useRef<number | null>(null)

  const [ready, setReady] = useState(false)
  /** 公告只在首次进入主界面时自动拉一次，之后靠设置页手动刷新 */
  const noticeBootRef = useRef(false)
  const [bootError, setBootError] = useState<string | null>(null)
  /** 启动是否需要口令：旧口令库或用户主动开启了启动验证 */
  const [needPass, setNeedPass] = useState(false)
  const [unlocked, setUnlocked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [authError, setAuthError] = useState<string | null>(null)
  const [secureMode, setSecureMode] = useState<'device' | 'passphrase'>('device')
  const [guarded, setGuarded] = useState(false)
  const [guardSheet, setGuardSheet] = useState<GuardMode | null>(null)
  const [guardBusy, setGuardBusy] = useState(false)
  const [guardError, setGuardError] = useState<string | null>(null)
  const [themePref, setThemePref] = useState<ThemePref>(() => readThemePref())
  /** 无令牌模式：不读本机令牌，所有请求走匿名接口；Star 只存本地收藏 */
  const [guestMode, setGuestMode] = useState<boolean>(() => readGuestMode())
  const [localStars, setLocalStars] = useState<LocalStar[]>(() => readLocalStars())
  const localStarSet = useMemo(() => localStarNames(localStars), [localStars])

  /**
   * 本地收藏的跨设备搬运（N11）。
   *
   * 没有后端，所以只有文件：导出成 JSON，用户自己放进网盘 / U 盘 / 自己的 Gist，
   * 到另一台设备再导入。文件里不含令牌与账号 —— 被别人看到也只是收藏列表本身。
   */
  async function exportLocalStars() {
    if (!localStars.length) {
      showToast('还没有本地收藏可导出')
      return
    }
    const r = await saveTextFile({
      fileName: 'ghx-stars.json',
      text: exportStarsJson(localStars),
      mime: 'application/json',
    })
    if (r.ok) showToast(`已导出 ${localStars.length} 条收藏`)
    else if (!r.cancelled) showToast(r.error ?? '导出失败')
  }

  async function importLocalStars() {
    const file = await pickTextFile('application/json')
    if (!file) return
    const parsed = parseStarsFile(file.text)
    if (!parsed.ok) {
      showToast(parsed.error)
      return
    }
    const merged = mergeStars(localStars, parsed.items)
    setLocalStars(merged.list)
    writeLocalStars(merged.list)
    showToast(`导入 ${merged.added} 条` + (merged.skipped ? `，跳过重复 ${merged.skipped} 条` : ''))
  }
  /** 界面字体：默认随包内置的 OPPO Sans，可切回系统字体 */
  const [fontPref, setFontPref] = useState<FontPref>(() => readFontPref())
  /** 外观选项：首屏已由 index.html 应用到 <html>，这里接管后续变更 */
  const [appearance, setAppearance] = useState<Appearance>(() => readAppearance())
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() => resolveTheme(readThemePref()))
  /** 沉浸式全屏：连状态栏一起藏掉，只留内容。只在原生端有意义，Web 上是个空开关。 */
  const [fullscreen, setFullscreen] = useState<boolean>(() => readFullscreen())

  const [records, setRecords] = useState<TokenRecord[]>([])
  /**
   * 令牌优先级：存的是 id 顺序，第一条可用者就是默认令牌。
   *
   * 之前启动固定激活 `list[0]`（导入顺序第一条），多账号用户每次冷启动
   * 都被踢回最早导入的那个。这份顺序落盘在 `ghx.acct.order`。
   */
  const [tokenOrder, setTokenOrder] = useState<string[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [client, setClient] = useState<GitHubClient | null>(null)
  /**
   * 游客客户端：没导入令牌时用它读公开数据（热门榜单、公开仓库页）。
   *
   * 空令牌的客户端不会发 Authorization 头，走 GitHub 的匿名配额；
   * 之前无令牌时热门页直接空白，是因为整个界面拿不到 client 就放弃了请求。
   * 单独建实例而不是复用 client，是为了缓存与配额互不污染。
   */
  const guestClient = useMemo(() => new GitHubClient({ token: '' }), [])
  /*
   * 「像 Android 那样的原生壳」：有 APK 更新、有系统下载目录。
   *
   * 鸿蒙是原生壳，但不是这一套 —— 它装的是 hap，没有「下载 APK 再覆盖安装」
   * 这条路。所以更新入口、下载目录、安装包管理这三处都按 Android 判，
   * 鸿蒙上不显示；否则点「检查更新」会去下一个装不上的包。
   */
  const apkNative = isNativeShell() && !isHarmony()
  /*
   * 应用在不在前台。
   *
   * 后台轮询是最安静的额度消耗：用户早就切走了，定时器还在替他花钱。
   * 原生端与网页端用同一个状态，判断统一收在 `lib/pollgate.ts`。
   * 默认 true —— 冷启动那一刻本来就是前台。
   */
  const [appActive, setAppActive] = useState(true)
  // 解锁过、但已经锁屏：页面还在 DOM 里，用户看不见，轮询同样要停
  const sessionLocked = !unlocked
  const [quota, setQuota] = useState<Record<string, { remaining: number; limit: number }>>({})
  const [checking, setChecking] = useState<string | null>(null)
  /** 正在切换的账号 id，切换期间面板上显示占位 */
  const [switching, setSwitching] = useState<string | null>(null)

  const [repos, setRepos] = useState<Repo[]>([])
  const [loadingRepos, setLoadingRepos] = useState(false)
  const [repoError, setRepoError] = useState<string | null>(null)
  /** 当前列表来自本地快照的时间戳；有值说明还在后台刷新 */
  const [snapshotAt, setSnapshotAt] = useState<number | null>(null)
  const [sort, setSort] = useState<RepoSort>(DEFAULT_SORT)
  /** 要翻哪些内容（自述 / 简介），落盘后冷启动沿用 */
  const [scope, setScope] = useState<TranslateScope>(DEFAULT_SCOPE)
  const [translateChannel, setTranslateChannel] = useState<TranslateChannel>(DEFAULT_CHANNEL)
  const [translateTarget, setTranslateTarget] = useState<TargetLang>(DEFAULT_TARGET)
  const [azureKey, setAzureKey] = useState('')
  const [translateStore, setTranslateStore] = useState<TranslationStore | null>(null)

  const [tab, setTab] = useState<Tab>('repos')
  /*
   * 底栏滑块的拖动。
   *
   * 三样东西分开存，是因为它们的更新频率差三个数量级：
   * - tabNavRef / tabDragRef：每帧读写，绝不能进 React 的渲染路径；
   * - tabDragOrigin：只在松手那一刻 setState 一次，作为吸附动画的起点；
   * - tabClickLock：一个时间戳，挡住 pointerup 之后浏览器补发的那次 click
   *   （不然「拖到隔壁再松手」会先切换一次、再被 click 切一次）。
   */
  const tabNavRef = useRef<HTMLElement | null>(null)
  const tabDragRef = useRef<{
    id: number
    startX: number
    startY: number
    base: number
    /** 第一格的 left：滑块的可行范围是 [min, min + (n-1)*tw]，不是 [0, …] ——
     *  少减这 4px 的 padding，拖到最后一格会差一格边 */
    min: number
    tw: number
    x: number
    moved: boolean
  } | null>(null)
  const tabClickLock = useRef(0)
  const [tabDragOrigin, setTabDragOrigin] = useState<number | null>(null)
  /**
   * 当前是不是手表形态。
   *
   * 样式只认 `<html data-form>`，但手势是 JS 逻辑，需要一个能触发重渲染的状态。
   * 原生 WatchBridge 可能在页面加载后才把 data-form 从猜的 watch-square 改成
   * watch-round，所以用 MutationObserver 跟着改。
   */
  const [watchOn, setWatchOn] = useState(() => currentWatchForm() !== 'phone')

  // 原生可能在 hydration 之后才写入精确形状，跟着 data-form 走
  useEffect(() => {
    const root = document.documentElement
    const sync = () => setWatchOn(currentWatchForm() !== 'phone')
    sync()
    const mo = new MutationObserver(sync)
    mo.observe(root, { attributes: true, attributeFilter: ['data-form'] })
    return () => mo.disconnect()
  }, [])
  /** 底栏要显示哪些入口，用户可在设置里勾 */
  const [tabs, setTabs] = useState<TabKey[]>(DEFAULT_TABS)
  /** 路由栈。空数组代表主界面，其余每一层都是一个可返回的页面 */
  const [routeStack, setRouteStack] = useState<Route[]>([])
  const route = routeStack[routeStack.length - 1] ?? null
  const [query, setQuery] = useState('')
  const [visibility, setVisibility] = useState<RepoFilterVisibility>('all')
  const [selectMode, setSelectMode] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  /** 本地置顶的仓库，按账号分开存 */
  const [pins, setPins] = useState<string[]>([])
  /**
   * 仓库列表上的「有 APK / 有 EXE」标记，按 full_name 索引。
   *
   * 列表接口不带发行版资产，只能一个仓库查一次 `/releases`。所以这份数据
   * 是异步补上来的：列表先渲染，查到一条更新一条，缺项就当作「还没查到」。
   */
  const [pkgBadges, setPkgBadges] = useState<Record<string, PkgKind[]>>({})
  /** 已经入过队的仓库，避免列表重渲染时重复请求（刷新页面/重进 App 才会重置） */
  const probedRef = useRef<Set<string>>(new Set())

  const [sheet, setSheet] = useState<Sheet>('none')
  /**
   * 云盘配置只在备份面板打开时读一次：密码要用保险库解开，属于「用到才解锁」，
   * 不该在冷启动时白白解密一遍。
   */
  const [davLoaded, setDavLoaded] = useState<DavLoaded | null>(null)
  const davTransport = useMemo(() => pickDavTransport(), [])
  const [addBusy, setAddBusy] = useState(false)
  const [addError, setAddError] = useState<string | null>(null)

  // ── 主 / 副密钥与备份 ─────────────────────────────────────────────
  /** 正在看密钥的账号；null 表示面板没开 */
  const [secretId, setSecretId] = useState<string | null>(null)
  /** 本机有没有设主密钥查看密码 */
  const [revealSet, setRevealSet] = useState(false)
  const [revealMode, setRevealMode] = useState<RevealMode>('set')
  const [revealBusy, setRevealBusy] = useState(false)
  const [revealError, setRevealError] = useState<string | null>(null)

  /**
   * 详情弹层的栈。
   *
   * 详情能叠两层：商店 → 详情 A → 复刻 → 详情 B。用单值存的话，B 会把 A 的
   * 「从哪来」覆盖掉，两层的返回目标互相指 —— 从 B 退回复刻、再退到 A 时，
   * A 会以为自己还是从复刻进来的，于是又跳回复刻，来回鬼打墙。
   */
  const [detailStack, setDetailStack] = useState<Array<{ repo: Repo; back: SheetName }>>([])
  const detailTop = detailStack.length > 0 ? detailStack[detailStack.length - 1] : null
  const detailRepo = detailTop?.repo ?? null
  const detailReturn: SheetName = detailTop?.back ?? 'none'
  const [createBusy, setCreateBusy] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)
  const [pipelineRepo, setPipelineRepo] = useState<Repo | null>(null)
  const [pipelineReload, setPipelineReload] = useState(0)
  /** 未读通知数，给底栏/个人页角标用 */
  const [unread, setUnread] = useState(0)
  /** 关注仓库的新版本提醒（按仓库 tag 指纹去重，存本机 KV） */
  const [releaseAlerts, setReleaseAlerts] = useState<Array<{ repo: string; tag: string; url?: string }>>([])
  const releaseAlertsReady = useRef(false)
  /** 离线仓库副本（按 fullname@branch 存本地 KV） */
  const [offlineRepos, setOfflineRepos] = useState<Record<string, OfflineRepo>>({})
  /** 正在直读的通知线程；null 表示没开面板 */
  const [thread, setThread] = useState<NotificationThread | null>(null)
  /** 通知页重拉信号：面板里标记完成后加一 */
  const [notifTick, setNotifTick] = useState(0)
  /** 新建 Issue / PR 的表单状态；null 表示没在填 */
  const [compose, setCompose] = useState<{
    mode: ComposeMode
    owner: string
    repo: string
    branches: string[]
    base: string
    templates: IssueTemplate[]
    templatesLoading: boolean
    prTemplate: { path: string; body: string } | null
  } | null>(null)
  const [composeBusy, setComposeBusy] = useState(false)
  const [composeError, setComposeError] = useState<string | null>(null)
  /** 正在看日志的运行 */
  const [logsRun, setLogsRun] = useState<{
    owner: string
    repo: string
    id: number
    title: string
  } | null>(null)
  /** 写完数据后加一，强制列表重新拉（新建 issue 后回列表要能看到） */
  const [pageTick, setPageTick] = useState(0)
  const [activeWorkflow, setActiveWorkflow] = useState<{
    repo: Repo
    workflow: Workflow
  } | null>(null)
  const [activeRun, setActiveRun] = useState<{
    repo: Repo
    run: WorkflowRun
  } | null>(null)
  const [mirror, setMirror] = useState(DEFAULT_MIRROR)
  /** 站点表：内置站点的改地址 + 用户自定义站点。改一处，全局（图片/安装包/发行版页）跟着变 */
  const [mirrorStore, setMirrorStore] = useState<MirrorStore>(EMPTY_STORE)
  /** 是否让测速结果自动挑站；关掉就是用户自己指定 */
  const [mirrorAuto, setMirrorAuto] = useState(true)
  const [probe, setProbe] = useState<MirrorProbeState>({
    running: false,
    done: 0,
    total: 0,
    results: [],
    error: null,
    at: null,
    light: false,
  })
  /** 从加速站面板返回时要回到哪一层（从更新弹层进来就回更新弹层） */
  const [mirrorReturn, setMirrorReturn] = useState<SheetName>('none')
  /** 自述/发行版/复刻面板的返回目标：仓库详情弹层 or 直接回仓库主页 */
  const [subReturn, setSubReturn] = useState<SheetName>('detail')
  /** 从「发行版」页签点进来时，面板直接展开这个 tag；其余入口为 null */
  const [releaseFocus, setReleaseFocus] = useState<string | null>(null)

  // ── 统一下载：更新包 / 发行版附件 / 源码 ZIP 共用一个面板 ─────────────
  /** 应用内下载还是交给浏览器。默认交给浏览器：环境不支持时不会卡住 */
  const [downloadMode, setDownloadMode] = useState<DownloadMode>('outer')
  /** 应用内下载切几路并行。默认「自动」：原生按文件大小算，封顶 32 路 */
  const [dlParts, setDlParts] = useState<DlParts>('auto')
  /**
   * 下完之后另存到哪儿。默认「应用内」—— 与旧版行为一致，不多占空间。
   * 想拿安装包给别的应用打开，改成「系统下载」即落到 /sdcard/Download/ghx。
   */
  const [dlSaveDir, setDlSaveDir] = useState<DlSaveDir>('inner')
  /**
   * 装完是否留着私有目录里的安装包。默认不留 —— 那个目录文件管理器进不去，
   * 留着只会让「装完的包」越攒越多，用户还看不见。
   */
  const [dlKeepApk, setDlKeepApk] = useState(false)
  /**
   * 公告。
   *
   * 两个变量分工：`notices` 是这次拉到的全部（含已点掉的），`noticeAck` 是点过
   * 「知道了」的 id。要显示哪几条每次渲染时算 ——
   * 这样点掉一条不必重新拉网络，翻页也不必维护第二份列表。
   *
   * 弹层本身占用 `sheet === 'notice'`，不另起一个布尔值：那样返回键要多一条分支，
   * 两个状态也迟早不同步。
   *
   * 启动时拉一次（10 分钟内不重复拉），失败就当没有公告，不弹任何错误。
   */
  const [notices, setNotices] = useState<Notice[]>([])
  const [noticeAck, setNoticeAck] = useState<string[]>([])
  /**
   * 通知栏进度能不能看见。null=还没查过。
   * 只在原生壳里有意义：Android 13+ 没给通知权限时，下载照跑但消息栏一片空白，
   * 设置页要能说清楚「为什么看不见」，并给一条去开启的路。
   */
  const [notifyVisible, setNotifyVisible] = useState<boolean | null>(null)
  const refreshNotify = useCallback(async () => {
    const st = await readNotifyState()
    setNotifyVisible(st.visible)
  }, [])

  useEffect(() => {
    void refreshNotify()
  }, [refreshNotify])

  const [downloadTarget, setDownloadTarget] = useState<DownloadTarget | null>(null)
  /** 源码 ZIP 的待确认目标：确认后才交给下载面板 */
  const [zipTarget, setZipTarget] = useState<DownloadTarget | null>(null)
  /** 关掉确认层后回到哪一层：仓库主页还是仓库详情 */
  const [zipReturn, setZipReturn] = useState<SheetName>('none')
  /** 本次会话里点过星标的仓库：列表上的 ☆ 立刻变 ★，不用等重新拉列表 */
  const [starredSet, setStarredSet] = useState<Set<string>>(new Set())
  /** 关掉下载面板后回到哪一层：更新弹层 / 发行版面板 / 仓库详情 */
  const [downloadReturn, setDownloadReturn] = useState<SheetName>('none')
  /**
   * 复刻面板自己的仓库。
   *
   * 复刻面板的数据源不能跟着 detailRepo 跑：从复刻里点进某个复刻，detailRepo 会
   * 被换成「复刻后的仓库」，退回面板时就变成在列它的复刻 —— 看起来像跳错仓库。
   */
  const [forksRepo, setForksRepo] = useState<Repo | null>(null)
  /** 本机下载记录（面板打开时重读，写入发生在下载面板里） */
  const [dlHistory, setDlHistory] = useState<DlRecord[]>(() => readHistory())
  /** 记录里的文件是否还在：用户清过 App 存储后，路径会指空 */
  const [dlExists, setDlExists] = useState<Record<string, boolean>>({})

  // ── 剪贴板直达：切回前台读一眼剪贴板，是仓库地址就跳过去 ──────────────
  /** 默认开。关掉后冷启动和切回都不再读剪贴板 */
  const [clipOpen, setClipOpen] = useState(true)
  // 测速相关的回调里要读到最新值，用 ref 兜住闭包，避免测速跑到一半还在用旧状态
  const probeRef = useRef<MirrorProbeState>(probe)
  probeRef.current = probe
  const mirrorAutoRef = useRef(mirrorAuto)
  mirrorAutoRef.current = mirrorAuto
  /**
   * 后台下载横幅。
   *
   * 面板关掉后（点「后台下载」或从通知栏回来）还得有个地方能看见进度，
   * 否则用户以为下载停了。原生侧只有一条下载，这里只是它的镜子。
   */
  const [bgDl, setBgDl] = useState<{
    running: boolean
    name: string
    sub: string
  } | null>(null)

  useEffect(() => {
    if (!nativeDownloadAvailable()) return
    let stop = false
    let timer = 0
    const tick = async () => {
      const s = await downloadStatus()
      if (stop) return
      // 拼文案的规则抽在 download.ts 里（有单测）；这里只负责喂原生状态
      setBgDl(bgDownloadView(s))
      // 在跑的时候勤一点；停着的时候只是看有没有断点，6 秒足够
      timer = window.setTimeout(() => void tick(), s.running ? 1200 : 6000)
    }
    void tick()
    return () => {
      stop = true
      window.clearTimeout(timer)
    }
  }, [])

  /** 账号偏好：切回某个账号时要不要接着上次的位置（v1.1.1 起可关） */
  const [acctPref, setAcctPref] = useState<AccountPref>(DEFAULT_ACCOUNT_PREF)
  const acctPrefRef = useRef<AccountPref>(DEFAULT_ACCOUNT_PREF)
  acctPrefRef.current = acctPref
  /** 更新通道：正式版 / 测试版 / 关掉（v1.1.0 起由布尔开关升级为三档） */
  const [updateMode, setUpdateMode] = useState<UpdateMode>(readUpdateMode)
  /*
   * 关了更新提示就别停在 'checking'：后台测速在等这个状态结束，
   * 一直 checking 会让它永远不跑（而测速跟提示是两回事）。
   */
  const [updatePhase, setUpdatePhase] = useState<UpdatePhase>(() =>
    updateModeEnabled(readUpdateMode()) ? 'checking' : 'latest',
  )
  const [updateResult, setUpdateResult] = useState<UpdateCheckResult | null>(null)
  const [updateError, setUpdateError] = useState<string | null>(null)
  const [updateCheckedAt, setUpdateCheckedAt] = useState<number | null>(null)
  const updateResultRef = useRef<UpdateCheckResult | null>(null)
  updateResultRef.current = updateResult
  const silentChecked = useRef(false)
  /** 上次落盘的测速原文，用来判断快照是否还新鲜 */
  const speedCacheRef = useRef<string | null>(null)
  const speedTried = useRef(false)

  const [plan, setPlan] = useState<BatchPlanItem[]>([])
  /** 批量面板标题（「修改可见度」/「归档」/「加话题」…），由动作决定 */
  const [batchTitle, setBatchTitle] = useState('批量操作')
  const [phase, setPhase] = useState<'confirm' | 'running' | 'done'>('confirm')
  const [results, setResults] = useState<BatchResult[]>([])
  const [done, setDone] = useState(0)
  const [current, setCurrent] = useState<string | null>(null)

  const [audit, setAudit] = useState<AuditEntry[]>([])
  const [baseUrl, setBaseUrl] = useState('https://api.github.com')
  const [toast, setToast] = useState<string | null>(null)

  const showToast = useCallback((msg: string) => {
    setToast(msg)
    if (toastTimer.current) window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(null), 2600)
  }, [])

  /**
   * 去 GitHub 网页建令牌。
   *
   * GitHub 没有创建 PAT 的接口，只能代开网页：经典 PAT 预填 scopes，
   * 少勾错一项就少一个「为什么 403」。没系统浏览器时 openExternal 会
   * 退到内置 WebView —— 手表上这是唯一能走的路。
   */
  const openTokenCreate = useCallback(
    (kind: 'classic' | 'fine') => {
      const url = kind === 'fine' ? FINE_TOKEN_URL : classicTokenUrl()
      /*
       * 手表上没有系统浏览器，openExternal 会退到内置 WebView。
       * GitHub 的令牌页要登录，2FA 与密码输入在 227px 的 WebView 里基本没法完成，
       * 落到那一页等于把人困住 —— 直接复制链接，让他去手机上开。
       */
      if (isWatch()) {
        void copyText(url).then((ok) =>
          showToast(ok ? '创建地址已复制，去手机浏览器打开' : '复制失败，请在手机端创建令牌'),
        )
        return
      }
      void openExternal(url).catch((err) => showToast((err as Error).message || '没有可用的浏览器'))
    },
    [showToast],
  )

  // ── 公告 ────────────────────────────────────────────────────────
  /**
   * ack 的实时镜像。
   *
   * 启动 effect 刻意不把 noticeAck 放进依赖（否则点一下「知道了」就重拉网络），
   * 于是它闭包里的 ack 永远是首次渲染那份。需要一个不受依赖影响的读数口。
   * 在 ackNotice 里同步维护，比另起一个 useEffect(() => ref = v) 少一次渲染。
   */
  const noticeAckRef = useRef<string[]>([])
  /** 同时写 ref 与 state：见上面 noticeAckRef 的说明 */
  const setNoticeAckBoth = useCallback((next: string[]) => {
    noticeAckRef.current = next
    setNoticeAck(next)
  }, [])

  /** 按当前版本 + ack 算「现在该显示哪几条」。
   *
   *
   * 用 useMemo 而不是在拉取后算一次存起来：点「知道了」会改 noticeAck，
   * 列表必须跟着缩 —— 存一份就得手动同步两处状态。
   */
  const noticeList = useMemo(
    () => activeNotices(notices, { version: APP_VERSION, acked: noticeAck }),
    [notices, noticeAck],
  )

  /**
   * 拉公告。`silent` 为真时不弹任何提示 —— 启动路径用这个，
   * 用户没主动要，失败不该多一个 toast。设置页手动点的那次才说话。
   */
  const loadNotices = useCallback(
    async (opts: { silent?: boolean; force?: boolean } = {}) => {
      const kv = kvRef.current
      const lastRaw = kv ? await kv.get(NOTICE_FETCH_KEY) : null
      const lastAt = lastRaw ? Number(lastRaw) : null
      if (!opts.force && !shouldFetch(lastAt, Date.now())) return
      const { list, error } = await fetchNotices()
      if (error) {
        if (!opts.silent) showToast(`公告没拉到：${error}`)
        return
      }
      setNotices(list)
      // 只记「拉成功」的时间：失败如果也记时间，断网时会白白冷却 10 分钟
      if (kvRef.current) void kvRef.current.set(NOTICE_FETCH_KEY, String(Date.now()))
      // 这里读 ref 而不是闭包里的 noticeAck：本回调不该因为 ack 变化而重建
      if (!opts.silent) {
        const show = activeNotices(list, {
          version: APP_VERSION,
          acked: noticeAckRef.current,
        })
        showToast(show.length ? `有 ${show.length} 条公告` : '暂时没有新公告')
      }
    },
    [showToast],
  )

  /** 点过「知道了」：写盘并关掉这一条。critical 只关不记，下次启动还会出现 */
  const ackNotice = useCallback(
    (n: Notice) => {
      if (!shouldAck(n)) return
      const prev = noticeAckRef.current
      if (prev.includes(n.id)) return
      const next = [...prev, n.id]
      setNoticeAckBoth(next)
      if (kvRef.current) void kvRef.current.set(NOTICE_ACK_KEY, serializeAck(next))
    },
    [setNoticeAckBoth],
  )

  /** 打开公告弹层（设置页入口）。本地还没拉过就先拉一次 */
  const openNotices = useCallback(async () => {
    if (!notices.length) await loadNotices({ force: true })
    setSheet('notice')
  }, [notices.length, loadNotices])

  // ── 多账号批量动作：同时 star / 同时复刻 ─────────────────────────
  const [multiKind, setMultiKind] = useState<MultiKind | null>(null)
  const [multiStates, setMultiStates] = useState<Record<string, AccountState>>({})
  const [multiSel, setMultiSel] = useState<Set<string>>(new Set())
  const [multiLoading, setMultiLoading] = useState(false)
  const [multiRunning, setMultiRunning] = useState(false)
  const [multiResults, setMultiResults] = useState<MultiResult[] | null>(null)
  /** openMulti 的请求序号：关掉再打开时，旧的一次状态查询不得覆盖新的 */
  const multiLoadSeq = useRef(0)
  /** 面板关掉之后要回到哪一层：详情页或复刻页 */
  const [multiReturn, setMultiReturn] = useState<SheetName>('detail')
  /** 批量改完之后让详情页重新查一次 star 状态 */
  const [starTick, setStarTick] = useState(0)
  const [forkTick, setForkTick] = useState(0)
  /** 首页复刻主分支提醒：按账号存放 full_name → 与上游的 compare 结果 */
  const [forkCompareState, setForkCompareState] = useState<{
    accountId: string | null
    map: Record<string, CompareResult>
  }>({ accountId: null, map: {} })
  /** 被无视上游更新提醒的复刻（小写 full_name），存本地 KV，跨会话保留 */
  const [forkIgnored, setForkIgnored] = useState<Set<string>>(new Set())
  /** 本轮检查因数量上限略过的复刻数 */
  const [forkCheckSkipped, setForkCheckSkipped] = useState(0)
  const forkCheckSeq = useRef(0)

  /* ---------------- 返回键 ---------------- */

  const exitAtRef = useRef(0)
  const backStateRef = useRef<BackState>({
    screen: 'app',
    guardSheetOpen: false,
    routeDepth: 0,
    sheet: 'none',
    hasWorkflow: false,
    selectMode: false,
    tab: 'repos',
    homeTab: 'repos',
    mirrorReturn: 'none',
  })

  // 每次渲染同步一份界面状态：监听器只注册一次，不必随状态反复解绑
  backStateRef.current = {
    screen: unlocked ? 'app' : needPass ? 'unlock' : 'locked',
    guardSheetOpen: guardSheet !== null,
    routeDepth: routeStack.length,
    sheet,
    hasWorkflow: activeWorkflow !== null,
    selectMode,
    tab,
    homeTab: tabs[0] ?? 'repos',
    mirrorReturn,
    subReturn,
    multiReturn,
    downloadReturn,
    detailReturn,
    zipReturn,
    sheetLocked: sheet === 'visibility' && phase === 'running',
  }

  /**
   * 从详情弹层跳到整页时，记下「下面那一层弹层」是什么。
   *
   * 场景：APK 商店 → 点某个应用（详情弹层）→「仓库主页」。这时弹层被路由顶掉，
   * 商店那一摞也没了 —— 按返回直接掉回热门页，等于连退三层。
   * 只有「详情是从商店 / 复刻面板钻进来的」才记：从仓库列表进的详情，
   * 退回来就该是列表（那是页面，不是弹层）。
   */
  const sheetReturnRef = useRef<{ depth: number; sheet: SheetName } | null>(null)

  /**
   * 压一层页面；同一个页面连点两次只留一条。
   *
   * 压之前先把当前这层停在哪儿记到它自己身上（`withScroll`）。不记的话，
   * 「文档页点右上角看源码 → 返回」会回到顶上一屏 —— 那一层是 doc 路由，
   * 它的位置本来就该跟着这条路由走，而路由对象是压栈时就定下来的。
   */
  const pushTo = useCallback((next: Route) => {
    // 新的一次跳转：之前记的「回到那层弹层」作废
    sheetReturnRef.current = null
    // issues / pulls 不是独立页面，是仓库主页的页签（见 withListTab）
    const target = withListTab(next)
    const at = readScroll()
    setRouteStack((prev) => {
      const stack = prev.length > 0 ? [...prev.slice(0, -1), withScroll(prev[prev.length - 1], at)] : prev
      return pushRoute(stack, target)
    })
  }, [])

  /** 退一层；已经在主界面就什么都不做 */
  const popTo = useCallback(() => {
    const depth = backStateRef.current.routeDepth
    if (depth === 0) return
    const back = sheetReturnRef.current
    const leaving = routeRef.current
    setRouteStack((prev) => popRoute(prev))
    // 退回到「压这一层之前」的位置时，把被顶掉的弹层放回去
    if (back && depth - 1 <= back.depth) {
      sheetReturnRef.current = null
      const rest = backStateRef.current.routeDepth - 1
      // 从详情弹层飘上来的页面：弹层背后得有仓库整页，否则退回来是一张
      // 浮在仓库列表上的详情面板 —— 关掉它才发现自己早就离开仓库了
      //
      // 商店是例外：它是热门页上的浮层（`apkstore`），底下本来就该是页签，不是仓库整页。
      // 早先不区分来源，从这里退回来会先看到商店、关掉商店却掉在仓库整页上，
      // 还要再按一次返回才回热门 —— 一次返回被拆成了两次。
      // 复刻 / 发行版那些面板不同：它们是从仓库页推开的，底下必须有那页仓库托着。
      if (
        leaving &&
        fromDetail(leaving) &&
        rest === 0 &&
        back.sheet !== 'apkstore' &&
        'owner' in leaving &&
        'repo' in leaving
      ) {
        setRouteStack((prev) => [
          ...prev,
          {
            kind: 'repo',
            owner: leaving.owner,
            repo: leaving.repo,
            tab: 'code',
          },
        ])
      }
      setSheet(back.sheet)
    }
  }, [])

  /** 只换栈顶：仓库页签切换、切分支用，不增加返回层级 */
  const replaceTopTo = useCallback((next: Route) => {
    // 同 pushTo：列表页 kind 要换成仓库页签，否则替换上来的是空白
    const target = withListTab(next)
    setRouteStack((prev) => replaceTop(prev, target))
  }, [])

  /* ---------------- 阅读位置与「就地换文档」 ---------------- */

  /**
   * 页面滚动位置的记录表。
   *
   * 只记栈顶那一层：用户从仓库列表点进一个 md、滚到一半、再点返回，
   * 列表页不该从头再来一遍。key 是 routeKey（同一页的不同实例算同一处），
   * 值在页面滚动时写入，离开时已是最新，回退时直接读。
   *
   * 只做内存，不落盘：重启后回到某页顶上是正常的，记住像素反而显得诡异。
   */
  const pageScrollRef = useRef(new Map<string, number>())
  /**
   * 从仓库详情弹层（「更多操作」）点出来的页面。
   *
   * 这类页面退回去时，光把弹层放回来不够 —— 弹层背后还得是那个仓库的整页。
   * 弹层自己不能让路由栈多一层（它是 sheet），所以「底下那页仓库」得由这里补：
   * 退回来的那一刻如果栈已经空到主界面，先补一条 repo 路由，再把详情弹起来。
   */
  const fromDetailRef = useRef(new WeakSet<Route>())

  /** 这条页面是不是从详情弹层飘出来的 */
  const fromDetail = (r: Route | null): boolean => !!r && fromDetailRef.current.has(r)
  const routeRef = useRef<Route | null>(null)
  routeRef.current = route

  /**
   * 当前这一屏停在哪儿。
   *
   * 两种页面各滚各的：仓库列表 / 仓库页 / 文档页外面那层 `.page` 在滚，
   * 阅读器自己那块 `.readerdoc-body` 只在弹层里滚（整页时它不滚，由 `.page`
   * 接管）。以前这里和「恢复滚动」都只认 `.page`，文档页因此拿到 0 ——
   * 表现为「从自述里点进另一份 md 再退回来，永远回到顶上」。
   *
   * 两个都看，取滚得动的那个：谁有位移就用谁。
   */
  const readScroll = (): number => {
    const page = document.querySelector('.page') as HTMLElement | null
    if (page && page.scrollTop > 0) return page.scrollTop
    const doc = document.querySelector('.readerdoc-body') as HTMLElement | null
    return doc ? doc.scrollTop : 0
  }

  /**
   * 当前这一屏停在哪儿（只看不记）。
   *
   * 和上面那个 effect 的区别是：这里读到的值会被「立刻」用掉。effect 里的
   * `readScroll()` 是在清理阶段跑的，有时已经晚了一步（浏览器把旧内容的
   * 高度撤掉、`scrollTop` 被夹成 0，或者新一页已经滚起来了），记下来的
   * 不是用户真正看到的那一帧。
   */
  const pageScrollNow = (): number => readScroll()

  /**
   * 原生小组件入口：MainActivity 把 `#ghx-entry=notifications` 写进 hash。
   * 页面加载完成与 hashchange 两条路都要消费，消费完立刻清掉 hash，
   * 避免刷新时重复跳转。
   */
  useEffect(() => {
    if (!unlocked) return
    const consume = () => {
      const raw = (globalThis.location?.hash ?? '').replace(/^#/, '')
      if (!raw.startsWith('ghx-entry=')) return
      const entry = decodeURIComponent(raw.slice('ghx-entry='.length))
      try {
        globalThis.history?.replaceState?.(
          null,
          '',
          globalThis.location.pathname + globalThis.location.search,
        )
      } catch {
        /* 忽略 */
      }
      if (entry === 'notifications') pushTo({ kind: 'notifications' })
    }
    consume()
    globalThis.addEventListener?.('hashchange', consume)
    return () => globalThis.removeEventListener?.('hashchange', consume)
  }, [unlocked, pushTo])

  /** 栈顶换了：上一页滚到哪了记下来，新一页要从头上读 */
  useEffect(() => {
    return () => {
      const cur = routeRef.current
      const at = readScroll()
      if (cur && at > 0) pageScrollRef.current.set(routeKey(cur), at)
    }
  }, [route])

  /**
   * 换页后把位置接上。
   *
   * 用 rAF 等一帧：页面刚挂上时内容还是空的，这时 scrollTop 设不进去。
   * 列表内容是异步来的，所以再补一次 180ms —— 拿不到内容就保持 0，
   * 宁可让人看到顶部，也不要卡在半空。
   */
  useEffect(() => {
    if (!route) return
    const key = routeKey(route)
    const want = route.kind === 'doc' ? (route.scroll ?? 0) : (pageScrollRef.current.get(key) ?? 0)
    let raf = 0
    let timer: ReturnType<typeof setTimeout> | null = null
    const put = () => {
      const el = document.querySelector('.page') as HTMLElement | null
      if (!el) return
      if (el.scrollTop !== want) el.scrollTop = want
    }
    raf = requestAnimationFrame(put)
    timer = setTimeout(put, 180)
    return () => {
      cancelAnimationFrame(raf)
      if (timer) clearTimeout(timer)
    }
    // 只在栈顶变化时跑：route 是栈顶的新对象，切换即触发
  }, [route])

  /** 一条文档路由（就地换读用；见 routes.ts 的 doc） */
  type Doc = Extract<Route, { kind: 'doc' }>

  /** 栈顶是代码页 / 文档页时，它的路径（相对路径要按它解析） */
  const topDoc = (r: Route | null): DocRef | null =>
    r && (r.kind === 'code' || r.kind === 'doc')
      ? { owner: r.owner, repo: r.repo, ref: r.ref ?? '', path: r.path }
      : null

  /**
   * 打开文档里的一条链接。
   *
   * 分三种情况，和浏览器的直觉一致：
   *
   * 1. **同仓库的另一个文件** —— 就地换内容，不压新层级。返回一次就回到
   *    你打开文档的地方，而不是「点了几次 md 就要退几次」。以前走到这里
   *    是压一层 code 路由，CodePage 把它当源码逐行显示，于是「md 只能
   *    显示成代码」；返回时读的是另一份新拉取的文件，于是「回到顶上」。
   * 2. **同仓库但读不了的**（图片、代码、目录）—— 压一层 code / 照常跳，
   *    这一层自带返回位置。
   * 3. **别的仓库 / 外站** —— 走原来的整页跳转。
   *
   * 判定放在这里而不是 span 上：span 只知道地址，不知道「现在看的是哪份、
   * 是不是同一个仓库的同一棵树」。
   */
  const openDocLink = useCallback((r: Route, href: string, mirrorNow: string, probe?: boolean) => {
    const from = topDoc(r)
    if (!from) return false
    const ctx = {
      owner: from.owner,
      repo: from.repo,
      branch: from.ref,
      // 相对路径按「这一份文档所在目录」解析，不是仓库根
      basePath: from.path || 'README.md',
      mirror: mirrorNow,
    }
    const hit = sameRepoDoc(href, ctx)
    if (!hit) return false
    if (!canReadInPlace(r, hit.owner, hit.repo, hit.path)) return false
    // 渲染期只问「管不管」：真正动栈必须等点击，否则文档一铺出来就自己点走了
    if (probe) return true

    // 离开前这一页停在哪：换回来的时候接着看。
    // 读 `readScroll()` 而不是只读 `.page`：读器有时自己滚（整页 doc 路由），
    // 有时跟着外层 `.page` 滚（嵌在代码页里），两种都得认。
    const scroll = pageScrollNow()

    /**
     * 这一跳如果是从弹层里点出来的，得记住那层弹层。
     *
     * 场景：仓库页 →「自述」弹层 → 点正文里的 `docs/guide.md`。文档整页把弹层
     * 顶掉了，退回来时如果只弹路由，人就落在仓库页上 —— 自述面板没了，
     * 想接着看刚才那份还得重新点开。`popTo` 已经会按 `sheetReturnRef` 把弹层
     * 放回来，这里只负责在跳走之前把它记上。
     */
    const fromSheet = backStateRef.current.sheet
    if (fromSheet !== 'none' && restsOnReturn(fromSheet)) {
      sheetReturnRef.current = {
        depth: backStateRef.current.routeDepth,
        sheet: fromSheet,
      }
      // 弹层得让开：它盖在整页上面，压了路由也不过是「弹层还在、底下换了页」
      setSheet('none')
    }

    const makeDoc = (d: DocRef, anchor = ''): Doc => ({
      kind: 'doc',
      owner: d.owner,
      repo: d.repo,
      path: d.path,
      ...(d.ref ? { ref: d.ref } : {}),
      ...(anchor ? { anchor } : {}),
    })

    setRouteStack((prev) => {
      if (prev.length === 0) {
        return [
          makeDoc(from),
          makeDoc(
            {
              owner: hit.owner,
              repo: hit.repo,
              ref: from.ref,
              path: hit.path,
            },
            hit.hash,
          ),
        ]
      }
      const top = prev[prev.length - 1]
      /**
       * 栈顶这一层「正在看这份文档」，不管是 `code` 还是 `doc`：
       * 从文件列表点开 md 时栈顶是 code 路由（CodePage 里渲染文档），
       * 从自述里再点开一个是 doc 路由。两种都得记下位置，否则返回时
       * 接不到原处 —— 以前只认 `doc`，code 那条路一律记 0。
       */
      const here =
        top.kind === 'doc' || top.kind === 'code'
          ? {
              ...makeDoc(from, top.kind === 'doc' ? (top.anchor ?? '') : ''),
              scroll,
            }
          : makeDoc(from)
      return [
        ...prev.slice(0, -1),
        here,
        makeDoc({ owner: hit.owner, repo: hit.repo, ref: from.ref, path: hit.path }, hit.hash),
      ]
    })
    return true
  }, [])

  /* ---------------- 剪贴板直达 ---------------- */

  // 监听回调注册一次就不再重注册，所以最新状态经 ref 读取，而不是进依赖数组
  const clipOpenRef = useRef(clipOpen)
  clipOpenRef.current = clipOpen
  const clipStateRef = useRef<{
    sheet: SheetName
    route: Route | null
    ready: boolean
  }>({
    sheet: 'none',
    route: null,
    ready: false,
  })
  clipStateRef.current = { sheet, route, ready: client !== null }
  const clipSeenRef = useRef('')

  /**
   * 读一眼剪贴板，能认成 GitHub 地址就跳过去。
   *
   * 静默失败：这是锦上添花的入口，读不到（Web 端没有用户手势、系统权限被拒）
   * 就什么都不做，绝不弹错。以下几种情况主动放弃：
   * - 还没解锁（`client` 为空），跳了也没数据；
   * - 有弹层开着，跳转会把弹层顶掉；
   * - 正在编辑文件或 Gist，跳转会冲掉没保存的输入。
   */
  const probeClipboard = useCallback(async () => {
    // 只有手机壳能安静地读剪贴板；Web 读它要用户手势与安全上下文，会弹权限框
    if (!can('clipboardRead')) return
    if (!clipOpenRef.current) return
    const st = clipStateRef.current
    if (!st.ready || st.sheet !== 'none' || clipBlockedByRoute(st.route ?? undefined)) return

    let text = ''
    try {
      text = await readClipboardText()
    } catch {
      return
    }
    if (!text) return
    // 令牌、密钥：连指纹都不写。剪贴板里有什么不该在磁盘上留痕
    if (looksSecret(text)) return

    const next = parseClipRoute(text)
    if (!next) return

    const fp = clipFingerprint(text)
    if (fp === clipSeenRef.current) return
    clipSeenRef.current = fp
    void kvRef.current?.set(CLIP_SEEN_KEY, fp)

    const label = clipRouteLabel(next)
    // 已经停在同一页：记下指纹就够了，不再压一条相同路由、也不再提示
    if (st.route && routeKey(st.route) === routeKey(next)) return

    pushTo(next)
    if (label) showToast(`从剪贴板打开 ${label}`)
  }, [pushTo, showToast])

  // 冷启动：客户端一就绪就探一次。不用固定延时 —— 解密保险库要多久取决于设备，
  // 猜一个毫秒数要么早了（client 还没好，探测被跳过）要么晚了（白等一秒多）。
  useEffect(() => {
    if (!client) return
    void probeClipboard()
  }, [client, probeClipboard])

  /*
   * 网页端没有 `appStateChange`，切标签页 / 最小化窗口只会触发 `visibilitychange`。
   * 不接这一条的话，浏览器里后台标签页会一直按定时器刷，额度照样被扣。
   * 原生端两条都接也不会冲突：状态本身就是同一个 `appActive`。
   */
  useEffect(() => {
    const doc = globalThis.document
    if (!doc?.addEventListener) return
    const onVis = () => setAppActive(doc.visibilityState !== 'hidden')
    onVis()
    doc.addEventListener('visibilitychange', onVis)
    return () => doc.removeEventListener('visibilitychange', onVis)
  }, [])

  /*
   * 之后每次切回前台再读：Android 10+ 不允许后台应用读剪贴板，
   * 所以「在后台读」实际就是「回前台那一下读」。
   *
   * 事件由门面封装（Android / iOS 是 Capacitor 的 appStateChange；网页与桌面没有
   * 这条事件，由上面那条 visibilitychange 管）。门面在装不上监听时返回一个空的
   * 取消函数，这里不必再判壳。
   */
  useEffect(
    () =>
      onAppStateChange((isActive) => {
        setAppActive(isActive)
        if (!isActive) return
        void probeClipboard()
        // 用户可能刚从系统设置里把通知开关拨开，回来要重新看一眼
        void refreshNotify()
      }),
    [probeClipboard, refreshNotify],
  )

  const requestExit = useCallback(async () => {
    // 网页里没有「退出 App」这回事，只提示，避免按下去毫无反应
    if (!can('exitApp')) {
      showToast('已经在首页')
      return
    }
    const now = Date.now()
    if (exitDecision(exitAtRef.current, now) === 'exit') {
      exitAtRef.current = 0
      // 安卓走 Capacitor，鸿蒙走 ArkWeb 自己的桥，门面里分好了
      await exitApp()
      return
    }
    exitAtRef.current = now
    showToast('再按一次返回退出')
  }, [showToast])

  /**
   * 关掉弹层；有两层堆叠时退到上一层而不是整屏收起。
   *
   * 弹层背后的对象（详情仓库、工作流、运行、通知线程、日志）统一在这里清，
   * 因为「关掉」有四个入口：左上角 X、点遮罩、物理返回键、Esc。
   * 以前只有返回键那条经过这里，X 与遮罩直接 `setSheet('none')`，
   * 于是详情关掉后 `detailRepo` 还留着 —— 下一个入口打开时先闪一下旧仓库。
   */
  const closeSheetTo = useCallback((to: SheetName) => {
    const from = backStateRef.current.sheet
    /*
     * 只在「真的收起这一摞弹层」时清对象。
     * 退回上层时对象还得用：复刻/发行版/自述面板都拿 detailRepo 当数据源，
     * 运行详情要 activeWorkflow 才能判断关掉后回哪，日志要 activeRun 的标题。
     * 早先按「离开这一层就清」写，退回复刻面板时 detailRepo 已空 —— 面板直接不渲染。
     */
    if (from === 'detail') {
      // 一路收起就清整摞；退到上层（复刻/商店）只弹掉最上面那层
      if (to === 'none') setDetailStack([])
      else setDetailStack((prev) => prev.slice(0, -1))
    }
    if (from === 'workflow' && to !== 'run' && to !== 'logs') setActiveWorkflow(null)
    if (from === 'run' && to !== 'logs') setActiveRun(null)
    if (from === 'logs' && to !== 'logs') setLogsRun(null)
    if (from === 'thread' && to !== 'thread') setThread(null)
    if (from === 'multi' && to !== 'multi') setMultiKind(null)
    // 确认层退出（含返回键）就清掉目标，免得下次打开面板还挂着旧仓库
    if (from === 'zipConfirm') setZipTarget(null)
    setSheet(to)
  }, [])

  /**
   * 打开仓库详情，记下来源，返回键才知道退到商店还是复刻列表。
   *
   * 从页面（列表/搜索/个人页）进来是重新开一摞；从详情里钻（复刻列表点某个复刻）
   * 或从商店点应用，则压在上面再开一层。
   */
  const openDetail = useCallback((r: Repo, from: SheetName = 'none') => {
    const stackable = backStateRef.current.sheet === 'detail' || backStateRef.current.sheet === 'forks'
    setDetailStack((prev) => (stackable ? [...prev, { repo: r, back: from }] : [{ repo: r, back: from }]))
    setSheet('detail')
  }, [])

  /**
   * 按 full_name 打开仓库详情。
   *
   * fork 的 parent 只是列表里带下来的一份快照（star 数、默认分支都可能是旧的），
   * 直接拿它开详情会让用户看到一个过期页面。所以先按名字拉一份完整的，
   * 拉不到（上游被删 / 转私有 / 无权限）就老实报错，不要假装打开了。
   */
  const openRepoByName = useCallback(
    async (fullName: string) => {
      const [o, n] = fullName.split('/')
      if (!client || !o || !n) return
      try {
        const { data } = await client.repo(o, n)
        if (data) openDetail(data, 'detail')
      } catch (err) {
        showToast((err as Error).message || '打不开这个仓库')
      }
    },
    [client, openDetail, showToast],
  )

  /**
   * 从详情弹层走去看整页（仓库主页 / 工作流 / 简介里的链接）。
   *
   * 弹层必须收起来，否则会盖住刚打开的页面；但「从哪来的」要记住：
   * 详情是商店或复刻面板钻进来的时候，退回来先回到那一层，而不是直接掉回页签。
   */
  const leaveDetailFor = useCallback(
    (next: Route) => {
      const depth = backStateRef.current.routeDepth
      const back = backStateRef.current.detailReturn ?? 'none'
      closeSheetTo('none')
      fromDetailRef.current.add(next)
      pushTo(next)
      if (back !== 'none') sheetReturnRef.current = { depth, sheet: back }
    },
    [closeSheetTo, pushTo],
  )

  /**
   * 替换栈顶那份仓库对象（star 数、描述、改名后的回写都走这里）；
   * 传 null 清空整摞 —— 与旧的 setDetailRepo 语义保持一致，调用点不用改。
   */
  const setDetailRepo = useCallback((next: Repo | null | ((cur: Repo | null) => Repo | null)) => {
    setDetailStack((prev) => {
      const top = prev.length > 0 ? prev[prev.length - 1] : null
      const val = typeof next === 'function' ? next(top?.repo ?? null) : next
      if (val === null) return []
      if (!top) return [{ repo: val, back: 'none' }]
      return [...prev.slice(0, -1), { ...top, repo: val }]
    })
  }, [])

  /**
   * 页内弹层的返回拦截。
   *
   * 全局返回栈只认识 App 自己管的 sheet；星标文件夹、Issue 筛选、关注列表、
   * 文件操作菜单这类「长在某个页面里」的弹层不在里面，不拦的话按返回会带着
   * 面板直接跳页签或退出。子组件开面板时注册一个处理函数，关掉时注销 ——
   * 返回键从最上面一层问起，谁吃掉就到此为止。
   *
   * 用「数组 + 注销函数」而不是单一槽位：页面自己还能再压一层（详情里的编辑表单、
   * 密钥面板里的密码闸门），而且页面与 App 级弹层可能同时挂着，单槽位会互相覆盖。
   */
  const localBacksRef = useRef<Array<() => boolean>>([])
  const registerLocalBack = useCallback((fn: () => boolean) => {
    localBacksRef.current = [...localBacksRef.current, fn]
    return () => {
      localBacksRef.current = localBacksRef.current.filter((f) => f !== fn)
    }
  }, [])

  const applyBack = useCallback(() => {
    // 软键盘开着时先收键盘，这是安卓上最符合直觉的第一层返回。
    // 但键盘收起后输入框的焦点经常残留 —— 只看 activeElement 是不是 input
    // 会让用户点两下才能退一层，所以用视口高度差确认键盘真的开着
    const el = document.activeElement
    if (el instanceof HTMLElement && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) {
      el.blur()
      if (softKeyboardOpen(window.visualViewport?.height ?? window.innerHeight, window.innerHeight)) {
        return
      }
      // 键盘没开，只是焦点残留：收掉焦点，这次返回继续往下走
    }

    // 页内弹层从最上面一层问起
    const local = localBacksRef.current
    for (let i = local.length - 1; i >= 0; i -= 1) {
      if (local[i]()) return
    }

    const action = resolveBack(backStateRef.current)
    switch (action.kind) {
      case 'close-guard':
        setGuardSheet(null)
        setGuardError(null)
        return
      case 'pop-screen':
        popTo()
        return
      case 'exit-select':
        setSelectMode(false)
        setSelected(new Set())
        return
      case 'home':
        setTab(tabs[0] ?? 'repos')
        return
      case 'sheet':
        closeSheetTo(action.to)
        return
      case 'blocked':
        showToast('正在执行，等这一批跑完再退')
        return
      default:
        void requestExit()
    }
  }, [closeSheetTo, popTo, requestExit, tabs])

  /*
   * 系统返回键：Android 走 Capacitor 的 backButton，鸿蒙走 ArkTS 的 onBackPress
   * （原生侧固定返回 true 接住事件，再回调这里）；网页与桌面没有这个键，
   * 门面返回一个空的取消函数，所以这里不用再判壳。
   * 和下面那条 Esc 是同一套逻辑：applyBack 在根层会走 requestExit 的「再按一次退出」。
   */
  useEffect(() => onBackPressed(() => applyBack()), [applyBack])

  // 网页/桌面按 Esc 走同一套返回逻辑，方便在没有真机时验证层级
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'Escape') return
      // 根层交给浏览器自己处理，别在这里拦出一个"已在首页"的提示；
      // 但页内弹层还开着时不算根层，要先把它收掉
      if (resolveBack(backStateRef.current).kind === 'exit' && localBacksRef.current.length === 0) return
      e.preventDefault()
      applyBack()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [applyBack])

  /**
   * 启动遮罩的撤除。
   * 两个条件：保险库初始化完（ready）→ 再等一帧让首屏画进屏幕，然后淡出。
   * 另有一个 4 秒兜底：保险库卡住时也不能让遮罩永远盖着。
   */
  useEffect(() => {
    if (!ready) return
    const t = setTimeout(() => dismissBoot(), 120)
    return () => clearTimeout(t)
  }, [ready])

  /*
   * 就绪后主动要一次 insets。
   * 原生侧启动时推了四次，但页面挂载完成的时刻不受它控制；这里补的是「最后一次」，
   * 保证已加载的文档里一定有 --inset-*，顶栏不会被状态栏压住。
   */
  useEffect(() => {
    if (!ready) return
    void syncInsets()
  }, [ready])

  useEffect(() => {
    const t = setTimeout(() => dismissBoot(), 4000)
    return () => clearTimeout(t)
  }, [])

  // 外观与配色一样：首屏内联脚本已经打上 data-*，这里只做挂载后的对齐
  useEffect(() => {
    applyAppearance(appearance)
  }, [appearance])

  /*
   * 底栏要按页签数量算宽度（每格最多 96px，见 theme.css 的 .tabbar）。
   * 变量挂在 root 上而不是 nav 上：玻璃背后那层压暗层是 nav 的兄弟节点，
   * 它得读同一个数，否则会比胶囊宽出一截、在边缘露一圈暗角。
   */
  useLayoutEffect(() => {
    // 用 layout effect 而不是 effect：晚一帧会先按「3 个页签」画一次，再跳到 5 个的宽度
    document.documentElement.style.setProperty('--tab-count', String(tabs.length))
  }, [tabs.length])

  /** 字体同理：首屏内联脚本先打上 data-font，这里接管后续切换 */
  useEffect(() => {
    applyFont(fontPref)
  }, [fontPref])

  /** 配色：首屏已由 index.html 内联脚本处理，这里负责后续切换与系统监听。 */
  useEffect(() => {
    const apply = () => {
      const next = resolveTheme(themePref)
      applyTheme(next)
      setResolvedTheme(next)
      void syncStatusBar(next)
      // 全屏是独立的原生通道：状态栏显隐跟配色无关，但每次切换都对齐一次最省心
      void setImmersive(fullscreen)
    }
    apply()
    if (themePref !== 'system') return
    return watchSystemTheme(apply)
  }, [themePref, fullscreen])

  /*
   * 仓库列表的「有 APK / 有 EXE」标记。
   *
   * 列表接口（`/user/repos`）只给仓库元数据，不含发行版资产。逐仓库补一次
   * `/releases` 的代价是「一页 25 个仓库 = 25 次请求」，翻二十页就把 5000/小时
   * 的令牌额度烧光 —— 所以这里先走 GraphQL 批量：25 个别名一个请求（cost 1 点），
   * 只有当前线路不支持 GraphQL 或批量失败时才逐条回落。
   *
   * 另外两层节省不变：结果存 24 小时（含「确实没有包」的空结果，否则空仓库
   * 每次进列表都会被重问一遍）；游客完全不查 —— 匿名 60 次/小时，一页就吃光。
   */
  useEffect(() => {
    if (tab !== 'repos' || !client || !activeId) return
    const names = repos.map((r) => r.full_name).filter(Boolean)
    if (names.length === 0) return

    const todo: string[] = []
    for (const name of names) {
      const k = `${activeId}:${name}`
      if (probedRef.current.has(k)) continue
      probedRef.current.add(k)
      todo.push(name)
    }
    if (todo.length === 0) return

    let alive = true
    void (async () => {
      // 先把本地 24 小时内的结果贴上去，剩下的才发请求
      const cached = await readCachedBadges(kvRef.current, activeId, todo)
      if (!alive) return
      if (Object.keys(cached).length > 0) setPkgBadges((prev) => ({ ...prev, ...cached }))

      const miss = todo.filter((n) => !(n in cached))
      if (miss.length === 0) return

      // 一次问回来。空结果也要写缓存 —— 「这个仓库没有安装包」同样是有用的结论
      const batch = await queryRepoPkgs(client, miss)
      if (!alive) return
      if (Object.keys(batch.ok).length > 0) {
        await saveBadges(kvRef.current, activeId, batch.ok)
        if (!alive) return
        const shown: Record<string, PkgKind[]> = {}
        for (const [full, kinds] of Object.entries(batch.ok)) {
          if (kinds.length > 0) shown[full] = kinds
        }
        if (Object.keys(shown).length > 0) setPkgBadges((prev) => ({ ...prev, ...shown }))
      }

      // 批量没问到的（镜像站没有 /graphql、限流、结构异常）才逐条补
      if (batch.failed.length === 0) return
      await runBadgeQueue({
        names: batch.failed,
        probe: async (fullName) => {
          const [owner, name] = fullName.split('/')
          if (!owner || !name) return null
          return loadBadges({
            kv: kvRef.current,
            tokenId: activeId,
            fullName,
            fetchReleases: async () => {
              const { data } = await client.listReleases(owner, name, 1, BADGE_RELEASE_PAGE)
              return data
            },
          })
        },
        onEach: (fullName, kinds) => {
          if (!kinds || kinds.length === 0) return
          setPkgBadges((prev) => ({ ...prev, [fullName]: kinds }))
        },
        isAlive: () => alive,
      })
    })()

    return () => {
      alive = false
    }
  }, [tab, client, activeId, repos])

  function changeTheme(pref: ThemePref) {
    writeThemePref(pref)
    setThemePref(pref)
    if (pref === 'system') {
      showToast(`已跟随系统 · 当前${resolveTheme('system') === 'dark' ? '深色' : '浅色'}`)
    } else {
      showToast(pref === 'dark' ? '已切换深色' : '已切换浅色')
    }
  }

  function changeFont(pref: FontPref) {
    writeFontPref(pref)
    setFontPref(pref)
    showToast(pref === 'sans' ? '字体：OPPO Sans' : '字体：跟随手机系统')
  }

  function changeAppearance(patch: Partial<Appearance>, hint: string) {
    const next = { ...appearance, ...patch }
    writeAppearance(next)
    setAppearance(next)
    showToast(hint)
  }

  function changeFullscreen(on: boolean) {
    writeFullscreen(on)
    setFullscreen(on)
    showToast(on ? '已进入全屏 · 上滑边缘可唤出系统栏' : '已恢复状态栏')
  }

  const refreshAudit = useCallback(async () => {
    if (!kvRef.current) return
    setAudit(await readAudit(kvRef.current))
  }, [])

  /** fresh=true 用于刷新按钮：其余情况直接吃缓存，切换页签不再重新拉一遍 */
  const loadRepos = useCallback(async (c: GitHubClient, tokenId: string | null, fresh = false) => {
    // 每次拉取领一个号：切账号、连点刷新都会让旧的那次作废，
    // 否则 A 的 6 页回来时会把 B 的列表覆盖掉
    const seq = ++loadSeq.current
    setLoadingRepos(true)
    setRepoError(null)
    try {
      // 每页 100（GitHub 上限），最多 20 页 = 2000 个仓库。
      // 旧实现写死 6 页 ×30，最多只拉 180 个 —— 仓库多的人会「看不到自己的仓库」。
      const PER_PAGE = 100
      const MAX_PAGES = 20
      const acc: Repo[] = []
      for (let page = 1; page <= MAX_PAGES; page += 1) {
        const { data, rate } = await c.listRepos(page, PER_PAGE, fresh)
        acc.push(...data)
        // /user/repos 必然带令牌，这里的额度就是令牌那份；匿名优先不会替它省
        if (rate && tokenId) {
          setQuota((q) => ({
            ...q,
            [tokenId]: { remaining: rate.remaining, limit: rate.limit },
          }))
        }
        if (data.length < PER_PAGE) break
      }
      if (seq !== loadSeq.current) return
      setRepos(acc)
      setSnapshotAt(null)
      setRepoError(null)
      if (kvRef.current && tokenId) {
        void saveSnapshot(kvRef.current, 'repos', tokenId, acc)
      }
    } catch (err) {
      if (seq !== loadSeq.current) return
      setRepoError((err as Error).message)
    } finally {
      if (seq === loadSeq.current) setLoadingRepos(false)
    }
  }, [])

  /**
   * 按账号 id 拿客户端，没有就现建。
   *
   * 切账号那条路径只会用到「当前账号」，多账号批量动作却要在不切换的前提下
   * 借别的账号的令牌，所以把这段抽出来共用。
   */
  const ensureClient = useCallback(
    async (id: string, list?: TokenRecord[]): Promise<GitHubClient | null> => {
      const v = vaultRef.current
      if (!v) return null
      const rec = (list ?? records).find((r) => r.id === id)
      if (!rec) return null
      // 同一账号复用同一个客户端：请求缓存挂在实例上，切回来不用重新打网络。
      // 但地址被改过（镜像面板 / 备份恢复）就得重建 —— 否则会拿着旧域名的实例一直请求。
      const wantBase = (rec.baseUrl || baseUrl).replace(/\/+$/, '')
      let c: GitHubClient | undefined = clientsRef.current[id]
      if (c && c.baseUrl !== wantBase) c = undefined
      if (!c) {
        const secret = await v.secret(id)
        c = new GitHubClient({
          token: secret,
          baseUrl: rec.baseUrl || baseUrl,
          tokenId: id,
          // 公开只读接口优先拿匿名额度发，令牌只留给「必须本人」的请求（见 lib/anon.ts）
          anonClient: guestClient,
          // 公开只读响应同时落盘：冷启动不用把每个仓库页的十几个请求重打一遍
          kv: kvRef.current,
        })
        clientsRef.current[id] = c
        // 落盘那份读进内存。页面上不需要等它 —— 早一点读完，第一帧就直接是内容
        void c.hydrate()
      }
      return c
    },
    [records, baseUrl, guestClient],
  )

  const activate = useCallback(
    async (id: string, list?: TokenRecord[]) => {
      const v = vaultRef.current
      if (!v) return
      const source = list ?? records
      const rec = source.find((r) => r.id === id)
      if (!rec) return
      // 切走之前先把当前账号的现场存下来：内存一份（切回即用），磁盘一份（重启还在）
      const prevId = activeIdRef.current
      if (prevId && prevId !== id) {
        wsRef.current = saveWorkspace(wsRef.current, prevId, liveRef.current)
        const prevWs = wsRef.current[prevId]
        if (prevWs) void persistWorkspace(kvRef.current, prevId, prevWs)
      }

      const c = await ensureClient(id, source)
      if (!c) return
      setClient(c)
      setActiveId(id)
      activeIdRef.current = id
      /*
       * 三页的冷启动快照在这一刻读进内存。
       *
       * 页面挂载后再读 Preferences 是异步的，第一帧必然先画一次
       * 「正在加载 / 正在拉取」，用户看到的就是每次打开都像没缓存。
       * 解锁本来就在等保险库，借这段时间把三次读盘并进去，进页面就有内容。
       */
      if (kvRef.current) {
        void primeStarsSnapshot(kvRef.current, id)
        void primeDashSnapshot(kvRef.current, id)
        void warmHotCache(kvRef.current, id)
      }
      // 选择态、子面板这些是「当前这一刻的操作」，不跟着账号走
      setSelected(new Set())
      // 本次会话里点过星标的仓库属于上一个账号：不清掉的话，B 的列表里
      // A 点过的仓库仍显示实心星，点一下还会被当成「取消 B 的 star」
      setStarredSet(new Set())
      setSelectMode(false)
      setPipelineRepo(null)
      setDetailRepo(null)
      setSheet('none')
      setRepoError(null)
      // 搜索页的现场是按「范围」存的（全局 / 某个仓库），不区分账号 ——
      // 换号后必须清掉，否则 B 会看到 A 搜出来的私有仓库
      forgetPrefix('searchview:')
      clearSavedSearchMemory()
      clearSnoozeMemory()
      clearPrViewedMemory()
      clearOutboxMemory()

      // 恢复目标账号的现场：先看内存（刚切走那份），再看磁盘（上次关 App 前那份）
      const cached = restoreWorkspace(wsRef.current, id)
      const fromDisk =
        cached || !acctPrefRef.current.keepWorkspace ? null : await loadWorkspace(kvRef.current, id)
      const saved = cached ?? fromDisk
      // 从磁盘捞回来的填进内存表，后面切走时才有东西可存
      if (!cached && fromDisk) wsRef.current = saveWorkspace(wsRef.current, id, fromDisk)
      // 关掉「保留现场」就每次都回首页，只保留列表与筛选（不保留栈）
      // 恢复时再裁一次配置页：旧存档里可能还躺着「我的/设置」，升级后别一开就撞上
      // 也要过一遍 withListTab：旧存档里可能有 `kind: 'issues'` 那种空白页，
      // 升级后一打开就是白屏（见 routes.ts 里 withListTab 的注释）
      setRouteStack(
        saved && acctPrefRef.current.keepWorkspace ? restorableStack(saved.routeStack).map(withListTab) : [],
      )
      setQuery(saved?.query ?? '')
      setVisibility(saved?.visibility ?? 'all')
      setSort(saved?.sort ?? DEFAULT_SORT)
      setUnread(saved?.unread ?? 0)

      const kv = kvRef.current
      if (saved) {
        setPins(saved.pins)
        setRepos(saved.repos)
        setSnapshotAt(saved.snapshotAt)
      } else {
        setRepos([])
        setSnapshotAt(null)
        setPins(kv ? parsePins(await kv.get(pinKey(id))) : [])
        // 冷启动时先拿本地快照顶上，界面立刻有内容；网络请求放后台跑，
        // 否则要等全部页回来才能看到第一屏
        const snap: Snapshot<Repo[]> | null = kv
          ? ((await loadSnapshot<Repo[]>(kv, 'repos', id)) as Snapshot<Repo[]> | null)
          : null
        if (snap) {
          setRepos(snap.data)
          setSnapshotAt(snap.at)
          setLoadingRepos(true)
        }
      }
      void loadRepos(c, id)

      // 后台确认归属与 scopes，失败不打断主流程，也不把令牌误标为失效
      void probeToken(c, rec.expiresAt)
        .then(async (probe) => {
          const updated = await v.update(id, {
            scopes: probe.scopes,
            login: probe.login,
            avatarUrl: probe.avatarUrl,
            expiresAt: probe.expiresAt,
            lastCheckedAt: probe.checkedAt,
            lastStatus: probe.status,
          })
          setRecords((prev) => prev.map((r) => (r.id === id ? updated : r)))
          if (probe.rate) {
            setQuota((q) => ({
              ...q,
              [id]: {
                remaining: probe.rate!.remaining,
                limit: probe.rate!.limit,
              },
            }))
          }
        })
        .catch(() => {
          /* 归属探测失败不影响使用，交给手动「校验」处理 */
        })

      await refreshAudit()
    },
    [records, baseUrl, loadRepos, refreshAudit, ensureClient],
  )

  /**
   * 账号集合变了（新增 / 删除 / 从备份恢复）就对齐一次优先级顺序。
   *
   * 新导入的令牌由 normalizeOrder 追加到末尾 —— 加个小号不会把常用账号挤
   * 下去；删掉的 id 顺手从顺序里清掉，不留孤儿项。
   */
  function syncTokenOrder(list: TokenRecord[]) {
    const next = normalizeOrder(
      tokenOrder,
      list.map((r) => r.id),
    )
    setTokenOrder(next)
    void writeTokenOrder(kvRef.current, next)
  }

  /**
   * 令牌优先级上移一位。
   *
   * 只在顺序真的变了时写入 —— 已经在第一位还点，不该拍一次存储。
   */
  function raiseTokenPriority(id: string) {
    const next = moveTokenOrder(tokenOrder, id, -1)
    if (next.join('\u0000') === tokenOrder.join('\u0000')) return
    setTokenOrder(next)
    void writeTokenOrder(kvRef.current, next)
    const idx = next.indexOf(id)
    if (idx === 0) showToast('已设为默认令牌')
  }

  /**
   * 切换账号。
   *
   * 界面状态的清理统一在 activate 里做（路由栈、仓库列表、未读、选择态），
   * 这里只负责切换本身与提示 —— 免得两个地方各清一半、漏掉一样就串号。
   */
  async function switchAccount(id: string) {
    if (id === activeId) {
      setSheet('none')
      return
    }
    // 无令牌模式下列表是本地收藏 —— 这里选了具体账号，就该退出游客身份，
    // 否则 client 有了、列表还停在收藏上，两边对不上
    if (guestMode) {
      writeGuestMode(false)
      setGuestMode(false)
    }
    setSwitching(id)
    try {
      await activate(id)
      const rec = records.find((r) => r.id === id)
      if (kvRef.current && rec) {
        await appendAudit(kvRef.current, {
          action: 'account-switch',
          target: rec.login ? `@${rec.login}` : rec.name,
          result: 'ok',
          detail: '已切换当前账号',
        })
        await refreshAudit()
      }
      showToast(rec ? `${switchMessage(buildAccounts([rec], id)[0])} · 上次的位置还在` : '已切换账号')
    } catch (err) {
      showToast((err as Error).message)
    } finally {
      setSwitching(null)
    }
  }

  /**
   * 切换无令牌模式。
   *
   * 开：不读令牌，列表换成本地收藏，所有页面走匿名接口；
   * 关：按优先级接回默认令牌，原来的数据都还在。
   * 一个令牌都没有时不允许关，否则切回去也是一片空白。
   */
  const changeGuestMode = useCallback(
    async (on: boolean) => {
      setSheet('none')
      setSelected(new Set())
      setSelectMode(false)
      if (on) {
        writeGuestMode(true)
        setGuestMode(true)
        setClient(null)
        setActiveId(null)
        setUnread(0)
        setTab('repos')
        // 作废还在飞的令牌列表请求，别让它回来把游客列表盖掉
        loadSeq.current += 1
        setLoadingRepos(false)
        setRepos(localStars.map((x) => x.repo))
        setSnapshotAt(null)
        showToast('无令牌模式：Star 只存本机')
        return
      }
      // 切回令牌模式：路由栈交给 activate 按账号的现场重建
      setRouteStack([])
      const pick = pickDefaultToken(records, tokenOrder)
      if (!pick) {
        showToast('还没有令牌，先在保险库导入一个')
        return
      }
      writeGuestMode(false)
      setGuestMode(false)
      await activate(pick.record.id)
      showToast('已切回令牌模式')
    },
    [activate, localStars, records, tokenOrder, showToast],
  )

  /** 解锁成功后的统一入口：载入列表、按优先级激活默认令牌、记一条审计。 */
  const enterVault = useCallback(
    async (detail: string) => {
      const v = vaultRef.current
      if (!v) return
      const list = await v.list()
      setRecords(list)

      /*
       * 默认令牌由优先级决定，不再固定取导入顺序第一条。
       *
       * 顺序存在 ghx.acct.order；这里顺手对齐一次（可能刚删过账号、或从备份
       * 恢复过），有变化才写回，避免每次解锁都敲一次存储。
       */
      const saved = await readTokenOrder(kvRef.current)
      const order = normalizeOrder(
        saved,
        list.map((r) => r.id),
      )
      setTokenOrder(order)
      if (saved.join('\u0000') !== order.join('\u0000')) {
        void writeTokenOrder(kvRef.current, order)
      }

      setUnlocked(true)
      setNeedPass(false)
      setSecureMode(v.mode === 'passphrase' ? 'passphrase' : 'device')
      setGuarded(v.guarded)
      if (kvRef.current) {
        await appendAudit(kvRef.current, {
          action: 'unlock',
          target: '本地保险库',
          result: 'ok',
          detail,
        })
        await refreshAudit()
      }

      if (guestMode) {
        // 无令牌模式：不激活任何令牌，列表用本地收藏顶上
        setClient(null)
        setActiveId(null)
        loadSeq.current += 1
        setLoadingRepos(false)
        setRepos(localStars.map((x) => x.repo))
        setSnapshotAt(null)
        setUnread(0)
        return
      }

      const pick = pickDefaultToken(list, order)
      if (!pick) return
      await activate(pick.record.id, list)
      // 跳过了失效令牌要说一声，否则用户会以为「我排第一的怎么没用上」
      const note = skippedNotice(pick)
      if (note) showToast(note)
      else if (pick.allUnusable) showToast('所有令牌都已失效，请到令牌保险库检查')
    },
    [activate, refreshAudit, showToast, guestMode, localStars],
  )

  /**
   * 启动流程：没有保险库就静默建一个免密的，有的话直接自动解锁。
   * 只有旧口令库或开了启动验证才会停在口令屏 —— 这是本版的默认体验。
   */
  const enterRef = useRef(enterVault)
  enterRef.current = enterVault
  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const kv = await createKV()
        const v = new Vault(kv)
        kvRef.current = kv
        vaultRef.current = v

        const savedMirror = await kv.get(MIRROR_KEY)
        const savedAutoMirror = await kv.get(MIRROR_AUTO_KEY)
        const savedSpeed = await kv.get(MIRROR_SPEED_KEY)
        const savedMirrorStore = await kv.get(MIRROR_STORE_KEY)
        const savedRestored = await kv.get(MIRROR_RESTORED_KEY)
        const savedDefaultAccel = await kv.get(MIRROR_DEFAULT_ACCEL_KEY)
        if (cancelled) return

        // 先恢复站点表再谈「当前用哪台」：改过地址的站点必须先进注册表，
        // 后面的 mirrorDefFor / githubUrlAt 才知道新域名该走哪种路径风格。
        //
        // v1.1.3 起包里不再预置加速站。老版本的加速站是写在包里的常量、从不落盘，
        // 所以升级时要从**本机已有的两份记录**里把地址认回来：当前选中（ghx.mirror）
        // 和上次测速快照（ghx.mirror.speed 的 results）。这样从没动过设置的用户
        // 升级后站点表也还在；新装机这两个键都不存在，结果仍是只有官方直连。
        //
        // 只接一次（MIRROR_RESTORED_KEY）：否则用户删掉某个站，下次启动又被补回来。
        const parsedStore = parseMirrorStore(savedMirrorStore)
        let nextStore = parsedStore
        let nextMirror = normalizeBase(savedMirror ?? '') || DEFAULT_MIRROR
        if (savedRestored !== '1') {
          const snap = parseSnapshot(savedSpeed)
          const mig = migrateLegacyMirrorStore(parsedStore, {
            selected: savedMirror,
            probed: (snap?.results ?? []).map((r) => r.base),
          })
          nextStore = mig.store
          nextMirror = mig.selected
          void kv.set(MIRROR_RESTORED_KEY, '1')
          if (mig.changed) {
            void kv.set(MIRROR_STORE_KEY, serializeMirrorStore(mig.store))
            void kv.set(MIRROR_KEY, mig.selected)
          }
        }
        // 之前版本自动补入的自建默认站只供作者私用：清掉带 default 标记的条目，
        // 用户手动填写的同地址站点保留；当前选中项若指向它，改回新的公共默认站。
        const cleanedMirrors = stripPrivateDefaultMirrors(nextStore)
        if (cleanedMirrors.changed) {
          nextStore = cleanedMirrors.store
          void kv.set(MIRROR_STORE_KEY, serializeMirrorStore(nextStore))
          if (isPrivateDefaultMirror(nextMirror)) {
            nextMirror = DEFAULT_ACCEL_MIRROR.base
            void kv.set(MIRROR_KEY, nextMirror)
          }
        }
        // 加回默认公共加速站（自建站只供作者私用，不随包分发）。
        // 只在首次升级后补一次；用户删掉它以后不会每次启动都冒出来。
        if (savedDefaultAccel !== '1') {
          const seeded = ensureDefaultAccels(nextStore)
          nextStore = seeded.store
          void kv.set(MIRROR_DEFAULT_ACCEL_KEY, '1')
          if (!savedMirror && nextMirror === DEFAULT_MIRROR && seeded.changed) {
            nextMirror = DEFAULT_ACCEL_MIRROR.base
            void kv.set(MIRROR_KEY, nextMirror)
          }
          if (seeded.changed) void kv.set(MIRROR_STORE_KEY, serializeMirrorStore(nextStore))
        }
        setMirrorStore(nextStore)
        setMirrorRegistry(effectiveMirrors(nextStore))
        setMirror(nextMirror)

        // 下载方式：默认交给浏览器。老版本没这个键，解析成 outer。
        const savedDownloadMode = await kv.get(DOWNLOAD_MODE_KEY)
        if (cancelled) return
        setDownloadMode(parseDownloadMode(savedDownloadMode))

        // 账号偏好：默认「切回时接着上次看」，老版本没有这个键
        const savedAcctPref = await kv.get(ACCOUNT_PREF_KEY)
        if (cancelled) return
        setAcctPref(parseAccountPref(savedAcctPref))

        // 主密钥查看密码是否设过：只影响密钥面板的文案与流程
        const reveal = await hasRevealPass(kv)
        if (cancelled) return
        setRevealSet(reveal)

        // 分片下载：老版本没有这个键，按「开」处理
        const savedDlParts = await kv.get(DL_PARTS_KEY)
        if (cancelled) return
        setDlParts(parseDlParts(savedDlParts))

        // 保存位置：老版本没有这个键，落在应用内（旧行为）
        const savedDlSaveDir = await kv.get(DL_SAVE_DIR_KEY)
        if (cancelled) return
        setDlSaveDir(parseDlSaveDir(savedDlSaveDir))

        // 装完是否留着安装包：老版本没有这个键，按「删掉」处理
        const savedDlKeepApk = await kv.get(DL_KEEP_APK_KEY)
        if (cancelled) return
        setDlKeepApk(parseDlKeepApk(savedDlKeepApk))

        /*
         * 公告：先读本地「点过知道了」的 id，再去拉。
         *
         * 顺序不能反：先有 ack 才能一次性算出「哪些真该弹」，
         * 否则会把已经点掉的又弹一遍再收回去 —— 一闪而过比不弹更难受。
         * 拉网络放在主界面出现之后（见下面的 noticeBoot effect），
         * 这里只读本地。ref 与 state 一起写：启动 effect 读的是 ref。
         */
        const savedAck = await kv.get(NOTICE_ACK_KEY)
        if (cancelled) return
        noticeAckRef.current = parseAck(savedAck)
        setNoticeAck(noticeAckRef.current)

        // 剪贴板直达：老版本没有这个键，解析成「开」
        const savedClipOpen = await kv.get(CLIP_OPEN_KEY)
        if (cancelled) return
        setClipOpen(parseClipOpen(savedClipOpen))
        // 上次处理过的那条，重启后不该再跳一次
        const savedClipSeen = await kv.get(CLIP_SEEN_KEY)
        if (cancelled) return
        clipSeenRef.current = savedClipSeen ?? ''

        // 加速站：自动模式下直接沿用上次测速选出的那台，冷启动不重复测
        const auto = savedAutoMirror !== 'off'
        speedCacheRef.current = savedSpeed
        setMirrorAuto(auto)
        const snap = parseSnapshot(savedSpeed)
        if (snap) {
          setProbe((prev) => ({
            ...prev,
            at: snap.at,
            results: snap.results.map((r) => {
              const def = mirrorDefFor(r.base)
              return {
                base: r.base,
                label: def.label,
                style: def.style,
                status: r.kbps > 0 ? 'ok' : 'fail',
                ms: r.ms,
                bytes: 0,
                kbps: r.kbps,
                error: r.kbps > 0 ? undefined : '上次没测通',
              } as ProbeResult
            }),
          }))
          if (auto && snapshotFresh(snap) && snap.best) setMirror(snap.best)
        }

        const savedSort = await kv.get(SORT_KEY)
        if (cancelled) return
        setSort(normalizeSort(savedSort))

        // 自述翻译的偏好与译文缓存：译文按内容哈希存，重开 App 不必重新消耗额度
        const savedAuto = await kv.get(AUTO_TRANSLATE_KEY)
        const savedChannel = await kv.get(TRANSLATE_CHANNEL_KEY)
        const savedScope = await kv.get(TRANSLATE_SCOPE_KEY)
        const savedTarget = await kv.get(TRANSLATE_TARGET_KEY)
        const savedAzure = await kv.get(AZURE_KEY)
        const savedTabs = await kv.get(TABS_KEY)
        if (cancelled) return
        // 旧版只存了「自述自动翻译」一个开关，迁移成翻译范围里的自述项
        const legacyZh = normalizeAutoTranslate(savedAuto)
        setScope(savedScope ? parseScope(savedScope) : { ...DEFAULT_SCOPE, readme: legacyZh })
        setTranslateTarget(normalizeTarget(savedTarget))
        setAzureKey(savedAzure ?? '')
        setTranslateChannel(normalizeChannel(savedChannel))
        setTranslateStore(kvStore(kv))
        const savedTabList = normalizeTabs(savedTabs)
        setTabs(savedTabList)
        setTab((cur) => fallbackTab(savedTabList, cur))

        const state = await v.autoUnlock()
        if (cancelled) return
        if (state === 'no-vault') {
          await v.createDevice()
          if (cancelled) return
        }

        setSecureMode(v.mode === 'passphrase' ? 'passphrase' : 'device')
        setGuarded(v.guarded)

        if (state === 'need-passphrase') {
          setNeedPass(true)
        } else {
          await enterRef.current(state === 'no-vault' ? '首次创建（免密）' : '自动解锁')
        }
        if (!cancelled) setReady(true)
      } catch (err) {
        if (cancelled) return
        setBootError((err as Error).message)
        setReady(true)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  async function handleUnlock(passphrase: string) {
    const v = vaultRef.current
    if (!v) return
    setBusy(true)
    setAuthError(null)
    try {
      await v.unlock(passphrase)
      await enterVault('口令解锁')
    } catch (err) {
      setAuthError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  /** 旧口令库一次性迁移成免密：解密全部令牌后用设备密钥重新加密。 */
  async function handleMigrate(passphrase: string) {
    const v = vaultRef.current
    if (!v) return
    setBusy(true)
    setAuthError(null)
    try {
      await v.migrateToDevice(passphrase)
      await enterVault('旧库改为免密解锁')
      showToast('已改为免密，下次打开直接进入')
    } catch (err) {
      setAuthError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  /** 手动锁定后点「继续」：免密模式直接自动解锁。 */
  async function resumeVault() {
    const v = vaultRef.current
    if (!v) return
    setBusy(true)
    try {
      const state = await v.autoUnlock()
      if (state === 'need-passphrase') setNeedPass(true)
      else if (state === 'unlocked') await enterVault('免密解锁')
    } catch (err) {
      setBootError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function applyGuard(input: { current: string; next: string }) {
    const v = vaultRef.current
    const mode = guardSheet
    if (!v || !mode) return
    setGuardBusy(true)
    setGuardError(null)
    try {
      if (mode === 'migrate') {
        await v.migrateToDevice(input.current)
        setSecureMode('device')
        setGuarded(false)
      } else if (mode === 'set') {
        await v.setGuard(input.next)
      } else if (mode === 'change') {
        await v.changeGuard(input.current, input.next)
      } else {
        await v.clearGuard(input.current)
      }
      setGuarded(v.guarded)
      setGuardSheet(null)
      showToast(
        mode === 'clear'
          ? '已关闭启动验证'
          : mode === 'change'
            ? '启动口令已更新'
            : mode === 'migrate'
              ? '已改为免密，下次打开直接进入'
              : '已开启启动验证',
      )
      if (kvRef.current) {
        await appendAudit(kvRef.current, {
          action: 'security',
          target: '启动验证',
          result: 'ok',
          detail:
            mode === 'clear'
              ? '已关闭'
              : mode === 'change'
                ? '口令已修改'
                : mode === 'migrate'
                  ? '旧口令库迁移为免密'
                  : '已开启',
        })
        await refreshAudit()
      }
    } catch (err) {
      setGuardError((err as Error).message)
    } finally {
      setGuardBusy(false)
    }
  }

  async function addToken(input: {
    name: string
    secret: string
    secondary: string | null
    expiresAt: string | null
  }) {
    const v = vaultRef.current
    if (!v) return
    setAddBusy(true)
    setAddError(null)
    try {
      const rec = await v.add({
        name: input.name,
        secret: input.secret,
        secondary: input.secondary,
        expiresAt: input.expiresAt,
        baseUrl,
      })
      const list = await v.list()
      setRecords(list)
      syncTokenOrder(list)
      setSheet('none')
      if (kvRef.current) {
        await appendAudit(kvRef.current, {
          action: 'token-add',
          target: rec.name,
          result: 'ok',
          detail: rec.hasSecondary ? `${rec.preview} · 含副密钥` : rec.preview,
        })
        await refreshAudit()
      }
      if (!activeId) {
        // 首次导入：直接用它，省一步
        await activate(rec.id, list)
        showToast('令牌已加密保存')
      } else {
        // 已经有账号在用：新增不抢当前会话，否则多账号时每加一个都被踢走
        showToast(`已添加「${rec.name}」，可在账号面板切换`)
        void (async () => {
          try {
            const secret = await v.secret(rec.id)
            const c = new GitHubClient({
              token: secret,
              baseUrl: rec.baseUrl || baseUrl,
            })
            const probe = await probeToken(c, rec.expiresAt)
            const updated = await v.update(rec.id, {
              scopes: probe.scopes,
              login: probe.login,
              avatarUrl: probe.avatarUrl,
              expiresAt: probe.expiresAt,
              lastCheckedAt: probe.checkedAt,
              lastStatus: probe.status,
            })
            setRecords((prev) => prev.map((r) => (r.id === rec.id ? updated : r)))
          } catch {
            /* 归属探测失败不打断，账号面板里会显示「未校验」 */
          }
        })()
      }
    } catch (err) {
      setAddError((err as Error).message)
    } finally {
      setAddBusy(false)
    }
  }

  /**
   * 把内存里的多账号现场全部丢掉。
   * 锁定与删号都要走这里 —— 承诺过「锁定后数据从内存清除」，
   * 客户端实例里存着解密后的令牌，留着就等于没清。
   */
  function wipeWorkspaces(only?: string) {
    const current = activeIdRef.current
    if (only) {
      delete clientsRef.current[only]
      wsRef.current = dropWorkspace(wsRef.current, only)
      return
    }
    clientsRef.current = {}
    wsRef.current = dropWorkspace(wsRef.current)
    activeIdRef.current = null
    // 锁定承诺「数据从内存清除」：仓库名与统计也不能留在快照缓存里
    forgetStarsSnapshot(current)
    forgetDashSnapshot(current)
    // 让在飞的列表请求作废，避免锁定后又把数据写回内存
    loadSeq.current += 1
  }

  async function removeToken(id: string) {
    const v = vaultRef.current
    if (!v) return
    const rec = records.find((r) => r.id === id)
    await v.remove(id)
    await dropWorkspaceKV(kvRef.current, id)
    // 账号删了，它名下的热门/星标/看板快照也一起清掉，别留明文仓库名在设备上
    void clearHotCache(kvRef.current, id)
    void clearStarsSnapshot(kvRef.current, id)
    void clearDashSnapshot(kvRef.current, id)
    void clearSavedSearches(kvRef.current, id)
    void clearSnoozes(kvRef.current, id)
    void clearPrViewed(kvRef.current, id)
    void clearOutbox(kvRef.current, id)
    const list = await v.list()
    setRecords(list)
    syncTokenOrder(list)
    if (kvRef.current) {
      await appendAudit(kvRef.current, {
        action: 'token-remove',
        target: rec?.name ?? id,
        result: 'ok',
        detail: '已从保险库删除',
      })
      await refreshAudit()
    }
    wipeWorkspaces(id)
    if (activeId === id) {
      setActiveId(null)
      setClient(null)
      setRepos([])
      setRouteStack([])
      setPins([])
      // 接手的是优先级里下一个可用的，不是导入顺序第一条
      const next = pickDefaultToken(
        list,
        normalizeOrder(
          tokenOrder,
          list.map((r) => r.id),
        ),
      )
      if (next) await activate(next.record.id, list)
    }
  }

  async function checkToken(id: string) {
    const v = vaultRef.current
    const rec = records.find((r) => r.id === id)
    if (!v || !rec) return
    setChecking(id)
    try {
      const secret = await v.secret(id)
      const c = new GitHubClient({
        token: secret,
        baseUrl: rec.baseUrl || baseUrl,
      })
      const probe = await probeToken(c, rec.expiresAt)
      const updated = await v.update(id, {
        scopes: probe.scopes,
        login: probe.login,
        expiresAt: probe.expiresAt,
        lastCheckedAt: probe.checkedAt,
        lastStatus: probe.status,
      })
      setRecords((prev) => prev.map((r) => (r.id === id ? updated : r)))
      if (probe.rate) {
        setQuota((q) => ({
          ...q,
          [id]: { remaining: probe.rate!.remaining, limit: probe.rate!.limit },
        }))
      }
      if (kvRef.current) {
        await appendAudit(kvRef.current, {
          action: 'token-check',
          target: updated.name,
          result: 'ok',
          detail: `@${probe.login} · 配额 ${probe.rate?.remaining ?? '—'}`,
        })
        await refreshAudit()
      }
      showToast(`校验通过 · @${probe.login}`)
    } catch (err) {
      const updated = await v.update(id, { lastStatus: 'invalid' })
      setRecords((prev) => prev.map((r) => (r.id === id ? updated : r)))
      if (kvRef.current) {
        await appendAudit(kvRef.current, {
          action: 'token-check',
          target: rec.name,
          result: 'failed',
          detail: (err as Error).message,
        })
        await refreshAudit()
      }
      showToast((err as Error).message)
    } finally {
      setChecking(null)
    }
  }

  /* ── 主 / 副密钥 ───────────────────────────────────────────────── */

  /** 正在查看密钥的那条记录；删号后可能瞬间为 null，面板要能自己收起来 */
  const secretRecord = records.find((r) => r.id === secretId) ?? null

  function openSecret(id: string) {
    setSecretId(id)
    setSheet('secret')
  }

  async function readSecondary(id: string): Promise<string | null> {
    const v = vaultRef.current
    if (!v) return null
    try {
      return await v.secondarySecret(id)
    } catch {
      return null
    }
  }

  async function writeSecondary(id: string, secret: string | null): Promise<void> {
    const v = vaultRef.current
    if (!v) throw new Error('保险库未解锁')
    const updated = await v.setSecondary(id, secret)
    setRecords((prev) => prev.map((r) => (r.id === id ? updated : r)))
    const kv = kvRef.current
    if (kv) {
      await appendAudit(kv, {
        action: 'token-edit',
        target: updated.name,
        result: 'ok',
        detail: secret ? `已设置副密钥 ${updated.secondaryPreview ?? ''}` : '已清除副密钥',
      })
      await refreshAudit()
    }
  }

  /** 主密钥必须过闸门才交给界面：开了启动验证就验口令，否则验本机查看密码 */
  async function checkReveal(kind: 'vault' | 'reveal', pass: string): Promise<boolean> {
    const v = vaultRef.current
    if (kind === 'reveal') return checkRevealPass(kvRef.current, pass)
    if (!v) return false
    try {
      await v.verifyPassphrase(pass)
      return true
    } catch {
      return false
    }
  }

  async function applyRevealPass(next: string) {
    setRevealBusy(true)
    setRevealError(null)
    try {
      await setRevealPass(kvRef.current, next)
      setRevealSet(true)
      setSheet('none')
      showToast('查看密码已保存')
    } catch (err) {
      setRevealError((err as Error).message)
    } finally {
      setRevealBusy(false)
    }
  }

  async function dropRevealPass() {
    setRevealBusy(true)
    setRevealError(null)
    try {
      await clearRevealPass(kvRef.current)
      setRevealSet(false)
      setSheet('none')
      showToast('查看密码已清除，主密钥回到「点开即看」')
    } catch (err) {
      setRevealError((err as Error).message)
    } finally {
      setRevealBusy(false)
    }
  }

  /* ── 备份与恢复 ───────────────────────────────────────────────── */

  /** 打开备份面板时读一次云盘配置；密码在这里才解密 */
  useEffect(() => {
    if (sheet !== 'backup') return
    const kv = kvRef.current
    const v = vaultRef.current
    if (!kv || !v) return
    let alive = true
    void loadDavConfig(kv, v)
      .then((next) => {
        if (alive) setDavLoaded(next)
      })
      .catch(() => {
        if (alive) setDavLoaded(null)
      })
    return () => {
      alive = false
    }
  }, [sheet])

  async function saveDav(cfg: DavConfig) {
    const kv = kvRef.current
    const v = vaultRef.current
    if (!kv || !v) throw new Error('保险库未解锁，先解锁再配云盘')
    await saveDavConfig(kv, v, cfg)
    setDavLoaded(await loadDavConfig(kv, v))
  }

  async function clearDav() {
    const kv = kvRef.current
    if (!kv) return
    await clearDavConfig(kv)
    setDavLoaded(null)
  }

  /**
   * 组装备份。
   *
   * 密钥只在这里短暂出现：从保险库解出来，立刻用导出密码封进 sealed，
   * 中间结果不回传给 React 状态，也不写日志。
   */
  async function buildBackupText(o: { withSecrets: boolean; passphrase: string }) {
    const v = vaultRef.current
    if (!v) throw new Error('保险库未解锁，先解锁再导出')
    const kv = kvRef.current
    const settings = await readSettings(kv)

    const accounts: BackupAccount[] = []
    for (const rec of records) {
      const own = kv ? parsePins(await kv.get(pinKey(rec.id))) : []
      accounts.push({
        id: rec.id,
        name: rec.name,
        login: rec.login ?? null,
        preview: rec.preview,
        kind: rec.kind,
        scopes: rec.scopes,
        expiresAt: rec.expiresAt ?? null,
        baseUrl: rec.baseUrl,
        provider: rec.provider,
        avatarUrl: rec.avatarUrl ?? null,
        pins: own,
      })
    }

    let sealed: SealedSecrets | null = null
    if (o.withSecrets) {
      const all = await v.allSecrets()
      const map: Record<string, BackupSecretEntry> = {}
      for (const [id, entry] of Object.entries(all)) map[id] = entry
      if (Object.keys(map).length > 0) sealed = await sealSecrets(o.passphrase, map)
    }

    const me = records.find((r) => r.id === activeId) ?? null
    const file = buildBackup({
      appVersion: APP_VERSION,
      account: { login: me?.login ?? null, name: me?.name ?? null },
      settings,
      accounts,
      sealed,
    })
    const fileName = backupFileName({ login: me?.login, name: me?.name })
    return { fileName, text: serializeBackup(file) }
  }

  /**
   * 写回备份。
   *
   * 只添加、不删除：
   * - 账号按「登录名 + 指纹」去重，已经有的跳过；
   * - 没有密钥的账号跳过（只有元数据的账号切过去也拿不到仓库，加了等于挖坑）；
   * - 设置按面板选的合并/覆盖写，写不到也不报错。
   * 最后重载一次页面 —— 主题、字体、底栏这些都从存储里重建，比逐个 setState 可靠。
   */
  async function restoreBackup(o: { text: string; passphrase: string; mode: RestoreMode }): Promise<string> {
    const parsed = parseBackup(o.text)
    if (!parsed.ok) throw new Error(parsed.error)
    const v = vaultRef.current
    if (!v) throw new Error('保险库未解锁')
    const kv = kvRef.current

    let secrets: Record<string, BackupSecretEntry> = {}
    if (parsed.file.sealed) {
      if (!o.passphrase) throw new Error('这份备份带着密钥，需要导出时设的密码')
      secrets = await openSecrets(o.passphrase, parsed.file.sealed)
    }

    const { written, kept } = await applySettings(kv, parsed.file.settings, o.mode)

    const fresh = newAccounts(parsed.file.accounts, records)
    let added = 0
    let missing = 0
    for (const a of fresh) {
      const entry = a.id ? secrets[a.id] : undefined
      if (!entry || !entry.secret) {
        missing += 1
        continue
      }
      try {
        const rec = await v.restore({
          name: a.name,
          secret: entry.secret,
          secondary: entry.secondary ?? null,
          login: a.login,
          avatarUrl: a.avatarUrl ?? null,
          scopes: a.scopes,
          expiresAt: a.expiresAt,
          baseUrl: a.baseUrl,
          provider: a.provider,
        })
        added += 1
        if (kv && a.pins && a.pins.length > 0) {
          const existed = parsePins(await kv.get(pinKey(rec.id)))
          await kv.set(pinKey(rec.id), serializePins(mergePins(existed, a.pins)))
        }
      } catch {
        missing += 1
      }
    }

    if (added > 0) {
      const list = await v.list()
      setRecords(list)
      syncTokenOrder(list)
    }
    if (kv) {
      await appendAudit(kv, {
        action: 'backup',
        target: '恢复备份',
        result: 'ok',
        detail: `设置 ${written} 项 · 新增 ${added} 个账号${missing > 0 ? ` · ${missing} 个缺少密钥` : ''}`,
      })
      await refreshAudit()
    }

    const parts = [`设置写回 ${written} 项`]
    if (kept > 0) parts.push(`保留本机 ${kept} 项`)
    if (added > 0) parts.push(`新增 ${added} 个账号`)
    if (missing > 0) parts.push(`${missing} 个账号没有密钥，跳过`)

    // 设置已经落到存储里：重载一次让主题、字体、底栏全部按新值重建
    globalThis.setTimeout(() => {
      try {
        globalThis.location?.reload?.()
      } catch {
        /* 重载失败也不影响已写入的数据 */
      }
    }, 1400)

    return `${parts.join(' · ')}，即将重载`
  }

  function toggleSelect(repo: Repo) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(repo.full_name)) next.delete(repo.full_name)
      else next.add(repo.full_name)
      return next
    })
  }

  function startBatchAction(action: BatchAction) {
    const chosen = repos.filter((r) => selected.has(r.full_name))
    if (chosen.length === 0) return
    const items = planBatch(chosen, action)
    if (items.length === 0) return
    const title =
      action.kind === 'visibility'
        ? `修改可见度 · ${action.to === 'private' ? '转私有' : '转公开'}`
        : action.kind === 'archive'
          ? '归档仓库'
          : action.kind === 'unarchive'
            ? '取消归档'
            : '加话题'
    setBatchTitle(title)
    setPlan(items)
    setResults([])
    setDone(0)
    setCurrent(null)
    setPhase('confirm')
    setSheet('visibility')
  }

  async function confirmBatch() {
    if (!client) return
    setPhase('running')
    const action = plan[0]?.action
    const res = await runBatchActions(client, plan, {
      gapMs: 400,
      onProgress: (d, _total, last) => {
        setDone(d)
        setCurrent(last.repo)
      },
    })
    setResults(res)
    setPhase('done')

    const kv = kvRef.current
    if (kv) {
      const auditAction =
        action?.kind === 'archive' || action?.kind === 'unarchive'
          ? 'repo-archive'
          : action?.kind === 'topics'
            ? 'repo-edit'
            : 'visibility'
      for (const r of res) {
        await appendAudit(kv, {
          action: auditAction,
          target: r.repo,
          result: r.status === 'ok' ? 'ok' : 'failed',
          detail: r.message ?? batchTitle,
        })
      }
      await refreshAudit()
    }

    // 本地只改能确定的那几个字段；话题不回写（列表接口本来也不返回 topics）
    setRepos((prev) =>
      prev.map((r) => {
        const hit = plan.find((it) => it.repo.full_name === r.full_name)
        const ok = res.find((x) => x.repo === r.full_name && x.status === 'ok')
        if (!hit || !ok || hit.skip) return r
        if (hit.action.kind === 'visibility') {
          return {
            ...r,
            private: hit.action.to === 'private',
            visibility: hit.action.to,
          }
        }
        if (hit.action.kind === 'archive') return { ...r, archived: true }
        if (hit.action.kind === 'unarchive') return { ...r, archived: false }
        return r
      }),
    )
    setSelected(new Set())
  }

  async function saveBaseUrl(url: string) {
    setBaseUrl(url)
    if (!activeId) {
      showToast('已保存，导入令牌后生效')
      return
    }
    const v = vaultRef.current
    if (!v) return
    const updated = await v.update(activeId, { baseUrl: url })
    setRecords((prev) => prev.map((r) => (r.id === activeId ? updated : r)))
    const secret = await v.secret(activeId)
    const c = new GitHubClient({ token: secret, baseUrl: url })
    // 客户端实例按账号缓存（ensureClient）。换地址后必须把这台也换掉，
    // 否则切走再切回来时 ensureClient 又会把旧地址的实例交出去。
    clientsRef.current[activeId] = c
    setClient(c)
    await loadRepos(c, activeId)
    showToast('已切换 API 地址')
  }

  const runCheck = useCallback(
    async (open: boolean, channel?: UpdateChannel) => {
      if (open) setSheet('update')
      setUpdatePhase('checking')
      setUpdateError(null)
      // 切换通道后要立刻用新通道重查，所以允许调用方显式指定，避免读到旧 state
      const ch: UpdateChannel = channel ?? (updateMode === 'beta' ? 'beta' : 'stable')
      const { result, error } = await checkForUpdate({
        mirror,
        current: APP_VERSION,
        channel: ch,
      })
      if (result) {
        setUpdateResult(result)
        setUpdateCheckedAt(result.checkedAt)
        setUpdatePhase(result.hasUpdate ? 'found' : 'latest')
      } else {
        setUpdateError(error)
        setUpdatePhase('error')
        // 静默检查失败不弹层，避免每次启动都被网络问题打断
        if (!open) setSheet((cur) => (cur === 'update' ? 'none' : cur))
      }
    },
    [mirror, updateMode],
  )

  // 未读通知：解锁后拉一次，之后每 5 分钟刷一次。fine-grained 令牌直接跳过
  useEffect(() => {
    if (!unlocked || !client) return
    if (!canUseNotifications(client.scopes)) return
    let cancelled = false
    let lastAt = 0
    const GAP = 5 * 60_000
    const tick = async (force = false) => {
      /*
       * 后台不刷、看不见不刷、刚刷过不刷（见 lib/pollgate.ts）。
       * 「解锁那次」用 force 跳过判断：否则刚拉完 5 分钟内切回来又会被判成「没必要」，
       * 用户看到的是过期的未读数还没有提示。
       */
      if (
        !force &&
        !shouldPoll({
          active: appActive,
          visible: !sessionLocked,
          lastAt,
          now: Date.now(),
          minGap: GAP,
        })
      ) {
        return
      }
      try {
        const r = await listNotifications(client, { conditional: true })
        lastAt = Date.now()
        if (!cancelled && !r.notModified) setUnread(unreadCount(r.items))
      } catch {
        /* 网络不通或权限不足都不该打断主流程 */
      }
    }
    void tick(true)
    const timer = window.setInterval(() => void tick(), GAP)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [unlocked, client, appActive, sessionLocked])

  /** 关注仓库的发版提醒：拉当前账号 star 的前 30 个仓库，逐个查最新 Release */
  useEffect(() => {
    if (!unlocked || !client || guestMode || !activeId || !kvRef.current) return
    const kv = kvRef.current
    const c = client
    let cancelled = false
    void (async () => {
      const raw = await kv.get('ghx.releasealerts.seen.v1')
      let seen: SeenReleases = {}
      try {
        seen = raw ? JSON.parse(raw) : {}
      } catch {
        seen = {}
      }
      if (cancelled) return
      if (!releaseAlertsReady.current) {
        releaseAlertsReady.current = true
        if (!raw) {
          // 首次启用：先建基线，避免把历史版本一次性全弹出来
          const starred = await c.listStarred(1, 30)
          const first: RepoReleaseSnapshot[] = starred.data.map((r) => ({
            repo: r.full_name,
            tag: null,
          }))
          await kv.set('ghx.releasealerts.seen.v1', JSON.stringify(baselineReleases(first)))
          return
        }
      }
      const starred = await c.listStarred(1, 30)
      if (cancelled) return
      const snapshots: RepoReleaseSnapshot[] = []
      const links: Record<string, string> = {}
      let idx = 0
      const list = starred.data.slice(0, 30)
      await Promise.all(
        Array.from({ length: 3 }, async () => {
          while (idx < list.length) {
            const r = list[idx++]
            try {
              const { data } = await c.latestRelease(r.owner, r.name)
              if (data) {
                snapshots.push({ repo: r.full_name, tag: data.tag_name })
                links[r.full_name.toLowerCase()] = data.html_url
              }
            } catch {
              /* 没有发行版或权限不足就跳过 */
            }
          }
        }),
      )
      if (cancelled) return
      const result = diffReleases(snapshots, seen)
      await kv.set('ghx.releasealerts.seen.v1', JSON.stringify(result.next))
      if (cancelled) return
      setReleaseAlerts(
        result.fresh.map((r) => ({
          repo: r.repo,
          tag: r.tag!,
          url: links[r.repo.toLowerCase()],
        })),
      )
    })()
    return () => {
      cancelled = true
    }
  }, [unlocked, client, guestMode, activeId])

  // 解锁后静默查一次：有新版本只在列表顶部提示，不打断使用。
  // 关掉「更新提示」就一次都不查 —— 省请求，也省掉那个红点。
  useEffect(() => {
    if (!unlocked || silentChecked.current) return
    if (!updateModeEnabled(updateMode)) {
      setUpdatePhase((cur) => (cur === 'checking' ? 'latest' : cur))
      return
    }
    silentChecked.current = true
    void runCheck(false)
  }, [unlocked, runCheck, updateMode])

  /**
   * 切换「更新提示」：正式版 / 测试版 / 关掉。
   *
   * 关掉时顺手把结果清空：红点/横幅的数据源就是它，不清会留一条旧提示在界面上。
   * 换通道时立刻用新通道重查一次 —— 否则用户点了「测试版」还看着正式版的结果，
   * 会以为没生效。
   */
  const changeUpdateMode = useCallback(
    (mode: UpdateMode) => {
      setUpdateMode(mode)
      writeUpdateMode(mode)
      if (mode === 'off') {
        setUpdateResult(null)
        setUpdateError(null)
        setUpdatePhase('latest')
        return
      }
      setUpdateResult(null)
      // 这次就算「已经静默查过」了：否则 updateMode 变化会再触发启动副作用，
      // 一次切换发出两三个请求，白白消耗 API 配额
      silentChecked.current = true
      void runCheck(false, mode)
    },
    [runCheck],
  )

  /** 账号偏好落盘：只影响下次切号怎么恢复，不动当前页面 */
  const changeAcctPref = useCallback(
    (next: AccountPref) => {
      const prev = acctPrefRef.current
      acctPrefRef.current = next
      setAcctPref(next)
      void writeAccountPref(kvRef.current, next)
      if (next.keepWorkspace !== prev.keepWorkspace) {
        showToast(next.keepWorkspace ? '切回账号会接着上次看' : '切回账号会回到首页')
        return
      }
      showToast(
        next.multiCount === 0 ? 'Star / 复刻默认勾全部账号' : `Star / 复刻默认勾 ${next.multiCount} 个账号`,
      )
    },
    [showToast],
  )

  /** 手动指定加速站：同时关掉自动测速，免得下次启动又被覆盖 */
  const useMirror = useCallback(
    (base: string) => {
      const next = normalizeBase(base) || DEFAULT_MIRROR
      setMirror(next)
      setMirrorAuto(false)
      if (kvRef.current) {
        void kvRef.current.set(MIRROR_KEY, next)
        void kvRef.current.set(MIRROR_AUTO_KEY, 'off')
      }
      showToast(`已切换到 ${mirrorLabel(next)}`)
    },
    [showToast],
  )

  /** 打开加速站面板；记下来源，返回键才能退对层 */
  const openMirrors = useCallback((from: SheetName) => {
    setMirrorReturn(from)
    setSheet('mirrors')
  }, [])

  /**
   * 打开统一下载面板。
   *
   * 更新包、发行版附件、源码 ZIP 都从这里进 —— 「从哪进来」决定关掉之后回哪，
   * 但面板本身只有一套：线路表、测速、进度、安装器。
   */
  const openDownload = useCallback((target: DownloadTarget, from: SheetName) => {
    setDownloadTarget(target)
    setDownloadReturn(from)
    setSheet('download')
  }, [])

  /**
   * 从仓库页 / 仓库详情点「源码 ZIP」时先问一句。
   *
   * 为什么不把确认做在 RepoPage 自己身上：源码 ZIP 有两个入口（仓库页的
   * chip、仓库详情的操作面板），分别改两处迟早会漏一个；而且确认层要接
   * 返回键，只有挂在 App 的 sheet 状态机上才退得对。
   *
   * 安装包与发行版附件不走这里 —— 它们本来就要先点进列表、再点具体文件，
   * 误点的机会小得多，再加一层只会让更新流程变啰嗦。
   */
  const requestDownload = useCallback(
    (target: DownloadTarget, from: SheetName) => {
      if (target.kind !== 'archive') {
        openDownload(target, from)
        return
      }
      setZipTarget(target)
      setZipReturn(from)
      setSheet('zipConfirm')
    },
    [openDownload],
  )

  /**
   * 打开下载记录。
   *
   * 每次打开都重读 localStorage —— 记录是在下载面板里写的，那边写完
   * 不一定有机会回调到这里，重读一次比维护跨组件状态简单可靠。
   * 顺带问一次原生「这些文件还在不在」：清过 App 存储后路径会指空。
   */
  const openDlHistory = useCallback(async () => {
    const list = readHistory()
    setDlHistory(list)
    setSheet('dlHistory')
    const paths = list.map((r) => r.path).filter((v): v is string => !!v)
    if (paths.length === 0) return
    const map = await filesExist(paths)
    setDlExists(map)
  }, [])

  // 面板关掉之后回到设置页，条数要跟着变
  useEffect(() => {
    setDlHistory(readHistory())
  }, [sheet])

  /**
   * 启动时补一条：上次的下载是在「界面已经没了」的情况下结束的
   * （用户退出了 App、或 WebView 被系统回收），记录没人写，原生替我们留着。
   */
  useEffect(() => {
    void (async () => {
      const pend = await takePendingDownload()
      if (!pend) return
      appendRecord(recordFromPending(pend))
      setDlHistory(readHistory())
    })()
  }, [])

  const changeDownloadMode = useCallback(
    (mode: DownloadMode) => {
      setDownloadMode(mode)
      if (kvRef.current) void kvRef.current.set(DOWNLOAD_MODE_KEY, serializeDownloadMode(mode))
      showToast(mode === 'inner' ? '已改为应用内下载' : '已改为交给浏览器下载')
    },
    [showToast],
  )

  const changeDlParts = useCallback(
    (v: DlParts) => {
      setDlParts(v)
      if (kvRef.current) void kvRef.current.set(DL_PARTS_KEY, serializeDlParts(v))
      showToast(v === 'single' ? '已改为单线程下载' : `下载会切 ${PARTS_OF[v]} 路并行`)
    },
    [showToast],
  )

  const changeDlSaveDir = useCallback(
    (v: DlSaveDir) => {
      setDlSaveDir(v)
      if (kvRef.current) void kvRef.current.set(DL_SAVE_DIR_KEY, serializeDlSaveDir(v))
      // 网页端这一项不生效：下载由浏览器接管，存哪儿轮不到本应用决定
      if (!apkNative) {
        showToast(
          isHarmony()
            ? '鸿蒙版暂时只走系统下载目录，这一项还没接'
            : '网页版由浏览器决定存哪儿，装进手机后才生效',
        )
        return
      }
      showToast(
        v === 'system'
          ? '下完会另存一份到「下载/ghx」'
          : v === 'ask'
            ? '下完会问你存到哪儿'
            : '只存在 App 内部，不再另存',
      )
    },
    [showToast],
  )

  const changeDlKeepApk = useCallback(
    (keep: boolean) => {
      setDlKeepApk(keep)
      if (kvRef.current) void kvRef.current.set(DL_KEEP_APK_KEY, keep ? '1' : '0')
      showToast(keep ? '装完保留安装包' : '装完自动删掉安装包')
    },
    [showToast],
  )

  const changeClipOpen = useCallback(
    (on: boolean) => {
      setClipOpen(on)
      clipOpenRef.current = on
      if (kvRef.current) void kvRef.current.set(CLIP_OPEN_KEY, serializeClipOpen(on))
      showToast(on ? '切回 App 时会读取剪贴板' : '已关闭剪贴板直达')
    },
    [showToast],
  )

  /** 进入流水线。底栏、仓库详情、仓库主页三处都走这里，保证行为一致 */
  const openPipelines = useCallback(
    (repo: Repo | null) => {
      if (!repo) {
        showToast('还没有可用的仓库')
        return
      }
      setPipelineRepo(repo)
      pushTo({ kind: 'actions', owner: repo.owner, repo: repo.name })
    },
    [pushTo, showToast],
  )

  /**
   * 新建 Issue / PR。分支列表现取，失败就只留默认分支 ——
   * 读不到分支不该让整个表单打不开。
   */
  const openCompose = useCallback(
    async (mode: ComposeMode, owner: string, repo: string, base: string) => {
      setComposeError(null)
      setCompose({
        mode,
        owner,
        repo,
        branches: [base],
        base,
        templates: [],
        templatesLoading: mode === 'issue',
        prTemplate: null,
      })
      setSheet('compose')
      if (!client) return

      // 模板单独读：目录不存在、没权限、单个文件写坏，都不该影响「新建」本身
      const stillOpen = (cur: typeof compose) => !!cur && cur.owner === owner && cur.repo === repo
      if (mode === 'issue') {
        void listIssueTemplates(client, owner, repo).then(({ templates }) => {
          setCompose((cur) => (stillOpen(cur) ? { ...cur!, templates, templatesLoading: false } : cur))
        })
      } else {
        void findPrTemplate(client, owner, repo).then((tpl) => {
          setCompose((cur) => (stillOpen(cur) ? { ...cur!, prTemplate: tpl } : cur))
        })
      }

      try {
        const list = await listBranches(client, owner, repo)
        if (list.length === 0) return
        setCompose((cur) =>
          cur && cur.owner === owner && cur.repo === repo
            ? {
                ...cur,
                branches: list.map((b) => b.name),
                base: cur.base === '' ? base : cur.base,
              }
            : cur,
        )
      } catch {
        /* 令牌读不到分支时保留默认分支 */
      }
    },
    [client],
  )

  async function submitCompose(input: ComposeSubmit) {
    if (!compose || !client) return
    setComposeBusy(true)
    setComposeError(null)
    try {
      if (compose.mode === 'issue') {
        const labels = input.labels ?? []
        let issue
        try {
          issue = await createIssue(client, compose.owner, compose.repo, {
            title: input.title,
            body: input.body,
            ...(labels.length > 0 ? { labels } : {}),
          })
        } catch (err) {
          // 模板里的标签在仓库里不存在时 GitHub 回 422，去掉标签再建一次，
          // 不要因为「标签没对上」让人白写一篇。
          if (labels.length > 0 && err instanceof GitHubError && err.status === 422) {
            issue = await createIssue(client, compose.owner, compose.repo, {
              title: input.title,
              body: input.body,
            })
            showToast('模板标签在这个仓库不存在，已按无标签创建')
          } else {
            throw err
          }
        }
        setSheet('none')
        setCompose(null)
        setPageTick((n) => n + 1)
        showToast(`已创建 #${issue.number}`)
        void logAudit('issue', `${compose.owner}/${compose.repo}#${issue.number}`, input.title)
        pushTo({
          kind: 'issue',
          owner: compose.owner,
          repo: compose.repo,
          number: issue.number,
        })
      } else {
        const pr = await createPull(client, compose.owner, compose.repo, {
          title: input.title,
          body: input.body,
          head: input.head ?? '',
          base: input.base ?? compose.base,
        })
        setSheet('none')
        setCompose(null)
        setPageTick((n) => n + 1)
        showToast(`已创建 PR #${pr.number}`)
        void logAudit('pull', `${compose.owner}/${compose.repo}#${pr.number}`, input.title)
        pushTo({
          kind: 'pull',
          owner: compose.owner,
          repo: compose.repo,
          number: pr.number,
        })
      }
    } catch (err) {
      setComposeError((err as Error).message)
    } finally {
      setComposeBusy(false)
    }
  }

  /** 打开日志面板。日志是 zip，单独一层看 */
  const openLogs = useCallback((repo: Repo, run: WorkflowRun) => {
    setLogsRun({
      owner: repo.owner,
      repo: repo.name,
      id: run.id,
      title: `${repo.full_name} · #${run.run_number} · ${run.display_title || run.name || ''}`,
    })
    setSheet('logs')
  }, [])

  /**
   * 只切当前站点，不改「自动/手动」偏好，也不关面板。
   * 用在「给正在用的站点改地址」：用户只想换域名，不该顺手把自动测速关掉。
   */
  const applyMirror = useCallback((base: string) => {
    const next = normalizeBase(base) || DEFAULT_MIRROR
    setMirror(next)
    if (kvRef.current) void kvRef.current.set(MIRROR_KEY, next)
  }, [])

  /**
   * 保存站点表（改地址 / 加站 / 删站）。
   *
   * 这里必须同步更新模块级注册表：图片、安装包、发行版页只拿到 base，
   * 靠注册表才知道该走「路径」还是「整段 URL」风格。改完不清空测速结果的话，
   * 用户会看到旧域名还标着速度 —— 所以顺手作废本轮测速。
   */
  const saveMirrorStore = useCallback((next: MirrorStore) => {
    setMirrorStore(next)
    setMirrorRegistry(effectiveMirrors(next))
    if (kvRef.current) void kvRef.current.set(MIRROR_STORE_KEY, serializeMirrorStore(next))
    setProbe((prev) => ({ ...prev, results: [], at: null, error: null }))
  }, [])

  /**
   * 逐个测速并落盘结果。
   *
   * 有安装包就测安装包（最贴近真实下载），没有就退化成测 README 的连通性 ——
   * 顺序发请求而不是并发，否则几个站互相抢带宽，测出来的名次是噪声。
   */
  const speedTest = useCallback(
    async (opts: { silent?: boolean } = {}) => {
      if (probeRef.current.running) return
      const bases = mirrorCandidates(mirror).map((r) => r.base)
      const info = updateResultRef.current?.info ?? null
      const asset = info?.asset ?? null
      const light = !asset
      const urlFor = (b: string) =>
        asset && info
          ? releaseDownloadUrl(b, UPDATE_OWNER, UPDATE_REPO, info.tag, asset.name)
          : rawUrlAt(b, UPDATE_OWNER, UPDATE_REPO, 'main', 'README.md')

      /*
       * 从旧版本继承来的站只记了地址、没记风格。主拼法按 path 猜，猜错时再试
       * 一次 url 拼法 —— 否则这类站测速永远是 0，用户以为站废了。
       */
      const altFor = (b: string) => (mirrorKnown(b) ? '' : `${b}/${urlFor('https://github.com')}`)

      setProbe({
        running: true,
        done: 0,
        total: bases.length,
        results: [],
        error: null,
        light,
        at: null,
      })
      const results = await probeAll(bases, urlFor, {
        altFor,
        onResult: (r, i) =>
          setProbe((prev) => ({
            ...prev,
            done: i + 1,
            results: [...prev.results, r],
          })),
      })
      const snap = snapshotOf(results)
      const best = pickFastest(results)
      setProbe({
        running: false,
        done: bases.length,
        total: bases.length,
        results,
        error: best
          ? null
          : hasOnlyLocked(results)
            ? '这些站都要访问密钥：先在浏览器打开一次、输入密钥，再回来用'
            : '所有加速站都测不通，换个网络再试',
        at: snap.at,
        light,
      })
      const kv = kvRef.current
      if (kv) await kv.set(MIRROR_SPEED_KEY, JSON.stringify(snap))

      /*
       * 换站规则收进 nextMirrorAfterProbe：
       * 「自动选最快」开着才无条件换；手动测速时，当前站只要还能用（ok）
       * 或只是要授权（auth）就不动 —— 否则自建站加一次密钥，点一次测速
       * 就被换到别人的站，看着像「一没流量就切走」。
       */
      const pick = nextMirrorAfterProbe({
        current: mirror,
        results,
        auto: mirrorAutoRef.current,
      })
      if (pick) {
        setMirror(pick.base)
        if (kv) await kv.set(MIRROR_KEY, pick.base)
        if (!opts.silent) showToast(`已选用最快的 ${pick.label}`)
      }
    },
    [mirror, showToast],
  )

  const setAutoMirror = useCallback(
    (on: boolean) => {
      setMirrorAuto(on)
      if (kvRef.current) void kvRef.current.set(MIRROR_AUTO_KEY, on ? 'on' : 'off')
      if (!on) return
      const best = pickFastest(probeRef.current.results)
      if (best) {
        setMirror(best.base)
        if (kvRef.current) void kvRef.current.set(MIRROR_KEY, best.base)
        showToast(`已选用最快的 ${best.label}`)
        return
      }
      void speedTest()
    },
    [showToast, speedTest],
  )

  /**
   * 后台测速：只有「自动选最快」打开、且没有新鲜结果时才跑一次。
   * 等更新检查出结果再测，才有真实安装包可测；检查失败也照测（退化成连通性测试）。
   */
  useEffect(() => {
    if (!unlocked || !mirrorAuto || speedTried.current) return
    if (updatePhase === 'checking') return
    speedTried.current = true
    const cached = parseSnapshot(speedCacheRef.current)
    if (snapshotFresh(cached) && cached?.best) return
    void speedTest({ silent: true })
  }, [unlocked, mirrorAuto, updatePhase, speedTest])

  /** 单个仓库操作成功后同步列表与详情，避免关掉详情再刷新一次。 */
  const patchRepo = useCallback((next: Repo) => {
    setRepos((prev) => prev.map((r) => (r.full_name === next.full_name ? { ...r, ...next } : r)))
    setDetailRepo((cur) => (cur && cur.full_name === next.full_name ? { ...cur, ...next } : cur))
  }, [])

  const logAudit = useCallback(
    async (action: AuditEntry['action'], target: string, detail: string, result: 'ok' | 'failed' = 'ok') => {
      if (!kvRef.current) return
      try {
        await appendAudit(kvRef.current, { action, target, result, detail })
        await refreshAudit()
      } catch (err) {
        // 审计写不进去不能让业务操作跟着报错，但要用户知道：这条操作没有留下记录
        showToast(`审计记录未写入：${(err as Error).message}`)
      }
    },
    [refreshAudit, showToast],
  )

  // ── 多账号批量动作（状态声明在返回键快照之前，见顶部） ───────────
  const multiAccounts = useMemo<MultiAccount[]>(
    () =>
      buildAccounts(orderRecords(records, tokenOrder), activeId).map((a) => ({
        id: a.id,
        label: a.label,
        login: a.login,
        avatarUrl: a.avatarUrl,
      })),
    [records, tokenOrder, activeId],
  )

  /** 跨账号同步/更新可用的账号：过期或已判无效的令牌不列入 */
  const syncAccounts = useMemo<MultiAccount[]>(
    () =>
      buildAccounts(
        orderRecords(records, tokenOrder).filter(
          (r) => r.lastStatus !== 'invalid' && r.lastStatus !== 'expired',
        ),
        activeId,
      ).map((a) => ({
        id: a.id,
        label: a.label,
        login: a.login,
        avatarUrl: a.avatarUrl,
      })),
    [records, tokenOrder, activeId],
  )

  /** 多账号动作面板里不可用的账号：过期/失效令牌锁定并说明原因（与 syncAccounts 同口径） */
  const unusableMulti = useMemo<Record<string, string>>(() => {
    const map: Record<string, string> = {}
    for (const r of orderRecords(records, tokenOrder)) {
      const reason = accountUnusableReason(r.lastStatus)
      if (reason) map[r.id] = reason
    }
    return map
  }, [records, tokenOrder])
  /** 面板里真正可执行的账号 */
  const usableMulti = useMemo(
    () => multiAccounts.filter((a) => !unusableMulti[a.id]),
    [multiAccounts, unusableMulti],
  )

  /** 读取某个账号的全部星标；分页由 App 统一处理，页面只拿结果 */
  const loadAccountStarred = useCallback(
    async (accountId: string): Promise<{ items: Repo[]; truncated: boolean }> => {
      const c = await ensureClient(accountId)
      if (!c) throw new Error('账号不可用，请重新校验令牌')
      const collected = await collectAllPages<Repo>(
        async (page) => {
          const res = await c.listStarred(page, 100, true)
          return { rows: res.data, linkNext: Boolean(res.link?.next) }
        },
        (r) => r.full_name.toLowerCase(),
        { perPage: 100 },
      )
      return { items: collected.items, truncated: collected.truncated }
    },
    [ensureClient],
  )

  /** 用指定账号写一条 Star；不改当前正在使用的账号 */
  const writeStarredForAccount = useCallback(
    async (accountId: string, repo: Repo, starred: boolean) => {
      const c = await ensureClient(accountId)
      if (!c) throw new Error('账号不可用，请重新校验令牌')
      await c.setStarred(repo.owner, repo.name, starred)
    },
    [ensureClient],
  )

  /** 一轮跨账号 Star 同步结束：审计、失效目标账号快照与当前界面状态 */
  const onStarSyncFinished = useCallback(
    async (targetId: string, summary: string, plan?: StarSyncPlan) => {
      const rec = records.find((r) => r.id === targetId)
      const who = rec ? accountLabel(rec) : '目标账号'
      await logAudit('repo-star', who, `跨账号同步 Star：${summary}`)
      if (kvRef.current) void clearStarsSnapshot(kvRef.current, targetId)
      if (activeIdRef.current === targetId && plan) {
        setStarredSet((prev) => {
          const next = new Set(prev)
          for (const r of plan.add) next.add(r.full_name)
          for (const r of plan.remove) next.delete(r.full_name)
          return next
        })
        setStarTick((v) => v + 1)
      }
    },
    [records, logAudit],
  )

  /** 本地收藏同步结束：审计、失效目标账号快照；成功项在目标为当前账号时并入星标状态 */
  const onLocalSyncFinished = useCallback(
    async (accountId: string, summary: string, succeeded: string[]) => {
      const rec = records.find((r) => r.id === accountId)
      const who = rec ? accountLabel(rec) : '目标账号'
      await logAudit('repo-star', who, `本地收藏同步：${summary}`)
      if (kvRef.current) void clearStarsSnapshot(kvRef.current, accountId)
      if (activeIdRef.current === accountId && succeeded.length > 0) {
        setStarredSet((prev) => {
          const next = new Set(prev)
          for (const name of succeeded) next.add(name)
          return next
        })
        setStarTick((v) => v + 1)
      }
    },
    [records, logAudit],
  )

  /** 检查某个账号自己的 fork 与上游的差距 */
  const compareForkForAccount = useCallback(
    async (accountId: string, fork: Fork, upstream: Repo): Promise<ForkSyncState> => {
      const c = await ensureClient(accountId)
      if (!c) throw new Error('账号不可用，请重新校验令牌')
      const branch = fork.default_branch || upstream.default_branch
      const { data } = await c.compareUpstream(
        fork.owner,
        fork.name,
        upstream.owner,
        upstream.default_branch,
        branch,
      )
      return forkSyncStateFromCompare(data)
    },
    [ensureClient],
  )

  /** 用该账号同步自己的 fork；返回 GitHub 的合并类型文案 */
  const updateForkForAccount = useCallback(
    async (accountId: string, fork: Fork, branch: string): Promise<string> => {
      const c = await ensureClient(accountId)
      if (!c) throw new Error('账号不可用，请重新校验令牌')
      const { data } = await c.mergeUpstream(fork.owner, fork.name, branch)
      return mergeUpstreamToast(data?.merge_type)
    },
    [ensureClient],
  )

  /** 首页提醒条里的个人 fork 主分支同步：只动自己的 fork，返回完成文案 */
  const syncOwnFork = useCallback(
    async (repo: Repo): Promise<string> => {
      if (!client) throw new Error('未连接令牌')
      const branch = repo.default_branch
      const { data } = await client.mergeUpstream(repo.owner, repo.name, branch)
      const text = mergeUpstreamToast(data?.merge_type)
      await logAudit(
        'fork',
        repo.full_name,
        `同步主分支 ${branch}${data?.base_branch ? ` ← ${data.base_branch}` : ''}`,
      )
      // 先把这个仓库从提醒里摘掉；写操作已清 compare 缓存，接着只重查这一条
      const ownerAccount = activeIdRef.current
      setForkCompareState((prev) => {
        const next = { ...prev.map }
        delete next[repo.full_name]
        return prev.accountId === ownerAccount ? { ...prev, map: next } : prev
      })
      const parent = repo.parent
      if (parent) {
        try {
          const { data: fresh } = await client.compareUpstream(
            repo.owner,
            repo.name,
            parent.owner,
            parent.default_branch,
            branch,
            true,
          )
          setForkCompareState((prev) =>
            prev.accountId === ownerAccount
              ? { ...prev, map: { ...prev.map, [repo.full_name]: fresh } }
              : prev,
          )
        } catch {
          /* 合并已经成功，状态刷新失败不影响结果；下次自动检查会补上 */
        }
      }
      return text
    },
    [client, logAudit],
  )

  /** 把当前已读文件存进离线副本；本地 KV 失败只提示，不影响在线阅读 */
  const saveOfflineFile = useCallback(
    async (fullName: string, branch: string, path: string, content: string) => {
      const kv = kvRef.current
      if (!kv) return
      const key = offlineKey(fullName, branch)
      const cur = offlineRepos[key] ?? {
        fullName,
        branch,
        savedAt: 0,
        files: {},
      }
      const next = putOfflineFile(cur, path, content)
      if (next === cur) {
        showToast('这份文件已保存在离线副本中')
        return
      }
      const all = { ...offlineRepos, [key]: next }
      setOfflineRepos(all)
      await kv.set(OFFLINE_STORAGE_KEY, JSON.stringify(all))
      showToast('已保存到离线副本')
    },
    [offlineRepos, showToast],
  )

  const deleteOfflineRepo = useCallback(
    async (key: string) => {
      const kv = kvRef.current
      if (!kv) return
      const all = { ...offlineRepos }
      delete all[key]
      setOfflineRepos(all)
      await kv.set(OFFLINE_STORAGE_KEY, JSON.stringify(all))
      showToast('已删除离线副本')
    },
    [offlineRepos, showToast],
  )

  /** 无视某个复刻的上游更新提醒：写入本地清单并立即从提醒里摘掉 */
  const ignoreFork = useCallback(
    (repo: Repo) => {
      const key = repo.full_name.toLowerCase()
      setForkIgnored((prev) => {
        if (prev.has(key)) return prev
        const next = new Set(prev)
        next.add(key)
        if (kvRef.current) void kvRef.current.set(FORK_IGNORE_KEY, serializeForkIgnore(next))
        return next
      })
      setForkCompareState((prev) => {
        if (!(repo.full_name in prev.map)) return prev
        const next = { ...prev.map }
        delete next[repo.full_name]
        return { ...prev, map: next }
      })
      showToast(`已无视 ${repo.name} 的上游更新，可在提醒面板里恢复`)
    },
    [showToast],
  )

  /** 恢复某个复刻的更新提醒：只重查这一条，不做全量检查 */
  const restoreFork = useCallback(
    (repo: Repo) => {
      const key = repo.full_name.toLowerCase()
      setForkIgnored((prev) => {
        if (!prev.has(key)) return prev
        const next = new Set(prev)
        next.delete(key)
        if (kvRef.current) void kvRef.current.set(FORK_IGNORE_KEY, serializeForkIgnore(next))
        return next
      })
      const parent = repo.parent
      if (client && parent) {
        void client
          .compareUpstream(
            repo.owner,
            repo.name,
            parent.owner,
            parent.default_branch,
            repo.default_branch,
            true,
          )
          .then(({ data }) => {
            setForkCompareState((prev) =>
              prev.accountId === activeIdRef.current
                ? { ...prev, map: { ...prev.map, [repo.full_name]: data } }
                : prev,
            )
          })
          .catch(() => {
            /* 拉不到就等下一次自动检查 */
          })
      } else {
        setForkTick((v) => v + 1)
      }
      showToast(`已恢复 ${repo.name} 的上游更新提醒`)
    },
    [client, showToast],
  )

  const multiTasks = useMemo(
    () => (multiKind ? planMultiTasks(usableMulti, multiKind, multiStates) : []),
    [multiKind, usableMulti, multiStates],
  )

  const openMulti = useCallback(
    async (kind: MultiKind, repoArg?: Repo) => {
      const repo = repoArg ?? detailRepo
      if (!repo) return
      if (usableMulti.length < 1) {
        showToast('没有可用的账号令牌，请先到令牌保险库校验')
        return
      }
      const mine = ++multiLoadSeq.current
      // 从列表星标直接进来的：顺手把详情目标换成这个仓库，
      // 面板关掉后落在它的详情页，而不是上一次看过的那一个
      if (repoArg) setDetailRepo(repoArg)
      setMultiReturn(sheet === 'forks' ? 'forks' : 'detail')
      setMultiKind(kind)
      setMultiResults(null)
      setMultiSel(new Set())
      setMultiStates({})
      setMultiLoading(true)
      setSheet('multi')
      try {
        const states: Record<string, AccountState> = {}
        if (kind === 'fork') {
          // 复刻列表是公共数据，用当前账号取一次就够，不必每个账号各查一遍；
          // fork 多于一页时只看第一页会把后面的账号误判成「还没复刻」，
          // 所以取最多 3 页（300 个 fork）再按 owner 归属
          let owners = new Set<string>()
          if (client) {
            try {
              const collected = await collectAllPages<Repo>(
                async (page) => {
                  const res = await client.listForks(repo.owner, repo.name, page, 100, page === 1)
                  return { rows: res.data, linkNext: Boolean(res.link?.next) }
                },
                (r) => r.full_name.toLowerCase(),
                { perPage: 100, maxPages: 3 },
              )
              owners = forkOwners(collected.items)
            } catch {
              /* 取不到就按「都没复刻」处理；真重复了 GitHub 会返回已有仓库，不会出错 */
            }
          }
          for (const a of usableMulti) {
            states[a.id] = {
              forked: a.login ? owners.has(a.login.toLowerCase()) : null,
            }
          }
        } else {
          // star 状态是「按账号」的，逐个串行查：几十个账号同时敲 isStarred
          // 容易撞二级限流；一个账号失败不影响其它账号
          for (const a of usableMulti) {
            if (multiLoadSeq.current !== mine) return
            try {
              const c = await ensureClient(a.id)
              states[a.id] = {
                starred: c ? await c.isStarred(repo.owner, repo.name) : null,
              }
            } catch {
              states[a.id] = { starred: null }
            }
          }
        }
        if (multiLoadSeq.current !== mine) return
        setMultiStates(states)
        // 默认勾几个由「多账号偏好」定：0 全部、1/2/3 取前几个（当前账号永远第一）
        setMultiSel(
          defaultSelection(planMultiTasks(usableMulti, kind, states), acctPrefRef.current.multiCount),
        )
      } finally {
        if (multiLoadSeq.current === mine) setMultiLoading(false)
      }
    },
    [detailRepo, usableMulti, client, ensureClient, sheet, showToast],
  )

  /**
   * 列表行内的星标。
   *
   * 单账号：直接 PUT/DELETE，乐观更新那一行的星标；多账号：开面板让用户确认
   * 要对几个账号动手（默认勾选数来自设置里的偏好）。
   */
  const quickStar = useCallback(
    async (r: Repo) => {
      if (guestMode) {
        const res = toggleLocalStar(localStars, r)
        setLocalStars(res.list)
        writeLocalStars(res.list)
        setRepos(res.list.map((x) => x.repo))
        showToast(res.starred ? '已加入本地收藏' : '已取消本地收藏')
        return
      }
      const on = starredSet.has(r.full_name)
      if (multiAccounts.length > 1) {
        void openMulti(on ? 'unstar' : 'star', r)
        return
      }
      if (!client) {
        showToast('未连接令牌')
        return
      }
      try {
        await client.setStarred(r.owner, r.name, !on)
        setStarredSet((prev) => {
          const next = new Set(prev)
          if (on) next.delete(r.full_name)
          else next.add(r.full_name)
          return next
        })
        showToast(on ? '已取消 star' : '已 star')
        setStarTick((v) => v + 1)
      } catch (e) {
        showToast((e as Error).message)
      }
    },
    [starredSet, multiAccounts.length, client, openMulti, showToast, guestMode, localStars],
  )

  const runMulti = useCallback(async () => {
    const kind = multiKind
    const repo = detailRepo
    if (!kind || !repo || multiRunning) return
    const picked = usableMulti.filter((a) => multiSel.has(a.id))
    if (picked.length === 0) return

    const tasks = planMultiTasks(picked, kind, multiStates)
    setMultiRunning(true)
    setMultiResults([])
    const collected: MultiResult[] = []
    const results = await runMultiTasks(
      tasks,
      async (t) => {
        const c = await ensureClient(t.id)
        if (!c) throw new Error('令牌不可用')
        if (t.kind === 'fork') await c.createFork(repo.owner, repo.name)
        else await c.setStarred(repo.owner, repo.name, t.kind === 'star')
      },
      {
        onDone: (r) => {
          collected.push(r)
          setMultiResults([...collected])
        },
      },
    )
    setMultiRunning(false)

    const done = results.filter((r) => r.ok && !r.skipped)
    const failedAccounts = results.filter((r) => !r.ok)
    if (results.length > 0) {
      await logAudit(
        kind === 'fork' ? 'fork' : 'repo-star',
        repo.full_name,
        `${summarize(results, kind)}（成功：${done.map((r) => r.label).join('、') || '无'}${
          failedAccounts.length > 0 ? `；失败：${failedAccounts.map((r) => r.label).join('、')}` : ''
        }）`,
      )
    }
    showToast(summarize(results, kind))
    if (kind === 'fork') setForkTick((v) => v + 1)
    else setStarTick((v) => v + 1)
  }, [
    multiKind,
    detailRepo,
    multiRunning,
    usableMulti,
    multiSel,
    multiStates,
    ensureClient,
    logAudit,
    showToast,
  ])

  async function doCreateRepo(input: {
    name: string
    description: string
    private: boolean
    autoInit: boolean
  }) {
    if (!client) return
    setCreateBusy(true)
    setCreateError(null)
    try {
      const { data } = await client.createRepo(input)
      setRepos((prev) => [data, ...prev])
      setSheet('none')
      showToast(`已创建 ${data.name}`)
      void logAudit('repo-create', data.full_name, input.private ? '私有' : '公开')
    } catch (err) {
      setCreateError((err as Error).message)
    } finally {
      setCreateBusy(false)
    }
  }

  function lockVault() {
    const v = vaultRef.current
    /*
     * 锁之前把待写的响应缓存落盘。
     *
     * 落盘是攒一拍再写的（见 persist.ts），锁库正好是「这一拍结束」的时刻：
     * 不刷的话最后十几条公开响应就丢在内存里，下次冷启动又要重新拉一遍。
     * 不等它写完 —— 落盘失败也不该拦住锁屏，那才是真正的安全问题。
     */
    for (const c of Object.values(clientsRef.current)) void c.flushCache()
    wipeWorkspaces()
    // 锁屏之后这些浏览现场不该留在内存里：搜索页的结果可能带着私有仓库名
    forgetAll()
    clearSavedSearchMemory()
    clearSnoozeMemory()
    clearPrViewedMemory()
    clearOutboxMemory()
    const needsPassword = (v?.guarded ?? false) || secureMode === 'passphrase'
    v?.lock()
    setUnlocked(false)
    setNeedPass(needsPassword)
    setRecords([])
    setTokenOrder([])
    setActiveId(null)
    setClient(null)
    setRepos([])
    setSelected(new Set())
    setSelectMode(false)
    setPipelineRepo(null)
    setActiveWorkflow(null)
    setActiveRun(null)
    setDetailRepo(null)
    // 锁屏前把弹层一并收起，否则解锁后会直接弹回上次那个面板
    setSheet('none')
    setGuardSheet(null)
    setRouteStack([])
    setTab('repos')
    showToast(needsPassword ? '已锁定，需要口令解锁' : '已锁定，数据已从内存清除')
  }

  /**
   * 当前现场的快照，每次渲染同步一次。
   * activate 是 useCallback，直接依赖这七八个 state 会让它每改一个字就重建，
   * 用 ref 读即时值更省事，也不会拿到过期闭包。
   */
  const liveRef = useRef<Workspace>(emptyWorkspace(DEFAULT_SORT))
  liveRef.current = {
    routeStack,
    repos,
    snapshotAt,
    query,
    visibility,
    sort,
    unread,
    pins,
  }

  const counts = useMemo(() => {
    const c = countBy(repos)
    return {
      total: c.total,
      public: c.public,
      private: c.private,
      archived: c.archived,
      live: c.live,
    }
  }, [repos])

  const filtered = useMemo(
    () => applyPins(sortRepos(filterRepos(repos, { query, visibility }), sort), pins),
    [repos, query, visibility, sort, pins],
  )

  /** 钉/取消钉。纯本地，不碰接口，所以立即生效、失败也没得失败 */
  const toggleRepoPin = useCallback(
    async (full: string) => {
      const next = togglePin(pins, full)
      if (next === pins) {
        showToast(`最多置顶 60 个仓库，先取消几个再钉`)
        return
      }
      setPins(next)
      const kv = kvRef.current
      // 置顶是纯本地的界面偏好，不写审计：它一天能点十几次，会把真正的写操作淹掉
      if (kv && activeId) await kv.set(pinKey(activeId), serializePins(next))
      showToast(isPinned(next, full) ? `已置顶 ${full}` : `已取消置顶 ${full}`)
    },
    [pins, activeId],
  )

  /**
   * 打开数据看板。
   *
   * 看板是底栏页签，不是路由 —— 这样它和仓库/星标/热门是同一层，
   * 侧滑返回与底栏高亮都不用另写一套。从个人页进来时先弹掉路由栈那一层。
   */
  const openDashboard = useCallback(() => {
    setTabs((prev) => {
      if (prev.includes('dashboard')) return prev
      const next = TAB_DEFS.map((t) => t.key).filter((k) => k === 'dashboard' || prev.includes(k)) as TabKey[]
      if (kvRef.current) void kvRef.current.set(TABS_KEY, JSON.stringify(next))
      return next
    })
    setRouteStack([])
    setSheet('none')
    setTab('dashboard')
  }, [])

  const activeRecord = records.find((r) => r.id === activeId) ?? null

  /*
   * 令牌快过期就在首页挂一条。只看当前账号 —— 多账号下别的令牌到期不该在这屏报警。
   * 14 天是留得及续期的窗口；已过期给负数，文案换成「已过期」。
   */
  const tokenWarnDays = activeRecord ? daysUntil(activeRecord.expiresAt) : null

  /*
   * 个人 fork 的主分支更新提醒。
   *
   * 只检查自己有推送权限的 fork，比较「上游默认分支 → 自己 fork 默认分支」；
   * compare 结果按账号存放，切账号不会把上一个账号的提醒挂到新列表上。
   * 每个 fork 最多检查一次，用 3 路并发，失败不影响其它仓库。
   */
  const forkCheckTargets = useMemo(
    () => pickForkCheckTargets(repos, activeRecord?.login ?? null, 60, forkIgnored),
    [repos, activeRecord?.login, forkIgnored],
  )
  const forkTargetKey = useMemo(
    () =>
      forkCheckTargets.targets
        .map(
          (r) =>
            `${r.full_name}|${r.default_branch}|${r.parent?.full_name ?? ''}|${r.parent?.default_branch ?? ''}`,
        )
        .join(','),
    [forkCheckTargets],
  )
  const forkCompare = forkCompareState.accountId === activeId ? forkCompareState.map : {}
  const forkReminders = useMemo(
    () => buildForkReminders(repos, forkCompare, activeRecord?.login ?? null, forkIgnored),
    [repos, forkCompare, activeRecord?.login, forkIgnored],
  )
  const forkBehind = useMemo(() => {
    const map: Record<string, string> = {}
    for (const item of forkReminders) map[item.repo.full_name] = item.text
    return map
  }, [forkReminders])

  /** 已无视的复刻对象：面板底部展示与恢复用 */
  const forkIgnoredItems = useMemo(
    () => repos.filter((r) => forkIgnored.has(r.full_name.toLowerCase())),
    [repos, forkIgnored],
  )

  useEffect(() => {
    if (!ready) return
    const kv = kvRef.current
    if (!kv) return
    void kv.get(FORK_IGNORE_KEY).then((raw) => setForkIgnored(parseForkIgnore(raw)))
    void kv.get(OFFLINE_STORAGE_KEY).then((raw) => {
      if (!raw) return
      try {
        const parsed = JSON.parse(raw)
        if (parsed && typeof parsed === 'object') setOfflineRepos(parsed)
      } catch {
        /* 坏数据按空处理 */
      }
    })
  }, [ready])

  useEffect(() => {
    if (!unlocked || guestMode || !client || !activeId) {
      forkCheckSeq.current += 1
      setForkCompareState({ accountId: activeId, map: {} })
      setForkCheckSkipped(0)
      return
    }
    const targets = forkCheckTargets.targets
    setForkCheckSkipped(forkCheckTargets.skipped)
    if (targets.length === 0) {
      forkCheckSeq.current += 1
      setForkCompareState({ accountId: activeId, map: {} })
      return
    }
    const mine = ++forkCheckSeq.current
    let cancelled = false
    const c = client
    void (async () => {
      const map: Record<string, CompareResult> = {}
      const fullByRepo: Record<string, Repo> = {}
      let index = 0
      async function worker() {
        while (!cancelled && index < targets.length) {
          let repo = targets[index]
          index += 1
          /*
           * /user/repos 返回的 fork 经常不带 parent（实测账号下 10 个 fork 全部
           * parent=null）。直接跳过会让首页提醒永远为空，所以先补拉完整仓库，
           * 拿到 parent 后再 compare，并把完整对象写回列表供提醒渲染使用。
           */
          if (!repo.parent) {
            try {
              const { data } = await c.repo(repo.owner, repo.name)
              if (data) {
                repo = data
                fullByRepo[repo.full_name] = repo
              }
            } catch {
              // 拉不到完整仓库就跳过这一条，不影响其它 fork
              continue
            }
          }
          const parent = repo.parent
          if (!parent) continue
          try {
            const { data } = await c.compareUpstream(
              repo.owner,
              repo.name,
              parent.owner,
              parent.default_branch,
              repo.default_branch,
              false,
            )
            map[repo.full_name] = data
          } catch {
            /* 单个 fork 比较失败不挡住其它提醒；详情页打开时还会再查一次 */
          }
        }
      }
      await Promise.all([worker(), worker(), worker()])
      if (cancelled || forkCheckSeq.current !== mine) return
      if (Object.keys(fullByRepo).length > 0) {
        setRepos((prev) => prev.map((r) => fullByRepo[r.full_name] ?? r))
      }
      setForkCompareState({ accountId: activeId, map })
    })()
    return () => {
      cancelled = true
    }
  }, [unlocked, guestMode, client, activeId, forkTargetKey, forkTick])

  /**
   * 首次进入主界面时自动拉一次。
   *
   * 放在 ready 之后而不是启动初始化里：初始化那段在口令屏之前跑，
   * 那会儿弹层会被口令屏盖住，等解锁完公告已经「弹过」了，等于永远看不到。
   *
   * **必须已导入账号才弹**。这一条是踩出来的：`unlocked` 只代表保险库解开了，
   * 空库（第一次装 App）同样是 unlocked，于是公告弹层盖在首屏上，
   * 而首屏唯一的入口就是左上角头像 —— `.mask` 把点击全吃了，
   * 用户卡在「既不能导入令牌，也不知道要点哪里」的死局里。
   * 公告的定位是「提醒已经在用旧版的人」，不是新手引导，所以让位。
   * 没账号时不弹也不丢：令牌导入后 activeRecord 就位，这个 effect 会再跑一次。
   */
  useEffect(() => {
    if (!ready || !unlocked || !activeRecord || noticeBootRef.current) return
    noticeBootRef.current = true
    void (async () => {
      const kv = kvRef.current
      const lastRaw = kv ? await kv.get(NOTICE_FETCH_KEY) : null
      const lastAt = lastRaw ? Number(lastRaw) : null
      if (!shouldFetch(lastAt, Date.now())) {
        // 节流期内不拉网络：本地已经有的列表继续用，没拉过就是空，不弹
        return
      }
      const { list, error } = await fetchNotices()
      if (error) return
      setNotices(list)
      if (kvRef.current) void kvRef.current.set(NOTICE_FETCH_KEY, String(Date.now()))
      /*
       * ack 用 ref 里的实时值，不用闭包里那份。
       *
       * 这个 effect 故意不把 noticeAck 放进依赖（点「知道了」不该触发重拉），
       * 于是闭包捕获的是启动那一刻的数组。正常路径下启动初始化已经 setNoticeAck 过，
       * 两者相同；但口令库走「未解锁 → 解锁」时 effect 会二次触发，
       * 闭包与 state 就未必同步了。读 ref 是最省事且不会错的写法。
       */
      const acked = noticeAckRef.current
      if (activeNotices(list, { version: APP_VERSION, acked }).length) setSheet('notice')
    })()
    // noticeAck 故意不进依赖：它在启动那一瞬间取初值即可，
    // 点「知道了」不该触发重拉
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, unlocked, activeRecord])

  /** 按优先级排好的令牌，保险库与账号面板共用同一份顺序 */
  const orderedRecords = useMemo(() => orderRecords(records, tokenOrder), [records, tokenOrder])

  /** 当前路由指向的仓库对象。列表里有就用真的，没有就造一个最小的 */
  const routeRepo = useMemo<Repo | null>(() => {
    const ref = route ? repoOf(route) : null
    if (!ref) return null
    return repos.find((r) => r.full_name === `${ref.owner}/${ref.repo}`) ?? makeRepo(ref.owner, ref.repo)
  }, [route, repos])

  // 进入流水线页默认选最近推送的仓库，省得每次都要先挑一遍
  const onPipelines = route?.kind === 'actions' || tab === 'pipelines'
  useEffect(() => {
    if (!onPipelines) return
    if (pipelineRepo && repos.some((r) => r.full_name === pipelineRepo.full_name)) return
    if (repos.length > 0) setPipelineRepo(repos[0])
  }, [onPipelines, pipelineRepo, repos])

  /**
   * 底栏点了某一格。
   *
   * 点击与拖动松手共用这一条 —— 原来 pipelines 的特判写在 onClick 里，
   * 拖动松手如果另写一遍，迟早有一处漏掉（流水线是二级页，走 go 会切到空页签）。
   */
  function enterTab(next: Tab) {
    if (next === 'pipelines') openPipelines(pipelineRepo ?? repos[0] ?? null)
    else go(next)
  }

  /*
   * 底栏拖动切换。
   *
   * 参考的是 KernelSU 浮动底栏那套手感：按住滑块横向拖，松手吸附到最近一格，
   * 拖过两端时整条胶囊被拉出去几像素再弹回（橡皮筋）。
   *
   * 四个约束：
   * 1. 每帧只改 DOM，不 setState —— 这个组件一次渲染要重算几百行列表，拖动必卡；
   * 2. 6px + 横向为主才算拖 —— 竖着划是滚页面，不能因为手指抖两下就把页签划走；
   * 3. iOS 档不接管 —— 那一档没有滑块，拖了没有任何反馈，等于把点击吞掉；
   * 4. **不用 setPointerCapture** —— 它会把随后的 click 也重定向到 nav，
   *    按钮从此点不动（踩过：加了 capture 后三个页签全点不着）。
   *    改成在 window 上挂一次性的 pointermove / pointerup。
   */
  function tabPointerDown(e: ReactPointerEvent<HTMLElement>) {
    if (appearance.tabbar === 'ios' || e.button !== 0) return
    const nav = tabNavRef.current
    const hit = (e.target as HTMLElement).closest('button')
    if (!nav || !hit || !nav.contains(hit)) return
    const btns = Array.from(nav.querySelectorAll<HTMLButtonElement>('button'))
    const idx = btns.indexOf(hit as HTMLButtonElement)
    // 只有一格时不接管：拖也没地方去，还会把点击的 :active 提前打断
    if (idx < 0 || btns.length < 2) return
    const b = btns[idx]
    const d = {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      /*
       * 滑块的 left 是 0，按钮的 offsetLeft 已经含了 padding —— 两者同基准，
       * 直接把 offsetLeft 当 translateX 用。不要减 padding：减了就会在
       * 第一格与最后一格各差 4px（看起来像滑块没对齐）。
       */
      base: b.offsetLeft,
      min: b.offsetLeft - idx * b.offsetWidth,
      tw: b.offsetWidth,
      x: b.offsetLeft,
      moved: false,
    }
    tabDragRef.current = d
    nav.setAttribute('data-press', '1')

    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== d.id) return
      const dx = ev.clientX - d.startX
      const dy = ev.clientY - d.startY
      if (!d.moved) {
        if (Math.abs(dx) < 6 || Math.abs(dx) <= Math.abs(dy)) return
        d.moved = true
        // 一旦确认是拖动，就不要再演「按下」那一套：图标放大是给点击的反馈，
        // 拖起来以后它在原地涨着，滑块却走了，像两个东西各干各的
        nav.removeAttribute('data-press')
        nav.setAttribute('data-drag', '1')
      }
      const n = nav.querySelectorAll('button').length
      const max = d.min + (n - 1) * d.tw
      const raw = d.base + dx
      d.x = Math.min(max, Math.max(d.min, raw))
      // 直接写样式：这一行是拖动帧率的全部开销
      const pill = nav.querySelector<HTMLElement>('.tab-dragpill')
      if (pill) {
        pill.style.width = `${d.tw}px`
        pill.style.transform = `translateX(${d.x}px)`
      }
      /*
       * 越界橡皮筋：整条胶囊最多被拉出去 4px。
       * 系数 0.12 是「手感比例」—— 手指划出去 30px，底栏只动 3.6px，
       * 再多就会像底栏自己在跑，而不是被拖到头。
       */
      const over = raw < d.min ? raw - d.min : raw > max ? raw - max : 0
      nav.style.setProperty('--panel-x', `${Math.max(-4, Math.min(4, over * 0.12))}px`)
      ev.preventDefault()
    }

    const end = (ev: PointerEvent) => {
      if (ev.pointerId !== d.id) return
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
      tabDragRef.current = null
      nav.removeAttribute('data-press')
      nav.removeAttribute('data-drag')
      nav.style.removeProperty('--panel-x')
      if (!d.moved) return
      // pointerup 之后浏览器会把 click 补发到松手那一格，锁 400ms 挡住重复切换
      tabClickLock.current = performance.now() + 400
      const i = Math.max(0, Math.min(tabs.length - 1, Math.round((d.x - d.min) / d.tw)))
      const key = tabs[i]
      /*
       * 先把落点交给融球（它从 originX 接着滑），再切页签 ——
       * 两个 setState 在同一批里，渲染一次，动画起点就是手指松开的位置。
       */
      setTabDragOrigin(d.x + d.tw / 2)
      /* 落点和起点不同：重排页签顺序，不改当前页签；落点相同才切页签 */
      if (idx !== i && i >= 0 && i < tabs.length) {
        const next = moveTab(tabs, idx, i)
        setTabs(next)
        if (kvRef.current) void kvRef.current.set(TABS_KEY, JSON.stringify(next))
        return
      }
      if (key && key !== tab) enterTab(key)
    }

    window.addEventListener('pointermove', move, { passive: false })
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
  }

  function go(next: Tab) {
    /*
     * 切页签等于「重新开始这一页」：热门/星标留下的搜索词与筛选不跟过去。
     * 只有「被路由顶掉」（点进仓库、Issue…）才留着 —— 那是同一次浏览，
     * 退回来要原样，见 HotPage / StarsPage 里的 useKeptState。
     */
    if (next !== tab) {
      if (tab === 'hot') forgetPrefix('hotview:')
      if (tab === 'stars') forgetPrefix('starsview:')
    }
    const from = tabs.indexOf(tab)
    const to = tabs.indexOf(next)
    setTab(next)
    setRouteStack([])
    /*
     * 手表上补一段横滑入场：屏幕小，内容瞬间替换会分不清是点了底栏还是滑了一下。
     * 等一帧再播 —— React 这时候才把新页面提交上去，动画要作用在换过内容的节点上。
     */
    if (watchOn && from >= 0 && to >= 0 && from !== to) {
      const dir: -1 | 1 = to > from ? 1 : -1
      requestAnimationFrame(() => slidePageIn(dir))
    }
  }

  /*
   * 手表横向手势。
   *
   * 圆屏没有实体返回键，屏幕边缘的系统手势在 WebView 里时常被页面滚动吃掉；
   * 左右切页签也只靠底栏三个小图标，手指按不准。所以补一层页面级手势：
   *
   * - 二级页面右滑 = 返回上一级（和物理返回键同一套 applyBack，弹层会被逐层收掉）；
   * - 主界面左右滑 = 切上 / 下一个页签，顺序跟底栏一致。
   *
   * 弹层打开时把深度伪造成 1：此时右滑该关弹层，而不是在弹层底下换页签。
   */
  const watchOverlay = sheet !== 'none' || selectMode || activeWorkflow !== null
  // 底栏跟着列表滚动收起，把 34px 高度还给内容
  useWatchDock(watchOn && unlocked)

  useWatchSwipe(
    unlocked,
    {
      depth: routeStack.length > 0 || watchOverlay ? 1 : 0,
      tabIndex: tabs.indexOf(tab),
      tabCount: tabs.length,
    },
    (kind) => {
      if (kind === 'back') {
        applyBack()
        return
      }
      const next = tabs[tabs.indexOf(tab) + (kind === 'next' ? 1 : -1)]
      if (!next) return
      if (next === 'pipelines') openPipelines(pipelineRepo ?? repos[0] ?? null)
      else go(next)
    },
    // 手机边缘留给系统返回手势，内容区左右滑与手表一致
    { edgeGuard: !watchOn },
  )

  // 简介机翻：只翻当前列表前 30 条 + 正在看的详情，结果按 full_name 索引。
  // 钩子必须放在口令屏 / 锁定屏的提前 return 之前，否则钩子数量会不固定。
  const descItems = useMemo(() => pickDescItems(filtered, 30, detailRepo), [filtered, detailRepo])

  // 热门 / 星标各自持有列表，所以把这套参数整包传下去，由页面自己翻可见的那几十行
  const descOpts = useMemo<DescOptions>(
    () => ({
      enabled: scope.desc,
      channel: translateChannel,
      target: translateTarget,
      azureKey,
      store: translateStore,
    }),
    [scope.desc, translateChannel, translateTarget, azureKey, translateStore],
  )

  const descZh = useDescTranslation(descItems, descOpts)

  if (!ready) {
    return (
      <div className="app">
        <div className="empty">正在初始化…</div>
      </div>
    )
  }

  if (bootError) {
    return (
      <div className="app">
        <div className="center-screen">
          <div className="logo-mark">
            <Icon name="warn" size={22} />
          </div>
          <h1 className="title">无法打开保险库</h1>
          <p className="muted">{bootError}</p>
          <p className="muted" style={{ marginTop: 10, fontSize: 10.5 }}>
            数据仍在本机，先别卸载重装。设备密钥缺失通常来自清除应用数据或换机迁移；若确认用不到旧数据，卸载重装会建一个新的空库。
          </p>
        </div>
      </div>
    )
  }

  if (!unlocked) {
    return needPass ? (
      <UnlockScreen
        busy={busy}
        error={authError}
        canMigrate={secureMode === 'passphrase'}
        onSubmit={(pass) => void handleUnlock(pass)}
        onMigrate={(pass) => void handleMigrate(pass)}
      />
    ) : (
      <LockedScreen busy={busy} onResume={() => void resumeVault()} />
    )
  }

  // 当前镜像的实测速度；换站后按站点取，没测过就空着。
  // 注意不能写成 useMemo —— 这行在口令屏/锁定屏的提前 return 之后，钩子数量会不固定
  const currentSpeed = (() => {
    const cur = normalizeBase(mirror).toLowerCase()
    const hit = probe.results.find((r) => normalizeBase(r.base).toLowerCase() === cur)
    return hit?.status === 'ok' ? hit.kbps : null
  })()

  return (
    <AuthImageProvider client={client}>
      <div className={route ? 'app' : 'app with-tabs'}>
        {/*
        页面区套一层错误边界，底栏留在外面：某个页面因为脏数据崩掉时，
        导航还在，用户能退出去，而不是整屏白掉只能杀进程。
        切路由或切页签都会换 resetKey，错误状态自动清空。
      */}
        <Boundary resetKey={route ? routeKey(route) : `tab:${tab}`} onBack={route ? popTo : undefined}>
          {!route && tab === 'repos' && (
            <RepoList
              repos={filtered}
              loading={loadingRepos}
              error={repoError}
              query={query}
              onQuery={setQuery}
              visibility={visibility}
              onVisibility={setVisibility}
              counts={counts}
              selectMode={selectMode}
              selected={selected}
              onToggleSelect={toggleSelect}
              onEnterSelect={() => setSelectMode(true)}
              onExitSelect={() => {
                setSelectMode(false)
                setSelected(new Set())
              }}
              onRefresh={() => {
                if (guestMode) {
                  setRepos(localStars.map((x) => x.repo))
                  return
                }
                if (client) {
                  void loadRepos(client, activeId, true)
                  // 顺手重新检查个人 fork 的主分支是否有更新
                  setForkTick((v) => v + 1)
                }
              }}
              hasToken={!guestMode && records.length > 0}
              guest={guestMode}
              account={
                guestMode
                  ? '游客模式 · 本地收藏'
                  : activeRecord
                    ? activeRecord.login
                      ? `@${activeRecord.login}`
                      : activeRecord.name
                    : null
              }
              avatarUrl={guestMode ? null : (activeRecord?.avatarUrl ?? null)}
              onOpenProfile={() => pushTo({ kind: 'profile' })}
              onOpenAccounts={() => setSheet('accounts')}
              accountCount={guestMode ? 0 : records.length}
              unread={guestMode ? 0 : unread}
              onOpenNotifications={guestMode ? undefined : () => pushTo({ kind: 'notifications' })}
              descZh={descZh}
              onOpenRepo={(r) => openDetail(r)}
              tokenDays={
                guestMode ? null : tokenWarnDays !== null && tokenWarnDays <= 14 ? tokenWarnDays : null
              }
              onOpenTokens={() => pushTo({ kind: 'tokens' })}
              updateVersion={updateResult?.hasUpdate ? (updateResult.info?.version ?? null) : null}
              updateBeta={!!updateResult?.info?.prerelease}
              onOpenUpdate={() => void runCheck(true)}
              sort={sort}
              onOpenSort={() => setSheet('sort')}
              snapshotAt={snapshotAt}
              pins={pins}
              onTogglePin={(r) => void toggleRepoPin(r.full_name)}
              pkgBadges={pkgBadges}
              starred={guestMode ? localStarSet : starredSet}
              onStar={(r) => void quickStar(r)}
              forkBehind={guestMode ? undefined : forkBehind}
              forkReminders={guestMode ? undefined : forkReminders}
              forkCheckSkipped={guestMode ? 0 : forkCheckSkipped}
              onSyncFork={guestMode ? undefined : syncOwnFork}
              forkIgnoredList={guestMode ? undefined : forkIgnoredItems}
              releaseAlerts={releaseAlerts}
              onDismissReleaseAlert={(full) => setReleaseAlerts((cur) => cur.filter((x) => x.repo !== full))}
              onIgnoreFork={guestMode ? undefined : ignoreFork}
              onRestoreFork={guestMode ? undefined : restoreFork}
              onToast={showToast}
              dl={bgDl}
              onOpenDownload={() => {
                if (downloadTarget) {
                  setSheet('download')
                  return
                }
                setSheet('dlHistory')
                showToast('下载在后台进行，完成后会出现在这里')
              }}
              onCreate={() => {
                setCreateError(null)
                setSheet('create')
              }}
              canCreate={!!client && !guestMode}
            />
          )}

          {!route && tab === 'stars' && guestMode && (
            <LocalStarsPage
              items={localStars}
              accounts={syncAccounts}
              writeStarred={writeStarredForAccount}
              onSyncFinished={onLocalSyncFinished}
              onToast={showToast}
              onOpenRepo={(r) => openDetail(r)}
              onUnstar={(r) => void quickStar(r)}
            />
          )}

          {!route && tab === 'stars' && !guestMode && (
            <StarsPage
              client={client}
              login={activeRecord?.login ?? null}
              accountId={activeRecord?.id ?? null}
              kv={kvRef.current}
              registerBack={registerLocalBack}
              accounts={syncAccounts}
              loadAccountStarred={loadAccountStarred}
              writeStarred={writeStarredForAccount}
              onStarSyncFinished={onStarSyncFinished}
              descOpts={descOpts}
              onOpenRepo={(r) => openDetail(r)}
              onToast={showToast}
              onUnstarred={(fullName) => {
                setRepos((prev) =>
                  prev.map((r) =>
                    r.full_name === fullName
                      ? {
                          ...r,
                          stargazers_count: Math.max(0, r.stargazers_count - 1),
                        }
                      : r,
                  ),
                )
                setDetailRepo((cur) =>
                  cur && cur.full_name === fullName
                    ? {
                        ...cur,
                        stargazers_count: Math.max(0, cur.stargazers_count - 1),
                      }
                    : cur,
                )
              }}
            />
          )}

          {!route && tab === 'dashboard' && guestMode && (
            <div className="page">
              <div className="empty">
                <b>无令牌模式没有数据看板</b>
                看板统计的是登录账号的仓库与提交；到设置里关掉无令牌模式即可查看。
              </div>
            </div>
          )}

          {!route && tab === 'dashboard' && !guestMode && (
            <DashboardPage
              client={client}
              login={activeRecord?.login ?? null}
              isSelf
              kv={kvRef.current}
              tokenId={activeId ?? null}
              onOpenRepo={(full) => {
                const [owner, repo] = full.split('/')
                if (!owner || !repo) return
                pushTo({ kind: 'repo', owner, repo, tab: 'code' })
              }}
              onOpenArchived={() => {
                setTab('repos')
                setVisibility('archived')
                showToast('已切到归档仓库')
              }}
            />
          )}

          {!route && tab === 'hot' && (
            <HotPage
              client={client ?? guestClient}
              fallback={guestClient}
              readOnly={!client}
              kv={kvRef.current}
              tokenId={activeId ?? GUEST_ID}
              descOpts={descOpts}
              onOpenRepo={(r) => openDetail(r)}
              onOpenShop={() => setSheet('apkstore')}
              onOpenSearch={() => pushTo({ kind: 'search' })}
              onToast={showToast}
              onOpenLink={(url) =>
                void openExternal(url).catch((err: Error) => showToast(err.message || '没有可用的浏览器'))
              }
            />
          )}

          {route?.kind === 'profile' && (
            <ProfilePage
              login={activeRecord?.login ?? null}
              accountName={activeRecord?.name ?? null}
              avatarUrl={activeRecord?.avatarUrl ?? null}
              repoCount={repos.length}
              tokenCount={records.length}
              auditCount={audit.length}
              accountCount={records.length}
              onOpenAccounts={() => setSheet('accounts')}
              version={APP_VERSION}
              latestVersion={updateResult?.latest ?? null}
              hasUpdate={!!updateResult?.hasUpdate}
              latestIsBeta={!!updateResult?.info?.prerelease}
              onBack={popTo}
              onOpenTokens={() => pushTo({ kind: 'tokens' })}
              onOpenSettings={() => pushTo({ kind: 'settings' })}
              onOpenAudit={() => pushTo({ kind: 'audit' })}
              onOpenNotifications={() => pushTo({ kind: 'notifications' })}
              onOpenFeed={() => pushTo({ kind: 'feed' })}
              onOpenOffline={() => pushTo({ kind: 'offline' })}
              unreadCount={unread}
              onOpenSearch={() => pushTo({ kind: 'search' })}
              onOpenMe={() => {
                if (activeRecord?.login) pushTo({ kind: 'user', login: activeRecord.login })
                else showToast('还没有读到登录名')
              }}
              onOpenDashboard={openDashboard}
              onOpenGists={() => pushTo({ kind: 'gists' })}
              onOpenAbout={() => pushTo({ kind: 'about' })}
              onExportStars={() => void exportLocalStars()}
              onImportStars={() => void importLocalStars()}
              onOpenFeedback={() => setSheet('feedback')}
              onCheckUpdate={() => void runCheck(true)}
              onLock={lockVault}
              noticeCount={noticeList.length}
              onOpenNotices={openNotices}
            />
          )}

          {route?.kind === 'settings' && (
            <SettingsPage
              baseUrl={baseUrl}
              login={activeRecord?.login ?? null}
              guestMode={guestMode}
              onGuestMode={(on) => void changeGuestMode(on)}
              tokenCount={records.length}
              repoCount={repos.length}
              auditCount={audit.length}
              version={APP_VERSION}
              mirror={mirror}
              updateCheckedAt={updateCheckedAt}
              latestVersion={updateResult?.latest ?? null}
              hasUpdate={!!updateResult?.hasUpdate}
              latestIsBeta={!!updateResult?.info?.prerelease}
              updateMode={updateMode}
              onUpdateMode={changeUpdateMode}
              acctPref={acctPref}
              onAcctPref={changeAcctPref}
              themePref={themePref}
              resolvedTheme={resolvedTheme}
              onTheme={changeTheme}
              fontPref={fontPref}
              onFont={changeFont}
              appearance={appearance}
              onAppearance={changeAppearance}
              native={apkNative}
              fullscreen={fullscreen}
              onFullscreen={changeFullscreen}
              downloadMode={downloadMode}
              dlParts={dlParts}
              onDlParts={changeDlParts}
              dlSaveDir={dlSaveDir}
              onDlSaveDir={changeDlSaveDir}
              dlKeepApk={dlKeepApk}
              onDlKeepApk={changeDlKeepApk}
              notifyVisible={notifyVisible}
              onOpenNotifySettings={() => void openNotifySettings()}
              onDownloadMode={changeDownloadMode}
              clipOpen={clipOpen}
              onClipOpen={changeClipOpen}
              scope={scope}
              onScope={(next) => {
                setScope(next)
                if (kvRef.current) void kvRef.current.set(TRANSLATE_SCOPE_KEY, JSON.stringify(next))
                showToast(
                  next.readme || next.desc || next.release || next.issue
                    ? `翻译范围：${[
                        next.readme ? '自述' : '',
                        next.desc ? '简介' : '',
                        next.release ? '发行说明' : '',
                        next.issue ? 'Issue/PR' : '',
                      ]
                        .filter(Boolean)
                        .join('、')}`
                    : '已关闭机翻',
                )
              }}
              target={translateTarget}
              onTarget={(t) => {
                setTranslateTarget(t)
                if (kvRef.current) void kvRef.current.set(TRANSLATE_TARGET_KEY, t)
                showToast(`译文语言改为${t}`)
              }}
              translateChannel={translateChannel}
              onTranslateChannel={(ch) => {
                setTranslateChannel(ch)
                if (kvRef.current) void kvRef.current.set(TRANSLATE_CHANNEL_KEY, ch)
                showToast(`翻译通道已切换`)
              }}
              azureKey={azureKey}
              onAzureKey={(key) => {
                setAzureKey(key)
                if (kvRef.current) void kvRef.current.set(AZURE_KEY, key)
                showToast(key ? '微软翻译密钥已保存' : '已清除微软翻译密钥')
              }}
              tabs={tabs}
              onToggleTab={(key) => {
                const next = toggleTab(tabs, key)
                if (next === tabs) {
                  showToast('底栏至少要留一个入口')
                  return
                }
                setTabs(next)
                setTab((cur) => fallbackTab(next, cur))
                if (kvRef.current) void kvRef.current.set(TABS_KEY, JSON.stringify(next))
              }}
              secureMode={secureMode}
              guarded={guarded}
              onSetGuard={() => {
                setGuardError(null)
                setGuardSheet('set')
              }}
              onChangeGuard={() => {
                setGuardError(null)
                setGuardSheet('change')
              }}
              onClearGuard={() => {
                setGuardError(null)
                setGuardSheet('clear')
              }}
              onMigrate={() => {
                setGuardError(null)
                setGuardSheet('migrate')
              }}
              revealSet={revealSet}
              onSetReveal={() => {
                setRevealError(null)
                setRevealMode('set')
                setSheet('reveal')
              }}
              onClearReveal={() => {
                setRevealError(null)
                setRevealMode('clear')
                setSheet('reveal')
              }}
              onOpenBackup={() => setSheet('backup')}
              mirrorAuto={mirrorAuto}
              mirrorSpeed={currentSpeed}
              mirrorCheckedAt={probe.at}
              mirrorCustom={mirrorStore.custom.filter((c) => !c.default).length}
              mirrorChanged={Object.keys(mirrorStore.overrides).length}
              dlCount={dlHistory.length}
              onOpenHistory={() => void openDlHistory()}
              onOpenMirrors={() => openMirrors('none')}
              onOpenTokens={() => pushTo({ kind: 'tokens' })}
              onBack={popTo}
              onCheckUpdate={() => void runCheck(true)}
              onSaveBaseUrl={(url) => void saveBaseUrl(url)}
              onLock={lockVault}
              onOpenAudit={() => pushTo({ kind: 'audit' })}
              onClearAudit={() => {
                if (!kvRef.current) return
                void clearAudit(kvRef.current).then(() => {
                  setAudit([])
                  showToast('审计日志已清空')
                })
              }}
            />
          )}

          {route?.kind === 'tokens' && (
            <TokenVault
              records={orderedRecords}
              activeId={activeId}
              checking={checking}
              onActivate={(id) => void activate(id)}
              onAdd={() => {
                setAddError(null)
                setSheet('add')
              }}
              onOpenCreateToken={openTokenCreate}
              onRemove={(id) => void removeToken(id)}
              onCheck={(id) => void checkToken(id)}
              onOpenSecret={openSecret}
              onMoveUp={raiseTokenPriority}
              quota={quota}
              onBack={popTo}
            />
          )}

          {route?.kind === 'audit' && (
            <AuditLog
              entries={audit}
              onBack={popTo}
              onClear={() => {
                if (!kvRef.current) return
                void clearAudit(kvRef.current).then(() => {
                  setAudit([])
                  showToast('审计日志已清空')
                })
              }}
            />
          )}

          {route?.kind === 'about' && (
            <AboutPage
              onBack={popTo}
              onOpenLink={(url) => {
                // 外链统一走系统浏览器：关于页里的官网 / 仓库 / 反馈都不该把当前页面顶掉
                void openExternal(url).catch((err: Error) => showToast(err.message || '没有可用的浏览器'))
              }}
            />
          )}

          {route?.kind === 'repo' && (
            <RepoPage
              registerBack={registerLocalBack}
              client={client ?? guestClient}
              readOnly={guestMode}
              owner={route.owner}
              repo={route.repo}
              tab={route.tab ?? 'code'}
              reloadKey={pageTick}
              mirror={mirror}
              descOpts={descOpts}
              onOpenActions={(repo) => {
                // 仓库主页缺 star / 编辑简介 / 归档 / 删除这些动作，统一收到详情面板里。
                // 用 RepoPage 刚拉到的 meta，而不是路由里的对象 —— 后者可能是 makeRepo，
                // 没有 permissions，面板会当成「别人的仓库」把管理动作全藏掉
                openDetail(repo)
              }}
              onToast={showToast}
              onBack={popTo}
              onTab={(t) => {
                if (t === 'actions') {
                  openPipelines(routeRepo)
                  return
                }
                replaceTopTo({
                  kind: 'repo',
                  owner: route.owner,
                  repo: route.repo,
                  tab: t,
                })
              }}
              onOpenIssue={(n) =>
                pushTo({
                  kind: 'issue',
                  owner: route.owner,
                  repo: route.repo,
                  number: n,
                })
              }
              onOpenExternal={(url) => {
                void openExternal(url).catch((err: Error) => showToast(err.message))
              }}
              onOpenPull={(n) =>
                pushTo({
                  kind: 'pull',
                  owner: route.owner,
                  repo: route.repo,
                  number: n,
                })
              }
              onSearch={() => pushTo({ kind: 'search', repo: `${route.owner}/${route.repo}` })}
              me={activeRecord?.login ?? null}
              onOpenDir={(path) =>
                pushTo({
                  kind: 'code',
                  owner: route.owner,
                  repo: route.repo,
                  path,
                })
              }
              onOpenFile={(path) =>
                pushTo({
                  kind: 'code',
                  owner: route.owner,
                  repo: route.repo,
                  path,
                })
              }
              onOpenRefs={() => pushTo({ kind: 'refs', owner: route.owner, repo: route.repo })}
              onOpenHome={() =>
                pushTo({
                  kind: 'code',
                  owner: route.owner,
                  repo: route.repo,
                  path: '',
                })
              }
              // 不带 ref：不传 sha 拿到的就是默认分支，和「浏览」页的请求同键、共用缓存
              onHistory={() =>
                pushTo({
                  kind: 'commits',
                  owner: route.owner,
                  repo: route.repo,
                })
              }
              onNewFile={() =>
                pushTo({
                  kind: 'edit',
                  owner: route.owner,
                  repo: route.repo,
                  path: '',
                  isNew: true,
                })
              }
              onOpenReadme={() => {
                if (routeRepo) setDetailRepo(routeRepo)
                setSubReturn('none')
                setSheet('readme')
              }}
              onOpenReleases={(tag) => {
                if (routeRepo) setDetailRepo(routeRepo)
                setReleaseFocus(tag ?? null)
                setSubReturn('none')
                setSheet('releases')
              }}
              onOpenForks={() => {
                if (routeRepo) {
                  setDetailRepo(routeRepo)
                  setForksRepo(routeRepo)
                }
                setSubReturn('none')
                setSheet('forks')
              }}
              onOpenWorkflows={() => openPipelines(routeRepo)}
              onOpenSettings={() => pushTo({ kind: 'admin', owner: route.owner, repo: route.repo })}
              onOpenOwner={() => pushTo({ kind: 'user', login: route.owner })}
              onDownloadArchive={(ref) =>
                requestDownload(
                  archiveTarget({
                    mirror,
                    owner: route.owner,
                    repo: route.repo,
                    ref,
                  }),
                  'none',
                )
              }
              onCompose={() =>
                void openCompose(
                  route.tab === 'pulls' ? 'pull' : 'issue',
                  route.owner,
                  route.repo,
                  routeRepo?.default_branch ?? 'main',
                )
              }
            />
          )}

          {route?.kind === 'admin' && routeRepo && (
            <RepoAdminPage
              client={client}
              repo={routeRepo}
              onBack={popTo}
              onToast={showToast}
              onChanged={(next) => {
                patchRepo(next)
                if (next.name !== routeRepo.name) {
                  // 改名后地址变了，把栈顶换成新名字，否则返回上一层会回到 404
                  replaceTopTo({
                    kind: 'repo',
                    owner: next.owner,
                    repo: next.name,
                    tab: 'code',
                  })
                }
              }}
            />
          )}

          {route?.kind === 'issue' && (
            <IssuePage
              client={client ?? guestClient}
              owner={route.owner}
              repo={route.repo}
              number={route.number}
              login={activeRecord?.login ?? null}
              mirror={mirror}
              autoTranslate={scope.issue}
              channel={translateChannel}
              target={translateTarget}
              azureKey={azureKey}
              store={translateStore}
              onBack={popTo}
              onToast={showToast}
              onOpenUser={(login) => pushTo({ kind: 'user', login })}
              onOpenRoute={pushTo}
            />
          )}

          {route?.kind === 'pull' && (
            <PullPage
              client={client ?? guestClient}
              owner={route.owner}
              repo={route.repo}
              number={route.number}
              login={activeRecord?.login ?? null}
              mirror={mirror}
              autoTranslate={scope.issue}
              channel={translateChannel}
              target={translateTarget}
              azureKey={azureKey}
              store={translateStore}
              kv={kvRef.current}
              tokenId={activeId ?? GUEST_ID}
              onBack={popTo}
              onToast={showToast}
              onOpenUser={(login) => pushTo({ kind: 'user', login })}
              onOpenRoute={pushTo}
              onOpenCommit={(sha) =>
                pushTo({
                  kind: 'commit',
                  owner: route.owner,
                  repo: route.repo,
                  sha,
                })
              }
            />
          )}

          {route?.kind === 'code' && (
            <CodePage
              registerBack={registerLocalBack}
              client={client ?? guestClient}
              readOnly={guestMode}
              owner={route.owner}
              repo={route.repo}
              path={route.path}
              ref={route.ref}
              initialFind={route.find}
              startRaw={route.raw === true}
              mirror={mirror}
              /*
            md 正文里的链接一律交给 `openDocLink` 判：同仓库的另一个 md 就地换，
            别的（图片、代码、目录、外站）它返回 false，落回原来的 route / 外链。
            以前这里只给了 `onOpenDoc`，而那条路是「直接换页」—— 不看 probe，
            渲染期一试探就把文档自己点走了。
          */
              onOpenLink={(href, probe) => openDocLink(route, href, mirror, probe)}
              onOpenDoc={(d) => {
                // 从文件列表点开的 md 里再点一个 md：整页换成那份文档，
                // 栈顶的 code 路由被替换 —— 返回一次回到仓库，再返回才离开。
                // 不在这里原地「换内容」：这一页的顶栏标题、面包屑、提交历史都还
                // 是按旧路径算的，换内容会让它们全部对不上。
                // 用 replaceTop：这一页还在看同一个仓库，换文件不改变「第几层」
                replaceTopTo({
                  kind: 'doc',
                  owner: d.owner,
                  repo: d.repo,
                  path: d.path,
                  ...(d.ref ? { ref: d.ref } : {}),
                  ...(d.hash ? { anchor: d.hash } : {}),
                })
              }}
              onBack={popTo}
              onToast={showToast}
              onOpenDir={(path) =>
                pushTo({
                  kind: 'code',
                  owner: route.owner,
                  repo: route.repo,
                  path,
                  ref: route.ref,
                })
              }
              onOpenFile={(path) =>
                pushTo({
                  kind: 'code',
                  owner: route.owner,
                  repo: route.repo,
                  path,
                  ref: route.ref,
                })
              }
              onEdit={(path, sha) =>
                pushTo({
                  kind: 'edit',
                  owner: route.owner,
                  repo: route.repo,
                  path,
                  sha,
                  ref: route.ref,
                })
              }
              onNewFile={(dir) =>
                pushTo({
                  kind: 'edit',
                  owner: route.owner,
                  repo: route.repo,
                  path: dir,
                  isNew: true,
                  ref: route.ref,
                })
              }
              onPickRef={() => pushTo({ kind: 'refs', owner: route.owner, repo: route.repo })}
              onHistory={(path) =>
                pushTo({
                  kind: 'commits',
                  owner: route.owner,
                  repo: route.repo,
                  path,
                  ref: route.ref,
                })
              }
              onOpenCommit={(sha) =>
                pushTo({
                  kind: 'commit',
                  owner: route.owner,
                  repo: route.repo,
                  sha,
                })
              }
            />
          )}

          {route?.kind === 'doc' && (
            <>
              <PageHeader
                title={
                  route.path.includes('/') ? route.path.slice(route.path.lastIndexOf('/') + 1) : route.path
                }
                sub={
                  <span className="mono">
                    {route.owner}/{route.repo} · {route.ref || '默认分支'}
                  </span>
                }
                onBack={popTo}
                right={
                  <button
                    className="icon-btn"
                    onClick={() =>
                      pushTo(
                        codeRouteOf(
                          {
                            owner: route.owner,
                            repo: route.repo,
                            ref: route.ref ?? '',
                            path: route.path,
                          },
                          true,
                        ),
                      )
                    }
                    aria-label="看源码"
                  >
                    <Icon name="terminal" size={17} />
                  </button>
                }
              />
              {/*
            和代码页同一套外壳：`.page` 当滚动容器，阅读器铺在里面。
            以前这里直接把阅读器挂在 fragment 下，它只好自己撑开、自己滚 ——
            于是「从代码页点进 md」（外层 `.page` 在滚）和「在 md 里再点一个 md」
            （阅读器自己在滚）变成两套滚动容器，返回时位置接不上，永远回到顶上。
          */}
              <div className="page" style={{ marginTop: 0 }}>
                <ReadmeSheet
                  repo={
                    detailRepo ??
                    routeRepo ??
                    ({
                      owner: route.owner,
                      name: route.repo,
                      full_name: `${route.owner}/${route.repo}`,
                      default_branch: route.ref || 'main',
                    } as Repo)
                  }
                  client={client ?? guestClient}
                  mirror={mirror}
                  autoTranslate={scope.readme}
                  channel={translateChannel}
                  target={translateTarget}
                  azureKey={azureKey}
                  store={translateStore}
                  doc={{
                    path: route.path,
                    ref: route.ref,
                    anchor: route.anchor,
                    scroll: route.scroll,
                  }}
                  onClose={popTo}
                  onOpenLink={(href, probe) => openDocLink(route, href, mirror, probe)}
                  onOpenSource={(path) =>
                    pushTo(
                      codeRouteOf(
                        {
                          owner: route.owner,
                          repo: route.repo,
                          ref: route.ref ?? '',
                          path,
                        },
                        true,
                      ),
                    )
                  }
                  onToast={showToast}
                />
              </div>
            </>
          )}

          {route?.kind === 'commits' && (
            <CommitsPage
              client={client ?? guestClient}
              owner={route.owner}
              repo={route.repo}
              path={route.path}
              ref={route.ref}
              onBack={popTo}
              onOpenCommit={(sha) =>
                pushTo({
                  kind: 'commit',
                  owner: route.owner,
                  repo: route.repo,
                  sha,
                })
              }
            />
          )}

          {route?.kind === 'commit' && (
            <CommitPage
              client={client ?? guestClient}
              owner={route.owner}
              repo={route.repo}
              sha={route.sha}
              me={activeRecord?.login ?? null}
              mirror={mirror}
              onBack={popTo}
              onToast={showToast}
              onOpenUser={(login) => pushTo({ kind: 'user', login })}
            />
          )}

          {route?.kind === 'edit' && (
            <FileEditor
              client={client}
              owner={route.owner}
              repo={route.repo}
              path={route.path}
              isNew={route.isNew}
              ref={route.ref}
              sha={route.sha}
              onBack={popTo}
              onToast={showToast}
              onSaved={(msg) => {
                setPageTick((n) => n + 1)
                showToast(msg)
                popTo()
              }}
            />
          )}

          {route?.kind === 'refs' && (
            <RefsPage
              client={client ?? guestClient}
              owner={route.owner}
              repo={route.repo}
              defaultBranch={routeRepo?.default_branch ?? 'main'}
              readOnly={guestMode}
              registerBack={registerLocalBack}
              onAudit={(detail) => void logAudit('repo-edit', `${route.owner}/${route.repo}`, detail)}
              onBack={popTo}
              onToast={showToast}
              onOpenRef={(ref) =>
                replaceTopTo({
                  kind: 'code',
                  owner: route.owner,
                  repo: route.repo,
                  path: '',
                  ref,
                })
              }
              onCompare={(base, head) =>
                pushTo({
                  kind: 'compare',
                  owner: route.owner,
                  repo: route.repo,
                  base,
                  head,
                })
              }
            />
          )}

          {route?.kind === 'compare' && (
            <ComparePage
              client={client ?? guestClient}
              owner={route.owner}
              repo={route.repo}
              base={route.base}
              head={route.head}
              onBack={popTo}
              onSwap={() =>
                replaceTopTo({
                  kind: 'compare',
                  owner: route.owner,
                  repo: route.repo,
                  base: route.head,
                  head: route.base,
                })
              }
              onOpenCommit={(sha) =>
                pushTo({
                  kind: 'commit',
                  owner: route.owner,
                  repo: route.repo,
                  sha,
                })
              }
              onToast={showToast}
            />
          )}

          {route?.kind === 'notifications' && (
            <NotificationsPage
              client={client}
              kv={kvRef.current}
              tokenId={activeId ?? GUEST_ID}
              scopes={client?.scopes ?? []}
              tokenKind={activeRecord?.kind ?? 'classic'}
              onBack={popTo}
              onToast={showToast}
              onUnread={setUnread}
              reloadKey={notifTick}
              accounts={syncAccounts.map((a) => {
                const rec = records.find((r) => r.id === a.id)
                return {
                  id: a.id,
                  label: a.label,
                  client: clientsRef.current[a.id] ?? (a.id === activeId ? client : null),
                  supported: !!rec && canUseNotifications(rec.scopes, rec.kind),
                }
              })}
              onOpen={(t) => {
                setThread(t)
                setSheet('thread')
              }}
            />
          )}

          {route?.kind === 'feed' && (
            <HomeFeedPage
              loadEvents={async () => {
                if (!client || !activeRecord?.login) return []
                const res = await client.request<
                  Array<{
                    id: string
                    type: string
                    created_at: string
                    repo: { name: string }
                    actor?: { login: string }
                    payload?: Record<string, unknown>
                  }>
                >(`/users/${encodeURIComponent(activeRecord.login)}/events?per_page=100`, {}, { fresh: true })
                return parseFeedEvents(res.data ?? [])
              }}
              onBack={popTo}
              onOpen={(item) => {
                const t = item.target
                if (!t) return
                if (item.kind === 'pr' && t.number)
                  pushTo({
                    kind: 'pull',
                    owner: t.owner,
                    repo: t.repo,
                    number: t.number,
                  })
                else if (item.kind === 'issue' && t.number)
                  pushTo({
                    kind: 'issue',
                    owner: t.owner,
                    repo: t.repo,
                    number: t.number,
                  })
                else
                  pushTo({
                    kind: 'repo',
                    owner: t.owner,
                    repo: t.repo,
                    tab: 'code',
                  })
              }}
            />
          )}

          {route?.kind === 'offline' && (
            <OfflineReposPage
              repos={offlineRepos}
              onDelete={(key) => void deleteOfflineRepo(key)}
              onBack={popTo}
            />
          )}

          {sheet === 'thread' && thread && (
            <ThreadSheet
              client={client}
              thread={thread}
              mirror={mirror}
              autoTranslate={scope.issue}
              channel={translateChannel}
              target={translateTarget}
              azureKey={azureKey}
              store={translateStore}
              onClose={() => closeSheetTo('none')}
              onToast={showToast}
              onOpenRoute={(r) => {
                // 和自述一样：弹层不收掉的话，压上去的页面会藏在它下面
                closeSheetTo('none')
                pushTo(r)
              }}
              onOpenFull={() => {
                const next = targetRoute(thread)
                closeSheetTo('none')
                if (next) pushTo(next)
              }}
              onDone={() => {
                const t = thread
                closeSheetTo('none')
                if (!client) return
                void markThreadDone(client, t.id)
                  .then(() => {
                    showToast('已移出收件箱')
                    setUnread((n) => Math.max(0, n - (t.unread ? 1 : 0)))
                    setNotifTick((v) => v + 1)
                  })
                  .catch((err: Error) => showToast(err.message))
              }}
            />
          )}

          {sheet === 'notice' && noticeList.length > 0 && (
            <NoticeSheet
              notices={noticeList}
              history={notices}
              onAck={ackNotice}
              onDismissAll={() => closeSheetTo('none')}
              onOpenLink={(url) => {
                void openExternal(url).catch((err: Error) => showToast(err.message))
              }}
            />
          )}

          {sheet === 'feedback' && <FeedbackSheet onClose={() => closeSheetTo('none')} onToast={showToast} />}

          {route?.kind === 'search' && (
            <SearchPage
              client={client ?? guestClient}
              disableCode={!client}
              scope={route.repo}
              kv={kvRef.current}
              tokenId={activeId ?? GUEST_ID}
              onBack={popTo}
              onToast={showToast}
              onOpenCode={(owner, repo, path, find) => pushTo({ kind: 'code', owner, repo, path, find })}
              onOpenCommit={(owner, repo, sha) => pushTo({ kind: 'commit', owner, repo, sha })}
              onOpenRepo={(full) => {
                const [owner, repo] = full.split('/')
                if (owner && repo) pushTo({ kind: 'repo', owner, repo, tab: 'code' })
              }}
              onOpenUser={(login) => pushTo({ kind: 'user', login })}
              onOpenIssue={(owner, repo, n) => pushTo({ kind: 'issue', owner, repo, number: n })}
              onOpenPull={(owner, repo, n) => pushTo({ kind: 'pull', owner, repo, number: n })}
            />
          )}

          {route?.kind === 'gists' && (
            <GistsPage
              client={client}
              login={route.login ?? null}
              onBack={popTo}
              onToast={showToast}
              onOpen={(id) => pushTo({ kind: 'gist', id })}
              onCreate={() => pushTo({ kind: 'gist', id: '' })}
            />
          )}

          {route?.kind === 'webOnly' && (
            <WebOnlyPage
              path={route.path}
              mirror={mirror}
              onBack={popTo}
              onToast={showToast}
              onOpenRepo={(owner, repo) => pushTo({ kind: 'repo', owner, repo, tab: 'code' })}
            />
          )}

          {route?.kind === 'gist' && (
            <GistPage
              client={client}
              id={route.id}
              onBack={popTo}
              onToast={showToast}
              onSaved={(id) => {
                setPageTick((n) => n + 1)
                // 新建成功后把「新建」那条路由换成详情，返回时不会又回到空表单
                if (route.id !== id) replaceTopTo({ kind: 'gist', id })
              }}
              onDeleted={() => {
                setPageTick((n) => n + 1)
                popTo()
              }}
            />
          )}

          {route?.kind === 'user' && (
            <UserPage
              registerBack={registerLocalBack}
              client={client ?? guestClient}
              login={route.login}
              selfLogin={activeRecord?.login ?? null}
              mirror={mirror}
              descOpts={descOpts}
              onBack={popTo}
              onToast={showToast}
              onOpenUser={(login) => pushTo({ kind: 'user', login })}
              onOpenRepo={(full) => {
                const [owner, repo] = full.split('/')
                if (owner && repo) pushTo({ kind: 'repo', owner, repo, tab: 'code' })
              }}
              onOpenGists={() => pushTo({ kind: 'gists', login: route.login })}
              onOpenRoute={pushTo}
              onEditReadme={(sha) => {
                // 没有 sha 说明 README 还不存在，交给编辑器走「新建」分支。
                // 只传 sha 不够：path 非空时编辑器会误判成「编辑已有文件」去读一次，
                // 拿到 404 再报错 —— 这里必须显式给 isNew
                pushTo({
                  kind: 'edit',
                  owner: route.login,
                  repo: route.login,
                  path: 'README.md',
                  ...(sha ? { sha } : { isNew: true }),
                })
              }}
            />
          )}

          {route?.kind === 'actions' && (
            <PipelinesPage
              client={client}
              repo={pipelineRepo ?? routeRepo}
              reloadKey={pipelineReload}
              appActive={appActive}
              onBack={popTo}
              onPickRepo={() => setSheet('repoPick')}
              onOpenWorkflow={(w) => {
                if (!pipelineRepo) return
                setActiveWorkflow({ repo: pipelineRepo, workflow: w })
                setSheet('workflow')
              }}
              onOpenRun={(r) => {
                if (!pipelineRepo) return
                setActiveRun({ repo: pipelineRepo, run: r })
                setSheet('run')
              }}
            />
          )}

          {!route && selectMode && selected.size > 0 && (
            <div className="actionbar">
              <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>已选 {selected.size}</span>
              <div className="spacer" />
              <button
                className="btn ghost"
                style={{ height: 32, fontSize: 11.5 }}
                onClick={() => startBatchAction({ kind: 'visibility', to: 'private' })}
              >
                转私有
              </button>
              <button
                className="btn ghost"
                style={{ height: 32, fontSize: 11.5 }}
                onClick={() => startBatchAction({ kind: 'visibility', to: 'public' })}
              >
                转公开
              </button>
              <button
                className="btn ghost"
                style={{ height: 32, fontSize: 11.5 }}
                onClick={() => setSheet('batchpick')}
              >
                更多
              </button>
            </div>
          )}
        </Boundary>

        {!route && (
          <>
            {/* 玻璃背后的压暗层：让底栏静息时也有可采样的明暗过渡，见 theme.css */}
            <div className="glass-backdrop" aria-hidden="true" />
            <nav className="tabbar with-goo" ref={tabNavRef} onPointerDown={tabPointerDown}>
              <TabMetaball
                key={tabs.join('|')}
                index={Math.max(0, tabs.indexOf(tab))}
                animate={appearance.motion !== 'calm'}
                duration={motionProfile(appearance.motion).goo}
                originX={tabDragOrigin}
                onOriginUsed={() => setTabDragOrigin(null)}
              />
              {/* 拖动时才显形：指针事件里直接改它，不走 React */}
              <div className="tab-dragpill" aria-hidden="true" />
              {tabs.map((key) => {
                const def = TAB_DEFS.find((t) => t.key === key)
                if (!def) return null
                const on = tab === key
                return (
                  <button
                    key={key}
                    className={on ? 'on' : ''}
                    aria-current={on ? 'page' : undefined}
                    onClick={() => {
                      // 刚拖完松手时浏览器会补发一次 click，挡住它，否则一次拖动切两下
                      if (performance.now() < tabClickLock.current) return
                      enterTab(key)
                    }}
                  >
                    <Icon name={def.icon} size={22} />
                    <span className="tab-label">{def.label}</span>
                  </button>
                )
              })}
            </nav>
          </>
        )}

        {sheet === 'backup' && (
          <BackupSheet
            registerBack={registerLocalBack}
            version={APP_VERSION}
            login={records.find((r) => r.id === activeId)?.login ?? null}
            accountName={records.find((r) => r.id === activeId)?.name ?? null}
            accountCount={records.length}
            native={apkNative}
            onClose={() => closeSheetTo('none')}
            onToast={showToast}
            onExport={buildBackupText}
            onRestore={restoreBackup}
            dav={{
              loaded: davLoaded,
              transport: davTransport,
              onSave: saveDav,
              onClear: clearDav,
            }}
          />
        )}

        {sheet === 'secret' && secretRecord && (
          <SecretSheet
            registerBack={registerLocalBack}
            record={secretRecord}
            guarded={guarded}
            hasRevealPass={revealSet}
            onClose={() => {
              setSecretId(null)
              closeSheetTo('none')
            }}
            onToast={showToast}
            onCheckVaultPass={(pass) => checkReveal('vault', pass)}
            onCheckRevealPass={(pass) => checkReveal('reveal', pass)}
            onSetRevealPass={async (pass) => {
              await setRevealPass(kvRef.current, pass)
              setRevealSet(true)
            }}
            onLoadPrimary={async () => {
              const v = vaultRef.current
              if (!v || !secretRecord) throw new Error('保险库未解锁')
              return v.secret(secretRecord.id)
            }}
            onLoadSecondary={() => (secretRecord ? readSecondary(secretRecord.id) : Promise.resolve(null))}
            onSaveSecondary={(secret) =>
              secretRecord ? writeSecondary(secretRecord.id, secret) : Promise.resolve()
            }
          />
        )}

        {sheet === 'reveal' && (
          <RevealSheet
            mode={revealMode}
            hasPass={revealSet}
            busy={revealBusy}
            error={revealError}
            onCancel={() => closeSheetTo('none')}
            onSubmit={(next) => {
              if (revealMode === 'clear') void dropRevealPass()
              else void applyRevealPass(next)
            }}
          />
        )}

        {sheet === 'accounts' && (
          <AccountSheet
            accounts={buildAccounts(orderedRecords, activeId)}
            switching={switching}
            onSwitch={(id) => void switchAccount(id)}
            onManage={() => {
              setSheet('none')
              pushTo({ kind: 'tokens' })
            }}
            onAdd={() => setSheet('add')}
            onClose={() => closeSheetTo('none')}
          />
        )}

        {sheet === 'add' && (
          <AddTokenSheet
            busy={addBusy}
            error={addError}
            onCancel={() => closeSheetTo('none')}
            onOpenCreateToken={openTokenCreate}
            onSubmit={(input) => void addToken(input)}
          />
        )}

        {sheet === 'batchpick' && (
          <BatchPickSheet
            count={selected.size}
            archivedCount={repos.filter((r) => selected.has(r.full_name) && r.archived).length}
            onClose={() => closeSheetTo('none')}
            onPick={(action) => {
              setSheet('none')
              startBatchAction(action)
            }}
          />
        )}

        {sheet === 'visibility' && (
          <BatchSheet
            title={batchTitle}
            plan={plan}
            phase={phase}
            results={results}
            done={done}
            total={plan.length}
            current={current}
            onCancel={() => closeSheetTo('none')}
            onConfirm={() => void confirmBatch()}
            onClose={() => {
              closeSheetTo('none')
              setSelectMode(false)
            }}
          />
        )}

        {sheet === 'detail' && detailRepo && (
          <RepoDetailSheet
            registerBack={registerLocalBack}
            repo={detailRepo}
            client={client}
            guest={guestMode}
            guestStarred={localStarSet.has(detailRepo.full_name)}
            onGuestStar={() => void quickStar(detailRepo)}
            login={activeRecord?.login ?? null}
            mirror={mirror}
            descZh={descZh[detailRepo.full_name] ?? null}
            onClose={() => closeSheetTo(detailReturn)}
            onChanged={patchRepo}
            onDeleted={(fullName) => {
              setRepos((prev) => prev.filter((r) => r.full_name !== fullName))
              closeSheetTo(detailReturn)
              void logAudit('repo-delete', fullName, '仓库已永久删除')
            }}
            onAudit={async (action, detail, result) => {
              await logAudit(action, detail.target, detail.text, result)
              // 详情里同步了 fork 上游：让首页的主分支提醒跟着重新检查
              if (action === 'fork') setForkTick((v) => v + 1)
            }}
            onToast={showToast}
            onOpenWorkflows={() => {
              setPipelineRepo(detailRepo)
              leaveDetailFor({
                kind: 'actions',
                owner: detailRepo.owner,
                repo: detailRepo.name,
              })
            }}
            /* 不带 ref：拿默认分支，和仓库页那颗时钟、浏览页共用同一份缓存键 */
            onOpenHistory={() =>
              leaveDetailFor({
                kind: 'commits',
                owner: detailRepo.owner,
                repo: detailRepo.name,
              })
            }
            onOpenHome={() =>
              leaveDetailFor({
                kind: 'repo',
                owner: detailRepo.owner,
                repo: detailRepo.name,
                tab: 'code',
              })
            }
            onOpenReleases={(tag) => {
              setReleaseFocus(tag ?? null)
              setSubReturn('detail')
              setSheet('releases')
            }}
            onOpenDiscussions={() =>
              leaveDetailFor({
                kind: 'repo',
                owner: detailRepo.owner,
                repo: detailRepo.name,
                tab: 'discussions',
              })
            }
            onOpenRoute={(r) => {
              // 弹层先收，再压路由：简介里的链接要真的落到页面上
              leaveDetailFor(r)
            }}
            onOpenForks={() => {
              setForksRepo(detailRepo)
              setSubReturn('detail')
              setSheet('forks')
            }}
            onMultiStar={!guestMode && multiAccounts.length > 1 ? (kind) => void openMulti(kind) : undefined}
            accountCount={multiAccounts.length}
            starTick={starTick}
            onOpenReadme={() => {
              setSubReturn('detail')
              setSheet('readme')
            }}
            onOpenOwner={() => {
              // 搜索结果里的仓库对象 owner 未必归一化过，从 full_name 拆更稳
              const login = detailRepo.owner || detailRepo.full_name.split('/')[0]
              closeSheetTo('none')
              pushTo({ kind: 'user', login })
            }}
            onOpenStargazers={() => {
              setSubReturn('detail')
              setSheet('stargazers')
            }}
            onOpenParent={(fullName) => void openRepoByName(fullName)}
            onSaveOffline={(path, content) =>
              void saveOfflineFile(detailRepo.full_name, detailRepo.default_branch, path, content)
            }
            onDownloadArchive={() =>
              requestDownload(
                archiveTarget({
                  mirror,
                  owner: detailRepo.owner || detailRepo.full_name.split('/')[0],
                  repo: detailRepo.name,
                  ref: detailRepo.default_branch,
                }),
                'detail',
              )
            }
          />
        )}

        {sheet === 'releases' && detailRepo && (
          <ReleasesSheet
            repo={detailRepo}
            client={client ?? guestClient}
            mirror={mirror}
            autoTranslate={scope.release}
            channel={translateChannel}
            target={translateTarget}
            azureKey={azureKey}
            store={translateStore}
            onOpenRoute={(r) => {
              // 和自述一样：收掉弹层再压路由，否则弹层盖在详情页上看不见
              closeSheetTo('none')
              pushTo(r)
            }}
            onClose={() => closeSheetTo(subReturn)}
            onToast={showToast}
            onAudit={(detail) => void logAudit('release', detailRepo.full_name, detail)}
            initialTag={releaseFocus}
            onDownloadAsset={(release, asset) =>
              openDownload(
                assetTarget({
                  mirror,
                  owner: detailRepo.owner || detailRepo.full_name.split('/')[0],
                  repo: detailRepo.name,
                  tag: release.tag_name,
                  asset: asset.name,
                  size: asset.size,
                }),
                'releases',
              )
            }
          />
        )}

        {sheet === 'forks' && forksRepo && (
          <ForksSheet
            repo={forksRepo}
            client={client ?? guestClient}
            readOnly={guestMode}
            login={activeRecord?.login ?? null}
            accounts={syncAccounts}
            compareFork={compareForkForAccount}
            updateFork={updateForkForAccount}
            onUpdated={() => setForkTick((v) => v + 1)}
            registerBack={registerLocalBack}
            onClose={() => closeSheetTo(subReturn)}
            onToast={showToast}
            onAudit={(detail) => void logAudit('fork', forksRepo.full_name, detail)}
            onOpenRepo={(r) => openDetail(r, 'forks')}
            onMultiFork={!guestMode && multiAccounts.length > 1 ? () => void openMulti('fork') : undefined}
            accountCount={multiAccounts.length}
            forkTick={forkTick}
          />
        )}

        {sheet === 'stargazers' && detailRepo && (
          <StargazersSheet
            repo={detailRepo}
            client={client ?? guestClient}
            login={activeRecord?.login ?? null}
            onClose={() => closeSheetTo(subReturn)}
            onToast={showToast}
            onOpenUser={(login) => {
              // 收掉弹层再压用户页：留着弹层会盖住刚打开的页面
              closeSheetTo('none')
              pushTo({ kind: 'user', login })
            }}
          />
        )}

        {sheet === 'multi' && detailRepo && multiKind && (
          <MultiAccountSheet
            kind={multiKind}
            title={multiKind === 'fork' ? '同时复刻' : multiKind === 'unstar' ? '同时取消 Star' : '同时 Star'}
            subtitle={`${detailRepo.full_name} · ${multiAccounts.length} 个账号`}
            accounts={multiAccounts}
            tasks={multiTasks}
            states={multiStates}
            unusable={unusableMulti}
            selected={multiSel}
            loading={multiLoading}
            running={multiRunning}
            results={multiResults}
            onToggle={(id) => setMultiSel((prev) => toggleSelection(prev, id))}
            onToggleAll={() => setMultiSel((prev) => toggleAllSelection(prev, multiTasks))}
            onRun={() => void runMulti()}
            onClose={() => closeSheetTo(multiReturn)}
          />
        )}

        {sheet === 'readme' && detailRepo && (
          <ReadmeSheet
            repo={detailRepo}
            client={client ?? guestClient}
            mirror={mirror}
            autoTranslate={scope.readme}
            channel={translateChannel}
            target={translateTarget}
            azureKey={azureKey}
            store={translateStore}
            onClose={() => closeSheetTo(subReturn)}
            onOpenRoute={(r) => {
              // App 内打开：收掉弹层、压路由。GitHub 链接跳系统浏览器是用户点名要改的
              closeSheetTo('none')
              pushTo(r)
            }}
            /*
            自述里点同仓库的另一个 md：交给阅读器自己就地换内容（它内部有个
            `localDoc`），弹层不动。以前这里没有任何入口，链接被翻译成 `code`
            路由再压一层整页 —— 弹层被顶掉，退回来只能回到仓库页，
            「自述面板没了」。
          */
            onToast={showToast}
          />
        )}

        {sheet === 'workflow' && activeWorkflow && (
          <WorkflowSheet
            repo={activeWorkflow.repo}
            workflow={activeWorkflow.workflow}
            client={client}
            mirror={mirror}
            onClose={() => closeSheetTo('none')}
            onChanged={(next) => {
              setActiveWorkflow((cur) => (cur ? { ...cur, workflow: next } : cur))
              setPipelineReload((n) => n + 1)
            }}
            onOpenRun={(run) => {
              setActiveRun({ repo: activeWorkflow.repo, run })
              setSheet('run')
            }}
            onToast={showToast}
            onAudit={(detail) =>
              void logAudit(
                'workflow',
                `${activeWorkflow.repo.full_name} · ${activeWorkflow.workflow.name}`,
                detail,
              )
            }
          />
        )}

        {sheet === 'run' && activeRun && (
          <RunSheet
            repo={activeRun.repo}
            run={activeRun.run}
            client={client}
            mirror={mirror}
            onClose={() => closeSheetTo(activeWorkflow ? 'workflow' : 'none')}
            onToast={showToast}
            onChanged={() => setPipelineReload((n) => n + 1)}
            onOpenLogs={() => openLogs(activeRun.repo, activeRun.run)}
          />
        )}

        {sheet === 'repoPick' && (
          <RepoPickerSheet
            repos={repos}
            current={pipelineRepo}
            onPick={(r) => {
              setPipelineRepo(r)
              setSheet('none')
              setPipelineReload((n) => n + 1)
            }}
            onClose={() => closeSheetTo('none')}
          />
        )}

        {sheet === 'sort' && (
          <SortSheet
            current={sort}
            onPick={(next) => {
              setSort(next)
              if (kvRef.current) void kvRef.current.set(SORT_KEY, next)
            }}
            onClose={() => closeSheetTo('none')}
          />
        )}

        {sheet === 'create' && (
          <CreateRepoSheet
            owner={activeRecord?.login ?? null}
            busy={createBusy}
            error={createError}
            onCancel={() => closeSheetTo('none')}
            onSubmit={(input) => void doCreateRepo(input)}
          />
        )}

        {sheet === 'update' && (
          <UpdateSheet
            phase={updatePhase}
            result={updateResult}
            error={updateError}
            current={APP_VERSION}
            mirror={mirror}
            mirrorSpeed={currentSpeed}
            mode={downloadMode}
            native={apkNative}
            onOpenMirrors={() => openMirrors('update')}
            onRecheck={() => void runCheck(true)}
            onDownload={() => {
              const info = updateResult?.info
              if (!info?.asset) {
                showToast('这个版本还没有附带安装包')
                return
              }
              openDownload(
                apkTarget({
                  mirror,
                  owner: UPDATE_OWNER,
                  repo: UPDATE_REPO,
                  tag: info.tag,
                  asset: info.asset.name,
                  size: info.asset.size,
                  version: info.version,
                }),
                'update',
              )
            }}
            onClose={() => closeSheetTo('none')}
          />
        )}

        {sheet === 'zipConfirm' && zipTarget && (
          <ZipConfirmSheet
            target={zipTarget}
            onCancel={() => {
              setZipTarget(null)
              closeSheetTo(zipReturn)
            }}
            onConfirm={() => {
              const t = zipTarget
              setZipTarget(null)
              // 直接换成下载面板：两者都是 sheet 的一层，不需要先退到 none
              openDownload(t, zipReturn)
            }}
          />
        )}

        {sheet === 'download' && downloadTarget && (
          <DownloadSheet
            /* 换一个包就重挂：测速结果、进度、错误都是这一个包的，不能串到下一个包 */
            key={`${downloadTarget.kind}:${downloadTarget.fileName}`}
            target={downloadTarget}
            mode={downloadMode}
            parts={PARTS_OF[dlParts]}
            saveDir={dlSaveDir}
            keepApk={dlKeepApk}
            onClose={() => closeSheetTo(downloadReturn)}
            onToast={showToast}
            auth={client?.authToken ?? null}
          />
        )}

        {sheet === 'dlHistory' && (
          <DlHistorySheet
            records={dlHistory}
            exists={dlExists}
            onClose={() => closeSheetTo('none')}
            onOpenRepo={(full) => {
              const [owner, repo] = full.split('/')
              if (!owner || !repo) {
                showToast('这条记录没有来源仓库')
                return
              }
              setSheet('none')
              pushTo({ kind: 'repo', owner, repo, tab: 'code' })
            }}
            onInstall={(rec) => {
              if (!rec.path) return
              void installApk(rec.path, !dlKeepApk).then(
                (r) =>
                  showToast(
                    r.needPermission ? '请在系统设置里允许「安装未知应用」，再回来点一次' : '已调起安装器',
                  ),
                (e: Error) => showToast(e.message),
              )
            }}
            onClear={() => {
              clearHistory()
              setDlHistory([])
              showToast('下载记录已清空')
            }}
            onShare={(rec) => {
              if (!rec.path) return
              void shareApk(rec.path).then(
                (r) =>
                  showToast(
                    r.needPermission
                      ? '请在系统设置里允许「安装未知应用」，再回来点一次'
                      : '已投到「下载/ghx」，选一个应用打开',
                  ),
                (e: Error) => showToast(e.message),
              )
            }}
          />
        )}

        {sheet === 'apkstore' && (
          <ApkStoreSheet
            kv={kvRef.current}
            client={client ?? guestClient}
            descOpts={descOpts}
            onClose={() => closeSheetTo('none')}
            // 从商店钻进来：关掉详情回到应用清单，而不是一步掉回热门页
            onOpenApp={(app) => openDetail(apkAppToRepo(app), 'apkstore')}
            onDownloadUpdate={(entry, release, asset) => {
              const r = splitRepo(entry.repo)
              if (!r) return
              openDownload(
                assetTarget({
                  mirror,
                  owner: r.owner,
                  repo: r.name,
                  tag: release.tag_name,
                  asset: asset.name,
                  size: asset.size,
                }),
                'apkstore',
              )
            }}
          />
        )}

        {sheet === 'mirrors' && (
          <MirrorSheet
            current={mirror}
            auto={mirrorAuto}
            probe={probe}
            store={mirrorStore}
            onProbe={() => void speedTest()}
            onUse={(base) => {
              useMirror(base)
              setSheet(mirrorReturn)
            }}
            onAuto={setAutoMirror}
            onStore={saveMirrorStore}
            onSwitch={applyMirror}
            onOpenSite={(base) => {
              // 需授权的站：打开站点本身（不是某个文件），让用户在那里输一次密钥
              void openExternal(base).catch((err: Error) => showToast(err.message || '没有可用的浏览器'))
            }}
            onOpenUrl={(url) => {
              void openExternal(url).catch((err: Error) => showToast(err.message || '没有可用的浏览器'))
            }}
            onClose={() => closeSheetTo(mirrorReturn)}
          />
        )}

        {sheet === 'compose' && compose && (
          <ComposeSheet
            mode={compose.mode}
            owner={compose.owner}
            repo={compose.repo}
            branches={compose.branches}
            defaultBranch={compose.base}
            busy={composeBusy}
            error={composeError}
            templates={compose.templates}
            templatesLoading={compose.templatesLoading}
            prTemplate={compose.prTemplate}
            onSubmit={(input) => void submitCompose(input)}
            onCancel={() => {
              closeSheetTo('none')
              setCompose(null)
            }}
          />
        )}

        {sheet === 'logs' && logsRun && (
          <LogSheet
            client={client}
            owner={logsRun.owner}
            repo={logsRun.repo}
            runId={logsRun.id}
            runTitle={logsRun.title}
            onClose={() => closeSheetTo('run')}
            onDownloadArtifact={(a) =>
              openDownload(
                artifactTarget({
                  owner: logsRun.owner,
                  repo: logsRun.repo,
                  runId: logsRun.id,
                  artifactId: a.id,
                  name: a.name,
                  size: a.size_in_bytes,
                }),
                'logs',
              )
            }
          />
        )}

        {guardSheet && (
          <GuardSheet
            mode={guardSheet}
            busy={guardBusy}
            error={guardError}
            onCancel={() => setGuardSheet(null)}
            onSubmit={(input) => void applyGuard(input)}
          />
        )}

        {toast && <div className="toast">{toast}</div>}
      </div>
      {/* 全局一份：每个页面的滚动容器都是自己的 .page，按钮挂在根上才不用改十几处页面 */}
      <BackToTop resetKey={route ? routeKey(route) : `tab:${tab}`} raised={!route} />
    </AuthImageProvider>
  )
}

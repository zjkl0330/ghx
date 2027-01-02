import { Fragment, useEffect, useState, type ReactNode } from 'react'
import { archiveFileName } from '../lib/archive'
import type { GitHubClient } from '../lib/api'
import {
  inputPreview,
  runAiAction,
  type RepoDigest,
  type RepoDigestInput,
} from '../lib/ai-actions'
import type { AuditEntry, CompareResult, Release, Repo, Visibility } from '../lib/types'
import type { Route } from '../lib/routes'
import { parseTopics, topicsToInput } from '../lib/topics'
import {
  canSyncFork,
  dateOnly,
  forkNeedsSync,
  forkOrigin,
  forkStatusText,
  forkUpToDate,
  licenseLabel,
  mergeUpstreamToast,
} from '../lib/repo-meta'
import { langColor } from '../lib/lang-color'
import { languageShares, type LangShare } from '../lib/lang-share'
import { openExternal } from '../lib/update'
import { repoPageUrl } from '../lib/mirrors'
import { hasGithubApp, openInGithubApp, repoWebUrl } from '../lib/github-app'
import { copyText } from '../lib/clipboard'
import { linkifyUrls } from '../lib/mdlink'
import {
  DEFAULT_ACTION_ORDER,
  moveAction,
  readActionHidden,
  readActionOrder,
  toggleActionHidden,
  writeActionHidden,
  writeActionOrder,
  type DetailActionId,
} from '../lib/action-order'
import { Icon, type IconName } from './icons'
import { SpanText } from './SpanText'

interface Props {
  repo: Repo
  client: GitHubClient | null
  /** 当前登录账号，用来判断这个仓库是不是自己的 */
  login: string | null
  mirror: string
  /** 已翻好的简介；没有就显示原文 */
  descZh?: string | null
  onClose: () => void
  onChanged: (repo: Repo) => void
  onDeleted: (fullName: string) => void
  onAudit: (action: AuditEntry['action'], detail: { target: string; text: string }, result?: 'ok' | 'failed') => void | Promise<void>
  onToast: (msg: string) => void
  onOpenHome: () => void
  onOpenReadme: () => void
  onOpenWorkflows: () => void
  /**
   * 提交历史（整库）。
   * 以前这条只在仓库页的代码页签上有入口，详情面板里没有 —— 而这个面板
   * 是「关于这个仓库能做什么」的清单，翻历史正属于这一类。
   */
  onOpenHistory: () => void
  onOpenReleases: (tag?: string) => void
  /** 切到仓库的「讨论」页签 */
  onOpenDiscussions: () => void
  onOpenForks: () => void
  /**
   * 有多个账号时点 Star 走这里：先选账号再动手。
   * 只有一个账号时不传，保持「点一下直接 star」的老手感。
   */
  onMultiStar?: (kind: 'star' | 'unstar') => void
  /** 无令牌模式：Star 只写本机收藏，不请求 GitHub */
  guest?: boolean
  /** 本机是否已收藏（guest 模式下作为初始状态） */
  guestStarred?: boolean
  onGuestStar?: () => void
  /** 令牌里一共有几个账号，用来写那一行的副标题 */
  accountCount?: number
  /** 外部（多账号批量 star 之后）要重新查一次 star 状态时递增 */
  starTick?: number
  /** 点头像/账号名进入这个 owner 的主页；组织同样适用 */
  onOpenOwner?: () => void
  /** 下载源码 ZIP：开统一下载面板（测速选线在那边，和安装包共用一套） */
  onDownloadArchive?: () => void
  /** 保存当前已读文件为离线副本 */
  onSaveOffline?: (path: string, content: string) => void
  /** 简介里的 GitHub 链接在 App 内打开 */
  onOpenRoute?: (r: Route) => void
  /**
   * 点「Fork 自 owner/name」去看上游仓库。
   * 传的是 full_name 而不是对象：parent 只是一份精简快照，star 数可能已经旧了，
   * 让 App 侧重新拉一份完整对象再开详情。
   */
  onOpenParent?: (fullName: string) => void
  /** 点 Star 数字看是谁 star 的 */
  onOpenStargazers?: () => void
  /**
   * 面板里有自己的层：编辑简介、删除确认、操作排序。
   * 返回键要先退这些，否则按一下把整张详情关掉，编辑到一半的字直接没了。
   */
  registerBack?: (fn: () => boolean) => () => void
}

function relTime(iso: string): string {
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return '—'
  const d = Math.floor((Date.now() - t) / 86400000)
  if (d < 1) return '今天'
  if (d < 30) return `${d} 天前`
  if (d < 365) return `${Math.floor(d / 30)} 个月前`
  return `${Math.floor(d / 365)} 年前`
}

/** 排序面板要显示全部操作，包括当前仓库看不到的那些（非自己的仓库也能先排好） */
const ACTION_META: Record<DetailActionId, { label: string; icon: IconName }> = {
  star: { label: 'Star / 取消 Star', icon: 'star' },
  history: { label: '提交历史', icon: 'clock' },
  edit: { label: '编辑简介与话题', icon: 'dots' },
  archive: { label: '归档 / 取消归档', icon: 'archive' },
  visibility: { label: '转为私有 / 公开', icon: 'globe' },
  home: { label: '仓库主页', icon: 'repo' },
  readme: { label: '项目自述', icon: 'book' },
  insight: { label: 'AI 洞察（本地草案）', icon: 'bolt' },
  workflows: { label: '工作流', icon: 'play' },
  discussions: { label: '讨论', icon: 'chat' },
  releases: { label: '发行版', icon: 'package' },
  forks: { label: '复刻', icon: 'fork' },
  'sync-upstream': { label: '更新到上游最新', icon: 'refresh' },
  'repo-url': { label: '复制仓库地址', icon: 'copy' },
  browser: { label: '在浏览器打开', icon: 'external' },
  clone: { label: '复制克隆地址', icon: 'copy' },
  'github-app': { label: '在 GitHub App 中打开', icon: 'external' },
  zip: { label: '下载源码 ZIP', icon: 'download' },
  delete: { label: '删除仓库', icon: 'trash' },
}

export function RepoDetailSheet(p: Props) {
  const [starred, setStarred] = useState<boolean | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [typed, setTyped] = useState('')
  /** 简介/主页/话题就地编辑，不另开一层弹层 */
  const [editing, setEditing] = useState(false)
  const [desc, setDesc] = useState(p.repo.description ?? '')
  const [home, setHome] = useState(p.repo.homepage ?? '')
  const [topicText, setTopicText] = useState(topicsToInput(p.repo.topics))
  const [saving, setSaving] = useState(false)
  const [editError, setEditError] = useState<string | null>(null)
  /** 机翻简介旁边给一个「看原文」的开关，别让人以为原文就是这样 */
  const [showSrc, setShowSrc] = useState(false)
  /** 三条剪贴板通道都挂了，就把地址摊开让人长按选中 */
  const [copyFallback, setCopyFallback] = useState(false)
  /** 操作顺序：纯本地偏好，不分账号 */
  const [order, setOrder] = useState<DetailActionId[]>(() => readActionOrder())
  /** 被藏起来的操作：纯本地偏好，和顺序分开存（「恢复默认顺序」不该顺手把隐藏也清了） */
  const [hidden, setHidden] = useState<DetailActionId[]>(() => readActionHidden())
  const [arranging, setArranging] = useState(false)
  /** 上游对比结果（只在 fork 仓库上取）：落后 / 领先多少提交 */
  const [upstream, setUpstream] = useState<CompareResult | null>(null)
  /** 上游最新正式发行版；没发过版就是 null，不是错误 */
  const [upLatest, setUpLatest] = useState<Release | null>(null)
  const [upLoading, setUpLoading] = useState(false)
  /** 同步成功后递增，触发重新对比上游与刷新最新发行版 */
  const [upstreamTick, setUpstreamTick] = useState(0)
  /** 语言占比。null 表示还在取，空数组表示这门仓库没有可识别的语言 */
  const [langs, setLangs] = useState<LangShare[] | null>(null)
  /**
   * AI 洞察的两段状态：先确认「要读哪些字段」，确认后才产出草案。
   *
   * 不做成「点一下直接出结果」：框架要求确认面板在前 —— 将来接模型时，
   * 这一步就是「你同意把这些内容发出去」的凭据。现在虽然不联网，
   * 顺序也照同一套来，免得接模型那天再补一层交互。
   */
  const [insight, setInsight] = useState<{
    stage: 'confirm' | 'done'
    rows: Array<{ label: string; value: string }>
    draft?: RepoDigest
  } | null>(null)
  const origin = forkOrigin(p.repo)

  useEffect(() => {
    if ((!editing && !confirmDelete && !arranging && !insight) || !p.registerBack) return
    return p.registerBack(() => {
      // 叠在最上面的是洞察卡：先收它，别一下把整个详情关掉
      if (insight) {
        setInsight(null)
        return true
      }
      // 删仓库那张确认卡最危险，先收它
      if (confirmDelete) {
        setConfirmDelete(false)
        setTyped('')
        return true
      }
      if (arranging) {
        setArranging(false)
        return true
      }
      setEditing(false)
      return true
    })
  }, [editing, confirmDelete, arranging, insight, p.registerBack])

  const owner = p.repo.owner
  const name = p.repo.name
  // permissions 只有在 /user/repos 里才稳定存在；热门/星标搜出来的仓库可能没有，
  // 这时退回「owner 是不是自己」来判断，避免点了才报 403
  const canAdmin =
    p.repo.permissions?.admin ??
    (!!p.login && p.repo.owner.toLowerCase() === p.login.toLowerCase())

  const lic = licenseLabel(p.repo.license)
  const topics = p.repo.topics ?? []
  const homeUrl = /^https?:\/\//i.test(p.repo.homepage ?? '') ? (p.repo.homepage as string) : ''
  /** 主页按钮上只显示域名，完整地址放 title —— 一行里塞长 URL 会把话题挤没 */
  const homeLabel = homeUrl.replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/+$/, '')
  const subs = p.repo.subscribers_count
  const created = dateOnly(p.repo.created_at)

  useEffect(() => {
    let alive = true
    setStarred(null)
    setError(null)
    setConfirmDelete(false)
    setTyped('')
    setEditing(false)
    if (!p.client) {
      if (p.guest) setStarred(!!p.guestStarred)
      return () => {
        alive = false
      }
    }
    p.client
      .isStarred(owner, name)
      .then((v) => {
        if (alive) setStarred(v)
      })
      .catch(() => {
        if (alive) setStarred(null)
      })
    return () => {
      alive = false
    }
  }, [p.client, owner, name, p.starTick, p.guest, p.guestStarred])

  /**
   * 语言构成，画占比条用。
   *
   * 失败就整块不出现：这是补充信息，不该因为它弹错误提示，
   * 更不该让一个可选请求失败把详情页看起来搞坏了。
   */
  useEffect(() => {
    let alive = true
    setLangs(null)
    if (!p.client) return () => { alive = false }
    p.client
      .languages(owner, name)
      .then(({ data }) => {
        if (alive) setLangs(languageShares(data))
      })
      .catch(() => {
        if (alive) setLangs([])
      })
    return () => {
      alive = false
    }
  }, [p.client, owner, name])

  /**
   * 第三方榜单、APK 商店、应用更新目录给的是「列表快照」：id 为负数，
   * star / fork / 语言可能缺失或是 0。打开详情后用完整仓库接口补一次，
   * 否则用户会看到 ★ 0、Fork 0、语言 —，以为数据没加载。
   */
  /**
   * 是否需要补拉完整仓库：
   * - 合成仓库（id < 0）没有 star / fork / 语言；
   * - fork 列表对象经常缺 parent / permissions，导致「更新到上游最新」入口被隐藏。
   */
  const needsRefresh =
    p.repo.id < 0 || (p.repo.fork && (!p.repo.parent || !p.repo.permissions))

  useEffect(() => {
    if (!p.client || !needsRefresh) return
    let alive = true
    p.client
      .repo(owner, name)
      .then(({ data }) => {
        if (alive && data) p.onChanged({ ...p.repo, ...data })
      })
      .catch(() => {
        // 仓库被删、转私有或网络失败时保留列表快照，不弹错打断浏览
      })
    return () => {
      alive = false
    }
  }, [p.client, owner, name, needsRefresh, p.onChanged])

  /**
   * fork 的上游状态。
   *
   * 两件事分开取、各自容错：compare 拿「落后 N 个提交」，latest release 拿「上游最新版本」。
   * 任何一个失败都不该让整行消失 —— 上游被删、转私有、改过默认分支都会让 compare 404，
   * 但「Fork 自 xxx」这条信息本身仍然成立，所以结果允许为 null，文案降级成「无法比较」。
   */
  useEffect(() => {
    const parent = p.repo.parent
    if (!p.client || !parent) {
      setUpstream(null)
      setUpLatest(null)
      setUpLoading(false)
      return
    }
    let alive = true
    setUpLoading(true)
    setUpstream(null)
    setUpLatest(null)
    Promise.all([
      p.client
        .compareUpstream(owner, name, parent.owner, parent.default_branch, p.repo.default_branch)
        .then((r) => r.data)
        .catch(() => null),
      p.client
        .latestRelease(parent.owner, parent.name)
        .then((r) => r.data)
        .catch(() => null),
    ]).then(([cmp, rel]) => {
      if (!alive) return
      setUpstream(cmp)
      setUpLatest(rel)
      setUpLoading(false)
    })
    return () => {
      alive = false
    }
  }, [p.client, owner, name, p.repo.parent, p.repo.default_branch, upstreamTick])

  async function run(key: string, fn: () => Promise<void>) {
    if (busy) return
    setBusy(key)
    setError(null)
    try {
      await fn()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(null)
    }
  }

  function action(
    key: string,
    icon: IconName,
    label: string,
    hint: string,
    fn: () => Promise<void>,
    tone?: 'danger',
  ) {
    return (
      <button className={`actrow${tone === 'danger' ? ' danger' : ''}`} disabled={!!busy} onClick={() => void run(key, fn)}>
        <span className="act-ic">
          <Icon name={icon} size={15} />
        </span>
        <span className="act-txt">
          <b>{label}</b>
          <i>{hint}</i>
        </span>
        {busy === key && <span className="spin" style={{ width: 13, height: 13 }} />}
        {busy !== key && <Icon name="chevron" size={13} className="act-arrow" />}
      </button>
    )
  }

  async function saveMeta() {
    if (!p.client) return
    setSaving(true)
    setEditError(null)
    try {
      const { data } = await p.client.updateRepo(owner, name, {
        // 清空简介要传 null；空串会被 GitHub 当成「未修改」
        description: desc.trim() ? desc.trim() : null,
        homepage: home.trim() ? home.trim() : null,
        topics: parseTopics(topicText),
      })
      p.onChanged({ ...p.repo, ...data })
      p.onAudit('repo-edit', { target: p.repo.full_name, text: '更新简介 / 主页 / 话题' })
      p.onToast('仓库信息已更新')
      setEditing(false)
    } catch (err) {
      setEditError((err as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const canDelete = typed.trim() === name

  /**
   * 操作清单一次性建好，再按 order 排。
   *
   * 以前这些 action(...) 是硬写在 JSX 里的，顺序等于代码顺序；要让用户自己排，
   * 就得先有一份「id → 节点」的表。可见性仍按权限算：别人的仓库不会出现
   * 编辑/归档/可见度/删除这四项，排序面板里却能看到它们（先排好，等有自己的仓库时生效）。
   */
  const acts: Partial<Record<DetailActionId, ReactNode>> = {}

  acts.star = action(
    'star',
    'star',
    starred ? '取消 Star' : 'Star 该仓库',
    p.onMultiStar
      ? `${p.accountCount ?? 2} 个账号可同时操作 · 当前${starred ? '已' : '未'} star`
      : starred === null
        ? '状态未知，操作前会先查询'
        : starred
          ? '当前已 star'
          : '当前未 star',
    async () => {
      if (p.guest) {
        p.onGuestStar?.()
        setStarred(!starred)
        p.onToast(starred ? '已取消本地收藏' : '已加入本地收藏')
        return
      }
      if (!p.client) throw new Error('未连接令牌')
      const next = !starred
      // 多账号模式下不在这一层动手，交给选择面板统一执行
      if (p.onMultiStar) {
        p.onMultiStar(next ? 'star' : 'unstar')
        return
      }
      await p.client.setStarred(owner, name, next)
      setStarred(next)
      p.onAudit('repo-star', { target: p.repo.full_name, text: next ? '已 star' : '已取消 star' })
      p.onToast(next ? '已 star' : '已取消 star')
    },
  )

  /**
   * 提交历史。
   *
   * 不带路径 = 整个仓库的历史。这里不按权限分支：任何能看见这个仓库的人
   * 都能读它的提交（私有库另有令牌把关，读不到会在列表里报错，不是入口的问题）。
   */
  acts.history = action(
    'history',
    'clock',
    '提交历史',
    '这个仓库最近改了什么，点开看每条改动的文件',
    async () => p.onOpenHistory(),
  )

  if (canAdmin) {
    acts.edit = action('edit', 'dots', '编辑简介与话题', p.repo.description ?? '还没写简介', async () => {
      setDesc(p.repo.description ?? '')
      setHome(p.repo.homepage ?? '')
      setTopicText(topicsToInput(p.repo.topics))
      setEditError(null)
      setEditing(true)
    })

    acts.archive = action(
      'archive',
      'archive',
      p.repo.archived ? '取消归档' : '归档仓库',
      // 已归档时说的是「撤销会怎样」，别再写「归档后变只读」——
      // 那句话读起来像正要执行归档，两个方向正好读反
      p.repo.archived ? '恢复后可继续提交、开 Issue' : '归档后变为只读，可随时撤销',
      async () => {
        if (!p.client) throw new Error('未连接令牌')
        const next = !p.repo.archived
        const { data } = await p.client.setArchived(owner, name, next)
        p.onChanged(data ? { ...p.repo, archived: next } : { ...p.repo, archived: next })
        p.onAudit('repo-archive', { target: p.repo.full_name, text: next ? '已归档' : '已取消归档' })
        p.onToast(next ? '已归档' : '已取消归档')
      },
    )

    acts.visibility = action(
      'visibility',
      'globe',
      p.repo.private ? '转为公开' : '转为私有',
      p.repo.private ? '公开后任何人可搜索到' : '公开转私有会永久失去 star 与 watcher',
      async () => {
        if (!p.client) throw new Error('未连接令牌')
        const next: Visibility = p.repo.private ? 'public' : 'private'
        await p.client.setVisibility(owner, name, next)
        p.onChanged({ ...p.repo, private: next === 'private', visibility: next })
        p.onAudit('visibility', { target: p.repo.full_name, text: `切换为 ${next}` })
        p.onToast(next === 'private' ? '已转为私有' : '已转为公开')
      },
    )
  }

  acts.home = action('home', 'repo', '仓库主页', '代码浏览、Issues、PR、设置都在里面', async () =>
    p.onOpenHome(),
  )
  acts.readme = action('readme', 'book', '项目自述', 'README 原文，可一键翻成中文', async () =>
    p.onOpenReadme(),
  )
  /**
   * AI 洞察：只读动作，草案在本地按公开字段拼。
   *
   * 点进去先看「要读哪些字段」，确认后才产出草案并记审计 —— 这是 R12 框架
   * 定下的顺序（封闭枚举 → 字段校验 → 确认 → 审计），现在不联网，
   * 接模型那天这一步就是「同意把这些内容发出去」的凭据。
   */
  acts.insight = action(
    'insight',
    'bolt',
    'AI 洞察（本地草案）',
    '不联网 · 先看要读哪些字段，再生成速览',
    async () => {
      setError(null)
      setInsight({ stage: 'confirm', rows: inputPreview('repo-digest', digestInput()) })
    },
  )
  // 工作流接口匿名不可读，无令牌模式直接收起这一项
  if (!p.guest) {
    acts.workflows = action('workflows', 'play', '工作流', '查看 Actions、启停与手动运行', async () =>
      p.onOpenWorkflows(),
    )
  }
  acts.discussions = action(
    'discussions',
    'chat',
    '讨论',
    '仓库的 Discussions · 走 GraphQL，点开在浏览器看',
    async () => p.onOpenDiscussions(),
  )
  acts.releases = action('releases', 'package', '发行版', '查看标签、附件与下载', async () =>
    p.onOpenReleases(),
  )
  acts.forks = action('forks', 'fork', '复刻', `${p.repo.forks_count} 份复刻 · 可复刻到自己账号`, async () =>
    p.onOpenForks(),
  )

  if (canSyncFork(p.repo, p.login) && p.client && !p.guest) {
    const syncBranch = p.repo.default_branch
    const upToDate = forkUpToDate(upstream)
  acts['sync-upstream'] = action(
    'sync-upstream',
    'refresh',
      '更新到上游最新',
      upLoading
        ? '正在对比上游…'
        : upToDate
          ? `${syncBranch} 已经包含上游提交，无需同步`
          : upstream
            ? `${forkStatusText(upstream)} · 同步 ${syncBranch} 到上游最新`
            : `把 ${syncBranch} 与上游同步（先对比状态）`,
      async () => {
        if (!p.client) throw new Error('未连接令牌')
        if (upLoading) {
          p.onToast('正在对比上游状态，稍后再同步')
          return
        }
        if (upToDate) {
          p.onToast('已经包含上游提交，无需同步')
          return
        }
        const { data } = await p.client.mergeUpstream(owner, name, syncBranch)
        p.onAudit('fork', {
          target: p.repo.full_name,
          text: `同步上游 ${syncBranch}${data?.base_branch ? ` ← ${data.base_branch}` : ''}`,
        })
        p.onToast(mergeUpstreamToast(data?.merge_type))
        setUpstreamTick((t) => t + 1)
        const fresh = await p.client
          .repo(owner, name, true)
          .then((r) => r.data)
          .catch(() => null)
        if (fresh) p.onChanged(fresh)
      },
    )
  }

  acts['repo-url'] = (
    <>
      {/* 复制的是网页地址，不是 clone 用的 .git 地址：
          这个 App 里没有终端，拿到 git@… 或 .git 结尾的地址没地方用；
          仓库地址可以直接粘进浏览器、分享给别人，也能让 git 自己补 .git。 */}
      {action('repo-url', 'copy', '复制仓库地址', `https://github.com/${p.repo.full_name}`, async () => {
        // 走 copyText 的三条通道（原生 → navigator.clipboard → execCommand）。
        // 以前这里直连 navigator.clipboard，华为 WebView 上那是 undefined，
        // 抛出的英文报错会被 run() 接到、原样染红显示在弹层里。
        const url = `https://github.com/${p.repo.full_name}`
        if (await copyText(url)) {
          setCopyFallback(false)
          p.onToast('仓库地址已复制')
          return
        }
        setCopyFallback(true)
        p.onToast('复制失败，长按下面那行地址')
      })}
      {/* 就贴在复制按钮下面：整页操作很多，放在弹层顶部等于看不见 */}
      {copyFallback && (
        <div className="url-fallback">
          <span>复制失败，长按选中：</span>
          <code>{`https://github.com/${p.repo.full_name}`}</code>
        </div>
      )}
    </>
  )

  /**
   * 在浏览器里打开仓库主页 —— **走当前加速站**，不是 github.com。
   *
   * 这个 App 的用户打不开 github.com，所以「在 GitHub App 中打开」那条（官方域名）
   * 在没装 GitHub App、系统浏览器又翻不出去时是点不动的。这里补一条走镜像的：
   * 和「复制仓库地址」「复制本页链接」用的是同一个 `repoPageUrl`，站点的翻页能力
   * 由它自己挑（下 zīp 型镜像不翻页，会退回能翻页的那条）。
   *
   * v1.0.x 有过同名按钮，v1.3.9 换「GitHub App」时被替掉了 —— 那之后详情页
   * 就只剩官方域名一条出口，等于把没装 App 的人挡在门外。
   */
  acts.browser = action(
    'browser',
    'external',
    '在浏览器打开',
    `经 ${p.mirror.replace(/^https?:\/\//, '') || 'github.com'} 打开仓库主页`,
    async () => {
      const url = repoPageUrl(p.mirror, p.repo.full_name)
      if (!url) throw new Error(`仓库名不合法，拼不出地址：${p.repo.full_name}`)
      await openExternal(url)
    },
  )

  /**
   * 复制 `git clone` 用的地址。
   *
   * 手机上没有终端，这个按钮看着没用 —— 实际场景是「手机上找到仓库，粘到电脑 /
   * Termux 里 clone」。v0.6.4 把它换成了网页地址，理由是「拿到 .git 地址没地方用」；
   * 但网页地址自己会补 `.git`，反过来从网页地址切出 clone 地址要多一步手改。
   * 两个都留，各管一半。
   */
  acts.clone = action(
    'clone',
    'copy',
    '复制克隆地址',
    `https://github.com/${p.repo.full_name}.git`,
    async () => {
      const url = `https://github.com/${p.repo.full_name}.git`
      if (!(await copyText(url))) throw new Error('复制失败，长按上面那行地址手动选')
      p.onToast('克隆地址已复制')
    },
  )

  /**
   * 交给系统去挑 GitHub App。
   *
   * 和「复制仓库地址」不同，这里真的把界面交出去：Projects、Discussions、
   * 组织设置、Wiki 编辑这些 App 里没做的页面，官方 App 里都有。桌面壳没有 GitHub App，
   * 就只能落回浏览器，所以副标题按平台说实话，别让人以为点了会原地出现一个 App。
   */
  acts['github-app'] = action(
    'github-app',
    'external',
    '在 GitHub App 中打开',
    hasGithubApp() ? '没装 GitHub App 就交给浏览器' : '桌面版没有 GitHub App，直接用浏览器',
    async () => {
      const url = repoWebUrl(p.repo.full_name)
      if (!url) throw new Error(`仓库名不合法，拼不出地址：${p.repo.full_name}`)
      if (!(await openInGithubApp(url))) {
        throw new Error('系统没接住这次跳转，浏览器可能拦了新标签')
      }
      p.onToast(hasGithubApp() ? '已交给系统：装了 GitHub App 会跳过去' : '已用浏览器打开')
    },
  )

  acts.zip = action(
    'zip',
    'download',
    '下载源码 ZIP',
    `${archiveFileName(name, p.repo.default_branch)} · 默认分支 ${p.repo.default_branch}`,
    async () => {
      if (p.onDownloadArchive) {
        p.onDownloadArchive()
        return
      }
      // 没接下载面板时（老调用方）退回旧的打包地址
      await openExternal(
        `https://github.com/${owner}/${name}/archive/refs/heads/${p.repo.default_branch}.zip`,
      )
      p.onToast('已交给浏览器下载，可在通知栏看进度')
    },
  )

  if (canAdmin && !confirmDelete) {
    acts.delete = action(
      'delete',
      'trash',
      '删除仓库',
      '永久删除，无法恢复，需输入仓库名确认',
      async () => {
        setConfirmDelete(true)
      },
      'danger',
    )
  }

  /** 把面板上已有的字段整理成 AI 动作的输入；没有的就留空，校验器允许可选字段缺失 */
  function digestInput(): RepoDigestInput {
    return {
      fullName: p.repo.full_name,
      description: p.repo.description ?? undefined,
      topics,
      language: p.repo.language ?? undefined,
      languages: langs?.map((l) => ({ name: l.name, pct: l.pct })),
      stars: p.repo.stargazers_count,
      forks: p.repo.forks_count,
      archived: p.repo.archived,
      fork: p.repo.fork,
      pushedAt: p.repo.pushed_at,
    }
  }

  /** 确认面板上的「生成草案」：校验 → 出草案 → 等审计落盘再提示；失败也留一条 failed 审计 */
  async function confirmInsight() {
    try {
      const result = runAiAction('repo-digest', digestInput())
      setInsight({
        stage: 'done',
        rows: inputPreview('repo-digest', digestInput()),
        draft: result.output,
      })
      await p.onAudit('ai-action', { target: result.audit.target, text: result.audit.text }, 'ok')
      p.onToast('草案已生成，已记入审计')
    } catch (err) {
      setInsight(null)
      const msg = (err as Error).message
      setError(msg)
      // 失败也要留痕：参数校验失败、执行失败都有 failed 审计可查
      try {
        p.onAudit('ai-action', { target: p.repo.full_name, text: `AI 动作失败：${msg}` }, 'failed')
      } catch { /* 审计写不进去不掩盖原错误 */ }
    }
  }

  function moveBy(id: DetailActionId, delta: -1 | 1) {
    const next = moveAction(order, id, delta)
    if (next === order) return
    setOrder(next)
    writeActionOrder(next)
  }

  function resetOrder() {
    const next = [...DEFAULT_ACTION_ORDER]
    setOrder(next)
    writeActionOrder(next)
    p.onToast('已恢复默认顺序')
  }

  function toggleHidden(id: DetailActionId) {
    const next = toggleActionHidden(hidden, id)
    setHidden(next)
    writeActionHidden(next)
  }

  return (
    <div className="mask" onClick={p.onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="grab" />

        <div className="sheet-head" style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
          <div style={{ minWidth: 0, flex: 1 }}>
            <h3 style={{ wordBreak: 'break-all' }}>{name}</h3>
            <div className="sheet-sub">
              {p.onOpenOwner ? (
                <button className="owner-link" onClick={p.onOpenOwner}>
                  {owner}
                </button>
              ) : (
                owner
              )}{' '}
              · {p.repo.private ? '私有' : '公开'}
              {p.repo.archived ? ' · 已归档' : ''} · 默认分支 {p.repo.default_branch}
            </div>
          </div>
          <button className="icon-btn" onClick={p.onClose} aria-label="关闭" style={{ marginTop: -4 }}>
            <Icon name="close" size={16} />
          </button>
        </div>

        {/* 归档仓库只读这件事，只写在副标题的一个小字里太隐蔽了 ——
            点进来发现提交、开 Issue、发版全被拒，才知道是归档了 */}
        {p.repo.archived && (
          <div className="det-banner">
            <Icon name="archive" size={13} />
            <span>已归档，只能读：提交、开 Issue、发版都已关闭。</span>
          </div>
        )}

        {/* Fork 来源：GitHub 网页在仓库名下面就有这一行，我们以前完全没有，
            导致 fork 过来的仓库看不出是从哪来的，也不知道上游有没有跑远 */}
        {origin && (
          <button
            className={`fork-origin${forkNeedsSync(upstream) ? ' behind' : ''}`}
            onClick={() => p.onOpenParent?.(origin.fullName)}
            disabled={!p.onOpenParent}
          >
            <span className="fo-ic">
              <Icon name="fork" size={13} />
            </span>
            <span className="fo-main">
              <b className="ellipsis">Fork 自 {origin.fullName}</b>
              <i>
                {upLoading
                  ? '正在对比上游…'
                  : forkStatusText(upstream)}
                {!upLoading && upLatest?.tag_name ? ` · 上游最新 ${upLatest.tag_name}` : ''}
              </i>
            </span>
            {p.onOpenParent && <Icon name="chevron" size={12} className="act-arrow" />}
          </button>
        )}

        {p.repo.description && (
          <div className="det-desc">
            {p.descZh ? (
              <>
                <div>
                  <SpanText
                    text={p.descZh}
                    spans={linkifyUrls(p.descZh)}
                    spansFor={p.descZh}
                    onRoute={p.onOpenRoute}
                  />
                  <span className="tr-mark">译</span>
                </div>
                <button className="linkbtn" style={{ marginTop: 4 }} onClick={() => setShowSrc((v) => !v)}>
                  {showSrc ? '收起原文' : '看原文'}
                </button>
                {showSrc && (
                  <div className="det-src">
                    <SpanText
                      text={p.repo.description}
                      spans={linkifyUrls(p.repo.description)}
                      spansFor={p.repo.description}
                      onRoute={p.onOpenRoute}
                    />
                  </div>
                )}
              </>
            ) : (
              <SpanText
                text={p.repo.description}
                spans={linkifyUrls(p.repo.description)}
                spansFor={p.repo.description}
                onRoute={p.onOpenRoute}
              />
            )}
          </div>
        )}

        {/* 许可证 / 话题 / 主页：GitHub 侧栏都有，我们以前只在「编辑」里露出，
            看别人的仓库时这三样完全看不到 */}
        {(lic || topics.length > 0 || homeUrl || p.repo.is_template) && (
          <div className="det-meta">
            {p.repo.is_template && <span className="meta-chip">模板仓库</span>}
            {lic && (
              <span className="meta-chip" title={p.repo.license?.name ?? lic}>
                <Icon name="file" size={11} />
                {lic}
              </span>
            )}
            {topics.map((t) => (
              <span className="meta-chip topic" key={t}>
                {t}
              </span>
            ))}
            {homeUrl && (
              <button
                className="meta-chip link"
                title={homeUrl}
                onClick={() => void openExternal(homeUrl)}
              >
                <Icon name="link" size={11} />
                {homeLabel}
              </button>
            )}
          </div>
        )}

        <div className="det-stats">
          <div>
            <b>
              {/* 数字本身就是入口：GitHub 上点 star 数也能看到名单 */}
              {p.onOpenStargazers && p.repo.stargazers_count > 0 ? (
                <button
                  className="stat-btn"
                  onClick={p.onOpenStargazers}
                  aria-label={`查看 ${p.repo.stargazers_count} 个 star 的人`}
                >
                  {p.repo.stargazers_count}
                  <span className="stat-more" aria-hidden="true">
                    ›
                  </span>
                </button>
              ) : (
                p.repo.stargazers_count
              )}
            </b>
            <i>Star</i>
          </div>
          <div>
            <b>{p.repo.forks_count}</b>
            <i>Fork</i>
          </div>
          <div>
            <b style={{ display: 'flex', alignItems: 'center', gap: 5, justifyContent: 'center' }}>
              {p.repo.language && (
                <span className="dot" style={{ background: langColor(p.repo.language) }} />
              )}
              {p.repo.language ?? '—'}
            </b>
            <i>语言</i>
          </div>
          <div>
            <b>{relTime(p.repo.pushed_at)}</b>
            <i>最后推送</i>
          </div>
        </div>

        {/* 语言占比：GitHub 侧栏那条彩条。以前只显示「主语言」一个词，
            看不出 TypeScript 是占八成还是只占一点 */}
        {langs && langs.length > 0 && (
          <div className="langbar">
            <div
              className="langbar-track"
              role="img"
              aria-label={`语言占比：${langs.map((l) => `${l.name} ${l.pct}%`).join('，')}`}
            >
              {langs.map((l) => (
                <span
                  key={l.name}
                  style={{ width: `${l.pct}%`, minWidth: l.pct > 0 ? 1 : 0, background: l.color }}
                />
              ))}
            </div>
            <div className="langbar-legend">
              {langs.map((l) => (
                <span key={l.name}>
                  <i style={{ background: l.color }} />
                  {l.rest ? `其它 ${l.restCount} 种` : l.name}
                  <b>{l.pct}%</b>
                </span>
              ))}
            </div>
          </div>
        )}

        {/* 次要指标单独一行小字，不挤进四宫格：Watch 和创建时间不是每天看的东西，
            但「这仓库多久了、多少人订阅」在判断要不要用时又确实有用 */}
        {(typeof subs === 'number' || created) && (
          <div className="det-subline">
            {typeof subs === 'number' && (
              <span>
                <Icon name="eye" size={11} /> {subs} 人 Watch
              </span>
            )}
            {created && <span>创建于 {created}</span>}
            {typeof p.repo.network_count === 'number' && p.repo.network_count > p.repo.forks_count && (
              <span>复刻网络 {p.repo.network_count}</span>
            )}
          </div>
        )}

        {error && (
          <div className="errline" style={{ marginTop: 2, marginBottom: 6 }}>
            {error}
          </div>
        )}

        {editing && (
          <div className="panel" style={{ marginBottom: 10 }}>
            <div className="field">
              <label htmlFor="edit-desc">仓库简介</label>
              <textarea
                id="edit-desc"
                className="textarea"
                rows={3}
                value={desc}
                onChange={(e) => setDesc(e.target.value)}
                placeholder="一句话说明这个仓库做什么"
              />
            </div>
            <div className="field">
              <label htmlFor="edit-home">主页</label>
              <input
                id="edit-home"
                value={home}
                onChange={(e) => setHome(e.target.value)}
                placeholder="https://…（可留空）"
                autoCapitalize="off"
                spellCheck={false}
              />
            </div>
            <div className="field">
              <label htmlFor="edit-topics">话题</label>
              <input
                id="edit-topics"
                value={topicText}
                onChange={(e) => setTopicText(e.target.value)}
                placeholder="react, android, tauri"
                autoCapitalize="off"
                spellCheck={false}
              />
              <div className="hint">
                逗号或空格分隔，最多 20 个。GitHub 只收小写字母、数字与连字符，中文会被忽略。
              </div>
            </div>
            {editError && <div className="errline">{editError}</div>}
            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
              <button className="btn ghost" style={{ flex: 1 }} onClick={() => setEditing(false)}>
                取消
              </button>
              <button
                className="btn primary"
                style={{ flex: 1 }}
                disabled={saving}
                onClick={() => void saveMeta()}
              >
                {saving ? '保存中…' : '保存'}
              </button>
            </div>
          </div>
        )}

        {arranging && (
          /* 控制条放在列表顶上：19 行铺满一屏时，底部的「完成」会被推到屏幕外 */
          <div className="reorder-bar">
            <span>
              箭头调顺序，眼睛控制显示 · 自动保存
            </span>
            {hidden.length > 0 && (
              <button
                className="linkbtn"
                onClick={() => {
                  setHidden([])
                  writeActionHidden([])
                  p.onToast('已全部显示')
                }}
              >
                全部显示
              </button>
            )}
            <button className="linkbtn" onClick={resetOrder}>
              恢复默认
            </button>
            <button className="btn ghost" onClick={() => setArranging(false)}>
              完成
            </button>
          </div>
        )}

        {arranging ? (
          /* 排序态：列出全部 19 项，包括当前仓库看不到的权限项 —— 用户是在排「自己的习惯」，
             不该因为此刻点开的是别人的仓库就少排几项。被藏起来的那些也照列（灰着），
             否则藏完就再也找不回来，只能清缓存。 */
          <div className="acts reorder">
            {order.map((id, i) => {
              const meta = ACTION_META[id]
              const off = hidden.includes(id)
              return (
                <div className={`actrow reorder-row${off ? ' hidden' : ''}`} key={id}>
                  <span className="act-ic">
                    <Icon name={meta.icon} size={15} />
                  </span>
                  <span className="act-txt">
                    <b>{meta.label}</b>
                    {off ? (
                      <i>已隐藏</i>
                    ) : (
                      !acts[id] && <i>当前仓库不可用</i>
                    )}
                  </span>
                  <button
                    className="icon-btn"
                    aria-label={off ? `显示「${meta.label}」` : `隐藏「${meta.label}」`}
                    aria-pressed={!off}
                    onClick={() => toggleHidden(id)}
                  >
                    <Icon name={off ? 'eyeOff' : 'eye'} size={14} />
                  </button>
                  <button
                    className="icon-btn"
                    aria-label={`上移「${meta.label}」`}
                    disabled={i === 0}
                    onClick={() => moveBy(id, -1)}
                  >
                    <Icon name="up" size={14} />
                  </button>
                  <button
                    className="icon-btn"
                    aria-label={`下移「${meta.label}」`}
                    disabled={i === order.length - 1}
                    onClick={() => moveBy(id, 1)}
                  >
                    <Icon name="down" size={14} />
                  </button>
                </div>
              )
            })}
          </div>
        ) : (
          <div className="acts">
            {order
              .filter((id) => acts[id] && !hidden.includes(id))
              .map((id) => (
                <Fragment key={id}>{acts[id]}</Fragment>
              ))}
          </div>
        )}

        {!arranging && (
          <div className="acts-foot">
            <button className="linkbtn" onClick={() => setArranging(true)}>
              {hidden.length > 0 ? `调整操作顺序 · 已隐藏 ${hidden.length} 项` : '调整操作顺序'}
            </button>
          </div>
        )}

        {!canAdmin && (
          <div className="hint" style={{ marginTop: 10 }}>
            这是 {owner} 的仓库，你没有管理权限，所以改可见度、归档与删除的入口不显示。
          </div>
        )}

        {insight && (
          <div className="panel" style={{ marginTop: 10 }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
              <span style={{ display: 'flex', marginTop: 1 }}>
                <Icon name="bolt" size={14} />
              </span>
              <div style={{ minWidth: 0 }}>
                <b style={{ fontSize: 12 }}>
                  {insight.stage === 'confirm' ? '仓库速览 · 确认要读的字段' : '仓库速览 · 本地草案'}
                </b>
                <div className="hint" style={{ marginTop: 3 }}>
                  {insight.stage === 'confirm'
                    ? '只读动作：下面这些字段只在本机参与拼装，不联网、不发送给任何服务。'
                    : '以下内容由本地模板按公开字段拼出，不是模型生成。'}
                </div>
              </div>
            </div>

            {insight.stage === 'confirm' ? (
              <>
                <div style={{ marginTop: 8, fontSize: 11.5, lineHeight: 1.7 }}>
                  {insight.rows.map((r) => (
                    <div key={r.label} style={{ display: 'flex', gap: 8 }}>
                      <span style={{ minWidth: 68, opacity: 0.62 }}>{r.label}</span>
                      <span style={{ minWidth: 0, wordBreak: 'break-word' }}>{r.value}</span>
                    </div>
                  ))}
                </div>
                <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                  <button className="btn ghost" style={{ flex: 1 }} onClick={() => setInsight(null)}>
                    取消
                  </button>
                  <button className="btn primary" style={{ flex: 1 }} onClick={() => void confirmInsight()}>
                    生成草案
                  </button>
                </div>
              </>
            ) : (
              <>
                <div style={{ marginTop: 8, fontSize: 11.5, lineHeight: 1.7 }}>
                  <b style={{ display: 'block', marginBottom: 3 }}>{insight.draft?.title}</b>
                  {(insight.draft?.facts ?? []).map((f) => (
                    <div key={f}>· {f}</div>
                  ))}
                  {(insight.draft?.gaps ?? []).map((g) => (
                    <div key={g} style={{ opacity: 0.7 }}>· 待补：{g}</div>
                  ))}
                </div>
                <div className="hint" style={{ marginTop: 6 }}>{insight.draft?.note}</div>
                <button className="btn ghost" style={{ marginTop: 9 }} onClick={() => setInsight(null)}>
                  知道了
                </button>
              </>
            )}
          </div>
        )}

        {confirmDelete && (
          <div className="dangerbox">
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
              <span style={{ color: 'var(--red)', display: 'flex', marginTop: 1 }}>
                <Icon name="warn" size={14} />
              </span>
              <div>
                <b style={{ fontSize: 12, color: '#f0a9a6' }}>永久删除 {p.repo.full_name}</b>
                <div style={{ fontSize: 11, color: '#c98d8a', marginTop: 4, lineHeight: 1.55 }}>
                  issue、PR、release、star 全部消失，无法撤销。输入仓库名 <code className="mono">{name}</code> 以确认。
                </div>
              </div>
            </div>
            <input
              className="danger-input"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder={name}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
            />
            <div style={{ display: 'flex', gap: 8, marginTop: 9 }}>
              <button
                className="btn ghost"
                style={{ flex: 1 }}
                onClick={() => {
                  setConfirmDelete(false)
                  setTyped('')
                }}
              >
                取消
              </button>
              <button
                className="btn danger"
                style={{ flex: 1 }}
                disabled={!canDelete || !!busy}
                onClick={() =>
                  void run('delete-do', async () => {
                    if (!p.client) throw new Error('未连接令牌')
                    await p.client.deleteRepo(owner, name)
                    p.onDeleted(p.repo.full_name)
                    p.onToast('仓库已删除')
                  })
                }
              >
                {busy === 'delete-do' ? '删除中…' : '确认删除'}
              </button>
            </div>
            <div className="hint" style={{ marginTop: 7 }}>
              删除需要令牌具备 delete_repo 权限，否则会返回 403。
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * 路由栈。
 *
 * 早期版本用 `screenStack: Screen[]`，页面种类一多就撑不住：
 * Issue 详情要带编号、文件浏览要带路径，字符串枚举塞不进去。
 * 这里换成可序列化的判别联合，页面 = 数据，返回栈 = 数组。
 *
 * 约定：
 * - 第一层（主界面）不占栈位，`routeStack` 为空就代表在主界面；
 * - 进入目录时压一条新的 code 路由，返回自然就回到上一级目录；
 * - 所有字段都是原始类型，方便以后落盘做「恢复上次位置」。
 */

import { isMarkdownPath } from './mdlink'

export type RepoRef = { owner: string; repo: string }

export type Route =
  | { kind: 'profile' }
  | { kind: 'settings' }
  | { kind: 'tokens' }
  | { kind: 'audit' }
  /** 关于：作者、功能、免责声明、官网。设置里的入口进来 */
  | { kind: 'about' }
  | { kind: 'notifications' }
  /** Home feed：我关注的人与仓库最近发生了什么 */
  | { kind: 'feed' }
  /** 离线仓库：已保存的文件可离线阅读和搜索 */
  | { kind: 'offline' }
  | { kind: 'search'; repo?: string }
  | { kind: 'user'; login: string }
  /** Gist 列表：不带 login 是自己的（含私有），带 login 是他人的公开片段 */
  | { kind: 'gists'; login?: string }
  /** 单个 Gist；id 为空表示新建 */
  | { kind: 'gist'; id: string }
  /** 仓库主页，带一个当前页签；页签切换就地替换，不压栈 */
  | { kind: 'repo'; owner: string; repo: string; tab?: RepoTab }
  | { kind: 'issues'; owner: string; repo: string }
  | { kind: 'issue'; owner: string; repo: string; number: number }
  | { kind: 'pulls'; owner: string; repo: string }
  | { kind: 'pull'; owner: string; repo: string; number: number }
  /** 代码浏览：目录与文件共用，path 为空表示仓库根。find 是搜索跳进来时要高亮的词 */
  | {
      kind: 'code'
      owner: string
      repo: string
      path: string
      ref?: string
      find?: string
      /**
       * 进来就看源码，不要先渲染文档。
       *
       * 只用于「文档页右上角的看源码」：那一跳的意图就是看原文，
       * 落回来又是渲染好的文档，按钮等于没生效。
       */
      raw?: boolean
    }
  /**
   * 编辑/新建文件。sha 是乐观锁，远端变过就会被 GitHub 409 拒掉。
   * 新建时 path 是所在目录（可为空），isNew 明确标出来 ——
   * 从 `docs` 目录点新建会带 `path=docs`，单看 path 非空会误判成编辑。
   */
  | { kind: 'edit'; owner: string; repo: string; path: string; ref?: string; sha?: string; isNew?: boolean }
  /** 提交历史。带 path 就是「这个文件的历史」 */
  | { kind: 'commits'; owner: string; repo: string; path?: string; ref?: string }
  /** 单次提交：提交信息 + 改动文件 + diff */
  | { kind: 'commit'; owner: string; repo: string; sha: string }
  | { kind: 'refs'; owner: string; repo: string }
  /** 任意两个分支 / 标签的对比。GitHub 的 compare 端点要 base...head */
  | { kind: 'compare'; owner: string; repo: string; base: string; head: string }
  | { kind: 'actions'; owner: string; repo: string }
  | { kind: 'admin'; owner: string; repo: string }
  /**
   * GitHub 有、App 还没有的页面（wiki / discussions / projects…）。
   *
   * 以前这类链接直接交给系统浏览器 —— 用户的原话是「GitHub 跳转不能跳到
   * 浏览器网址」，所以改成一页说明：路径原样显示、可复制、能退回仓库，
   * 就是不把当前界面顶掉。
   */
  | { kind: 'webOnly'; path: string }
  /**
   * 在自述里就地换读的文档（markdown / 纯文本）。
   *
   * 它和 code 的区别只有一个：code 展示源码、返回即退一层；这个展示的是渲染后的
   * 文档，点文档里的链接会替换栈顶这一条（换内容不换层级），所以返回一次就回到
   * 打开阅读器的地方。scroll 记着离开时的位置，回来时接着看。
   */
  | { kind: 'doc'; owner: string; repo: string; path: string; ref?: string; anchor?: string; scroll?: number }

export type RepoTab = 'code' | 'issues' | 'pulls' | 'discussions' | 'actions' | 'releases' | 'security' | 'insights'

/** 压一层。同一个路由连续压两次没意义（连点两下），直接忽略 */
export function pushRoute(stack: Route[], next: Route): Route[] {
  const top = stack[stack.length - 1]
  if (top && routeKey(top) === routeKey(next)) return stack
  return [...stack, next]
}

export function popRoute(stack: Route[]): Route[] {
  return stack.length > 0 ? stack.slice(0, -1) : stack
}

/** 替换栈顶：仓库页签切换、文件内切换 ref 用，不增加返回层级 */
export function replaceTop(stack: Route[], next: Route): Route[] {
  if (stack.length === 0) return [next]
  return [...stack.slice(0, -1), next]
}

/**
 * 面板类路由：「我的」以及它下面的设置、令牌、审计、关于。
 *
 * 这些都是配置入口，不是内容。恢复现场时落在这里，等于一打开 App 就停在
 * 「我的」页，仓库列表反而看不见 —— 现场该记的是「上次看到哪个仓库、哪个
 * 文件」，不是「上次在设置里改了什么」。
 */
const PANEL_KINDS: ReadonlySet<Route['kind']> = new Set<Route['kind']>([
  'profile',
  'settings',
  'tokens',
  'audit',
  'about',
])

/**
 * 把路由栈裁成「值得恢复」的那一段：从第一个面板类路由起，连同它上面压着的
 * 子页一起丢掉。剩下的才是内容页；裁完为空就回主界面（仓库列表）。
 *
 * 例：[profile, tokens] → []；[repo, code] → 原样；[repo, code, profile] → [repo, code]。
 */
export function restorableStack(stack: Route[]): Route[] {
  const cut = stack.findIndex((r) => PANEL_KINDS.has(r.kind))
  // 一律返回新数组：调用方会把它塞进现场表，共享引用会让「历史现场」跟着外面变
  return cut === -1 ? stack.slice() : stack.slice(0, cut)
}

/** 稳定且可比较的键，用于 React key 与「同路由去重」 */
export function routeKey(r: Route): string {
  switch (r.kind) {
    case 'user':
      return `user:${r.login.toLowerCase()}`
    case 'gists':
      return `gists:${r.login ? r.login.toLowerCase() : 'me'}`
    case 'gist':
      return `gist:${r.id || 'new'}`
    case 'search':
      return r.repo ? `search:${r.repo.toLowerCase()}` : 'search'
    case 'repo':
      return `repo:${r.owner}/${r.repo}:${r.tab ?? 'code'}`
    case 'issues':
    case 'pulls':
    case 'refs':
    case 'actions':
    case 'admin':
      return `${r.kind}:${r.owner}/${r.repo}`
    case 'issue':
    case 'pull':
      return `${r.kind}:${r.owner}/${r.repo}#${r.number}`
    case 'webOnly':
      return `webOnly:${r.path}`
    case 'compare':
      return `compare:${r.owner}/${r.repo}:${r.base}...${r.head}`
    case 'code':
      return `code:${r.owner}/${r.repo}:${r.ref ?? ''}:${r.path}:${r.find ?? ''}`
    case 'doc':
      // 锚点与滚动位置不进 key：同一份文件换个锚点不算「另一个页面」，
      // 连点两下同一节只该留一条
      return `doc:${r.owner}/${r.repo}:${r.ref ?? ''}:${r.path}`
    case 'edit':
      return `edit:${r.owner}/${r.repo}:${r.ref ?? ''}:${r.path}`
    case 'commits':
      return `commits:${r.owner}/${r.repo}:${r.ref ?? ''}:${r.path ?? ''}`
    case 'commit':
      return `commit:${r.owner}/${r.repo}@${r.sha}`
    default:
      return r.kind
  }
}

/** 这条路由属于哪个仓库；与仓库无关的返回 null */
export function repoOf(r: Route): RepoRef | null {
  if ('owner' in r && 'repo' in r) return { owner: r.owner, repo: r.repo }
  return null
}

/** 路由到顶栏副标题用的短描述 */
export function routeLabel(r: Route): string {
  switch (r.kind) {
    case 'profile':
      return '个人'
    case 'settings':
      return '设置'
    case 'tokens':
      return '令牌'
    case 'audit':
      return '审计日志'
    case 'about':
      return '关于'
    case 'notifications':
      return '通知'
    case 'feed':
      return '动态'
    case 'offline':
      return '离线仓库'
    case 'search':
      return r.repo ? `搜 ${r.repo}` : '搜索'
    case 'user':
      return `@${r.login}`
    case 'gists':
      return r.login ? `@${r.login} 的 Gist` : 'Gist'
    case 'gist':
      return r.id ? 'Gist' : '新建 Gist'
    case 'repo':
      return `${r.owner}/${r.repo}`
    case 'issues':
      return 'Issues'
    case 'issue':
      return `#${r.number}`
    case 'pulls':
      return 'Pull requests'
    case 'pull':
      return `#${r.number}`
    case 'code':
      return r.path || '代码'
    case 'doc':
      return r.path || '文档'
    case 'edit':
      if (r.isNew) return r.path ? `在 ${r.path} 新建` : '新建文件'
      return r.path ? `编辑 ${r.path}` : '新建文件'
    case 'commits':
      return r.path ? `${r.path} 的历史` : '提交历史'
    case 'commit':
      return r.sha.slice(0, 7)
    case 'refs':
      return '分支与标签'
    case 'compare':
      return `${r.base} → ${r.head}`
    case 'actions':
      return '工作流'
    case 'admin':
      return '仓库设置'
    case 'webOnly':
      return '站内暂缺'
  }
}

/** 仓库页签名称，给仓库主页用 */
export const REPO_TABS: { key: RepoTab; label: string }[] = [
  { key: 'code', label: '代码' },
  { key: 'issues', label: 'Issues' },
  { key: 'pulls', label: 'PR' },
  { key: 'discussions', label: '讨论' },
  { key: 'releases', label: '发行版' },
  { key: 'actions', label: '动作' },
  { key: 'security', label: '安全' },
  { key: 'insights', label: '洞察' },
]

/** 把仓库主页切到某个页签 */
export function withRepoTab(r: Route, tab: RepoTab): Route {
  return r.kind === 'repo' ? { ...r, tab } : r
}

/**
 * 去掉「列表页 kind」，换成对应的仓库页签。
 *
 * `issues` 与 `pulls` 这两条不是独立页面：它们就是仓库主页的页签，
 * 由 `RepoPage` 按 `tab` 渲染 `IssuesPage` / `PullsPage`。
 *
 * 但解析器（README 链接、剪贴板里的 GitHub 地址）给出的确实是这两种 kind ——
 * `github.com/o/r/issues` 天生就该是「这个仓库的 issue 列表」，硬造一个
 * 独立页面会多一层返回、多一份滚动位置。所以在这里归一：
 * 进栈前一律换成 `{ kind: 'repo', tab }`。
 *
 * 早先普通用 `pushRoute` 直接压 `kind: 'issues'`，而 App 的渲染侧只认
 * `route?.kind === 'repo'`，结果是**整屏空白** + 返回要多按一次（空栈层）。
 */
export function withListTab(r: Route): Route {
  if (r.kind === 'issues') return { kind: 'repo', owner: r.owner, repo: r.repo, tab: 'issues' }
  if (r.kind === 'pulls') return { kind: 'repo', owner: r.owner, repo: r.repo, tab: 'pulls' }
  return r
}

/* ---------------- 就地换读与回退位置 ---------------- */

/** README 阅读器里当前读的是哪一份 */
export interface DocRef {
  owner: string
  repo: string
  /** 空串表示用仓库默认分支 */
  ref: string
  path: string
}

export interface DocState {
  doc: DocRef
  /** 阅读位置（滚动像素），回退时还原；只在就地上换文档时用得上 */
  scroll: number
  /** 要滚到的锚点，优先于 scroll */
  anchor: string
}

/** 两条文档引用指向同一份文件（不区分大小写，ref 为空按默认分支算同一份） */
export function sameDoc(a: DocRef, b: DocRef): boolean {
  return (
    a.owner.toLowerCase() === b.owner.toLowerCase() &&
    a.repo.toLowerCase() === b.repo.toLowerCase() &&
    (a.ref || '') === (b.ref || '') &&
    a.path.replace(/^\/+/, '').toLowerCase() === b.path.replace(/^\/+/, '').toLowerCase()
  )
}

/**
 * 在自述里点了一个同仓库的文档链接时，栈该变成什么样。
 *
 * 两种走向，取决于「目标能不能原地读」：
 *
 * - **能读**（markdown / 纯文本，且同仓库同 ref）：替换栈顶那一份阅读状态，
 *   不压新层级。栈顶本来就代表「你现在在看的那份文档」，换文件就是换内容，
 *   不是进一层。这样返回一次就回到打开阅读器的地方 —— 以前每点一个 md 就
 *   压一层 code 路由，连点五次要点五次返回，而且每次返回都是一次重新拉取。
 * - **不能读**（代码、图片、目录、别的分支）：照常压一层 code 路由，
 *   这一层有自己的返回位置，回去时阅读器还在原处、还停在同一段。
 *
 * 返回 `{ stack, replaced }`：replaced 为 true 时调用方不必再压路由。
 */
/** doc 路由 → 文档引用 */
export function docRefOf(r: Extract<Route, { kind: 'doc' }>): DocRef {
  return { owner: r.owner, repo: r.repo, ref: r.ref ?? '', path: r.path }
}

export function stackAfterDocLink<S extends DocState>(
  stack: S[],
  target: DocRef,
  anchor: string,
  readable: boolean,
  make: (doc: DocRef, anchor: string) => S,
): { stack: S[]; replaced: boolean } {
  if (!readable) return { stack: [...stack, make(target, anchor)], replaced: false }
  const next = make(target, anchor)
  if (stack.length === 0) return { stack: [next], replaced: true }
  return { stack: [...stack.slice(0, -1), next], replaced: true }
}

/** 文档引用 → 代码浏览路由（同一份文件的「查看源码」也走它） */
export function codeRouteOf(d: DocRef, raw?: boolean): Route {
  return {
    kind: 'code',
    owner: d.owner,
    repo: d.repo,
    path: d.path,
    ref: d.ref || undefined,
    ...(raw ? { raw: true } : {}),
  }
}

/**
 * 栈顶这一层「离开时停在哪」要不要记、记成什么样。
 *
 * 只记代码阅读、文档阅读和列表页：Issue 详情、提交详情这些的滚动位置
 * 没有意义（用户回到它们是为了看内容，不是为了停在半截），记了反而让
 * 「回到上一页」看起来像没退。
 *
 * doc 路由本来就带 scroll，这里只补 code。返回列表（repo / issues / pulls）
 * 不记 —— 那些页自己会重新拉数据，位置由列表组件自己管。
 */
export function withScroll(r: Route, scroll: number): Route {
  if (r.kind === 'doc') return { ...r, scroll }
  return r
}

/**
 * 判定「这条链路上能不能原地换文档」。
 *
 * 要求同仓库、同 ref（换分支意味着看的是另一棵树），并且目标是文档
 * （md / 纯文本）。其余情况照常跳转。
 *
 * 不要求「栈顶就是 doc」：从仓库里点开 `README.md` 时栈顶还是 code 路由，
 * 这时候出现的也是渲染后的文档，点其中的链接同样该原地换。
 */
export function canReadInPlace(route: Route, owner: string, repo: string, path: string): boolean {
  if (route.kind !== 'code' && route.kind !== 'doc') return false
  if (route.owner.toLowerCase() !== owner.toLowerCase()) return false
  if (route.repo.toLowerCase() !== repo.toLowerCase()) return false
  return isMarkdownPath(path) || /\.(?:txt|text)$/i.test(path)
}



/**
 * 代码页是不是该以「渲染后的文档」打开（md 文件），而不是逐行源码。
 *
 * 只看扩展名：`README` 这种无后缀的纯文本仍按源码显示 —— 那多半是
 * LICENSE、配置模板，逐行看反而对。
 */
export function wantsDocView(route: Route): boolean {
  return route.kind === 'code' && isMarkdownPath(route.path)
}

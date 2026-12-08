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

export type RepoRef = { owner: string; repo: string }

export type Route =
  | { kind: 'profile' }
  | { kind: 'settings' }
  | { kind: 'tokens' }
  | { kind: 'audit' }
  /** 关于：作者、功能、免责声明、官网。设置里的入口进来 */
  | { kind: 'about' }
  | { kind: 'notifications' }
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
  | { kind: 'code'; owner: string; repo: string; path: string; ref?: string; find?: string }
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

export type RepoTab = 'code' | 'issues' | 'pulls' | 'actions' | 'releases'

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
  { key: 'releases', label: '发行版' },
  { key: 'actions', label: '动作' },
]

/** 把仓库主页切到某个页签 */
export function withRepoTab(r: Route, tab: RepoTab): Route {
  return r.kind === 'repo' ? { ...r, tab } : r
}

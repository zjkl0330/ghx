import type { ProviderId } from './provider'

/** 仓库可见度。GitHub 企业版另有 internal，个人账号不会出现。 */
export type Visibility = 'public' | 'private' | 'internal'

export type TokenKind = 'classic' | 'fine-grained'

export type TokenStatus = 'ok' | 'expiring' | 'expired' | 'invalid' | 'unknown'

/** 保险库中的一条令牌记录。密文与记录分开存放，避免明文混进列表。 */
export interface TokenRecord {
  id: string
  name: string
  kind: TokenKind
  /** 脱敏后的指纹，如 github_pat_11••••4f2a */
  preview: string
  createdAt: string
  expiresAt: string | null
  scopes: string[]
  login: string | null
  /** 头像地址。国内可能加载不出来，界面一律准备首字母兜底 */
  avatarUrl?: string | null
  lastCheckedAt: string | null
  lastStatus: TokenStatus
  baseUrl: string
  /**
   * 记录属于哪个平台。
   *
   * 旧数据没有这个字段 —— 一律按 baseUrl 推断、推不出就当 GitHub（见 providerOf），
   * 所以 R1 不需要迁移任何历史记录，也不需要改动存储键。
   */
  provider?: ProviderId
  /**
   * 同账号的第二枚令牌（副密钥）。副密钥按用户要求可直接查看，
   * 主密钥仍要过查看密码；这里只存「有没有」与指纹，密文在 vault 的第二个加密区。
   */
  hasSecondary?: boolean
  /** 副密钥脱敏指纹，列表里用来区分主副 */
  secondaryPreview?: string | null
}

/**
 * 仓库的轻量引用。
 *
 * fork 的 parent / source 里塞的是完整仓库对象（含 owner 对象、几百个字段），
 * 全部留下会让列表缓存膨胀好几倍，而界面只用得上「是谁、多少 star、默认分支」。
 * 真正要打开它时再按 full_name 拉一份完整的。
 */
export interface RepoRef {
  full_name: string
  owner: string
  name: string
  description: string | null
  default_branch: string
  stargazers_count: number
  forks_count: number
  pushed_at: string
  private: boolean
  archived: boolean
}

export interface Repo {
  id: number
  name: string
  full_name: string
  owner: string
  private: boolean
  visibility: Visibility
  archived: boolean
  disabled: boolean
  description: string | null
  homepage?: string | null
  language: string | null
  stargazers_count: number
  forks_count: number
  /** 是否是 fork。用户主页要能只看源仓库；普通列表接口也会带上 */
  fork?: boolean
  pushed_at: string
  updated_at?: string
  /** 搜索接口会返回，普通列表不一定有；热门页用它算日均 star */
  created_at?: string
  topics?: string[]
  default_branch: string
  /** 许可证。GitHub 对「没选许可证」也返回一个 spdx_id 为 NOASSERTION 的对象 */
  license?: { spdx_id: string | null; name: string } | null
  /** fork 出来的仓库：直接上游。点「Fork 自」就是跳它 */
  parent?: RepoRef | null
  /** fork 链最初的那个仓库（二次 fork 时和 parent 不是同一个） */
  source?: RepoRef | null
  /** 整个 fork 网络里的仓库总数，含子 fork */
  network_count?: number
  /** 订阅（Watch）人数。注意 watchers_count 是历史坑，它等于 stargazers_count */
  subscribers_count?: number
  /** 模板仓库，可以从它「Use this template」 */
  is_template?: boolean
  /** 仓库功能开关：GitHub 上 Issues 与 Pull Requests 可以分别关闭 */
  has_issues?: boolean
  has_pull_requests?: boolean
  has_projects?: boolean
  has_wiki?: boolean
  has_downloads?: boolean
  has_discussions?: boolean
  /** /user/repos 会返回；缺失时按“未知权限”处理，不预判为 blocked */
  permissions?: { admin: boolean; maintain?: boolean; push: boolean; pull: boolean }
}

export interface RateLimit {
  limit: number
  remaining: number
  /** UTC 秒级时间戳 */
  reset: number
}

/** 工作流状态：active 正常；disabled_manually 手动停用；disabled_inactivity 因长期无活动被自动停用。 */
export type WorkflowState = 'active' | 'disabled_manually' | 'disabled_inactivity'

export interface Workflow {
  id: number
  name: string
  path: string
  state: WorkflowState
  html_url?: string
  updated_at?: string
}

export type RunStatus = 'queued' | 'in_progress' | 'completed' | 'requested' | 'waiting' | 'pending'

export type RunConclusion =
  | 'success'
  | 'failure'
  | 'cancelled'
  | 'skipped'
  | 'timed_out'
  | 'action_required'
  | 'neutral'
  | 'stale'
  | null

export interface WorkflowRun {
  id: number
  name: string | null
  display_title?: string
  head_branch: string | null
  head_sha: string
  event: string
  status: RunStatus
  conclusion: RunConclusion
  run_number: number
  workflow_id: number
  created_at: string
  run_started_at?: string | null
  updated_at: string
  html_url: string
  path?: string
  actor?: { login: string } | null
}

export interface WorkflowStep {
  name: string
  status: RunStatus
  conclusion: RunConclusion
  number: number
}

export interface WorkflowJob {
  id: number
  name: string
  status: RunStatus
  conclusion: RunConclusion
  started_at: string | null
  completed_at: string | null
  steps?: WorkflowStep[]
}

export interface ReleaseAsset {
  id: number
  name: string
  size: number
  download_count: number
  browser_download_url: string
  content_type?: string
}

export interface Release {
  id: number
  tag_name: string
  name: string | null
  body: string | null
  draft: boolean
  prerelease: boolean
  created_at: string
  published_at: string | null
  html_url: string
  assets: ReleaseAsset[]
}

/** 复刻沿用仓库结构，只多一个创建时间，用于「复刻于」展示。 */
export type Fork = Repo & { created_at: string }

/** star 了某个仓库的人。stargazers 端点返回的就是精简后的用户对象。 */
export interface Stargazer {
  login: string
  id?: number
  avatar_url?: string
  html_url?: string
  type?: string
}

/**
 * 上游对比结果。
 * `status` 是 GitHub 给的语义：identical / ahead / behind / diverged。
 */
export interface CompareCommit {
  sha: string
  commit: { message: string; author: { name?: string; date?: string } | null }
  author?: { login?: string } | null
}

export interface CompareFile {
  filename: string
  status: 'added' | 'removed' | 'modified' | 'renamed' | 'copied' | 'changed'
  additions: number
  deletions: number
  changes: number
  patch?: string
  previous_filename?: string
}

export interface CompareResult {
  status: 'identical' | 'ahead' | 'behind' | 'diverged'
  ahead_by: number
  behind_by: number
  total_commits: number
  /** 对比分支时才有；fork 上游对比只用前面的计数 */
  commits?: CompareCommit[]
  files?: CompareFile[]
}

/** POST /repos/{owner}/{repo}/merge-upstream 的响应 */
export interface MergeUpstreamResult {
  message?: string
  merge_type?: 'merge' | 'fast-forward' | 'none' | string
  base_branch?: string
}

export interface Page<T> {
  data: T
  rate: RateLimit | null
  scopes: string[]
  /** 分页信号。搜索类接口不带 Link，这里就是空 */
  link?: import('./paging').LinkPages
  /** 304：服务端说没变化，data 来自本地缓存（可能是 null） */
  notModified?: boolean
}

export type BatchStatus = 'ok' | 'failed'

export interface BatchResult {
  repo: string
  status: BatchStatus
  message?: string
  httpStatus?: number
}

export interface AuditEntry {
  id: string
  at: string
  action:
    | 'visibility'
    | 'token-add'
    | 'token-remove'
    | 'token-check'
    | 'unlock'
    | 'repo-star'
    | 'repo-archive'
    | 'repo-delete'
    | 'repo-create'
    | 'repo-edit'
    | 'workflow'
    | 'release'
    | 'fork'
    | 'issue'
    | 'pull'
    | 'file'
    | 'security'
    | 'account-switch'
    /** 主 / 副密钥的变更 */
    | 'token-edit'
    /** 备份导出与恢复 */
    | 'backup'
    /** AI 动作（当前只有本地草案，不接模型） */
    | 'ai-action'
  target: string
  result: 'ok' | 'failed'
  detail: string
}

/** 批量修改前对单条仓库的判定，用于在确认层里提前暴露风险。 */
export interface VisibilityPlan {
  repo: Repo
  from: Visibility
  to: Visibility
  /** 公开转私有会丢 star 与 watcher */
  destructive: boolean
  /** 无 admin 权限或组织策略禁止，预判会 422 */
  blocked: boolean
  reason?: string
}

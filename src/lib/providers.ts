/**
 * 平台门面（R4）。
 *
 * 目的只有一个：**别让业务层长在 GitHub 的动词表上**。
 *
 * 现在的 `GitHubClient` 是「发请求 + 缓存」，路径拼装却散在 App.tsx 与各领域
 * 模块里（`/user/repos`、`/repos/{o}/{r}` …）。等到接 Gitee / GitLab 时，
 * 这些路径全部不同，改起来就是全线穿透。
 *
 * 这一层先把「一个平台能做什么」和「怎么取一个仓库 / 一页仓库」定下来：
 *
 *   · `ProviderAdapter` 是业务层唯一该认的东西；
 *   · 能力用 `ProviderCapability` 声明，界面据此决定入口显不显示 ——
 *     不做「先点进去再报 404」；
 *   · 目前只实现 GitHub。Gitee / GitLab 的适配器留空位，`adapterFor` 会抛
 *     `ProviderNotReadyError`，而不是悄悄当成 GitHub 去打错接口。
 *
 * **当前不接管现有调用**：R4 只把接口定死，列表与详情仍走原来的代码。
 * 等 Gitee 真正接线时，替换的是「取仓库」这一个入口，而不是几百处 request。
 */

import type { GitHubClient } from './api'
import { PROVIDERS, type ProviderId } from './provider'

/** 一个平台能做到的事。粒度按「界面上的入口」切，不按 API 端点切 */
export type ProviderCapability =
  | 'repos.read'
  | 'repos.write'
  | 'issues'
  | 'pulls'
  | 'releases'
  | 'discussions'
  | 'projects'
  | 'starLists'
  | 'notifications'
  | 'gists'
  | 'workflows'
  | 'download.accelerate'

/**
 * 各平台的能力表。
 *
 * Gitee / GitLab 先按「公开 API 确实有」的给：仓库、Issue、PR、发行版。
 * Discussions、Projects V2、Star 列表、通知、代码片段、Actions 都只有
 * GitHub 这一套，别家要么没有、要么语义不同（GitLab 的 MR ≠ PR 的字段），
 * 所以一律不勾 —— 界面据此把对应入口藏掉。
 */
export const PROVIDER_CAPABILITIES: Record<ProviderId, ReadonlySet<ProviderCapability>> = {
  github: new Set<ProviderCapability>([
    'repos.read',
    'repos.write',
    'issues',
    'pulls',
    'releases',
    'discussions',
    'projects',
    'starLists',
    'notifications',
    'gists',
    'workflows',
    'download.accelerate',
  ]),
  gitee: new Set<ProviderCapability>(['repos.read', 'issues', 'pulls', 'releases']),
  gitlab: new Set<ProviderCapability>(['repos.read', 'issues', 'pulls', 'releases']),
}

export interface RepoLookup {
  owner: string
  name: string
}

export interface ProviderAdapter {
  readonly id: ProviderId
  readonly label: string
  /** 这个平台支不支持某项能力。业务层不要自己判断平台 id */
  supports(cap: ProviderCapability): boolean
  /** 取单个仓库；返回原始 JSON，由领域层 normalize */
  getRepo(ref: RepoLookup): Promise<unknown>
  /** 当前登录账号的一页仓库 */
  listRepos(opts?: { page?: number; perPage?: number }): Promise<unknown[]>
}

export class ProviderNotReadyError extends Error {
  constructor(readonly provider: ProviderId) {
    super(`${PROVIDERS[provider].label} 还没有接入，当前只支持 GitHub`)
    this.name = 'ProviderNotReadyError'
  }
}

/** 只用到发请求这一件事，单测塞个假 client 就够 */
type RequestOnly = Pick<GitHubClient, 'request'>

/**
 * GitHub 适配器。
 *
 * 路径照旧走 REST，但只在这一处写死 —— 别家实现各自写自己的路径，
 * 业务层看到的永远只有 `getRepo` / `listRepos`。
 */
export function githubAdapter(client: RequestOnly): ProviderAdapter {
  return {
    id: 'github',
    label: PROVIDERS.github.label,
    supports: (cap) => PROVIDER_CAPABILITIES.github.has(cap),
    getRepo: async ({ owner, name }) =>
      (await client.request(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`)).data,
    listRepos: async (opts = {}) => {
      const perPage = clampPerPage(opts.perPage)
      const page = Math.max(1, Math.floor(opts.page ?? 1))
      const { data } = await client.request<unknown[]>(
        `/user/repos?per_page=${perPage}&page=${page}&sort=updated`,
      )
      return Array.isArray(data) ? data : []
    },
  }
}

/** GitHub 的上限是 100；越界就夹住，别把 400 抛给用户 */
export function clampPerPage(n: number | undefined): number {
  if (n === undefined || !Number.isFinite(n)) return 30
  return Math.min(100, Math.max(1, Math.floor(n)))
}

/**
 * 按平台取适配器。目前只有 GitHub 可用。
 *
 * 这里故意抛错而不是回落到 GitHub：把 Gitee 的账号拿去请求 api.github.com
 * 只会得到一串 401，用户完全看不出问题出在哪。
 */
export function adapterFor(provider: ProviderId, client: RequestOnly): ProviderAdapter {
  if (provider === 'github') return githubAdapter(client)
  throw new ProviderNotReadyError(provider)
}

/* ------------------------------------------------------------------ *
 * Gitee / GitLab（P2）
 *
 * ⚠️ 未在真实接口上验证：这里只按两家的公开文档拼路径与鉴权头，
 * 没有测试令牌，也没有联调过字段差异。接入前必须先用真令牌跑一遍
 * getRepo / listRepos，确认字段名（尤其 Gitee 的 `full_name`、GitLab 的
 * `path_with_namespace`）再让 UI 用它们。
 *
 * 为什么仍然写出来：R4 定的接口要能容纳第二个平台，否则等真接的时候
 * 才发现接口形状只够 GitHub。这三个文件（provider / providers / api）
 * 一起构成了「能不能接」的答案。
 *
 * 两个原则：
 *  · 令牌只进请求头，绝不进 URL —— URL 会进日志、进 Referer；
 *  · 拿不到就是空列表 / 抛错，不伪造数据结构。
 * ------------------------------------------------------------------ */

type FetchLike = (
  url: string,
  init?: { headers?: Record<string, string> },
) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown>; text?: () => Promise<string> }>

export interface ProviderHttpOptions {
  token: string
  /** 自建实例 / 企业版地址；不传用官方默认 */
  baseUrl?: string
  /** 单测注入；不传用全局 fetch */
  fetchImpl?: FetchLike
}

function trimSlash(s: string): string {
  return s.replace(/\/+$/, '')
}

async function callJson(
  f: FetchLike,
  url: string,
  headers: Record<string, string>,
): Promise<unknown> {
  const res = await f(url, { headers })
  if (!res.ok) {
    const body = typeof res.text === 'function' ? await res.text().catch(() => '') : ''
    const brief = body.replace(/\s+/g, ' ').slice(0, 120)
    throw new Error(`HTTP ${res.status}${brief ? `：${brief}` : ''}`)
  }
  return res.json()
}

/** Gitee：官方 API v5，鉴权头是 `Authorization: token <PAT>` */
export function giteeAdapter(opts: ProviderHttpOptions): ProviderAdapter {
  const base = trimSlash(opts.baseUrl ?? 'https://gitee.com/api/v5')
  const f = (opts.fetchImpl ?? (globalThis.fetch as unknown as FetchLike))
  const headers = { Authorization: `token ${opts.token}` }
  return {
    id: 'gitee',
    label: PROVIDERS.gitee.label,
    supports: (cap) => PROVIDER_CAPABILITIES.gitee.has(cap),
    getRepo: async ({ owner, name }) =>
      callJson(f, `${base}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`, headers),
    listRepos: async (o = {}) => {
      const perPage = clampPerPage(o.perPage)
      const page = Math.max(1, Math.floor(o.page ?? 1))
      const data = await callJson(
        f,
        `${base}/user/repos?page=${page}&per_page=${perPage}&sort=updated`,
        headers,
      )
      return Array.isArray(data) ? data : []
    },
  }
}

/**
 * GitLab：v4 API，鉴权头是 `PRIVATE-TOKEN`。
 * 仓库用「URL 编码的完整路径」定位（`group/sub/project` → `group%2Fsub%2Fproject`），
 * 这点与 GitHub 的 owner/name 两段式不同，所以不能再拼 `${owner}/${name}`。
 */
export function gitlabAdapter(opts: ProviderHttpOptions): ProviderAdapter {
  const base = trimSlash(opts.baseUrl ?? 'https://gitlab.com/api/v4')
  const f = (opts.fetchImpl ?? (globalThis.fetch as unknown as FetchLike))
  const headers = { 'PRIVATE-TOKEN': opts.token }
  return {
    id: 'gitlab',
    label: PROVIDERS.gitlab.label,
    supports: (cap) => PROVIDER_CAPABILITIES.gitlab.has(cap),
    getRepo: async ({ owner, name }) =>
      callJson(f, `${base}/projects/${encodeURIComponent(`${owner}/${name}`)}`, headers),
    listRepos: async (o = {}) => {
      const perPage = clampPerPage(o.perPage)
      const page = Math.max(1, Math.floor(o.page ?? 1))
      const data = await callJson(
        f,
        `${base}/projects?membership=true&order_by=updated_at&per_page=${perPage}&page=${page}`,
        headers,
      )
      return Array.isArray(data) ? data : []
    },
  }
}

/** 按平台建 HTTP 适配器；GitHub 走 `githubAdapter`（带缓存与配额） */
export function httpAdapterFor(provider: ProviderId, opts: ProviderHttpOptions): ProviderAdapter {
  if (provider === 'gitee') return giteeAdapter(opts)
  if (provider === 'gitlab') return gitlabAdapter(opts)
  throw new ProviderNotReadyError(provider)
}

/**
 * 表情回应（Reactions）。
 *
 * 四类宿主语义相同、路径不同：
 * - Issue / PR 本体：`/issues/{n}/reactions` —— PR 也是 issue，所以共用同一条路径；
 * - Issue 评论：`/issues/comments/{id}/reactions` —— PR 对话里的评论同样是 issue 评论；
 * - Review 正文：`/pulls/{n}/reviews/{id}/reactions`；
 * - 提交评论：`/comments/{id}/reactions`（本期没接，路径先记在这里，免得下次重新查）。
 *
 * 两个坑：
 * 1. 列表默认只回 30 条。超过之后计数会偏小——「12 个人点了赞」只显示 3 个，
 *    所以必须显式带 `per_page=100`。
 * 2. 取消要点 reaction 的 **id**，不是 content。同一种 content 有很多人的记录，
 *    「我点没点过」只能拿 `user.login` 跟当前账号比，删的时候用自己那条的 id。
 */

import type { ApiClient } from './api'

export type ReactionContent =
  | '+1'
  | '-1'
  | 'laugh'
  | 'hooray'
  | 'confused'
  | 'heart'
  | 'rocket'
  | 'eyes'

export interface Reaction {
  id: number
  content: ReactionContent
  user: { login: string } | null
}

/**
 * 8 种回应的显示顺序、图标与中文名。
 *
 * 顺序照 GitHub 网页（赞/踩/笑/庆祝/疑惑/爱心/火箭/眼睛），别按字母排——
 * 用户找「赞」是第一个，不是第六个。
 */
export const REACTION_KINDS: { content: ReactionContent; emoji: string; label: string }[] = [
  { content: '+1', emoji: '👍', label: '赞' },
  { content: '-1', emoji: '👎', label: '反对' },
  { content: 'laugh', emoji: '😄', label: '好笑' },
  { content: 'hooray', emoji: '🎉', label: '庆祝' },
  { content: 'confused', emoji: '😕', label: '疑惑' },
  { content: 'heart', emoji: '❤️', label: '喜欢' },
  { content: 'rocket', emoji: '🚀', label: '火箭' },
  { content: 'eyes', emoji: '👀', label: '关注' },
]

/** 可以挂表情的宿主。带上定位字段，路径由 reactionsPath 统一拼 */
export type ReactionTarget =
  | { kind: 'issue'; owner: string; repo: string; number: number }
  | { kind: 'issue-comment'; owner: string; repo: string; commentId: number }
  | { kind: 'review'; owner: string; repo: string; pull: number; reviewId: number }

const enc = encodeURIComponent

/** 宿主 → 集合端点。增删都在这个端点后面接 `/{id}` */
export function reactionsPath(t: ReactionTarget): string {
  switch (t.kind) {
    case 'issue':
      return `/repos/${enc(t.owner)}/${enc(t.repo)}/issues/${t.number}/reactions`
    case 'issue-comment':
      return `/repos/${enc(t.owner)}/${enc(t.repo)}/issues/comments/${t.commentId}/reactions`
    case 'review':
      return `/repos/${enc(t.owner)}/${enc(t.repo)}/pulls/${t.pull}/reviews/${t.reviewId}/reactions`
  }
}

/**
 * 老 GHES 要这个媒体类型才在响应里带 reactions；github.com 现在默认就给。
 * 带上不影响新端点，所以无条件加。
 */
const REACTION_ACCEPT = 'application/vnd.github.squirrel-girl+json'

/**
 * 拉某个宿主的全部回应。
 *
 * 强制回源：表情是别人随时会点的，缓存五分钟只会让「我刚才点的赞哪去了」发生。
 * 调用方负责「只拉一次」，别让每次展开都打网络。
 */
export async function listReactions(client: ApiClient, t: ReactionTarget): Promise<Reaction[]> {
  const { data } = await client.request<Reaction[]>(
    `${reactionsPath(t)}?per_page=100`,
    { headers: { Accept: REACTION_ACCEPT } },
    { fresh: true },
  )
  return Array.isArray(data) ? data : []
}

/**
 * 添加回应。重复添加同一种内容是幂等的（GitHub 回 200 并给出已有的那条），
 * 返回体里的 id 用来支持「再点一次取消」。
 */
export async function addReaction(
  client: ApiClient,
  t: ReactionTarget,
  content: ReactionContent,
): Promise<Reaction | null> {
  const { data } = await client.request<Reaction>(reactionsPath(t), {
    method: 'POST',
    body: JSON.stringify({ content }),
    headers: { Accept: REACTION_ACCEPT },
  })
  return data ?? null
}

/** 取消回应。DELETE 返回 204，没有响应体 */
export async function removeReaction(client: ApiClient, t: ReactionTarget, id: number): Promise<void> {
  await client.request<null>(`${reactionsPath(t)}/${id}`, { method: 'DELETE' })
}

export interface ReactionGroup {
  content: ReactionContent
  emoji: string
  label: string
  count: number
  /** 自己那条的 id；没点过就是 undefined。删的时候必须用它 */
  mine?: number
}

/**
 * 把逐条记录聚合成「每种内容一个胶囊」。
 *
 * 未知 content（GitHub 以后可能加新类型）直接丢掉：画不出图标，硬塞一个问号更糟。
 * 结果只保留 count > 0 的，顺序固定按 REACTION_KINDS。
 */
export function groupReactions(list: Reaction[], me?: string | null): ReactionGroup[] {
  const counts = new Map<string, number>()
  const mines = new Map<string, number>()
  const who = me?.toLowerCase() ?? ''

  for (const r of list ?? []) {
    if (!r || typeof r.id !== 'number' || typeof r.content !== 'string') continue
    counts.set(r.content, (counts.get(r.content) ?? 0) + 1)
    const login = r.user?.login?.toLowerCase()
    if (who && login === who) mines.set(r.content, r.id)
  }

  return REACTION_KINDS.filter((k) => (counts.get(k.content) ?? 0) > 0).map((k) => ({
    content: k.content,
    emoji: k.emoji,
    label: k.label,
    count: counts.get(k.content) ?? 0,
    mine: mines.get(k.content),
  }))
}

function kindOf(content: ReactionContent) {
  return REACTION_KINDS.find((k) => k.content === content)
}

/**
 * 本地应用一次加/删，返回新的分组数组（不改入参）。
 *
 * 加：count+1，mine 记成 mineId；这一组原来没有就按固定顺序插进去。
 * 删：count-1，清掉 mine；归零就整组移除——留一个「0」的胶囊没有意义。
 */
export function applyReaction(
  groups: ReactionGroup[],
  content: ReactionContent,
  action: 'add' | 'remove',
  mineId?: number,
): ReactionGroup[] {
  const kind = kindOf(content)
  if (!kind) return groups

  const next = groups.map((g) => ({ ...g }))
  const i = next.findIndex((g) => g.content === content)

  if (action === 'remove') {
    if (i < 0) return groups
    next[i].count -= 1
    next[i].mine = undefined
    if (next[i].count <= 0) next.splice(i, 1)
    return next
  }

  if (i >= 0) {
    next[i].count += 1
    next[i].mine = mineId
  } else {
    next.push({ ...kind, count: 1, mine: mineId })
  }

  const order = (c: ReactionContent) => REACTION_KINDS.findIndex((k) => k.content === c)
  return next.sort((a, b) => order(a.content) - order(b.content))
}

/**
 * 记住自己那条的 id。
 *
 * 乐观更新时只能先摆一个「+1」出来，真正的 id 要等 POST 回来。
 * 不记住它，用户点第二下时就没有可删的对象——只能再发一次 POST（幂等但取消不了）。
 */
export function rememberReactionId(
  groups: ReactionGroup[],
  content: ReactionContent,
  id: number,
): ReactionGroup[] {
  return groups.map((g) => (g.content === content ? { ...g, mine: id } : g))
}

/**
 * 一次「已经拉过的」凭据：换了宿主或换了账号就必须重拉。
 *
 * 为什么不是单纯的布尔值（v1.8.2 修）：`ReactionBar` 只在组件实例里记「拉过了」，
 * 而 React 会复用同一个实例 —— Issue 详情页从 A 账号的 #5 换到 B 账号的 #5 时，
 * 路由与组件树都没变，只有 `client` / `me` 变了。布尔值仍为 true，展开后
 * 显示的是 A 拉回来的计数，且 `mine` 是拿 A 的登录名比的：「我的」高亮全错。
 */
export interface ReactionsLoaded {
  /** 宿主身份，见 `reactionTargetKey` */
  target: string
  /** 拉取时的登录名；null 表示当时拿不到（只读态） */
  me: string | null
}

/** 宿主的稳定身份：同类同 id 才算同一个宿主，跨仓库/跨编号不算 */
export function reactionTargetKey(t: ReactionTarget): string {
  switch (t.kind) {
    case 'issue':
      return `issue:${t.owner}/${t.repo}#${t.number}`
    case 'issue-comment':
      return `comment:${t.owner}/${t.repo}#${t.commentId}`
    case 'review':
      return `review:${t.owner}/${t.repo}#${t.pull}/r${t.reviewId}`
  }
}

/**
 * 这次展开要不要打网络。
 *
 * `me` 也算进凭据：登录名从 null 变成某个账号时，之前那份是「没有我的 id」的
 * 只读数据，直接复用会让用户点不出取消。改动很小，重拉一次的代价可以接受。
 */
export function shouldFetchReactions(
  loaded: ReactionsLoaded | null,
  target: ReactionTarget,
  me?: string | null,
): boolean {
  if (!loaded) return true
  return loaded.target !== reactionTargetKey(target) || loaded.me !== (me ?? null)
}

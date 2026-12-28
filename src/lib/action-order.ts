/**
 * 仓库详情里那串操作的顺序。
 *
 * 顺序纯本地，不分账号：它是「这个人的手指习惯」，不是账号数据。
 * 新版本加了操作（比如以后加「转移仓库」）时，旧偏好里没有这个 id，
 * 归一化会把它补在末尾 —— 不能因为漏了一个 id 就把整份偏好判成脏数据丢回默认，
 * 那样用户排好的顺序会一夜之间重置。
 */

export const ACTION_ORDER_KEY = 'ghx.repo.actionorder'

/**
 * 被隐藏的操作。
 *
 * 和顺序分开存：顺序是「排成什么样」，隐藏是「看见哪些」。
 * 合成一个对象存会让「恢复默认顺序」顺手把隐藏也清了 —— 那是用户没要求的动作。
 * 同理，隐藏也要单独一个「全部显示」。
 */
export const ACTION_HIDDEN_KEY = 'ghx.repo.actionhidden'

/** 19 个操作，顺序即默认顺序 */
export const DETAIL_ACTIONS = [
  'star',
  'history',
  'edit',
  'archive',
  'visibility',
  'home',
  'readme',
  'insight',
  'discussions',
  'workflows',
  'releases',
  'forks',
  'sync-upstream',
  'repo-url',
  'browser',
  'clone',
  'github-app',
  'zip',
  'delete',
] as const

export type DetailActionId = (typeof DETAIL_ACTIONS)[number]

export const DEFAULT_ACTION_ORDER: DetailActionId[] = [...DETAIL_ACTIONS]

const KNOWN = new Set<string>(DETAIL_ACTIONS)

export function normalizeActionOrder(raw: unknown): DetailActionId[] {
  const out: DetailActionId[] = []
  const seen = new Set<string>()
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item !== 'string' || !KNOWN.has(item) || seen.has(item)) continue
      seen.add(item)
      out.push(item as DetailActionId)
    }
  }
  // 缺的补在末尾：新加的操作至少能看见，用户想挪再挪
  for (const id of DETAIL_ACTIONS) {
    if (!seen.has(id)) out.push(id)
  }
  return out
}

/**
 * 隐藏清单归一化。
 *
 * 认不出 / 重复的直接丢掉：隐藏是不可见状态，一个拼错的 id 让某行凭空消失、
 * 而用户找不到「它在哪儿被藏了」，比多显示一行难受得多。
 */
export function normalizeActionHidden(raw: unknown): DetailActionId[] {
  const out: DetailActionId[] = []
  const seen = new Set<string>()
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item !== 'string' || !KNOWN.has(item) || seen.has(item)) continue
      seen.add(item)
      out.push(item as DetailActionId)
    }
  }
  return out
}

export function parseActionHidden(raw: string | null | undefined): DetailActionId[] {
  if (!raw) return []
  try {
    return normalizeActionHidden(JSON.parse(raw))
  } catch {
    return []
  }
}

export function serializeActionHidden(hidden: DetailActionId[]): string {
  return JSON.stringify(normalizeActionHidden(hidden))
}

/** 隐藏 / 取消隐藏一项。返回新数组；没变化时返回同一引用。 */
export function toggleActionHidden(
  hidden: DetailActionId[],
  id: DetailActionId,
): DetailActionId[] {
  const i = hidden.indexOf(id)
  if (i < 0) return [...hidden, id]
  const next = [...hidden]
  next.splice(i, 1)
  return next
}

export function parseActionOrder(raw: string | null | undefined): DetailActionId[] {
  if (!raw) return [...DEFAULT_ACTION_ORDER]
  try {
    return normalizeActionOrder(JSON.parse(raw))
  } catch {
    return [...DEFAULT_ACTION_ORDER]
  }
}

export function serializeActionOrder(order: DetailActionId[]): string {
  return JSON.stringify(normalizeActionOrder(order))
}

/**
 * 上移 / 下移一格。到头就原样返回（返回同一引用，调用方可以据此判断有没有变）。
 */
export function moveAction(
  order: DetailActionId[],
  id: DetailActionId,
  delta: -1 | 1,
): DetailActionId[] {
  const i = order.indexOf(id)
  if (i < 0) return order
  const j = i + delta
  if (j < 0 || j >= order.length) return order
  const next = [...order]
  const [item] = next.splice(i, 1)
  next.splice(j, 0, item)
  return next
}

/* ---------- 本机读写 ---------- */

export function readActionOrder(): DetailActionId[] {
  try {
    return parseActionOrder(globalThis.localStorage?.getItem(ACTION_ORDER_KEY))
  } catch {
    return [...DEFAULT_ACTION_ORDER]
  }
}

export function writeActionOrder(order: DetailActionId[]): void {
  try {
    globalThis.localStorage?.setItem(ACTION_ORDER_KEY, serializeActionOrder(order))
  } catch {
    /* 写不进去也不影响本次会话 */
  }
}

export function readActionHidden(): DetailActionId[] {
  try {
    return parseActionHidden(globalThis.localStorage?.getItem(ACTION_HIDDEN_KEY))
  } catch {
    return []
  }
}

export function writeActionHidden(hidden: DetailActionId[]): void {
  try {
    globalThis.localStorage?.setItem(ACTION_HIDDEN_KEY, serializeActionHidden(hidden))
  } catch {
    /* 写不进去也不影响本次会话 */
  }
}

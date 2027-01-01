/**
 * 多账号合并收件箱的纯逻辑。
 *
 * Tentako 的「one inbox for all accounts」：每个账号各拉自己的通知，
 * 合并后按时间倒序；每条带上 accountId，操作（已读 / 完成 / 订阅）必须
 * 发往对应账号的客户端，绝不能拿当前账号的 client 去改别的账号的通知。
 * 单个账号失败只记在自己那一行，不把整个收件箱搞空。
 */
import type { NotificationThread } from './notifications'

export interface AccountInboxResult {
  accountId: string
  label: string
  items?: NotificationThread[]
  error?: string
}

export interface CombinedThread {
  accountId: string
  label: string
  thread: NotificationThread
}

/** 合并各账号结果，按 updated_at 倒序；失败账号收集到 errors */
export function mergeInboxes(results: AccountInboxResult[]): {
  items: CombinedThread[]
  errors: Array<{ accountId: string; label: string; error: string }>
} {
  const items: CombinedThread[] = []
  const errors: Array<{ accountId: string; label: string; error: string }> = []
  for (const r of results) {
    if (r.error || !r.items) {
      errors.push({ accountId: r.accountId, label: r.label, error: r.error ?? '没有结果' })
      continue
    }
    for (const thread of r.items) {
      items.push({ accountId: r.accountId, label: r.label, thread })
    }
  }
  items.sort((a, b) => Date.parse(b.thread.updated_at) - Date.parse(a.thread.updated_at))
  return { items, errors }
}

/** 合并后的未读数 */
export function combinedUnread(items: CombinedThread[]): number {
  return items.filter((x) => x.thread.unread).length
}

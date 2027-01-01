/**
 * Home feed：把 GitHub Events 压成「我关注的人 / 仓库最近发生了什么」。
 *
 * 纯逻辑：过滤、排序、文案；取数由调用方用 /users/{login}/events 与
 * /repos/{o}/{r}/events 完成。GitHub 只保留最近 300 条 / 90 天事件。
 */
export interface FeedEvent {
  id: string
  type: string
  created_at: string
  repo: { name: string }
  actor?: { login: string; avatar_url?: string }
  payload?: Record<string, unknown>
}

export type FeedKind = 'push' | 'pr' | 'issue' | 'release' | 'star' | 'other'

export interface FeedItem {
  id: string
  kind: FeedKind
  repo: string
  actor: string
  at: string
  text: string
  target?: { owner: string; repo: string; number?: number }
}

export function feedKindOf(type: string): FeedKind {
  if (type === 'PushEvent') return 'push'
  if (type === 'PullRequestEvent') return 'pr'
  if (type === 'IssuesEvent' || type === 'IssueCommentEvent') return 'issue'
  if (type === 'ReleaseEvent') return 'release'
  if (type === 'WatchEvent') return 'star'
  return 'other'
}

export function parseFeedEvents(events: FeedEvent[]): FeedItem[] {
  const out: FeedItem[] = []
  for (const e of events) {
    const kind = feedKindOf(e.type)
    if (kind === 'other') continue
    const [owner, repoName] = (e.repo?.name ?? '').split('/')
    const actor = e.actor?.login ?? ''
    let text = ''
    let number: number | undefined
    const p = e.payload ?? {}
    if (kind === 'push') {
      const size = typeof p.size === 'number' ? p.size : 0
      const ref = typeof p.ref === 'string' ? p.ref.replace(/^refs\/heads\//, '') : ''
      text = `推送 ${size} 个提交到 ${ref || '默认分支'}`
    } else if (kind === 'pr') {
      number = typeof p.number === 'number' ? p.number : undefined
      const action = typeof p.action === 'string' ? p.action : ''
      const pr = (p.pull_request ?? {}) as { title?: string }
      text = `${action ? action + ' ' : ''}PR #${number ?? ''} ${pr.title ?? ''}`
    } else if (kind === 'issue') {
      number = typeof p.number === 'number' ? p.number : undefined
      const action = typeof p.action === 'string' ? p.action : ''
      const issue = (p.issue ?? {}) as { title?: string }
      text = `${action ? action + ' ' : ''}Issue #${number ?? ''} ${issue.title ?? ''}`
    } else if (kind === 'release') {
      const rel = (p.release ?? {}) as { tag_name?: string; name?: string }
      text = `发布 ${rel.tag_name ?? rel.name ?? '新版本'}`
    } else if (kind === 'star') {
      text = 'Star 了这个仓库'
    }
    out.push({
      id: e.id,
      kind,
      repo: e.repo?.name ?? '',
      actor,
      at: e.created_at,
      text: `${actor ? actor + ' ' : ''}${text}`.trim(),
      ...(owner && repoName ? { target: { owner, repo: repoName, ...(number ? { number } : {}) } } : {}),
    })
  }
  return out.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
}

export function filterFeed(items: FeedItem[], kind: FeedKind | 'all'): FeedItem[] {
  return kind === 'all' ? items : items.filter((i) => i.kind === kind)
}

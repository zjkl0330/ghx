import { useCallback, useEffect, useState } from 'react'
import type { GitHubClient } from '../lib/api'
import { parseTrafficDays, securitySummary, type TrafficDay } from '../lib/repo-security'
import { PageState } from './PageHeader'
import { Icon } from './icons'

type Kind = 'security' | 'insights'

/** 仓库安全 / 洞察只读视图：Dependabot、code scanning、secret scanning 与流量 */
export function SecurityInsightsPanel(p: {
  client: GitHubClient | null
  owner: string
  repo: string
  kind: Kind
}) {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [dependabot, setDependabot] = useState<Array<{ state?: string }> | null>(null)
  const [codeScanning, setCodeScanning] = useState<Array<{ state?: string }> | null>(null)
  const [secretScanning, setSecretScanning] = useState<Array<{ state?: string }> | null>(null)
  const [traffic, setTraffic] = useState<TrafficDay[] | null>(null)

  const load = useCallback(async () => {
    if (!p.client) {
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    const c = p.client
    try {
      if (p.kind === 'security') {
        const [d, cs, ss] = await Promise.all([
          c.request<Array<{ state?: string }>>(`/repos/${p.owner}/${p.repo}/dependabot/alerts?state=open&per_page=100`, {}, { fresh: true }).then((r) => r.data).catch(() => null),
          c.request<Array<{ state?: string }>>(`/repos/${p.owner}/${p.repo}/code-scanning/alerts?state=open&per_page=100`, {}, { fresh: true }).then((r) => r.data).catch(() => null),
          c.request<Array<{ state?: string }>>(`/repos/${p.owner}/${p.repo}/secret-scanning/alerts?state=open&per_page=100`, {}, { fresh: true }).then((r) => r.data).catch(() => null),
        ])
        setDependabot(d)
        setCodeScanning(cs)
        setSecretScanning(ss)
        if (d === null && cs === null && ss === null) setError('当前令牌或账号没有查看安全告警的权限（需要仓库管理员与 security_events）')
      } else {
        const r = await c.request<unknown>(`/repos/${p.owner}/${p.repo}/traffic/views?per=day`, {}, { fresh: true })
        setTraffic(parseTrafficDays(r.data))
      }
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setLoading(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.client, p.owner, p.repo, p.kind])

  useEffect(() => {
    void load()
  }, [load])

  if (p.kind === 'security') {
    const summary = securitySummary({
      dependabot: dependabot ?? undefined,
      codeScanning: codeScanning ?? undefined,
      secretScanning: secretScanning ?? undefined,
    })
    return (
      <div className="panel" style={{ margin: '8px 16px 12px' }}>
        <PageState loading={loading} error={error} onRetry={() => void load()} />
        {!loading && !error && (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Icon name="warn" size={15} />
              <b style={{ fontSize: 13 }}>安全告警 · 共 {summary.total} 条</b>
            </div>
            {summary.bySource.length === 0 && <div className="hint">当前没有可见的开放告警。</div>}
            {summary.bySource.map((s) => (
              <div key={s.source} className="hint" style={{ marginTop: 6 }}>
                {s.source}：{s.states.map((x) => `${x.state} ${x.count}`).join(' · ')}
              </div>
            ))}
            <div className="hint" style={{ marginTop: 8 }}>
              告警只读展示；处理（关闭 / 忽略 / 修复）仍在 GitHub 网页完成。
            </div>
          </>
        )}
      </div>
    )
  }

  return (
    <div className="panel" style={{ margin: '8px 16px 12px' }}>
      <PageState loading={loading} error={error} onRetry={() => void load()} />
      {!loading && !error && (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Icon name="trendOn" size={15} />
            <b style={{ fontSize: 13 }}>最近 14 天访问</b>
          </div>
          {(traffic ?? []).length === 0 && <div className="hint">没有可见的流量数据（需要仓库管理员权限）。</div>}
          {(traffic ?? []).map((d) => (
            <div key={d.timestamp} className="hint" style={{ marginTop: 4 }}>
              {d.timestamp.slice(0, 10)} · 访问 {d.count} · 独立访客 {d.uniques}
            </div>
          ))}
          {traffic && traffic.length > 0 && (
            <div className="hint" style={{ marginTop: 8 }}>
              合计：访问 {traffic.reduce((n, d) => n + d.count, 0)} · 独立访客{' '}
              {traffic.reduce((n, d) => n + d.uniques, 0)}
            </div>
          )}
        </>
      )}
    </div>
  )
}

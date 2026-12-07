import { useEffect, useState } from 'react'
import { daysUntil, riskyScopes } from '../lib/tokens'
import type { TokenRecord } from '../lib/types'
import { Icon } from './icons'

function statusPill(rec: TokenRecord) {
  const d = daysUntil(rec.expiresAt)
  if (rec.lastStatus === 'invalid') return { cls: 'bad', text: '失效' }
  if (rec.lastStatus === 'expired' || (d !== null && d < 0)) return { cls: 'bad', text: '已过期' }
  if (d !== null && d <= 7) return { cls: 'warn', text: `${d} 天过期` }
  if (rec.lastStatus === 'unknown') return { cls: 'warn', text: '未校验' }
  return { cls: 'ok', text: '有效' }
}

interface Props {
  records: TokenRecord[]
  activeId: string | null
  checking: string | null
  onActivate: (id: string) => void
  onAdd: () => void
  /** 去 GitHub 网页建令牌（经典 PAT 预填权限） */
  onOpenCreateToken: (kind: 'classic' | 'fine') => void
  onRemove: (id: string) => void
  onCheck: (id: string) => void
  /** 打开主/副密钥面板 */
  onOpenSecret: (id: string) => void
  /** 优先级上移一位：默认令牌取顺序里第一个可用的 */
  onMoveUp: (id: string) => void
  quota: Record<string, { remaining: number; limit: number }>
  onBack: () => void
}

export function TokenVault(p: Props) {
  /** 删除是不可逆的，先点一次进确认态，3 秒内再点才真删 */
  const [confirmId, setConfirmId] = useState<string | null>(null)

  useEffect(() => {
    if (!confirmId) return
    const t = window.setTimeout(() => setConfirmId(null), 3000)
    return () => window.clearTimeout(t)
  }, [confirmId])

  return (
    <>
      <div className="topbar">
        <button className="icon-btn" onClick={p.onBack} aria-label="返回">
          <Icon name="back" size={18} />
        </button>
        <div>
          <div style={{ fontSize: 20, fontWeight: 700, letterSpacing: '-0.3px' }}>令牌保险库</div>
          <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 3 }}>
            {p.records.length} 个凭据 · AES-256-GCM 本地加密
          </div>
        </div>
        <div className="spacer" />
        <button className="icon-btn" onClick={p.onAdd} aria-label="添加令牌" style={{ color: 'var(--blue)' }}>
          <Icon name="plus" size={19} />
        </button>
      </div>

      <div className="page">
        {p.records.length === 0 && (
          <div className="empty">
            <b>还没有令牌</b>
            GitHub 不提供创建令牌的接口，得先在网页生成，再回来点右上角 + 粘贴。
            <button
              className="btn ghost"
              style={{ marginTop: 12 }}
              onClick={() => p.onOpenCreateToken('classic')}
            >
              <Icon name="external" size={13} />
              去 GitHub 创建令牌
            </button>
          </div>
        )}

        {p.records.map((rec, i) => {
          const pill = statusPill(rec)
          const hot = riskyScopes(rec.scopes)
          const q = p.quota[rec.id]
          const pct = q ? Math.max(4, Math.round((q.remaining / Math.max(q.limit, 1)) * 100)) : 0

          return (
            <div key={rec.id} className={`tk${p.activeId === rec.id ? ' off' : ''}`}>
              <div className="tk-top">
                <div className="tk-ic">
                  <Icon name="key" size={14} />
                </div>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="tk-name">{rec.name}</div>
                  <div className="tk-fp mono">{rec.preview}</div>
                </div>
                {i === 0 ? (
                  <span className="tk-rank on">默认</span>
                ) : (
                  <span className="tk-rank">#{i + 1}</span>
                )}
                <div className={`pill ${pill.cls}`}>{pill.text}</div>
              </div>

              {rec.scopes.length > 0 && (
                <div className="scopes">
                  {rec.scopes.map((s) => (
                    <span key={s} className={`sc${hot.includes(s) ? ' hot' : ''}`}>
                      {s}
                    </span>
                  ))}
                </div>
              )}

              {q && (
                <>
                  <div className="meter">
                    <i style={{ width: `${pct}%` }} />
                  </div>
                  <div className="tk-foot">
                    <span>
                      配额 {q.remaining} / {q.limit}
                    </span>
                    <span>{rec.expiresAt ? `${rec.expiresAt.slice(0, 10)} 到期` : '无固定期限'}</span>
                  </div>
                </>
              )}

              {!q && (
                <div className="tk-foot">
                  <span>{rec.login ? `@${rec.login}` : '未校验归属'}</span>
                  <span>{rec.expiresAt ? `${rec.expiresAt.slice(0, 10)} 到期` : '无固定期限'}</span>
                </div>
              )}

              <button className="tk-keys" onClick={() => p.onOpenSecret(rec.id)}>
                <Icon name="key" size={13} />
                <span>主 / 副密钥</span>
                <em className={rec.hasSecondary ? '' : 'dim'}>
                  {rec.hasSecondary ? '两把' : '只有主密钥'}
                </em>
                <Icon name="chevron" size={12} className="linkrow-arrow" />
              </button>

              <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                <button
                  className={`btn ${p.activeId === rec.id ? 'blue' : 'ghost'}`}
                  style={{ flex: 1, height: 32, fontSize: 11.5 }}
                  onClick={() => p.onActivate(rec.id)}
                >
                  {p.activeId === rec.id ? (
                    <>
                      <span className="only-phone">当前使用中</span>
                      <span className="only-watch">使用中</span>
                    </>
                  ) : (
                    <>
                      <span className="only-phone">切换到此令牌</span>
                      <span className="only-watch">切换</span>
                    </>
                  )}
                </button>
                <button
                  className="btn ghost"
                  style={{ height: 32, fontSize: 11.5 }}
                  disabled={p.checking === rec.id}
                  onClick={() => p.onCheck(rec.id)}
                >
                  {p.checking === rec.id ? '校验中' : '校验'}
                </button>
                <button
                  className="btn ghost tk-up"
                  style={{ height: 32, width: 32, padding: 0 }}
                  disabled={i === 0}
                  onClick={() => p.onMoveUp(rec.id)}
                  aria-label="提高优先级"
                  title="提高优先级"
                >
                  <Icon name="up" size={13} />
                </button>
                <button
                  className={`btn danger${confirmId === rec.id ? ' block' : ''}`}
                  style={{ height: 32, padding: '0 10px' }}
                  onClick={() => {
                    if (confirmId === rec.id) {
                      setConfirmId(null)
                      p.onRemove(rec.id)
                      return
                    }
                    setConfirmId(rec.id)
                  }}
                  aria-label={confirmId === rec.id ? '确认删除令牌' : '删除'}
                >
                  {confirmId === rec.id ? '确认删除' : <Icon name="trash" size={14} />}
                </button>
              </div>
            </div>
          )
        })}

        <div style={{ height: 20 }} />
      </div>
    </>
  )
}

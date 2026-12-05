import { useCallback, useEffect, useState } from 'react'
import type { ApiClient } from '../lib/api'
import {
  createMilestone,
  deleteMilestone,
  dueInfo,
  isoToDay,
  listMilestones,
  milestoneError,
  milestoneProgress,
  updateMilestone,
  type Milestone,
} from '../lib/milestones'
import { Icon } from './icons'

interface Draft {
  /** 正在改的编号；null 表示新建 */
  number: number | null
  title: string
  description: string
  due: string
}

/**
 * 里程碑管理。
 *
 * 与标签同一套交互（列表 + 行内编辑 + 二次确认删除），差别只有两处：
 * 1. 截止日期用原生 `<input type="date">`；空串表示不设，清空要发 `due_on: null`。
 * 2. 「关闭」不等于「删除」——关掉只是不再收新活，issue 还挂在上面。
 *    这两个动作并排放，文案必须让人一眼分得清。
 */
export function MilestoneSheet(p: {
  client: ApiClient | null
  owner: string
  repo: string
  onClose: () => void
  onToast: (s: string) => void
  /** 增删改之后通知外面：Issue 页的里程碑选择器要跟着刷新 */
  onChanged?: () => void
}) {
  const [list, setList] = useState<Milestone[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState<number | null>(null)

  const load = useCallback(async () => {
    if (!p.client) return
    setError(null)
    try {
      setList(await listMilestones(p.client, p.owner, p.repo, true))
    } catch (err) {
      setError((err as Error).message)
    }
  }, [p.client, p.owner, p.repo])

  useEffect(() => {
    void load()
  }, [load])

  function fail(err: unknown) {
    const e = err as { status?: number; body?: unknown; message?: string }
    p.onToast(e.status ? milestoneError(e.status, e.body) : (e.message ?? '操作失败'))
  }

  async function save() {
    if (!p.client || !draft || busy) return
    const title = draft.title.trim()
    if (!title) {
      p.onToast('标题不能为空')
      return
    }
    setBusy(true)
    try {
      if (draft.number !== null) {
        await updateMilestone(p.client, p.owner, p.repo, draft.number, {
          title,
          description: draft.description.trim(),
          due: draft.due,
        })
        p.onToast('里程碑已更新')
      } else {
        await createMilestone(p.client, p.owner, p.repo, {
          title,
          description: draft.description.trim(),
          due: draft.due,
        })
        p.onToast(`已创建「${title}」`)
      }
      setDraft(null)
      await load()
      p.onChanged?.()
    } catch (err) {
      fail(err)
    } finally {
      setBusy(false)
    }
  }

  async function toggleState(m: Milestone) {
    if (!p.client || busy) return
    setBusy(true)
    try {
      await updateMilestone(p.client, p.owner, p.repo, m.number, {
        state: m.state === 'open' ? 'closed' : 'open',
      })
      p.onToast(m.state === 'open' ? `已关闭「${m.title}」` : `已重开「${m.title}」`)
      await load()
      p.onChanged?.()
    } catch (err) {
      fail(err)
    } finally {
      setBusy(false)
    }
  }

  async function remove(m: Milestone) {
    if (!p.client || busy) return
    setBusy(true)
    try {
      await deleteMilestone(p.client, p.owner, p.repo, m.number)
      p.onToast(`已删除「${m.title}」`)
      setConfirming(null)
      await load()
      p.onChanged?.()
    } catch (err) {
      fail(err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mask" onClick={p.onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="grab" />
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 10 }}>
          <h3>里程碑</h3>
          <div className="spacer" />
          <button className="icon-btn" onClick={p.onClose} aria-label="关闭">
            <Icon name="close" size={16} />
          </button>
        </div>

        {draft ? (
          <div className="lbdraft">
            <div className="field">
              <label>标题</label>
              <input
                className="input"
                value={draft.title}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                placeholder="例如 v1.7"
                autoFocus
              />
            </div>

            <div className="field" style={{ marginTop: 10 }}>
              <label>描述（可选）</label>
              <input
                className="input"
                value={draft.description}
                onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                placeholder="这一版要解决什么"
              />
            </div>

            <div className="field" style={{ marginTop: 10 }}>
              <label>截止日期（可选）</label>
              <div className="duerow">
                <input
                  className="input"
                  type="date"
                  value={draft.due}
                  onChange={(e) => setDraft({ ...draft, due: e.target.value })}
                />
                {draft.due && (
                  <button className="btn ghost" disabled={busy} onClick={() => setDraft({ ...draft, due: '' })}>
                    清除
                  </button>
                )}
              </div>
            </div>

            <div className="btnrow" style={{ marginTop: 12 }}>
              <button className="btn primary" disabled={busy} onClick={() => void save()}>
                {busy ? '保存中…' : draft.number !== null ? '保存修改' : '创建里程碑'}
              </button>
              <button className="btn ghost" disabled={busy} onClick={() => setDraft(null)}>
                取消
              </button>
            </div>
          </div>
        ) : (
          <button
            className="btn ghost block"
            onClick={() => setDraft({ number: null, title: '', description: '', due: '' })}
          >
            <Icon name="plus" size={14} />
            新建里程碑
          </button>
        )}

        {error && <div className="warnbox slim">{error}</div>}
        {list === null && !error && <div className="muted" style={{ padding: '10px 2px' }}>正在读取…</div>}
        {list?.length === 0 && <div className="muted" style={{ padding: '10px 2px' }}>这个仓库还没有里程碑</div>}

        <div className="lblist">
          {list?.map((m) => {
            const total = (m.open_issues || 0) + (m.closed_issues || 0)
            const due = dueInfo(m)
            return (
              <div className={`lbrow${m.state === 'closed' ? ' off' : ''}`} key={m.number}>
                <div className="lbinfo">
                  <div className="lbname">
                    {m.title}
                    <span className={`pill${m.state === 'closed' ? ' pill-closed' : ' pill-open'} ms-pill`}>
                      {m.state === 'closed' ? '已关闭' : '开启中'}
                    </span>
                  </div>
                  <div className="lbdesc">
                    {m.closed_issues}/{total} · {milestoneProgress(m)}%
                    {due.text ? ` · ${due.text}` : ''}
                  </div>
                </div>

                {confirming === m.number ? (
                  <div className="lbconfirm">
                    <button className="btn danger" disabled={busy} onClick={() => void remove(m)}>
                      删除
                    </button>
                    <button className="btn ghost" disabled={busy} onClick={() => setConfirming(null)}>
                      取消
                    </button>
                  </div>
                ) : (
                  <div className="lbconfirm">
                    <button
                      className="icon-btn"
                      aria-label={`编辑 ${m.title}`}
                      onClick={() =>
                        setDraft({
                          number: m.number,
                          title: m.title,
                          description: m.description ?? '',
                          due: isoToDay(m.due_on),
                        })
                      }
                    >
                      <Icon name="edit" size={15} />
                    </button>
                    <button
                      className="icon-btn"
                      aria-label={m.state === 'open' ? `关闭 ${m.title}` : `重开 ${m.title}`}
                      disabled={busy}
                      onClick={() => void toggleState(m)}
                    >
                      <Icon name={m.state === 'open' ? 'archive' : 'refresh'} size={15} />
                    </button>
                    <button
                      className="icon-btn"
                      aria-label={`删除 ${m.title}`}
                      onClick={() => setConfirming(m.number)}
                    >
                      <Icon name="trash" size={15} />
                    </button>
                  </div>
                )}
              </div>
            )
          })}
        </div>

        {confirming !== null && (
          <div className="hint" style={{ marginTop: 8 }}>
            删除会把 issue 上的这个里程碑一并摘掉，且不能撤销。只想收工不想删，用左边的归档按钮关闭它。
          </div>
        )}

        <div className="hint" style={{ marginTop: 10 }}>
          进度按 issue 数算，PR 也计入（GitHub 把 PR 当 issue 计）。改里程碑需要推送权限。
        </div>
      </div>
    </div>
  )
}

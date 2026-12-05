import { useCallback, useEffect, useState } from 'react'
import type { ApiClient } from '../lib/api'
import {
  createLabel,
  deleteLabel,
  labelError,
  listLabels,
  normalizeColor,
  updateLabel,
  type IssueLabel,
} from '../lib/issues'
import { Icon } from './icons'

/** 预设色板。GitHub 默认八色，够用且不用记住十六进制 */
const SWATCHES = ['d73a4a', 'e99695', 'fbca04', '0e8a16', '1d76db', '0075ca', 'cfd3d7', 'd876e3']

interface Draft {
  /** 正在改的名字；null 表示新建。改名后这个键就失效了 */
  original: string | null
  name: string
  color: string
  description: string
}

/**
 * 标签管理。
 *
 * 为什么放在弹层而不是设置页：改标签的动机九成来自「这条 issue 该打个什么标」，
 * 从标签选择器旁边点进来最顺；设置页里再加一份属于重复入口。
 *
 * 三件事在界面上必须说清楚，否则用户会踩：
 * 1. 改名会同步到所有 issue；
 * 2. 删除会把标签从所有 issue 上摘掉，不可撤销；
 * 3. 改标签要 write 权限，只读令牌会 403。
 */
export function LabelSheet(p: {
  client: ApiClient | null
  owner: string
  repo: string
  onClose: () => void
  onToast: (s: string) => void
  /** 增删改之后通知外面：Issue 页的标签选择器要跟着刷新 */
  onChanged?: () => void
}) {
  const [labels, setLabels] = useState<IssueLabel[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [busy, setBusy] = useState(false)
  /** 正在等确认删除的标签名 */
  const [confirming, setConfirming] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!p.client) return
    setError(null)
    try {
      setLabels(await listLabels(p.client, p.owner, p.repo, true))
    } catch (err) {
      setError((err as Error).message)
    }
  }, [p.client, p.owner, p.repo])

  useEffect(() => {
    void load()
  }, [load])

  function fail(err: unknown) {
    const e = err as { status?: number; body?: unknown; message?: string }
    p.onToast(e.status ? labelError(e.status, e.body) : (e.message ?? '操作失败'))
  }

  async function save() {
    if (!p.client || !draft || busy) return
    const name = draft.name.trim()
    if (!name) {
      p.onToast('标签名不能为空')
      return
    }
    const color = normalizeColor(draft.color)
    if (!color) {
      p.onToast('颜色要 6 位十六进制，例如 d73a4a')
      return
    }

    setBusy(true)
    try {
      const desc = draft.description.trim()
      if (draft.original) {
        await updateLabel(p.client, p.owner, p.repo, draft.original, {
          name,
          color,
          description: desc,
        })
        p.onToast(name === draft.original ? '标签已更新' : `已改名为「${name}」`)
      } else {
        await createLabel(p.client, p.owner, p.repo, { name, color, description: desc })
        p.onToast(`已创建「${name}」`)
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

  async function remove(name: string) {
    if (!p.client || busy) return
    setBusy(true)
    try {
      await deleteLabel(p.client, p.owner, p.repo, name)
      p.onToast(`已删除「${name}」`)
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
          <h3>标签</h3>
          <div className="spacer" />
          <button className="icon-btn" onClick={p.onClose} aria-label="关闭">
            <Icon name="close" size={16} />
          </button>
        </div>

        {draft ? (
          <div className="lbdraft">
            <div className="field">
              <label>名称</label>
              <input
                className="input"
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                placeholder="例如 bug"
                autoFocus
              />
            </div>

            <div className="field" style={{ marginTop: 10 }}>
              <label>颜色</label>
              <div className="swatches">
                {SWATCHES.map((c) => (
                  <button
                    key={c}
                    type="button"
                    className={`swatch${draft.color.replace('#', '').toLowerCase() === c ? ' on' : ''}`}
                    style={{ background: `#${c}` }}
                    aria-label={`颜色 #${c}`}
                    onClick={() => setDraft({ ...draft, color: c })}
                  />
                ))}
                <input
                  className="input mono swatch-hex"
                  value={draft.color}
                  onChange={(e) => setDraft({ ...draft, color: e.target.value })}
                  placeholder="#d73a4a"
                  aria-label="十六进制颜色"
                />
              </div>
            </div>

            <div className="field" style={{ marginTop: 10 }}>
              <label>描述（可选）</label>
              <input
                className="input"
                value={draft.description}
                onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                placeholder="这个标签什么时候用"
              />
            </div>

            {draft.original && (
              <div className="hint" style={{ marginTop: 8 }}>
                改名会同步到所有带这个标签的 issue，旧名字改完就不存在了。
              </div>
            )}

            <div className="btnrow" style={{ marginTop: 12 }}>
              <button className="btn primary" disabled={busy} onClick={() => void save()}>
                {busy ? '保存中…' : draft.original ? '保存修改' : '创建标签'}
              </button>
              <button className="btn ghost" disabled={busy} onClick={() => setDraft(null)}>
                取消
              </button>
            </div>
          </div>
        ) : (
          <button
            className="btn ghost block"
            onClick={() => setDraft({ original: null, name: '', color: 'd73a4a', description: '' })}
          >
            <Icon name="plus" size={14} />
            新建标签
          </button>
        )}

        {error && <div className="warnbox slim">{error}</div>}
        {labels === null && !error && <div className="muted" style={{ padding: '10px 2px' }}>正在读取…</div>}
        {labels?.length === 0 && <div className="muted" style={{ padding: '10px 2px' }}>这个仓库还没有标签</div>}

        <div className="lblist">
          {labels?.map((l) => (
            <div className="lbrow" key={l.name}>
              <span className="lbdot" style={{ background: `#${l.color}` }} />
              <div className="lbinfo">
                <div className="lbname">{l.name}</div>
                {l.description ? <div className="lbdesc">{l.description}</div> : null}
              </div>
              {confirming === l.name ? (
                <div className="lbconfirm">
                  <button
                    className="btn danger"
                    disabled={busy}
                    onClick={() => void remove(l.name)}
                  >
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
                    aria-label={`编辑 ${l.name}`}
                    onClick={() =>
                      setDraft({
                        original: l.name,
                        name: l.name,
                        color: l.color,
                        description: l.description ?? '',
                      })
                    }
                  >
                    <Icon name="edit" size={15} />
                  </button>
                  <button
                    className="icon-btn"
                    aria-label={`删除 ${l.name}`}
                    onClick={() => setConfirming(l.name)}
                  >
                    <Icon name="trash" size={15} />
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>

        {confirming && (
          <div className="hint" style={{ marginTop: 8 }}>
            删除会把「{confirming}」从所有 issue 上摘掉，且不能撤销。
          </div>
        )}

        <div className="hint" style={{ marginTop: 10 }}>
          改标签需要推送权限；只读令牌会收到 403。
        </div>
      </div>
    </div>
  )
}

import { useMemo, useState } from 'react'
import { fileStatusMeta, slicePatchNumbered, type PullFile } from '../lib/pulls'
import { commentAnchor, groupComments, type ReviewComment } from '../lib/review-comments'
import { parseMarkdown } from '../lib/markdown'
import { relTime } from '../lib/format'
import { MarkdownView } from './MarkdownView'
import { Icon } from './icons'

/** 行内评论能力。不传就是只读 diff（提交详情页就是这种） */
export interface ReviewDiff {
  comments: ReviewComment[]
  me?: string | null
  /** 没有写权限时只读：行不可点，不弹输入框 */
  canComment: boolean
  busy: boolean
  /** 返回 true 表示发表成功，调用方负责清空输入 */
  onSend: (input: { path: string; line: number; side: 'LEFT' | 'RIGHT'; body: string }) => Promise<boolean>
  onReply: (commentId: number, body: string) => Promise<boolean>
}

/**
 * diff 视图。
 *
 * 默认收起：一个 PR 动辄几十个文件，全展开在手机上没法看。
 * 单文件内也截断到 400 行，超出提示「还有 N 行」。
 *
 * 带 review 时每行可点：点一下在行下展开输入框，已有的评论线程也贴在对应行下。
 */
export function DiffView(p: {
  files: PullFile[]
  defaultOpen?: number
  review?: ReviewDiff
  /** 受控的「已看」集合：不传就没有勾选框与筛选 */
  viewed?: Set<string>
  /** 点勾选框回调。不传时只显示状态、不可改 */
  onToggleViewed?: (filename: string) => void
}) {
  const [open, setOpen] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {}
    p.files.slice(0, p.defaultOpen ?? 0).forEach((f) => {
      init[f.filename] = true
    })
    return init
  })
  /** 只看未看：手机上文件多时用来收敛待读范围 */
  const [onlyUnseen, setOnlyUnseen] = useState(false)

  const viewed = p.viewed
  const seenCount = viewed ? p.files.filter((f) => viewed.has(f.filename)).length : 0
  const shown = viewed && onlyUnseen ? p.files.filter((f) => !viewed.has(f.filename)) : p.files

  return (
    <div className="diff">
      {viewed && (
        <div className="diff-tools">
          <button
            className={`chip${onlyUnseen ? ' on' : ''}`}
            onClick={() => setOnlyUnseen((v) => !v)}
            aria-pressed={onlyUnseen}
          >
            只看未看
          </button>
          <span className="diff-progress" style={{ marginLeft: 'auto' }}>
            已看 {seenCount}/{p.files.length}
          </span>
        </div>
      )}
      {viewed && shown.length === 0 && p.files.length > 0 && (
        <div className="diff-more">全部文件都看过了，取消「只看未看」可以再看</div>
      )}
      {shown.map((f) => {
        const meta = fileStatusMeta(f.status)
        const isOpen = !!open[f.filename]
        const isSeen = !!viewed?.has(f.filename)
        return (
          <div className="diff-file" key={f.filename}>
            <div className="diff-head">
              {viewed && (
                <button
                  className={`diff-viewed${isSeen ? ' on' : ''}`}
                  disabled={!p.onToggleViewed}
                  aria-pressed={isSeen}
                  aria-label={`${isSeen ? '取消已看' : '标记已看'} ${f.filename}`}
                  title={isSeen ? '已看：点一下取消' : '标记为已看'}
                  onClick={() => p.onToggleViewed?.(f.filename)}
                >
                  {isSeen && <Icon name="check" size={12} />}
                </button>
              )}
              <div
                className="diff-head-main"
                role="button"
                tabIndex={0}
                aria-expanded={isOpen}
                onClick={() => setOpen((s) => ({ ...s, [f.filename]: !s[f.filename] }))}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' && e.key !== ' ') return
                  e.preventDefault()
                  setOpen((s) => ({ ...s, [f.filename]: !s[f.filename] }))
                }}
              >
                <span className={`diff-mark s-${f.status}`}>{meta.mark}</span>
                <span className="diff-name ellipsis">
                  {f.filename}
                  {f.previous_filename && <i className="diff-from"> ← {f.previous_filename}</i>}
                </span>
                <span className="diff-stat">
                  <b className="add">+{f.additions}</b>
                  <b className="del">−{f.deletions}</b>
                </span>
                <Icon name={isOpen ? 'chevron' : 'arrowRight'} size={13} />
              </div>
            </div>

            {isOpen && <FilePatch file={f} review={p.review} />}
          </div>
        )
      })}
    </div>
  )
}

function FilePatch({ file, review }: { file: PullFile; review?: ReviewDiff }) {
  const [pick, setPick] = useState<{
    line: number
    side: 'LEFT' | 'RIGHT'
  } | null>(null)
  const [draft, setDraft] = useState('')
  const [replyTo, setReplyTo] = useState<number | null>(null)
  const [replyDraft, setReplyDraft] = useState('')

  const groups = useMemo(() => {
    if (!review) return []
    return groupComments(review.comments.filter((c) => c.path === file.filename))
  }, [review, file.filename])

  if (!file.patch) {
    return (
      <div className="diff-empty">
        {file.status === 'removed'
          ? '这个文件被删除了，没有可显示的内容'
          : '看不到 diff：可能是二进制文件、图片，或者改动太大被 GitHub 省掉了'}
      </div>
    )
  }

  const { lines, hidden } = slicePatchNumbered(file.patch)

  const here = (side: 'LEFT' | 'RIGHT', line: number) =>
    groups.filter((g) => {
      const a = commentAnchor(g.root)
      return a.side === side && a.line === line
    })

  /** 定位不到的评论（行被截断、或评论挂在别的 hunk）单独计数，别默默吞掉 */
  const visible = new Set<string>()
  for (const l of lines) {
    const s = l.kind === 'del' ? 'LEFT' : 'RIGHT'
    const n = s === 'LEFT' ? l.oldLine : l.newLine
    if (n) visible.add(`${s}:${n}`)
  }
  const orphans = groups.filter((g) => {
    const a = commentAnchor(g.root)
    return a.line === null || !visible.has(`${a.side}:${a.line}`)
  }).length

  async function send() {
    if (!review || !pick || !draft.trim() || review.busy) return
    const ok = await review.onSend({
      path: file.filename,
      line: pick.line,
      side: pick.side,
      body: draft.trim(),
    })
    if (ok) {
      setPick(null)
      setDraft('')
    }
  }

  async function sendReply(rootId: number) {
    if (!review || !replyDraft.trim() || review.busy) return
    const ok = await review.onReply(rootId, replyDraft.trim())
    if (ok) {
      setReplyTo(null)
      setReplyDraft('')
    }
  }

  return (
    <div className="diff-body">
      {lines.map((l, i) => {
        const side: 'LEFT' | 'RIGHT' = l.kind === 'del' ? 'LEFT' : 'RIGHT'
        const line = side === 'LEFT' ? l.oldLine : l.newLine
        const canPick = !!review?.canComment && !!line
        const threads = line ? here(side, line) : []
        const picking = !!pick && !!line && pick.line === line && pick.side === side
        return (
          <div key={i}>
            <div
              className={`diff-line ${l.kind}${canPick ? ' cmt-able' : ''}${picking ? ' cmt-on' : ''}`}
              onClick={
                canPick
                  ? () => {
                      setPick({ line: line!, side })
                      setDraft('')
                      setReplyTo(null)
                    }
                  : undefined
              }
            >
              <span className="diff-sign">{l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}</span>
              <span className="diff-text">{l.text || '\u00a0'}</span>
              {canPick && <span className="diff-plus">+</span>}
            </div>

            {threads.map((g) => (
              <div className="cmt-thread" key={g.root.id}>
                {[g.root, ...g.replies].map((c, idx) => (
                  <div className={`cmt${idx > 0 ? ' reply' : ''}`} key={c.id}>
                    <div className="cmt-head">
                      <b>{c.user?.login ?? '未知'}</b>
                      <span>{relTime(c.created_at)}</span>
                    </div>
                    <div className="cmt-body">
                      {c.body.trim() ? (
                        <MarkdownView blocks={parseMarkdown(c.body, { maxBlocks: 60 })} />
                      ) : (
                        <span className="muted">（空评论）</span>
                      )}
                    </div>
                  </div>
                ))}

                {review?.canComment &&
                  (replyTo === g.root.id ? (
                    <div className="cmt-ed" onClick={(e) => e.stopPropagation()}>
                      <textarea
                        className="textarea"
                        rows={2}
                        value={replyDraft}
                        onChange={(e) => setReplyDraft(e.target.value)}
                        placeholder={`回复 @${g.root.user?.login ?? ''}…`}
                        autoFocus
                      />
                      <div className="btnrow" style={{ marginTop: 6 }}>
                        <button
                          className="btn primary"
                          disabled={review.busy || !replyDraft.trim()}
                          onClick={() => void sendReply(g.root.id)}
                        >
                          回复
                        </button>
                        <button className="btn ghost" onClick={() => setReplyTo(null)}>
                          取消
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button className="linkbtn cmt-reply" onClick={() => setReplyTo(g.root.id)}>
                      回复
                    </button>
                  ))}
              </div>
            ))}

            {picking && (
              <div className="cmt-ed" onClick={(e) => e.stopPropagation()}>
                <textarea
                  className="textarea"
                  rows={3}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder={`评论第 ${line} 行…（支持 Markdown）`}
                  autoFocus
                />
                <div className="btnrow" style={{ marginTop: 6 }}>
                  <button
                    className="btn primary"
                    disabled={review!.busy || !draft.trim()}
                    onClick={() => void send()}
                  >
                    评论
                  </button>
                  <button className="btn ghost" onClick={() => setPick(null)}>
                    取消
                  </button>
                </div>
              </div>
            )}
          </div>
        )
      })}

      {hidden > 0 && <div className="diff-more">还有 {hidden} 行没显示，改动太大，建议在电脑上看</div>}
      {orphans > 0 && (
        <div className="diff-more">
          有 {orphans} 条评论定位不到当前 diff（行已改动或被截断），可在网页端查看
        </div>
      )}
    </div>
  )
}

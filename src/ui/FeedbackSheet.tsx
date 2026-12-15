import { useState } from 'react'
import { Capacitor } from '@capacitor/core'
import { APP_VERSION } from '../lib/update'
import {
  cleanFeedback,
  FEEDBACK_MAX,
  FEEDBACK_SLOGAN,
  feedbackProblem,
  submitFeedback,
} from '../lib/feedback'
import { Icon } from './icons'

/**
 * 反馈与建议。
 *
 * 项目已停止维护，所以这里不承诺工单与回复，只保证「能到」。
 * 提交走 `workers/feedback` 里的 Cloudflare Worker（KV 存储），
 * 接口格式见该目录的 README。
 */
export function FeedbackSheet(p: { onClose: () => void; onToast: (s: string) => void }) {
  const [message, setMessage] = useState('')
  const [contact, setContact] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  const count = cleanFeedback(message).length

  async function send() {
    if (busy) return
    setBusy(true)
    setError(null)
    const r = await submitFeedback({
      message,
      contact,
      version: APP_VERSION,
      platform: Capacitor.getPlatform(),
    })
    setBusy(false)
    if (!r.ok) {
      setError(r.error)
      return
    }
    setDone(true)
    p.onToast('已收到，谢谢你的建议')
  }

  return (
    <div className="mask" onClick={p.onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="grab" />
        <h3>反馈与建议</h3>
        <div className="sheet-sub">{FEEDBACK_SLOGAN}</div>

        {done ? (
          <div className="panel" style={{ marginTop: 12 }}>
            <div className="about-a-top">
              <b>已经收到了</b>
              <span className="about-role">谢谢</span>
            </div>
            <p className="muted" style={{ marginTop: 6 }}>
              项目已停止维护，不保证逐条回复，但每一条都会被看到。如果留了联系方式，需要时我会联系你。
            </p>
            <button className="btn primary block" style={{ marginTop: 12 }} onClick={p.onClose}>
              关闭
            </button>
          </div>
        ) : (
          <>
            <textarea
              className="textarea"
              rows={6}
              maxLength={FEEDBACK_MAX}
              value={message}
              onChange={(e) => {
                setMessage(e.target.value)
                if (error) setError(null)
              }}
              placeholder="说说你遇到的问题、想要的功能，或者任何想说的话…"
              autoFocus
            />
            <div className="hint" style={{ marginTop: 6, textAlign: 'right' }}>
              {count}/{FEEDBACK_MAX}
            </div>

            <div className="field" style={{ marginTop: 10 }}>
              <label htmlFor="fb-contact">联系方式（可选）</label>
              <input
                id="fb-contact"
                className="input"
                value={contact}
                maxLength={200}
                onChange={(e) => setContact(e.target.value)}
                placeholder="GitHub @ / 邮箱 / 其它能找到你的方式"
              />
            </div>

            {error && <div className="errline" style={{ marginTop: 10 }}>{error}</div>}

            <div className="btns" style={{ marginTop: 12 }}>
              <button className="btn ghost" onClick={p.onClose} disabled={busy}>
                取消
              </button>
              <button
                className="btn primary"
                onClick={() => void send()}
                disabled={busy || !!feedbackProblem(message)}
              >
                <Icon name="chat" size={14} />
                {busy ? '提交中…' : '提交'}
              </button>
            </div>
            <div className="hint" style={{ marginTop: 8, textAlign: 'center' }}>
              只发送这段文字与版本 / 平台信息，不会带上令牌或仓库数据。
            </div>
          </>
        )}
      </div>
    </div>
  )
}

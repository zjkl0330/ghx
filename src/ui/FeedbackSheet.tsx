import { useRef, useState } from 'react'
import type { ChangeEvent } from 'react'
import { Capacitor } from '@capacitor/core'
import { APP_VERSION } from '../lib/update'
import {
  cleanFeedback,
  EMAIL_MAX,
  emailProblem,
  FEEDBACK_MAX,
  FEEDBACK_SLOGAN,
  feedbackProblem,
  NAME_MAX,
  submitFeedback,
} from '../lib/feedback'
import { compressImage } from '../lib/feedback-image'
import { Icon } from './icons'

/**
 * 反馈与建议。
 *
 * 项目保持最低每周一更，反馈会尽量看；这里不做工单承诺，只保证「能到」。
 * 提交走 `workers/feedback` 里的 Cloudflare Worker（KV 存储），
 * 接口格式见该目录的 README。
 *
 * 字段按「称呼 / 内容 / 图片 / 邮箱」排；图片在本地压过再发，原图不离开设备。
 */
export function FeedbackSheet(p: { onClose: () => void; onToast: (s: string) => void }) {
  const [name, setName] = useState('')
  const [message, setMessage] = useState('')
  const [email, setEmail] = useState('')
  const [image, setImage] = useState<string | null>(null)
  const [picBusy, setPicBusy] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const count = cleanFeedback(message).length
  const mailProblem = emailProblem(email)
  const textProblem = message.trim() ? feedbackProblem(message) : null

  async function pick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || picBusy) return
    setPicBusy(true)
    setError(null)
    const r = await compressImage(file)
    setPicBusy(false)
    if (!r.ok) {
      setError(r.error)
      return
    }
    setImage(r.dataUrl)
  }

  async function send() {
    if (busy || picBusy) return
    setBusy(true)
    setError(null)
    const r = await submitFeedback({
      message,
      name,
      email,
      ...(image ? { image } : {}),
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
              谢谢你的建议，每一条都会被看到。项目保持最低每周一更的节奏，需要时我会通过你留下的方式联系。
            </p>
            <button className="btn primary block" style={{ marginTop: 12 }} onClick={p.onClose}>
              关闭
            </button>
          </div>
        ) : (
          <>
            <div className="field">
              <label htmlFor="fb-name">称呼（选填）</label>
              <input
                id="fb-name"
                className="input"
                value={name}
                maxLength={NAME_MAX}
                onChange={(e) => setName(e.target.value)}
                placeholder="怎么称呼你"
              />
            </div>

            <div className="field">
              <label htmlFor="fb-message">内容</label>
              <textarea
                id="fb-message"
                className="textarea"
                rows={5}
                maxLength={FEEDBACK_MAX}
                value={message}
                onChange={(e) => {
                  setMessage(e.target.value)
                  if (error) setError(null)
                }}
                placeholder="说说你遇到的问题、想要的功能，或者任何想说的话…"
                autoFocus
              />
              <div className="hint" style={{ textAlign: 'right' }}>
                {count}/{FEEDBACK_MAX}
              </div>
              {textProblem && (
                <div className="hint" style={{ color: 'var(--red)' }}>
                  {textProblem}
                </div>
              )}
            </div>

            <div className="field">
              <label>图片（选填）</label>
              <div className="fb-pic">
                {image ? (
                  <div className="fb-pic-prev">
                    <img src={image} alt="待发送的图片" />
                    <button
                      className="fb-pic-del"
                      aria-label="移除图片"
                      onClick={() => setImage(null)}
                      disabled={busy}
                    >
                      <Icon name="close" size={12} />
                    </button>
                  </div>
                ) : (
                  <button
                    className="fb-pic-add"
                    onClick={() => fileRef.current?.click()}
                    disabled={busy || picBusy}
                  >
                    <Icon name="upload" size={18} />
                    {picBusy ? '处理中…' : '添加图片'}
                  </button>
                )}
                <div className="hint">
                  最多 1 张，支持 JPG / PNG / WebP。
                  <br />
                  会先在本机压到 1440 宽再发，原图不离开设备。
                </div>
              </div>
              <input
                ref={fileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                hidden
                onChange={(e) => void pick(e)}
              />
            </div>

            <div className="field">
              <label htmlFor="fb-email">邮箱（选填）</label>
              <input
                id="fb-email"
                className="input"
                inputMode="email"
                autoComplete="email"
                value={email}
                maxLength={EMAIL_MAX}
                onChange={(e) => {
                  setEmail(e.target.value)
                  if (error) setError(null)
                }}
                placeholder="需要回信时再填，比如 you@example.com"
              />
              {mailProblem && (
                <div className="hint" style={{ color: 'var(--red)' }}>
                  {mailProblem}
                </div>
              )}
            </div>

            {error && (
              <div className="errline" style={{ marginTop: 10 }}>
                {error}
              </div>
            )}

            <div className="btns" style={{ marginTop: 12 }}>
              <button className="btn ghost" onClick={p.onClose} disabled={busy}>
                取消
              </button>
              <button
                className="btn primary"
                onClick={() => void send()}
                disabled={busy || picBusy}
              >
                <Icon name="chat" size={14} />
                {busy ? '提交中…' : '提交'}
              </button>
            </div>
            <div className="hint" style={{ marginTop: 8, textAlign: 'center' }}>
              只发送这段文字、图片与版本 / 平台信息，不会带上令牌或仓库数据。
              <br />
              称呼、内容和图片会展示在官网反馈墙；邮箱只用于回信，不会公开。
            </div>
          </>
        )}
      </div>
    </div>
  )
}

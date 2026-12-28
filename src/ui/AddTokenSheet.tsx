import { useState } from 'react'
import { looksLikeToken } from '../lib/vault'
import { Icon } from './icons'

interface Props {
  busy: boolean
  error: string | null
  onCancel: () => void
  /** 去 GitHub 网页建令牌：经典 PAT 会预填 scopes，细粒度只能送到创建页 */
  onOpenCreateToken: (kind: 'classic' | 'fine') => void
  onSubmit: (input: {
    name: string
    secret: string
    secondary: string | null
    expiresAt: string | null
  }) => void
}

export function AddTokenSheet({ busy, error, onCancel, onOpenCreateToken, onSubmit }: Props) {
  const [name, setName] = useState('')
  const [secret, setSecret] = useState('')
  const [secondary, setSecondary] = useState('')
  const [expires, setExpires] = useState('')
  const valid = looksLikeToken(secret)
  const subValid = !secondary.trim() || looksLikeToken(secondary)

  return (
    <>
      <div className="mask" onClick={onCancel} />
      <div className="sheet">
        <div className="grab" />
        <h3>导入令牌</h3>
        <div className="sheet-sub">
          在 GitHub 网页生成后粘贴到这里。需要 Administration: write 才能改可见度。
        </div>

        <button className="linkrow" onClick={() => onOpenCreateToken('classic')}>
          <Icon name="external" size={16} />
          <span className="linkrow-main">
            <b>去 GitHub 生成令牌</b>
            <i>已预填仓库 / 用户 / Actions / 通知 / 代码片段权限，建完复制回来</i>
          </span>
        </button>
        <div className="hint" style={{ marginTop: 6, marginBottom: 14 }}>
          想要最小权限？用
          <button className="linkbtn" onClick={() => onOpenCreateToken('fine')}>
            细粒度令牌
          </button>
          ，但要自己选仓库、逐项勾权限。
        </div>

        <div className="field">
          <label htmlFor="tn">名称</label>
          <input
            id="tn"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="例如 主力令牌"
            autoCapitalize="off"
          />
        </div>

        <div className="field">
          <label htmlFor="ts">令牌</label>
          <input
            id="ts"
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
            placeholder="ghp_… 或 github_pat_…"
            autoCapitalize="off"
            autoComplete="off"
            spellCheck={false}
            style={{ paddingRight: 40 }}
          />
          {secret.length > 0 && !valid && <div className="err">格式不像 GitHub 令牌，请检查是否复制完整</div>}
        </div>

        <div className="field">
          <label htmlFor="te">过期时间（可选）</label>
          <input id="te" type="date" value={expires} onChange={(e) => setExpires(e.target.value)} />
          <div className="hint">
            可以先不填：联网校验时会读 GitHub 返回的过期时间。手填只给离线与旧端点兜底。
          </div>
        </div>

        <div className="field">
          <label htmlFor="tsub">副密钥（可选）</label>
          <input
            id="tsub"
            value={secondary}
            onChange={(e) => setSecondary(e.target.value)}
            placeholder="同一账号的另一枚令牌"
            autoCapitalize="off"
            autoComplete="off"
            spellCheck={false}
          />
          {secondary.length > 0 && !subValid && <div className="err">副密钥格式不像 GitHub 令牌</div>}
          <div className="hint">
            同一账号可以存两把：副密钥在令牌面板里直接展示（适合只读/细粒度令牌），
            主密钥需要先输查看密码。不需要就留空。
          </div>
        </div>

        {error && <div className="err">{error}</div>}

        <div className="btns">
          <button className="btn ghost" style={{ flex: 1 }} onClick={onCancel}>
            取消
          </button>
          <button
            className="btn primary"
            style={{ flex: 1 }}
            disabled={!valid || !subValid || busy}
            onClick={() =>
              onSubmit({
                name,
                secret,
                secondary: secondary.trim() || null,
                expiresAt: expires ? new Date(expires).toISOString() : null,
              })
            }
          >
            {busy ? '导入中…' : '加密保存'}
          </button>
        </div>

        <div className="sheet-sub" style={{ marginTop: 12, display: 'flex', gap: 6 }}>
          <Icon name="lock" size={12} />
          令牌用本机密钥加密后存盘，明文只在请求时短暂存在内存。
        </div>

        {/*
          首次登录就是在这里看到免责声明 —— 不另做一个引导页：
          用户本来就停在这一屏，多一层「下一步」只会被无脑点掉。
          完整条目在「我的 → 关于 → 免责声明」，随时能重新打开。
        */}
        <div className="hint" style={{ marginTop: 8 }}>
          这是第三方客户端，不是 GitHub 官方产品：调用官方 API 可能被判定为异常流量，
          存在账号被限制甚至封禁的可能；使用后果由你自己承担，介意就不要导入令牌。
          完整说明见「我的 → 关于 → 免责声明」。
        </div>
      </div>
    </>
  )
}

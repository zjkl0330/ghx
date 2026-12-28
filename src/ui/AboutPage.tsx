import {
  AUTHORS,
  DISCLAIMER,
  FEATURE_GROUPS,
  ISSUES_URL,
  LICENSE,
  REPO_URL,
  SITE_LABEL,
  SITE_URL,
  TOKEN_SCOPES,
} from '../lib/about'
import { APP_VERSION } from '../lib/update'
import { Icon, type IconName } from './icons'
import { PageHeader } from './PageHeader'
import avatar827 from '../assets/avatars/827802685.webp'
import avatarZjkl from '../assets/avatars/zjkl0330.webp'
import tile from '../assets/brand/ghx-logo.svg'

/** 头像按作者 id 取。放在一起，加人时只改这一处和 `lib/about.ts` */
const AVATAR: Record<string, string> = {
  zjkl0330: avatarZjkl,
  '827802685': avatar827,
}

/** 分组图标。用分组名当键，文案改了名字这里也要跟着改，否则退回默认图标 */
const GROUP_ICON: Record<string, IconName> = {
  账号与安全: 'key',
  仓库与代码: 'repo',
  阅读与协作: 'chat',
  发现与数据: 'trend',
}

/**
 * 关于页。
 *
 * 这一页回答三个问题：这是谁做的、它能干什么、出事了谁负责。
 * 顺序也按这个来 —— 先品牌与作者（信任），再功能（能力），最后免责（边界）。
 *
 * 免责声明不做成折叠：它本来就不长，藏起来只会让人以为在遮掩。
 * 官网地址放最下面单独一组，和「源码 / 反馈」并排 —— 它属于「去哪儿找我们」，
 * 不属于「这个 App 能干什么」，混进功能里会被当成广告。
 */
export function AboutPage(p: { onBack: () => void; onOpenLink: (url: string) => void }) {
  return (
    <>
      <PageHeader title="关于" sub={`v${APP_VERSION} · 无后端 · 无遥测`} onBack={p.onBack} />

      <div className="page">
        <div className="about-brand">
          <img className="about-tile" src={tile} alt="ghx 图标" width={64} height={64} />
          <div className="about-brand-main">
            <div className="about-name">
              ghx<span className="about-ver mono">v{APP_VERSION}</span>
            </div>
            <div className="about-tag">Android / Windows 上的 GitHub 本地控制台</div>
          </div>
        </div>

        <div className="about-lede">
          不套网页壳，直接调 REST API —— github.com 打不开的时候，它照样能改仓库、管令牌、看代码。
        </div>

        <div className="about-chips">
          <span>Android 6.0+</span>
          <span>Windows x64</span>
          <span>手表</span>
          <span>{LICENSE} 许可</span>
        </div>

        <div className="section-title">作者</div>
        <div className="about-authors">
          {AUTHORS.map((a) => (
            <div className="about-author" key={a.handle}>
              <img
                className="about-ava"
                src={AVATAR[a.avatar]}
                alt={`${a.name} 的头像`}
                width={48}
                height={48}
              />
              <div className="about-a-main">
                <div className="about-a-top">
                  <b>{a.name}</b>
                  <span className="about-role">{a.role}</span>
                </div>
                <div className="about-a-handle mono">{a.handle}</div>
                <div className="about-a-note">{a.note}</div>
                {a.href && (
                  <button className="linkbtn about-a-link" onClick={() => p.onOpenLink(a.href!)}>
                    <Icon name="external" size={11} />
                    GitHub
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        <div className="section-title">功能</div>
        <div className="about-feats">
          {FEATURE_GROUPS.map((g) => (
            <div className="about-feat" key={g.title}>
              <div className="about-feat-head">
                <span className="about-feat-ic">
                  <Icon name={GROUP_ICON[g.title] ?? 'repo'} size={15} />
                </span>
                <b>{g.title}</b>
              </div>
              <ul className="about-feat-list">
                {g.items.map((it) => (
                  <li key={it.title}>
                    <b>{it.title}</b>
                    <span>{it.text}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div className="section-title">免责声明</div>
        <div className="panel about-legal">
          <ul>
            {DISCLAIMER.map((text, i) => (
              <li key={i}>{text}</li>
            ))}
          </ul>
          <div className="hint" style={{ marginTop: 10 }}>
            代码按 {LICENSE} 协议「原样」提供，不附带任何明示或默示担保。
          </div>
        </div>

        <div className="section-title">令牌权限</div>
        <div className="panel about-legal">
          <ul>
            {TOKEN_SCOPES.map((s) => (
              <li key={s.scope}>
                <b className="mono">{s.scope}</b> —— {s.why}
                <div className="hint" style={{ marginTop: 2 }}>
                  {s.without}
                </div>
              </li>
            ))}
          </ul>
          <div className="hint" style={{ marginTop: 10 }}>
            只列这个客户端会用到的权限。想更保险就建细粒度令牌，只勾当前要用的仓库与权限；
            随时可以在 GitHub 设置里撤销，撤销后这边下一次请求就会失败并提示重新导入。
          </div>
        </div>

        <div className="section-title">官方渠道</div>
        <div className="panel">
          <button className="linkrow" onClick={() => p.onOpenLink(SITE_URL)}>
            <span className="linkrow-main">
              <b>官方网站</b>
              <i>{SITE_LABEL}</i>
            </span>
            <Icon name="globe" size={14} className="linkrow-arrow" />
          </button>
          <button className="linkrow" style={{ marginTop: 8 }} onClick={() => p.onOpenLink(REPO_URL)}>
            <span className="linkrow-main">
              <b>源码仓库</b>
              <i>zjkl0330/ghx</i>
            </span>
            <Icon name="external" size={13} className="linkrow-arrow" />
          </button>
          <button className="linkrow" style={{ marginTop: 8 }} onClick={() => p.onOpenLink(ISSUES_URL)}>
            <span className="linkrow-main">
              <b>问题反馈</b>
              <i>装不上、用不了、想要的功能，都提到这里</i>
            </span>
            <Icon name="external" size={13} className="linkrow-arrow" />
          </button>
          <div className="hint" style={{ marginTop: 10 }}>
            官网只有这一页静态说明，不放统计脚本、不收任何数据；安装包一律从 GitHub Releases 取。
          </div>
        </div>

        <div className="profile-foot" style={{ marginTop: 26 }}>
          ghx v{APP_VERSION} · {LICENSE}
          <br />
          本机应用，没有服务器：令牌、设置、缓存都只存在这台设备上。
        </div>
      </div>
    </>
  )
}

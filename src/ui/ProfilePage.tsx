import { useState } from 'react'
import { Icon } from './icons'

interface Props {
  login: string | null
  /** 未校验归属时用令牌名兜底，别让顶栏显示「未连接账号」 */
  accountName: string | null
  avatarUrl: string | null
  repoCount: number
  tokenCount: number
  auditCount: number
  /** 已导入的账号数，用来在账号卡片上提示「可切换」 */
  accountCount: number
  onOpenAccounts: () => void
  version: string
  latestVersion: string | null
  hasUpdate: boolean
  /** 可更新版本是预发布时，文案里标出「测试版」 */
  latestIsBeta?: boolean
  onBack: () => void
  onOpenTokens: () => void
  onOpenSettings: () => void
  onOpenAudit: () => void
  /** 导出 / 导入本地收藏（无令牌模式的星标）。没有后端，跨设备靠文件 */
  onExportStars?: () => void
  onImportStars?: () => void
  onOpenNotifications: () => void
  unreadCount: number
  onOpenFeed?: () => void
  onOpenOffline?: () => void
  onOpenSearch: () => void
  onOpenMe: () => void
  /** 数据看板在底栏，是个主界面页签 */
  onOpenDashboard: () => void
  onOpenGists: () => void
  /** 关于：作者、功能、免责声明、官网。跟着版本走，所以不留在设置里 */
  onOpenAbout: () => void
  /** 反馈与建议：走 Cloudflare Worker，不跳 GitHub Issues */
  onOpenFeedback: () => void
  onCheckUpdate: () => void
  onLock: () => void
  /** 当前有几条公告没被点掉（只有「未读」语义，不是总数） */
  noticeCount: number
  onOpenNotices: () => void
}

/**
 * 个人页。原来底栏那个「设置」的位置换成点头像进来，
 * 账号信息、令牌、设置、审计都收在这一层，底栏就能腾出位置给内容。
 */
export function ProfilePage(p: Props) {
  const [avatarFailed, setAvatarFailed] = useState(false)
  const initial = (p.login ?? '?').slice(0, 1).toUpperCase()
  const showAvatar = p.avatarUrl && !avatarFailed

  return (
    <>
      <div className="topbar">
        <button className="icon-btn" onClick={p.onBack} aria-label="返回">
          <Icon name="back" size={18} />
        </button>
        <div className="page-title">我的</div>
      </div>

      <div className="page">
        <button className="profile-head profile-head-btn" onClick={p.onOpenAccounts}>
          {showAvatar ? (
            <img
              className="avatar avatar-lg avatar-img"
              src={p.avatarUrl as string}
              alt={p.login ?? '头像'}
              onError={() => setAvatarFailed(true)}
            />
          ) : (
            <div className="avatar avatar-lg">{initial}</div>
          )}
          <div style={{ minWidth: 0, textAlign: 'left' }}>
            <div className="profile-login">
              {p.login ? `@${p.login}` : (p.accountName ?? '未连接账号')}
            </div>
            <div className="profile-sub">
              {p.login
                ? `${p.repoCount} 个仓库 · ${p.accountCount} 个账号 · 本地加密保管`
                : '导入 PAT 后即可管理仓库'}
            </div>
          </div>
          <div className="spacer" />
          <span className="acct-swap">
            {p.accountCount > 1 ? '切换' : '账号'}
            <Icon name="chevron" size={12} />
          </span>
        </button>

        <div className="profile-stats">
          <div>
            <b>{p.repoCount}</b>
            <i>仓库</i>
          </div>
          <div>
            <b>{p.tokenCount}</b>
            <i>令牌</i>
          </div>
          <div>
            <b>{p.auditCount}</b>
            <i>审计</i>
          </div>
        </div>

        <div className="profile-body">
        <div className="section-title">浏览</div>
        <div className="panel">
          <button className="linkrow" onClick={p.onOpenNotifications}>
            <span className="act-ic">
              <Icon name="bell" size={15} />
            </span>
            <span className="linkrow-main">
              <b>通知</b>
              <i>{p.unreadCount > 0 ? `${p.unreadCount} 条未读` : '收件箱'}</i>
            </span>
            {p.unreadCount > 0 && <span className="badge count">{p.unreadCount}</span>}
            <Icon name="chevron" size={13} className="linkrow-arrow" />
          </button>
          {p.onOpenFeed && (
            <button className="linkrow" onClick={p.onOpenFeed}>
              <span className="act-ic">
                <Icon name="flameOn" size={15} />
              </span>
              <span className="linkrow-main">
                <b>动态</b>
                <i>关注的人与仓库最近发生了什么</i>
              </span>
              <Icon name="chevron" size={13} className="linkrow-arrow" />
            </button>
          )}
          {p.onOpenOffline && (
            <button className="linkrow" onClick={p.onOpenOffline}>
              <span className="act-ic">
                <Icon name="repo" size={15} />
              </span>
              <span className="linkrow-main">
                <b>离线仓库</b>
                <i>已保存的文件可离线阅读和搜索</i>
              </span>
              <Icon name="chevron" size={13} className="linkrow-arrow" />
            </button>
          )}
          <button className="linkrow" onClick={p.onOpenSearch}>
            <span className="act-ic">
              <Icon name="search" size={15} />
            </span>
            <span className="linkrow-main">
              <b>全局搜索</b>
              <i>仓库、代码、Issue、PR、用户、提交</i>
            </span>
            <Icon name="chevron" size={13} className="linkrow-arrow" />
          </button>
          <button className="linkrow" onClick={p.onOpenMe}>
            <span className="act-ic">
              <Icon name="name" size={15} />
            </span>
            <span className="linkrow-main">
              <b>我的主页</b>
              <i>资料、主页自述、公开仓库、关注关系</i>
            </span>
            <Icon name="chevron" size={13} className="linkrow-arrow" />
          </button>
          <button className="linkrow" onClick={p.onOpenDashboard}>
            <span className="act-ic">
              <Icon name="trend" size={15} />
            </span>
            <span className="linkrow-main">
              <b>数据看板</b>
              <i>Star 总量、近 14 天活跃、语言分布、配额</i>
            </span>
            <Icon name="chevron" size={13} className="linkrow-arrow" />
          </button>
          <button className="linkrow" onClick={p.onOpenGists}>
            <span className="act-ic">
              <Icon name="file" size={15} />
            </span>
            <span className="linkrow-main">
              <b>Gist 片段</b>
              <i>零散代码与笔记 · 可多文件、可私有</i>
            </span>
            <Icon name="chevron" size={13} className="linkrow-arrow" />
          </button>
        </div>

        <div className="section-title">账号与数据</div>
        <div className="panel">
          <button className="linkrow" onClick={p.onOpenTokens}>
            <span className="act-ic">
              <Icon name="key" size={15} />
            </span>
            <span className="linkrow-main">
              <b>令牌保险库</b>
              <i>{p.tokenCount > 0 ? `${p.tokenCount} 个凭据 · 可切换与校验` : '还没有令牌，点这里导入'}</i>
            </span>
            <Icon name="chevron" size={13} className="linkrow-arrow" />
          </button>
          <button className="linkrow" onClick={p.onOpenSettings}>
            <span className="act-ic">
              <Icon name="gear" size={15} />
            </span>
            <span className="linkrow-main">
              <b>设置</b>
              <i>外观、翻译、加速站、安全</i>
            </span>
            <Icon name="chevron" size={13} className="linkrow-arrow" />
          </button>
          <button className="linkrow" onClick={p.onOpenAudit}>
            <span className="act-ic">
              <Icon name="clock" size={15} />
            </span>
            <span className="linkrow-main">
              <b>审计日志</b>
              <i>仅存本机 · {p.auditCount} 条记录</i>
            </span>
            <Icon name="chevron" size={13} className="linkrow-arrow" />
          </button>
          {/*
            本地收藏的搬运放在「账号与数据」里：它和备份是同一类事（把本机数据
            拿出来 / 放回去），但比整份备份轻 —— 只有收藏本身，不含令牌与设置。
          */}
          {p.onExportStars && (
            <button className="linkrow" style={{ marginTop: 8 }} onClick={p.onExportStars}>
              <span className="act-ic">
                <Icon name="star" size={15} />
              </span>
              <span className="linkrow-main">
                <b>导出本地收藏</b>
                <i>存成 JSON，自己放进网盘或 Gist，换设备再导入</i>
              </span>
              <Icon name="chevron" size={13} className="linkrow-arrow" />
            </button>
          )}
          {p.onImportStars && (
            <button className="linkrow" style={{ marginTop: 8 }} onClick={p.onImportStars}>
              <span className="act-ic">
                <Icon name="download" size={15} />
              </span>
              <span className="linkrow-main">
                <b>导入本地收藏</b>
                <i>重复的会跳过，不覆盖本机收藏时间</i>
              </span>
              <Icon name="chevron" size={13} className="linkrow-arrow" />
            </button>
          )}
        </div>

        <div className="section-title">版本</div>
        <div className="panel">
          <div className="kv-row">
            <span>当前版本</span>
            <b className="mono">v{p.version}</b>
          </div>
          {/*
            公告放在「版本」这一组：它和「检查更新」是两件事 ——
            更新是「有新包了，装不装你决定」，公告是「你手上的这个包本身有个要注意的地方」，
            后者更紧急。以前挂在设置页最前面，现在收进「我的」，和版本信息挨着。
          */}
          <button className="linkrow" style={{ marginTop: 8 }} onClick={() => void p.onOpenNotices()}>
            <span className="act-ic">
              <Icon name="bell" size={15} />
            </span>
            <span className="linkrow-main">
              <b>公告</b>
              <i>{p.noticeCount > 0 ? `${p.noticeCount} 条未读` : '没有新公告'}</i>
            </span>
            {p.noticeCount > 0 && <span className="badge count">{p.noticeCount}</span>}
            <Icon name="chevron" size={13} className="linkrow-arrow" />
          </button>
          <button className="linkrow" style={{ marginTop: 8 }} onClick={p.onOpenFeedback}>
            <span className="act-ic">
              <Icon name="chat" size={15} />
            </span>
            <span className="linkrow-main">
              <b>反馈与建议</b>
              <i>你的建议便是我最大的动力！</i>
            </span>
            <Icon name="chevron" size={13} className="linkrow-arrow" />
          </button>
          {/*
            关于放在「当前版本」下面，不放设置里：这一页回答的是「我在用的东西是什么」，
            和版本号是同一个问题。设置页那边只管「改了会怎样」，别再分叉出一条岔路。
          */}
          <button className="linkrow" style={{ marginTop: 8 }} onClick={p.onOpenAbout}>
            <span className="act-ic">
              <Icon name="globe" size={15} />
            </span>
            <span className="linkrow-main">
              <b>关于 ghx</b>
              <i>作者 · 功能介绍 · 免责声明 · 官方网站</i>
            </span>
            <Icon name="chevron" size={13} className="linkrow-arrow" />
          </button>
          <button
            className={`btn block ${p.hasUpdate ? 'primary' : 'ghost'}`}
            style={{ marginTop: 8 }}
            onClick={p.onCheckUpdate}
          >
            <Icon name={p.hasUpdate ? 'download' : 'refresh'} size={14} />
            {p.hasUpdate
              ? `发现新版本 v${p.latestVersion}${p.latestIsBeta ? '（测试版）' : ''}`
              : '检查更新'}
          </button>
        </div>

        <button className="btn ghost block" style={{ marginTop: 20 }} onClick={p.onLock}>
          <Icon name="lock" size={14} />
          锁定保险库
        </button>

          <div className="profile-foot">
            ghx v{p.version} · 无后端、无遥测
            <br />
            令牌只在发起请求时于内存中解密，请求直连你配置的 API 地址。
          </div>
        </div>
      </div>
    </>
  )
}

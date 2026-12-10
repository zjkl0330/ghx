import { useCallback, useEffect, useMemo, useState } from 'react'
import { GitHubError, type GitHubClient } from '../lib/api'
import { getUser, isFollowing, setFollowing, userRepos, userStarred, type UserProfile } from '../lib/repo-admin'
import { descText, pickDescItems } from '../lib/desc'
import { compactNumber, relTime } from '../lib/format'
import type { Repo } from '../lib/types'
import type { Route } from '../lib/routes'
import {
  USER_REPO_SORTS,
  USER_STAR_SORTS,
  displayName,
  forkCount,
  userFacts,
  userKindLabel,
  userRepoSummary,
  visibleStarredRepos,
  visibleUserRepos,
  type FollowKind,
  type UserRepoSort,
  type UserStarSort,
} from '../lib/users'
import { repoPageUrl } from '../lib/mirrors'
import { copyText } from '../lib/clipboard'
import { openExternal } from '../lib/update'
import { PageHeader, PageState } from './PageHeader'
import { ProfileReadme } from './ProfileReadme'
import { Icon } from './icons'
import { UserListSheet } from './UserListSheet'
import { useDescTranslation, type DescOptions } from './useDescTranslation'
import { langColor } from '../lib/lang-color'


const REPO_PAGE = 30

/**
 * 用户主页：资料 + 仓库 + 关注关系。
 *
 * 这一版是重写的。旧版把 <img> 塞进 .avatar 容器里，图片没有尺寸约束，
 * 460px 的原图把整页横向撑爆：统计卡片飘到头像上、仓库列表被推出屏幕，
 * 看起来就是「个人主页打不开」。现在头像和仓库列表都按列表页那套结构来，
 * 布局不再依赖图片原始尺寸。
 */
export function UserPage(p: {
  client: GitHubClient | null
  login: string
  selfLogin: string | null
  mirror: string
  onBack: () => void
  onOpenRepo: (full: string) => void
  onOpenUser: (login: string) => void
  /** 编辑个人主页自述；sha 为空表示这个文件还不存在，走新建 */
  onEditReadme: (sha?: string) => void
  /** 看这个人的公开 Gist */
  onOpenGists: () => void
  /** 主页自述里的 GitHub 链接在 App 内打开 */
  onOpenRoute?: (r: Route) => void
  /** 关注/粉丝列表开着时，返回键先收它，而不是退整个个人页 */
  registerBack?: (fn: () => boolean) => () => void
  /** 简介机翻（与仓库、星标、热门三处同一套开关与缓存） */
  descOpts: DescOptions
  onToast: (s: string) => void
}) {
  const [user, setUser] = useState<UserProfile | null>(null)
  const [repos, setRepos] = useState<Repo[]>([])
  const [page, setPage] = useState(1)
  const [moreBusy, setMoreBusy] = useState(false)
  const [following, setFollowingState] = useState<boolean | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [avatarFailed, setAvatarFailed] = useState(false)
  const [sort, setSort] = useState<UserRepoSort>('pushed')
  const [sourceOnly, setSourceOnly] = useState(false)
  const [followSheet, setFollowSheet] = useState<FollowKind | null>(null)
  /** 仓库 / 星标两个页签。GitHub 的个人主页也是这么分的 */
  const [tab, setTab] = useState<'repos' | 'starred'>('repos')
  const [stars, setStars] = useState<Repo[]>([])
  const [starPage, setStarPage] = useState(1)
  const [starsLoaded, setStarsLoaded] = useState(false)
  const [starBusy, setStarBusy] = useState(false)
  const [starErr, setStarErr] = useState<string | null>(null)
  const [starSort, setStarSort] = useState<UserStarSort>('recent')

  useEffect(() => {
    if (!followSheet || !p.registerBack) return
    return p.registerBack(() => {
      setFollowSheet(null)
      return true
    })
  }, [followSheet, p.registerBack])

  const isSelf = !!p.selfLogin && p.selfLogin.toLowerCase() === p.login.toLowerCase()

  const load = useCallback(
    async (fresh = false) => {
      if (!p.client) {
        setLoading(false)
        return
      }
      setLoading(true)
      setError(null)
      try {
        const [u, rs] = await Promise.all([
          getUser(p.client, p.login, fresh),
          userRepos(p.client, p.login, { perPage: REPO_PAGE, fresh }),
        ])
        setUser(u)
        setRepos(rs)
        setPage(1)
        // 关注关系单独失败不该把整页判成错误
        if (!isSelf) setFollowingState(await isFollowing(p.client, p.login).catch(() => null))
      } catch (err) {
        const status = err instanceof GitHubError ? err.status : 0
        setError(status === 404 ? `没找到 @${p.login}，可能改名或注销了` : (err as Error).message)
      } finally {
        setLoading(false)
      }
    },
    [p.client, p.login, isSelf],
  )

  useEffect(() => {
    void load()
  }, [load])

  /**
   * 换人先清场。
   * 否则顶着「@B 的星标」，下面还是 @A 的收藏 —— 等多账号切换时最容易被当成数据错。
   */
  useEffect(() => {
    setTab('repos')
    setStars([])
    setStarPage(1)
    setStarsLoaded(false)
    setStarErr(null)
    setStarSort('recent')
  }, [p.login, p.client])

  const loadStars = useCallback(
    async (next: number, fresh = false) => {
      if (!p.client) {
        setStarsLoaded(true)
        return
      }
      setStarBusy(true)
      setStarErr(null)
      try {
        const list = await userStarred(p.client, p.login, {
          page: next,
          perPage: REPO_PAGE,
          fresh,
          self: isSelf,
        })
        setStars((cur) => {
          if (next === 1) return list
          const seen = new Set(cur.map((r) => r.full_name))
          return [...cur, ...list.filter((r) => !seen.has(r.full_name))]
        })
        setStarPage(next)
        setStarsLoaded(true)
      } catch (err) {
        setStarErr((err as Error).message)
      } finally {
        setStarBusy(false)
      }
    },
    [p.client, p.login, isSelf],
  )

  // 懒加载：不点「星标」就不花这次请求。翻页也走这里，靠 starsLoaded 判断只拉首屏
  useEffect(() => {
    if (tab !== 'starred' || starsLoaded) return
    void loadStars(1)
  }, [tab, starsLoaded, loadStars])

  // 组织账号不能 star 仓库，GitHub 上也没有这个页签
  const canSeeStars = !!user && user.type !== 'Organization'

  /** 状态里留着 tab，但组织账号一律按仓库渲染，避免没数据的空页签 */
  const activeTab: 'repos' | 'starred' = canSeeStars ? tab : 'repos'

  const shown = useMemo(
    () =>
      activeTab === 'repos'
        ? visibleUserRepos(repos, { sort, sourceOnly })
        : visibleStarredRepos(stars, starSort),
    [activeTab, repos, sort, sourceOnly, stars, starSort],
  )
  const forks = useMemo(() => forkCount(repos), [repos])

  // 这个人的仓库列表也要翻：翻的是当前筛出来的前 60 条，跟列表页同一个上限
  const descItems = useMemo(() => pickDescItems(shown, 60), [shown])
  const descZh = useDescTranslation(descItems, p.descOpts)

  async function loadMore() {
    if (!p.client || moreBusy) return
    setMoreBusy(true)
    try {
      const next = page + 1
      const list = await userRepos(p.client, p.login, { page: next, perPage: REPO_PAGE })
      setRepos((cur) => {
        const seen = new Set(cur.map((r) => r.full_name))
        return [...cur, ...list.filter((r) => !seen.has(r.full_name))]
      })
      setPage(next)
    } catch (err) {
      p.onToast((err as Error).message)
    } finally {
      setMoreBusy(false)
    }
  }

  async function toggleFollow() {
    if (!p.client || busy || following === null) return
    setBusy(true)
    const next = !following
    try {
      await setFollowing(p.client, p.login, next)
      setFollowingState(next)
      setUser((cur) => (cur ? { ...cur, followers: Math.max(0, cur.followers + (next ? 1 : -1)) } : cur))
      p.onToast(next ? `已关注 ${p.login}` : `已取消关注 ${p.login}`)
    } catch (err) {
      p.onToast((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  function copyHomepage() {
    // 复制走加速站地址：打不开 github.com 的人拿到官方地址也没用
    void copyText(repoPageUrl(p.mirror, p.login)).then((ok) =>
      p.onToast(ok ? '主页地址已复制' : '复制失败'),
    )
  }

  /**
   * 在浏览器里打开这个人的主页 —— **走加速站**，不是 github.com。
   *
   * 「GitHub 地址不许丢给浏览器」那条硬要求说的是 **README / 正文里的链接**：
   * 点一下就把整个界面顶掉，人回不来。这里不一样 —— 用户按的就是「用浏览器看」，
   * 交出去是意图本身。
   *
   * v1.0.1 有过这个按钮，后来被合并成「只复制」，理由是那条硬要求；
   * 但合并掉之后，没装 GitHub App 的人就没有任何「用浏览器看这个人」的路了。
   */
  async function openHomepageInBrowser() {
    await openExternal(repoPageUrl(p.mirror, p.login))
  }

  /** 刷新只刷眼前这一屏：在星标页点刷新，不该顺带重拉这个人的仓库 */
  function refresh() {
    if (activeTab === 'starred') void loadStars(1, true)
    else void load(true)
  }

  const facts = user ? userFacts(user) : []
  const hasMore = repos.length > 0 && repos.length % REPO_PAGE === 0
  const hasMoreStars = stars.length > 0 && stars.length % REPO_PAGE === 0

  return (
    <>
      <PageHeader
        title={`@${p.login}`}
        sub={user ? userKindLabel(user.type) : '正在读取资料'}
        onBack={p.onBack}
        right={
          <button className="icon-btn" onClick={refresh} aria-label="刷新">
            <Icon name="refresh" size={17} />
          </button>
        }
      />

      <div className="page" style={{ marginTop: 0 }}>
        <PageState loading={loading && !user} error={error} onRetry={() => void load()} />

        {user && (
          <>
            <div className="uhead">
              <div className="avatar avatar-lg">
                {user.avatar_url && !avatarFailed ? (
                  <img
                    className="avatar-img"
                    src={user.avatar_url}
                    alt={user.login}
                    onError={() => setAvatarFailed(true)}
                  />
                ) : (
                  user.login.slice(0, 1).toUpperCase()
                )}
              </div>
              <div className="uhead-main">
                <div className="uhead-name">
                  <span className="ellipsis">{displayName(user)}</span>
                  {/* 「个人」不必标，顶栏副标题已经写了；组织与机器人要标出来 */}
                  {user.type && user.type !== 'User' && (
                    <span className={`badge${user.type === 'Organization' ? ' org' : ''}`}>
                      {userKindLabel(user.type)}
                    </span>
                  )}
                </div>
                <div className="uhead-login ellipsis">@{user.login}</div>
              </div>
              <button className="icon-btn" onClick={p.onOpenGists} aria-label="这个人的 Gist">
                <Icon name="file" size={16} />
              </button>
              <button className="icon-btn" onClick={copyHomepage} aria-label="复制主页地址">
                <Icon name="link" size={16} />
              </button>
              <button
                className="icon-btn"
                onClick={() => void openHomepageInBrowser()}
                aria-label="在浏览器打开主页"
              >
                <Icon name="external" size={16} />
              </button>
            </div>

            {user.bio && <div className="ubio">{user.bio}</div>}

            <div className="ustats">
              <button type="button" className="ustat" onClick={() => setFollowSheet('followers')}>
                <b>{compactNumber(user.followers)}</b>
                <span>关注者</span>
              </button>
              <button type="button" className="ustat" onClick={() => setFollowSheet('following')}>
                <b>{compactNumber(user.following)}</b>
                <span>正在关注</span>
              </button>
              <div className="ustat">
                <b>{compactNumber(user.public_repos)}</b>
                <span>公开仓库</span>
              </div>
            </div>

            {facts.length > 0 && (
              <div className="ufacts">
                {facts.map((f) =>
                  f.href ? (
                    <button
                      key={f.key}
                      type="button"
                      className="ufact asbtn"
                      onClick={() => void openExternal(f.href as string)}
                    >
                      <span className="ufact-k">{f.label}</span>
                      <span className="ufact-v ellipsis">{f.text}</span>
                      <Icon name="external" size={12} />
                    </button>
                  ) : (
                    <div key={f.key} className="ufact">
                      <span className="ufact-k">{f.label}</span>
                      <span className="ufact-v ellipsis">{f.text}</span>
                    </div>
                  ),
                )}
              </div>
            )}

            <div className="btnrow">
              {!isSelf && following !== null && (
                <button
                  className={`btn ${following ? 'ghost' : 'primary'}`}
                  disabled={busy}
                  onClick={() => void toggleFollow()}
                >
                  <Icon name={following ? 'check' : 'plus'} size={14} />
                  {following ? '已关注' : '关注'}
                </button>
              )}
              {/*
                这个按钮从 v1.0.1 起就名不副实：写着「打开主页」，点下去只是复制地址
                （当时为了执行「GitHub 地址不许丢给浏览器」，把正文链接的规则套到了这里）。
                正文链接点一下会把界面顶掉，人回不来，所以不许跳；这里是用户自己按的
                「用浏览器看」，交出去正是意图。现在真的打开，走加速站。
              */}
              <button className="btn ghost" onClick={() => void openHomepageInBrowser()}>
                <Icon name="external" size={14} />
                打开主页
              </button>
            </div>

            <ProfileReadme
              client={p.client}
              login={user.login}
              mirror={p.mirror}
              canEdit={isSelf}
              onEdit={p.onEditReadme}
              onOpenRoute={p.onOpenRoute}
            />

            <div className="usec">
              {/* 组织不能 star 仓库，两个页签只留仓库那个 */}
              {canSeeStars && (
                <div
                  className="seg"
                  style={{ margin: '0 16px 10px' }}
                  role="tablist"
                  aria-label="仓库或星标"
                >
                  <button
                    role="tab"
                    aria-selected={activeTab === 'repos'}
                    className={activeTab === 'repos' ? 'on' : ''}
                    onClick={() => setTab('repos')}
                  >
                    仓库
                  </button>
                  <button
                    role="tab"
                    aria-selected={activeTab === 'starred'}
                    className={activeTab === 'starred' ? 'on' : ''}
                    onClick={() => setTab('starred')}
                  >
                    星标
                  </button>
                </div>
              )}

              <div className="usec-head">
                <span className="section-title" style={{ margin: 0 }}>
                  {activeTab === 'repos' ? '仓库' : '星标'} · {shown.length}
                </span>
                <span className="hint" style={{ margin: 0 }}>
                  {activeTab === 'repos'
                    ? userRepoSummary(repos)
                    : starErr
                      ? '读取失败'
                      : !starsLoaded
                        ? '正在读取'
                        : stars.length === 0
                          ? '还没有星标'
                          : // 标题已经写了总数，这里只在还能翻页时提示「这只是前一页」
                            hasMoreStars
                            ? `已载入 ${stars.length} 个`
                            : ''}
                </span>
              </div>

              <div className="chips usec-chips">
                {activeTab === 'repos'
                  ? USER_REPO_SORTS.map((s) => (
                      <button
                        key={s.key}
                        className={`chip${sort === s.key ? ' on' : ''}`}
                        onClick={() => setSort(s.key)}
                      >
                        {s.label}
                      </button>
                    ))
                  : USER_STAR_SORTS.map((s) => (
                      <button
                        key={s.key}
                        className={`chip${starSort === s.key ? ' on' : ''}`}
                        onClick={() => setStarSort(s.key)}
                      >
                        {s.label}
                      </button>
                    ))}
                {activeTab === 'repos' && forks > 0 && (
                  <button
                    className={`chip${sourceOnly ? ' on' : ''}`}
                    onClick={() => setSourceOnly((v) => !v)}
                  >
                    只看源仓库
                  </button>
                )}
              </div>
            </div>

            {activeTab === 'starred' && starErr && (
              <div className="errline" style={{ margin: '10px 16px' }}>
                {starErr}
              </div>
            )}

            <div className="rows">
              {shown.length === 0 && !(activeTab === 'starred' && starErr) && (
                <div className="empty">
                  {activeTab === 'repos'
                    ? repos.length === 0
                      ? '这个账号没有公开仓库'
                      : '当前筛选下没有仓库，换排序或关掉「只看源仓库」'
                    : !starsLoaded
                      ? '正在读取星标…'
                      : `${p.login} 还没有 star 过仓库`}
                </div>
              )}
              {shown.map((r) => (
                <div
                  key={r.full_name}
                  role="button"
                  tabIndex={0}
                  className="row"
                  onClick={() => p.onOpenRepo(r.full_name)}
                >
                  <span className="row-ic">
                    <Icon name="repo" size={15} />
                  </span>
                  <span className="row-main">
                    <span className="row-l1">
                      {/* 星标列表里 owner 各不相同，只写仓库名会认不出是谁的 */}
                      {activeTab === 'starred' && <span className="row-owner">{r.owner}/</span>}
                      <span className="row-name">{r.name}</span>
                      {r.fork && <span className="badge">fork</span>}
                      {r.private && <span className="badge">私有</span>}
                      {r.archived && <span className="badge archived">已归档</span>}
                    </span>
                    {(() => {
                      const zh = descText(descZh, r.full_name)
                      const text = zh ?? r.description
                      if (!text) return null
                      return (
                        <span className={`row-desc${zh ? ' with-mark' : ''}`}>
                          <span className="desc-text">{text}</span>
                          {zh && <span className="tr-mark">译</span>}
                        </span>
                      )
                    })()}
                    <span className="row-meta">
                      {r.language && (
                        <span>
                          <span
                            className="dot"
                            style={{ background: langColor(r.language) }}
                          />
                          {r.language}
                        </span>
                      )}
                      <span>★ {compactNumber(r.stargazers_count)}</span>
                      <span>⑂ {compactNumber(r.forks_count)}</span>
                      <span>{relTime(r.pushed_at)}</span>
                    </span>
                  </span>
                  <Icon name="arrowRight" size={13} className="linkrow-arrow" />
                </div>
              ))}
            </div>

            {(activeTab === 'repos' ? hasMore : hasMoreStars) && (
              <button
                className="btn ghost"
                style={{ margin: '12px 16px 8px', width: 'calc(100% - 32px)' }}
                disabled={activeTab === 'repos' ? moreBusy : starBusy}
                onClick={() =>
                  activeTab === 'repos' ? void loadMore() : void loadStars(starPage + 1)
                }
              >
                {(activeTab === 'repos' ? moreBusy : starBusy)
                  ? '正在加载…'
                  : activeTab === 'repos'
                    ? '加载更多仓库'
                    : '加载更多星标'}
              </button>
            )}

            <div className="hint" style={{ padding: '8px 16px 28px' }}>
              {activeTab === 'repos' ? (
                <>
                  每页 30 个仓库，按 GitHub 的默认口径只列这个账号名下的（含 fork）。
                  {isSelf ? '私有仓库只有你自己看得到。' : ''}
                </>
              ) : (
                <>
                  每页 30 个，按加星时间倒序。这里只会有公开仓库 —— 别人 star 的私有仓库，
                  GitHub 不对外展示{isSelf ? '；你自己的私有收藏在底部「星标」页能看全' : ''}。
                </>
              )}
            </div>
          </>
        )}
      </div>

      {followSheet && user && (
        <UserListSheet
          client={p.client}
          login={user.login}
          kind={followSheet}
          onClose={() => setFollowSheet(null)}
          onPick={(login) => {
            setFollowSheet(null)
            p.onOpenUser(login)
          }}
        />
      )}
    </>
  )
}

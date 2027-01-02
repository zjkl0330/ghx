import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { GitHubClient } from '../lib/api'
import {
  deleteFile,
  getFile,
  getMeta,
  listDir,
  languageOf,
  putFile,
  checkNewPath,
  decodeBase64Utf8,
  isBinaryName,
  isBinaryPath,
  isImagePath,
  joinPath,
  uploadMessage,
  UPLOAD_BIN_MAX,
  formatLimit,
  summarizeDir,
  withLineNumbers,
  writeErrorHint,
  type ContentItem,
} from '../lib/code'
import { pickAnyFile } from '../lib/savefile'
import {
  CODE_PREFS_KEY,
  CODE_SIZES,
  DEFAULT_CODE_PREFS,
  dirUrl,
  entryUrl,
  fileStats,
  findHits,
  groupHitsByLine,
  parseCodePrefs,
  serializeCodePrefs,
  splitHighlight,
  stepCodeSize,
  stepHit,
  type CodePrefs,
} from '../lib/code-view'
import { copyText } from '../lib/clipboard'
import { queryBlame, type BlameRange } from '../lib/graphql'
import { baseName, formatBytes, pathSegments, shortDate } from '../lib/format'
import { mirrorImage } from '../lib/images'
import { openExternal } from '../lib/update'
import { PageHeader, PageState } from './PageHeader'
import { wantsDocView } from '../lib/routes'
import { ReadmeSheet } from './ReadmeSheet'
import type { Repo } from '../lib/types'
import { Icon } from './icons'

/** 读阅读偏好。隐私模式下 localStorage 会抛错，不能让它把整个页面搞崩 */
function readPrefs(): CodePrefs {
  try {
    return parseCodePrefs(localStorage.getItem(CODE_PREFS_KEY))
  } catch {
    return { ...DEFAULT_CODE_PREFS }
  }
}

function savePrefs(p: CodePrefs): void {
  try {
    localStorage.setItem(CODE_PREFS_KEY, serializeCodePrefs(p))
  } catch {
    /* 无痕模式写不进去，本次会话仍然生效 */
  }
}

/**
 * 图片文件预览。
 *
 * 和 README 里的图一个道理：加速前缀经常不通，只报「加载失败」等于让人放弃。
 * 先试加速地址，失败自动退回 raw.githubusercontent.com 原图，两次都不行才提示。
 * 独立组件是为了让 fallback 状态跟着文件切换自动重置（key 换掉就重建）。
 */
function FileImage(p: { raw: string; fast: string | null; alt: string; onFail: () => void }) {
  const [fallback, setFallback] = useState(!p.fast)
  return (
    <img
      src={fallback || !p.fast ? p.raw : p.fast}
      alt={p.alt}
      onError={() => {
        if (!fallback && p.fast) {
          setFallback(true)
          return
        }
        p.onFail()
      }}
    />
  )
}

/**
 * 代码浏览：一个组件同时处理「目录」和「文件」。
 *
 * 目录与文件的接口形状不同（数组 vs 对象），所以先问一次元信息再决定怎么渲染。
 * 进入子目录由上层压一条新路由，返回键自然退回上一级。
 */
export function CodePage(p: {
  client: GitHubClient | null
  owner: string
  repo: string
  path: string
  ref?: string
  mirror: string
  onBack: () => void
  onOpenDir: (path: string) => void
  onOpenFile: (path: string) => void
  onEdit: (path: string, sha: string) => void
  /** 把当前文件保存为离线副本 */
  onSaveOffline?: (path: string, content: string) => void
  /** 在当前目录新建文件：把目录带到编辑器里预填，省得手敲 `docs/` 前缀 */
  onNewFile: (dir: string) => void
  /** 只读模式（无令牌）：新建、上传、编辑这些写入入口全部收起 */
  readOnly?: boolean
  onPickRef: () => void
  /**
   * 看提交历史。传空串 = 整个仓库的历史，传路径 = 只看动过这个路径的提交。
   *
   * 以前只给了文件与子目录，根目录那颗按钮被 `p.path !== ''` 挡掉了 ——
   * 于是「整个仓库的提交历史」在界面上没有任何入口，只有 README 里
   * 恰好写了 `/commits` 链接才进得去。而 `CommitsPage` 本来就支持空 path
   * （标题会从「文件历史」变成「提交历史」），路由里 `path` 也是可选的，
   * 挡的只有这颗按钮。现在根目录也有 —— 那也是「仓库主页」最该有的一颗。
   */
  onHistory: (path: string) => void
  /**
   * md / 纯文本：默认渲染成文档，而不是逐行源码。
   *
   * 以前点进任何文件都走同一套代码视图，`## 安装` 就真的显示成 `## 安装`，
   * 用户的原话是「md 文件无法正常显示，只能显示代码形式」。
   * 想看源码不在页内做开关：那会让「源码」变成一种看得见却退不出的状态，
   * 改成从文档页右上角另开一层代码页（返回就回到文档）。
   */
  onOpenLink?: (href: string, probe?: boolean) => boolean
  /** 同仓库的另一个文档：直接换页面（见 ReadmeSheet 的 onOpenDoc） */
  onOpenDoc?: (d: { owner: string; repo: string; ref: string; path: string; hash: string }) => void
  onToast: (s: string) => void
  /**
   * 一进来就看源码，不要先渲染文档。
   *
   * 用于「文档页右上角的看源码」：那一跳的意图很明确，落回来又是一份渲染好
   * 的文档，等于按钮没生效。
   */
  startRaw?: boolean
  /** 从搜索结果跳进来时带的关键词：文件加载完自动打开查找栏并定位第一处 */
  initialFind?: string
  /** 文件操作面板 / 查找栏开着时，返回键先收它们，而不是退整个仓库页 */
  registerBack?: (fn: () => boolean) => () => void
  /** blame 的提交头点进去：打开这条提交。不传就只显示、不可点 */
  onOpenCommit?: (sha: string) => void
}) {
  const [kind, setKind] = useState<'dir' | 'file' | 'binary' | 'image' | 'unknown'>('unknown')
  const [items, setItems] = useState<ContentItem[]>([])
  const [file, setFile] = useState<{
    item: ContentItem
    text: string
    truncated: boolean
  } | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  /** 阅读偏好：字号与折行，落 localStorage，换文件不重置 */
  const [prefs, setPrefs] = useState<CodePrefs>(readPrefs)
  const [sheetOpen, setSheetOpen] = useState(false)
  /** 上传中：按钮转圈，避免连点两次传到一半又发一遍 */
  const [upBusy, setUpBusy] = useState(false)
  const [upErr, setUpErr] = useState<string | null>(null)
  const [findOpen, setFindOpen] = useState(false)
  /**
   * md 文件默认渲染成文档；想看逐行源码在这里切。
   *
   * 换文件时清回文档视图：这一份看了源码，下一份不该继承这个选择。
   */
  const [raw, setRaw] = useState(p.startRaw === true)
  const isDocFile = wantsDocView({
    kind: 'code',
    owner: p.owner,
    repo: p.repo,
    path: p.path,
  })
  // 换文件时清回文档视图：这一份看了源码，下一份不该继承这个选择。
  // 首帧不重置 —— 从文档页点「看源码」进来的那一跳，`startRaw` 要留住。
  const rawPath = useRef(p.path)
  useEffect(() => {
    if (rawPath.current === p.path) return
    rawPath.current = p.path
    setRaw(false)
  }, [p.path])
  /** 阅读器要一份完整的仓库对象；这里只用到归属与默认分支 */
  const docRepo = useMemo(
    () =>
      ({
        id: 0,
        name: p.repo,
        full_name: `${p.owner}/${p.repo}`,
        owner: p.owner,
        default_branch: p.ref || 'main',
      }) as unknown as Repo,
    [p.owner, p.repo, p.ref],
  )
  const [query, setQuery] = useState('')
  const [hitIdx, setHitIdx] = useState(0)
  const hitLineRef = useRef<HTMLDivElement | null>(null)
  /**
   * 逐行归属（blame）。开关只影响代码视图，进文档态自动失效。
   * 数据独立拉取、独立状态 —— 不塞进 `load()` 的 Promise.all，
   * 否则拿不到 blame 会把整个文件一起判失败。
   */
  const [blameOn, setBlameOn] = useState(false)
  const [blame, setBlame] = useState<BlameRange[] | null>(null)
  const [blameErr, setBlameErr] = useState<string | null>(null)
  const [blameLoading, setBlameLoading] = useState(false)
  /** 点「重试」时自增，触发下面那个 effect 重新拉 */
  const [blameSeq, setBlameSeq] = useState(0)

  useEffect(() => {
    if (!blameOn) {
      setBlame(null)
      setBlameErr(null)
      setBlameLoading(false)
      return
    }
    // 文档态（不显示代码行）不拉 blame，切到「看源码」时那个 raw 变了会再进来
    if (isDocFile && !raw) return
    if (!p.client || kind !== 'file') return
    if (!p.client.graphqlUrl) {
      setBlame(null)
      setBlameLoading(false)
      setBlameErr('blame 需要 GraphQL：当前线路不是官方 API 地址，换回官方线路再看')
      return
    }
    let cancelled = false
    setBlameLoading(true)
    setBlameErr(null)
    setBlame(null)
    void queryBlame(p.client, p.owner, p.repo, p.ref || 'HEAD', p.path).then((list) => {
      if (cancelled) return
      setBlameLoading(false)
      if (!list) {
        setBlameErr('拿不到逐行归属：接口没返回 blame 数据（文件太大或查询被拒），稍后重试')
        return
      }
      setBlame(list)
    })
    return () => {
      cancelled = true
    }
  }, [blameOn, blameSeq, p.client, p.owner, p.repo, p.ref, p.path, kind, file?.item.sha, isDocFile, raw])

  useEffect(() => {
    if ((!sheetOpen && !findOpen) || !p.registerBack) return
    return p.registerBack(() => {
      // 操作面板压在查找栏上面，先收它
      if (sheetOpen) {
        setSheetOpen(false)
        return true
      }
      setFindOpen(false)
      return true
    })
  }, [sheetOpen, findOpen, p.registerBack])

  const lines = useMemo(() => (file ? withLineNumbers(file.text) : []), [file])
  /** 行号 → 它归属的那一段（blame 关闭时恒为空表） */
  const blameAt = useMemo(() => {
    const m = new Map<number, BlameRange>()
    if (!blameOn || !blame) return m
    for (const r of blame) {
      const lo = Math.max(1, r.start)
      // 响应可能比实际行数长（文件被截断），只铺到真实最后一行
      const hi = Math.min(r.end, lines.length)
      for (let n = lo; n <= hi; n++) m.set(n, r)
    }
    return m
  }, [blameOn, blame, lines.length])
  const hits = useMemo(
    () =>
      findOpen
        ? findHits(
            lines.map((l) => l.text),
            query,
          )
        : [],
    [findOpen, lines, query],
  )
  const hitMap = useMemo(() => groupHitsByLine(hits), [hits])
  const curIndex = hits.length === 0 ? -1 : Math.min(Math.max(hitIdx, 0), hits.length - 1)
  const curHit = curIndex >= 0 ? hits[curIndex] : undefined

  // 换关键词后从第一处看起，别停在上一次的第 17 处
  useEffect(() => {
    setHitIdx(0)
  }, [query])

  // 搜索跳进来：文件到位后再开查找栏。放在 file 加载之后，
  // 否则 findHits 拿到的还是空行数组，计数会显示 0/0
  const seeded = useRef(false)
  useEffect(() => {
    if (seeded.current || !p.initialFind || !file) return
    seeded.current = true
    setQuery(p.initialFind)
    setFindOpen(true)
  }, [p.initialFind, file])

  // 当前命中滚到视野中间：手机上 2000 行文件里靠手动滑根本找不到
  useEffect(() => {
    if (!findOpen || !curHit) return
    hitLineRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [findOpen, curHit?.line, curHit?.start])

  const load = useCallback(
    async (silent = false) => {
      if (!p.client) {
        setLoading(false)
        return
      }
      if (!silent) setLoading(true)
      setError(null)
      try {
        const meta = await getMeta(p.client, p.owner, p.repo, p.path, p.ref)
        // 目录返回的是数组、文件返回对象 —— 这是 API 的形状差异，不是错误
        if (Array.isArray(meta)) {
          setItems(meta)
          setKind('dir')
          setFile(null)
        } else if (meta.type === 'dir') {
          const list = await listDir(p.client, p.owner, p.repo, p.path, p.ref)
          setItems(list)
          setKind('dir')
          setFile(null)
        } else if (isImagePath(meta.path)) {
          setFile({ item: meta, text: '', truncated: false })
          setKind('image')
        } else if (isBinaryPath(meta.path)) {
          setFile({ item: meta, text: '', truncated: false })
          setKind('binary')
        } else {
          const f = await getFile(p.client, p.owner, p.repo, p.path, p.ref)
          setFile(f)
          setKind('file')
        }
      } catch (err) {
        setError((err as Error).message)
      } finally {
        setLoading(false)
      }
    },
    [p.client, p.owner, p.repo, p.path, p.ref],
  )

  useEffect(() => {
    void load()
  }, [load])

  /**
   * 上传一个本地文件到当前目录。
   *
   * 只发一次 PUT：GitHub 的 contents 接口会把路径里缺的目录一起建出来，
   * 不需要先 MKCOL 之类的前置请求 —— 少一次调用就少一次配额。
   *
   * 传完 refresh 一次目录：新文件必须出现在列表里，这一步省不掉。
   * 但不预取文件内容，用户点进去时才读。
   */
  async function upload() {
    if (!p.client || upBusy) return
    setUpErr(null)
    const picked = await pickAnyFile(UPLOAD_BIN_MAX, formatLimit(UPLOAD_BIN_MAX))
    if (!picked.ok) {
      if (!picked.cancelled && picked.error) setUpErr(picked.error)
      return
    }
    const { name, base64 } = picked.file
    const target = joinPath(p.path, name)
    const binary = isBinaryName(name)
    setUpBusy(true)
    try {
      await putFile(p.client, p.owner, p.repo, {
        path: target,
        // 文本必须先还原成字符串：putFile 内部会按 UTF-8 重新编码，
        // 直接把 base64 走文本分支等于把它当成一串普通字符再编码一次
        content: binary ? base64 : decodeBase64Utf8(base64),
        ...(binary ? { encoding: 'base64' as const } : {}),
        message: uploadMessage(name, 'upload'),
        ...(p.ref ? { branch: p.ref } : {}),
      })
      p.onToast(`已上传 ${name}`)
      await load(true)
    } catch (err) {
      const status = (err as { status?: number }).status ?? 0
      setUpErr(writeErrorHint(target, status) ?? (err as Error).message)
    } finally {
      setUpBusy(false)
    }
  }

  const segs = pathSegments(p.path)
  const title = p.path ? baseName(p.path) : `${p.owner}/${p.repo}`

  /** 一键复制网页地址。成功才说「已复制」，失败给一条能走通的替代路径 */
  function copyLink(url: string, label: string) {
    void copyText(url).then((ok) =>
      p.onToast(ok ? `已复制 ${label}` : '复制失败，打开文件后可在「⋯」里长按地址'),
    )
  }

  /** 当前这一屏对应的地址：根目录给仓库首页，子目录给 tree */
  const dirLink = dirUrl(p.owner, p.repo, p.ref, p.path)

  return (
    <>
      <PageHeader
        title={title}
        sub={
          <span className="mono">
            {p.ref ?? '默认分支'}
            {kind === 'dir' ? ` · ${summarizeDir(items)}` : ''}
          </span>
        }
        onBack={p.onBack}
        right={
          <>
            <button
              className="icon-btn"
              onClick={() => p.onHistory(p.path)}
              aria-label={p.path ? '这个路径的提交历史' : '提交历史'}
            >
              <Icon name="clock" size={17} />
            </button>
            <button className="icon-btn" onClick={p.onPickRef} aria-label="切换分支">
              <Icon name="branch" size={17} />
            </button>
            <button className="icon-btn" onClick={() => void load(true)} aria-label="刷新">
              <Icon name="refresh" size={17} />
            </button>
          </>
        }
      />

      <div className="page" style={{ marginTop: 0 }}>
        {segs.length > 0 && (
          <div className="crumbs">
            <button className="crumb" onClick={() => p.onOpenDir('')}>
              {p.repo}
            </button>
            {segs.map((s, i) => (
              <span key={i} className="crumb-wrap">
                <span className="crumb-sep">/</span>
                <button
                  className="crumb"
                  onClick={() => p.onOpenDir(segs.slice(0, i + 1).join('/'))}
                  disabled={i === segs.length - 1 && kind === 'file'}
                >
                  {s}
                </button>
              </span>
            ))}
          </div>
        )}

        <PageState loading={loading} error={error} onRetry={() => void load()} />

        {!loading && !error && kind === 'dir' && (
          <>
            <div className="dirbar">
              {!p.readOnly && (
                <button className="btn ghost tiny" onClick={() => p.onNewFile(p.path)}>
                  <Icon name="plus" size={13} />
                  <span>新建文件</span>
                </button>
              )}
              {!p.readOnly && (
                <button className="btn ghost tiny" onClick={() => void upload()} disabled={upBusy}>
                  <Icon name={upBusy ? 'clock' : 'upload'} size={13} />
                  <span>{upBusy ? '上传中…' : '上传文件'}</span>
                </button>
              )}
              <button
                className="btn ghost tiny dir-copy"
                onClick={() => copyLink(dirLink, '本页链接')}
                aria-label="复制本页链接"
              >
                <Icon name="link" size={13} />
                <span>复制链接</span>
              </button>
            </div>
            {upErr && <div className="errline">{upErr}</div>}
            {items.length === 0 && <div className="empty">这个目录是空的</div>}
            <div className="rows">
              {items.map((it) => (
                <div
                  key={it.path}
                  role="button"
                  tabIndex={0}
                  className="row file-row"
                  onClick={() => (it.type === 'dir' ? p.onOpenDir(it.path) : p.onOpenFile(it.path))}
                >
                  <span className="file-ic">
                    <Icon
                      name={it.type === 'dir' ? 'folder' : it.type === 'submodule' ? 'package' : 'file'}
                      size={16}
                    />
                  </span>
                  <span className="row-main">
                    <span className="row-l1">
                      <span className="row-name ellipsis">{it.name}</span>
                    </span>
                    <span className="row-meta">
                      {it.type === 'dir'
                        ? '目录'
                        : it.type === 'submodule'
                          ? '子模块'
                          : it.type === 'symlink'
                            ? '软链接'
                            : `${formatBytes(it.size ?? 0)} · ${languageOf(it.path)}`}
                    </span>
                  </span>
                  <button
                    className="icon-btn row-copy"
                    onClick={(e) => {
                      e.stopPropagation()
                      copyLink(
                        entryUrl(
                          p.owner,
                          p.repo,
                          p.ref,
                          it.path,
                          it.type === 'dir' ? 'dir' : 'file',
                          it.html_url,
                        ),
                        `${it.name} 的链接`,
                      )
                    }}
                    aria-label={`复制 ${it.name} 的链接`}
                  >
                    <Icon name="link" size={14} />
                  </button>
                  {it.type !== 'dir' && !p.readOnly && (
                    <button
                      className="icon-btn"
                      onClick={(e) => {
                        e.stopPropagation()
                        p.onEdit(it.path, it.sha)
                      }}
                      aria-label={`编辑 ${it.name}`}
                    >
                      <Icon name="edit" size={15} />
                    </button>
                  )}
                  <Icon name="chevron" size={13} className="linkrow-arrow" />
                </div>
              ))}
            </div>
          </>
        )}

        {/*
          md / 纯文本：默认把正文交给阅读器渲染成文档。
          这一层只在「从仓库文件列表点进来」时命中 —— 在自述里一路点下去不会
          走到这儿，那一路是 App 层直接换 doc 路由，不会重新挂载本组件。
        */}
        {!loading && !error && kind === 'file' && file && isDocFile && !raw && (
          <>
            <div className="filebar">
              <span className="mono ellipsis">
                {file.item.path} · 文档 · {formatBytes(file.item.size)}
              </span>
              <button className="icon-btn" onClick={() => setRaw(true)} aria-label="看源码" title="看源码">
                <Icon name="terminal" size={16} />
              </button>
              <button className="icon-btn" onClick={() => setSheetOpen(true)} aria-label="更多操作">
                <Icon name="dots" size={16} />
              </button>
              {p.onSaveOffline && file.text && (
                <button
                  className="btn ghost tiny"
                  onClick={() => p.onSaveOffline?.(file.item.path, file.text)}
                  aria-label="保存为离线副本"
                >
                  离线
                </button>
              )}
              {!p.readOnly && (
                <button className="btn ghost tiny" onClick={() => p.onEdit(file.item.path, file.item.sha)}>
                  <Icon name="edit" size={13} />
                  编辑
                </button>
              )}
            </div>
            <ReadmeSheet
              repo={docRepo}
              client={p.client}
              mirror={p.mirror}
              autoTranslate={false}
              channel="auto"
              target="zh-CN"
              azureKey=""
              store={null}
              doc={{ path: p.path, ref: p.ref }}
              onClose={() => p.onBack()}
              onOpenDoc={p.onOpenDoc}
              onOpenLink={p.onOpenLink}
              onOpenSource={() => setRaw(true)}
              onToast={p.onToast}
            />
          </>
        )}

        {!loading && !error && kind === 'file' && file && (!isDocFile || raw) && (
          <>
            <div className="filebar">
              <span className="mono ellipsis">
                {file.item.path} · {languageOf(file.item.path)} · {formatBytes(file.item.size)}
              </span>
              <button
                className="icon-btn"
                onClick={() => setBlameOn((on) => !on)}
                aria-label="逐行归属"
                title="逐行归属（blame）"
                style={blameOn ? { color: 'var(--blue)' } : undefined}
              >
                <Icon name="user" size={16} />
              </button>
              <button
                className="icon-btn"
                onClick={() => {
                  setFindOpen((on) => !on)
                  if (findOpen) setQuery('')
                }}
                aria-label="文件内查找"
                style={findOpen ? { color: 'var(--blue)' } : undefined}
              >
                <Icon name="search" size={16} />
              </button>
              <button className="icon-btn" onClick={() => setSheetOpen(true)} aria-label="更多操作">
                <Icon name="dots" size={16} />
              </button>
              {isDocFile && (
                <button className="btn ghost tiny" onClick={() => setRaw(false)}>
                  <Icon name="book" size={13} />
                  看文档
                </button>
              )}
              {!p.readOnly && (
                <button className="btn ghost tiny" onClick={() => p.onEdit(file.item.path, file.item.sha)}>
                  <Icon name="edit" size={13} />
                  编辑
                </button>
              )}
            </div>

            {findOpen && (
              <div className="findbar">
                <Icon name="search" size={13} />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="在这个文件里找"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  autoFocus
                />
                <span className={`find-count${query && hits.length === 0 ? ' none' : ''}`}>
                  {query ? (hits.length === 0 ? '无匹配' : `${curIndex + 1}/${hits.length}`) : ''}
                </span>
                <button
                  className="icon-btn"
                  disabled={hits.length === 0}
                  onClick={() => setHitIdx(stepHit(curIndex, hits.length, -1))}
                  aria-label="上一处"
                >
                  <Icon name="chevron" size={15} style={{ transform: 'rotate(180deg)' }} />
                </button>
                <button
                  className="icon-btn"
                  disabled={hits.length === 0}
                  onClick={() => setHitIdx(stepHit(curIndex, hits.length, 1))}
                  aria-label="下一处"
                >
                  <Icon name="chevron" size={15} />
                </button>
                <button
                  className="icon-btn"
                  onClick={() => {
                    setFindOpen(false)
                    setQuery('')
                  }}
                  aria-label="关闭查找"
                >
                  <Icon name="close" size={15} />
                </button>
              </div>
            )}

            {file.truncated && <div className="warnbox slim">文件太大，只显示了前一部分</div>}
            {blameOn && blameLoading && (
              <div className="hint" style={{ padding: '8px 16px 0' }}>
                正在查逐行归属…
              </div>
            )}
            {blameOn && !blameLoading && blameErr && (
              <div className="warnbox slim">
                {blameErr}
                <button className="warn-retry" onClick={() => setBlameSeq((n) => n + 1)}>
                  重试
                </button>
              </div>
            )}
            {blameOn && !blameLoading && blame && blame.length === 0 && (
              <div className="hint" style={{ padding: '8px 16px 0' }}>
                这个文件没有逐行归属信息
              </div>
            )}
            <div
              className={`codeview${prefs.wrap ? ' wrap' : ''}${blameOn ? ' has-blame' : ''}`}
              style={{ fontSize: `${prefs.size}px` }}
            >
              {lines.map((l, i) => {
                const onLine = hitMap.get(i)
                const isCur = curHit?.line === i
                const br = blameAt.get(l.no)
                // 只有一段的第一行才出段头，不然每行都重复同一串信息
                const prev = blameOn && l.no > 1 ? blameAt.get(l.no - 1) : undefined
                const head = blameOn && br && (!prev || prev.start !== br.start) ? br : null
                return (
                  <Fragment key={l.no}>
                    {head && (
                      <div
                        className={`blame-head${p.onOpenCommit && head.sha ? ' link' : ''}`}
                        role={p.onOpenCommit && head.sha ? 'button' : undefined}
                        tabIndex={p.onOpenCommit && head.sha ? 0 : undefined}
                        onClick={p.onOpenCommit && head.sha ? () => p.onOpenCommit?.(head.sha) : undefined}
                        onKeyDown={
                          p.onOpenCommit && head.sha
                            ? (e) => {
                                if (e.key !== 'Enter' && e.key !== ' ') return
                                e.preventDefault()
                                p.onOpenCommit?.(head.sha)
                              }
                            : undefined
                        }
                      >
                        <span
                          className="blame-dot"
                          style={{
                            background: `color-mix(in srgb, var(--blue) ${Math.round(
                              100 - ((head.age - 1) / 9) * 75,
                            )}%, transparent)`,
                          }}
                        />
                        <span className="blame-sha mono">{head.sha.slice(0, 7) || '—'}</span>
                        <span className="blame-sub ellipsis">
                          {head.author || '未知'} ·{' '}
                          {shortDate(head.date ? new Date(head.date).toISOString() : null)}
                          {head.headline ? ` · ${head.headline}` : ''}
                        </span>
                      </div>
                    )}
                    <div
                      className={`code-line${onLine ? ' has-hit' : ''}${isCur ? ' cur-hit' : ''}${
                        br ? ' blame-row' : ''
                      }`}
                      ref={isCur ? hitLineRef : undefined}
                      style={
                        br && !onLine && !isCur
                          ? {
                              // age 1 最新（强调色）→ 10 最旧（淡出到透明），与 tentako 的 lerp 同向
                              background: `color-mix(in srgb, var(--blue) ${Math.round(
                                20 - ((br.age - 1) / 9) * 16,
                              )}%, transparent)`,
                            }
                          : undefined
                      }
                    >
                      <span className="code-no">{l.no}</span>
                      <span className="code-text">
                        {onLine
                          ? splitHighlight(l.text, onLine).map((seg, k) =>
                              seg.hit ? (
                                <mark key={k} className="hit">
                                  {seg.text}
                                </mark>
                              ) : (
                                <span key={k}>{seg.text}</span>
                              ),
                            )
                          : l.text || '\u00a0'}
                      </span>
                    </div>
                  </Fragment>
                )
              })}
            </div>
          </>
        )}

        {!loading && !error && kind === 'image' && file && (
          <>
            <div className="filebar">
              <span className="mono ellipsis">
                {file.item.path} · {formatBytes(file.item.size)}
              </span>
              <button className="icon-btn" onClick={() => setSheetOpen(true)} aria-label="更多操作">
                <Icon name="dots" size={16} />
              </button>
            </div>
            <div className="imgview">
              <FileImage
                key={file.item.path}
                raw={file.item.download_url ?? ''}
                fast={mirrorImage(file.item.download_url ?? '', p.mirror)}
                alt={file.item.name}
                onFail={() => p.onToast('图片加载失败：加速站与原图都没通')}
              />
              <div className="hint" style={{ textAlign: 'center', marginTop: 10 }}>
                {file.item.path} · {formatBytes(file.item.size)}
              </div>
            </div>
          </>
        )}

        {!loading && !error && kind === 'binary' && file && (
          <>
            <div className="filebar">
              <span className="mono ellipsis">
                {file.item.path} · {formatBytes(file.item.size)}
              </span>
              <button className="icon-btn" onClick={() => setSheetOpen(true)} aria-label="更多操作">
                <Icon name="dots" size={16} />
              </button>
            </div>
            <div className="empty">
              <b>二进制文件</b>
              这类文件（{formatBytes(file.item.size)}
              ）没法在手机上按文本打开，用右上「⋯」里的「下载原文件」交给系统应用打开。
            </div>
          </>
        )}

        {/* 操作面板对文本、图片、二进制共用：链接、下载、历史都不依赖文件能否按文本读 */}
        {sheetOpen && file && !loading && !error && (
          <div className="mask" onClick={() => setSheetOpen(false)}>
            <div className="sheet" onClick={(e) => e.stopPropagation()}>
              <div className="handle" />
              <div className="sheet-head">
                <div style={{ minWidth: 0 }}>
                  <div className="sheet-title ellipsis">{file.item.name}</div>
                  <div className="sheet-sub mono ellipsis">
                    {kind === 'file' ? `${fileStats(file.text).lines} 行 · ` : ''}
                    {formatBytes(file.item.size)} · {languageOf(file.item.path)}
                  </div>
                </div>
                <div className="spacer" />
                <button className="icon-btn" onClick={() => setSheetOpen(false)} aria-label="关闭">
                  <Icon name="close" size={17} />
                </button>
              </div>

              {kind === 'file' && (
                <button
                  className="linkrow"
                  onClick={() => {
                    void copyText(file.text).then((ok) =>
                      p.onToast(
                        ok
                          ? `已复制 ${fileStats(file.text).lines} 行${file.truncated ? '（仅已加载部分）' : ''}`
                          : '复制失败，长按代码手动选择',
                      ),
                    )
                    setSheetOpen(false)
                  }}
                >
                  <Icon name="copy" size={16} />
                  <span className="linkrow-main">
                    <b>复制文件内容</b>
                    <i>
                      整份文本进剪贴板
                      {file.truncated ? '（当前只加载了前一部分）' : ''}
                    </i>
                  </span>
                </button>
              )}

              <button
                className="linkrow"
                onClick={() => {
                  const url = entryUrl(p.owner, p.repo, p.ref, file.item.path, 'file', file.item.html_url)
                  void copyText(url).then((ok) => p.onToast(ok ? '已复制文件链接' : '复制失败'))
                  setSheetOpen(false)
                }}
              >
                <Icon name="link" size={16} />
                <span className="linkrow-main">
                  <b>复制文件链接</b>
                  <i>{entryUrl(p.owner, p.repo, p.ref, file.item.path, 'file', file.item.html_url)}</i>
                </span>
              </button>

              <button
                className="linkrow"
                onClick={() => {
                  void copyText(`${p.owner}/${p.repo}/${file.item.path}`).then((ok) =>
                    p.onToast(ok ? '已复制路径' : '复制失败'),
                  )
                  setSheetOpen(false)
                }}
              >
                <Icon name="repo" size={16} />
                <span className="linkrow-main">
                  <b>复制仓库内路径</b>
                  <i>{file.item.path}</i>
                </span>
              </button>

              <button
                className="linkrow"
                onClick={() => {
                  const raw = file.item.download_url
                  const target = raw ? (mirrorImage(raw, p.mirror) ?? raw) : null
                  setSheetOpen(false)
                  if (!target) {
                    p.onToast('这个文件没有直链，用「在浏览器打开」再保存')
                    return
                  }
                  void openExternal(target)
                }}
              >
                <Icon name="download" size={16} />
                <span className="linkrow-main">
                  <b>下载原文件</b>
                  <i>交给系统浏览器下载，图片与二进制走这里</i>
                </span>
              </button>

              <button
                className="linkrow"
                onClick={() => {
                  setSheetOpen(false)
                  p.onHistory(file.item.path)
                }}
              >
                <Icon name="clock" size={16} />
                <span className="linkrow-main">
                  <b>这个文件的提交历史</b>
                  <i>只列出动过这个路径的提交</i>
                </span>
              </button>

              {kind === 'file' && (
                <div className="sheet-sec">
                  <div className="sizerow">
                    <span className="sheet-sec-label" style={{ flex: 1 }}>
                      字号
                    </span>
                    <button
                      className="sizebtn"
                      disabled={prefs.size === CODE_SIZES[0]}
                      onClick={() => {
                        const next = {
                          ...prefs,
                          size: stepCodeSize(prefs.size, -1),
                        }
                        setPrefs(next)
                        savePrefs(next)
                      }}
                      aria-label="缩小字号"
                    >
                      A−
                    </button>
                    <span className="sizeval mono">{prefs.size}</span>
                    <button
                      className="sizebtn"
                      disabled={prefs.size === CODE_SIZES[CODE_SIZES.length - 1]}
                      onClick={() => {
                        const next = {
                          ...prefs,
                          size: stepCodeSize(prefs.size, 1),
                        }
                        setPrefs(next)
                        savePrefs(next)
                      }}
                      aria-label="放大字号"
                    >
                      A+
                    </button>
                  </div>
                  <label className="tglrow">
                    <span className="tgl-main">
                      <b>长行折行</b>
                      <i>关掉就横向滚动，和 GitHub 网页一致</i>
                    </span>
                    <input
                      type="checkbox"
                      className="tgl"
                      checked={prefs.wrap}
                      onChange={(e) => {
                        const next = { ...prefs, wrap: e.target.checked }
                        setPrefs(next)
                        savePrefs(next)
                      }}
                    />
                  </label>
                </div>
              )}

              {kind === 'file' && !p.readOnly && (
                <div className="btnrow" style={{ paddingBottom: 22 }}>
                  <button
                    className="btn primary"
                    onClick={() => {
                      setSheetOpen(false)
                      p.onEdit(file.item.path, file.item.sha)
                    }}
                  >
                    <Icon name="edit" size={14} />
                    编辑这个文件
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </>
  )
}

/** 单文件编辑器：新建与修改共用一个界面 */
export function FileEditor(p: {
  client: GitHubClient | null
  owner: string
  repo: string
  path: string
  ref?: string
  sha?: string
  /**
   * 新建而不是编辑。默认由 `path` 是否为空推断；
   * 但从目录里点「新建」会带上目录（如 `docs`），非空也还是新建。
   */
  isNew?: boolean
  onBack: () => void
  onSaved: (message: string) => void
  onToast: (s: string) => void
}) {
  const isNew = p.isNew ?? !p.path
  /**
   * 新建时 `p.path` 是所在目录，预填成 `docs/` 让用户接着敲文件名；
   * 编辑时原样显示，且输入框是禁用的（改路径等于新建另一个文件）。
   */
  const [path, setPath] = useState(isNew && p.path ? `${p.path.replace(/\/+$/, '')}/` : p.path)
  const [content, setContent] = useState('')
  const [message, setMessage] = useState(isNew ? '创建文件' : `更新 ${baseName(p.path)}`)
  const [loading, setLoading] = useState(!isNew)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    if (isNew || !p.client) {
      setLoading(false)
      return
    }
    void (async () => {
      try {
        const f = await getFile(p.client!, p.owner, p.repo, p.path, p.ref)
        if (!alive) return
        setContent(f.text)
      } catch (err) {
        if (alive) setError((err as Error).message)
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => {
      alive = false
    }
  }, [p.client, p.owner, p.repo, p.path, p.ref, isNew])

  async function save() {
    if (!p.client || busy) return
    const bad = checkNewPath(path)
    if (bad) {
      setError(bad)
      return
    }
    if (!message.trim()) {
      setError('提交信息不能为空')
      return
    }
    setBusy(true)
    setError(null)
    try {
      // 去掉用户可能顺手敲进去的首斜杠：GitHub 会把它当成字面路径建目录
      const target = path.trim().replace(/^\/+/, '')
      await putFile(p.client, p.owner, p.repo, {
        path: target,
        content,
        message: message.trim(),
        ...(p.sha ? { sha: p.sha } : {}),
        ...(p.ref ? { branch: p.ref } : {}),
      })
      p.onSaved(message.trim())
    } catch (err) {
      const status = (err as { status?: number }).status ?? 0
      setError(writeErrorHint(path, status) ?? (err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (!p.client || !p.sha || busy) return
    setBusy(true)
    setError(null)
    try {
      await deleteFile(p.client, p.owner, p.repo, {
        path: p.path,
        message: message.trim() || `删除 ${baseName(p.path)}`,
        sha: p.sha,
        ...(p.ref ? { branch: p.ref } : {}),
      })
      p.onSaved('已删除文件')
    } catch (err) {
      const status = (err as { status?: number }).status ?? 0
      setError(writeErrorHint(p.path, status) ?? (err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PageHeader
        title={isNew ? '新建文件' : `编辑 ${baseName(p.path)}`}
        sub={
          <span className="mono">
            {p.owner}/{p.repo}
            {p.ref ? ` · ${p.ref}` : ''}
          </span>
        }
        onBack={p.onBack}
      />

      <div className="page" style={{ marginTop: 0 }}>
        <PageState loading={loading} error={error} />

        {!loading && (
          <>
            <div className="field" style={{ margin: '12px 16px 0' }}>
              <label>文件路径</label>
              <input
                className="input mono"
                value={path}
                onChange={(e) => setPath(e.target.value)}
                placeholder="src/index.ts"
                disabled={!isNew}
              />
            </div>

            <div className="field" style={{ margin: '12px 16px 0' }}>
              <label>内容</label>
              <textarea
                className="textarea mono"
                rows={14}
                value={content}
                onChange={(e) => setContent(e.target.value)}
                spellCheck={false}
              />
            </div>

            <div className="field" style={{ margin: '12px 16px 0' }}>
              <label>提交信息</label>
              <input className="input" value={message} onChange={(e) => setMessage(e.target.value)} />
            </div>

            <div className="btnrow" style={{ paddingBottom: 24 }}>
              <button className="btn primary" disabled={busy} onClick={() => void save()}>
                <Icon name="check" size={14} />
                {busy ? '提交中…' : '提交'}
              </button>
              {!isNew && p.sha && (
                <button className="btn ghost danger" disabled={busy} onClick={() => void remove()}>
                  <Icon name="trash" size={14} />
                  删除
                </button>
              )}
            </div>

            <div className="hint" style={{ padding: '0 16px 24px' }}>
              提交会直接写到 {p.ref ?? '默认分支'}。写 `.github/workflows/` 下的文件需要令牌带 workflow 权限，
              缺权限时 GitHub 返回的是 404 而不是 403。
            </div>
          </>
        )}
      </div>
    </>
  )
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { githubUrlAt } from '../lib/mirrors'
import type { GitHubClient } from '../lib/api'
import { rawBase } from '../lib/images'
import { copyText } from '../lib/clipboard'
import { baseName } from '../lib/format'
import { inlineGuard } from '../lib/linkguard'
import { parseMarkdown, type Block } from '../lib/markdown'
import { docRefFromHref, type LinkContext } from '../lib/mdlink'
import type { Route } from '../lib/routes'
import { looksChinese, resetForDoc, type ReadmeFile } from '../lib/readme'
import { activeHeading, anchorIndexOf, buildToc, tocAnchor, tocIndent } from '../lib/toc'
import {
  TARGET_LANGS,
  translateBlocks,
  type TargetLang,
  type TranslateChannel,
  type TranslationStore,
} from '../lib/translate'
import type { Repo } from '../lib/types'
import { MdImage } from './MdImage'
import { Icon } from './icons'
import { Table } from './MarkdownView'
import { SpanText } from './SpanText'

interface Props {
  repo: Repo
  client: GitHubClient | null
  /**
   * 就地换读的那份文档（`doc` 路由）。为空时读仓库的 README —— 弹层模式。
   *
   * 有它的时候组件**不包 mask / sheet**：外面已经是一整页，再套一层弹层会出现
   * 「页面里浮着一个面板」。同一份组件两种用法，是为了让「在自述里点一个 md」
   * 和「点开项目自述」共用同一套渲染、翻译、目录，不各写一遍。
   */
  doc?: { path: string; ref?: string; anchor?: string; scroll?: number } | null
  /** 下载/网页加速前缀，网页版走它而不是 github.com */
  mirror: string
  /** 设置里「自动翻译自述」的开关 */
  autoTranslate: boolean
  channel: TranslateChannel
  /** 译文语言 */
  target: TargetLang
  /** 微软翻译密钥；有值时一次能翻整段 */
  azureKey: string
  store: TranslationStore | null
  /** GitHub 链接在 App 内打开：给路由就跳页面，不给就全走外部浏览器 */
  onOpenRoute?: (r: Route) => void
  onClose: () => void
  onToast: (msg: string) => void
  /** 看这份文档的源码（走 code 路由）；不传就不显示这个按钮 */
  onOpenSource?: (path: string) => void
  /**
   * 正文里的链接被点了。返回 true 表示外层已经处理（就地换文档、压 code 路由），
   * 渲染层不必再走默认的 route / 系统浏览器。
   *
   * 只有 doc 模式需要：那时页面是整页的，点同仓库的另一个 md 要留在同一个
   * 阅读器里换内容；弹层模式照旧按 route 走。
   */
  onOpenLink?: (href: string, probe?: boolean) => boolean
  /**
   * 点了同仓库的另一个文档，外层直接换页（不是「就地换内容」）。
   *
   * 传了它就不再走 onOpenLink：两条路的区别只在于「谁来决定栈怎么变」——
   * 整页阅读时外层知道自己是第几层，换内容更直接；嵌在代码页里时由 App
   * 统一接管整页路由。
   */
  onOpenDoc?: (d: { owner: string; repo: string; ref: string; path: string; hash: string }) => void
}

type View = 'zh' | 'source'

function renderBlock(
  b: Block,
  key: number,
  showCode: boolean,
  mirror: string,
  ctx: LinkContext,
  onAnchor: (id: string) => void,
  onRoute?: (r: Route) => void,
) {
  /**
   * 链接被点：外层想接管就地换文档，就在 href 这一层先问一次。
   *
   * `probe` 必须原样往下传：SpanText 在**渲染期**也会调一次来判断「渲染成
   * 文字还是按钮」，那一趟只能问、不能跳。这里少传一个参数，外层就当成真
   * 点击处理了 —— 表现是「文档一铺出来就自己点走了正文里那条链接」。
   */
  const onHref = (href: string, probe?: boolean) =>
    (ctx as LinkContext & { onHref?: (h: string, probe?: boolean) => boolean }).onHref?.(href, probe) ?? false
  const rich = (x: Extract<Block, { kind: 'h' | 'p' | 'li' | 'quote' }>) => (
    <SpanText
      text={x.text}
      spans={x.spans}
      spansFor={x.spansFor}
      ctx={ctx}
      onAnchor={onAnchor}
      onRoute={onRoute}
      onHref={onHref}
    />
  )

  switch (b.kind) {
    case 'h':
      return (
        <div className={`md-h md-h${Math.min(b.level, 4)}`} key={key} id={tocAnchor(key)}>
          {rich(b)}
        </div>
      )
    case 'p':
      return (
        <p className="md-p" key={key}>
          {rich(b)}
        </p>
      )
    case 'li':
      return (
        <div className={`md-li d${b.depth}`} key={key}>
          <span className="md-bullet">{b.ordered ? '·' : '•'}</span>
          <span>{b.text ? rich(b) : '\u00a0'}</span>
        </div>
      )
    case 'quote':
      return (
        <div className="md-quote" key={key}>
          {rich(b)}
        </div>
      )
    case 'code':
      return showCode ? (
        <pre className="md-code" key={key}>
          {b.text}
        </pre>
      ) : null
    case 'hr':
      return <div className="md-hr" key={key} />
    case 'img':
      return <MdImage key={key} b={b} mirror={mirror} />
    case 'table':
      return <Table key={key} b={b} ctx={ctx} onAnchor={onAnchor} onRoute={onRoute} />
    default:
      return null
  }
}

export function ReadmeSheet(p: Props) {
  /**
   * 弹层模式下「就地换读」的那一份。
   *
   * 整页阅读时外层已经用 `doc` 路由说清了看的是哪份；弹层没有路由可挂，
   * 在自述里点开 `docs/guide.md` 只能自己记一笔 —— 否则要么跳走整页、
   * 要么看着没反应。返回（收起弹层）时它跟着组件一起消失，不需要额外复位。
   */
  const [localDoc, setLocalDoc] = useState<{ path: string; ref?: string } | null>(null)
  /** 当前这份文档的身份：整页看 `p.doc`，弹层看 `localDoc` */
  const curDoc = p.doc ?? localDoc
  const owner = p.repo.owner
  const name = p.repo.name

  const [file, setFile] = useState<ReadmeFile | null>(null)
  const [blocks, setBlocks] = useState<Block[]>([])
  /** 仓库自带的中文版 README（作者自己写的译文，优先于机翻） */
  const [zhFile, setZhFile] = useState<ReadmeFile | null>(null)
  const [zhBlocks, setZhBlocks] = useState<Block[]>([])
  const [translated, setTranslated] = useState<Block[] | null>(null)
  const [view, setView] = useState<View>('zh')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [translating, setTranslating] = useState(false)
  const [progress, setProgress] = useState({ done: 0, total: 0 })
  const [translateError, setTranslateError] = useState<string | null>(null)
  /** 下一批从哪开始、还剩多少段：长 README 分批判，不静悄悄漏掉后半 */
  const [pending, setPending] = useState({ next: 0, remaining: 0 })
  /** 已翻好的块：续翻时要在这份基础上改，否则前一批的译文会被原文覆盖 */
  const translatedRef = useRef<Block[] | null>(null)
  /** 只跑一次的翻译；用户手动重试时会清掉 */
  const startedRef = useRef(false)

  const applyTranslated = useCallback((next: Block[]) => {
    translatedRef.current = next
    setTranslated(next)
  }, [])

  const seemsChinese = useMemo(() => (file ? looksChinese(file.text) : false), [file])

  const doTranslate = useCallback(
    async (source: Block[], skip = 0) => {
      if (!p.store) return
      setTranslating(true)
      setTranslateError(null)
      setProgress({ done: 0, total: 0 })
      // 续翻时接在已翻结果后面；首次先把原文铺满，翻好一段替换一段
      const base =
        skip > 0 && translatedRef.current ? translatedRef.current : source.map((b) => ({ ...b }))
      if (skip === 0) applyTranslated(base)
      try {
        // Edge 与微软单次都能吞整段，批量和并发可以开大；MyMemory 要克制，否则被限流
        const bulk = !!p.azureKey.trim() || p.channel === 'edge' || p.channel === 'auto'
        const res = await translateBlocks(base, {
          channel: p.channel,
          store: p.store,
          target: p.target,
          azureKey: p.azureKey,
          maxBlocks: bulk ? 40 : 20,
          concurrency: bulk ? 6 : 3,
          skip,
          // 行内结构拆成片段送翻、本地拼回：链接地址与顺序不经过通道，
          // 通道再怎么写坏占位符也顶不掉链接（v1.1.1 起不再用 ⟦⟧）
          guard: inlineGuard<Block>(p.target),
          onProgress: (done, total) => setProgress({ done, total }),
          onBlock: (index, block) => {
            const cur = translatedRef.current
            if (!cur) return
            applyTranslated(cur.map((b, i) => (i === index ? block : b)))
          },
        })
        applyTranslated(res.blocks)
        setPending({ next: res.next, remaining: res.remaining })
        if (res.translated === 0 && skip === 0) {
          setView('source')
          if (res.total > 0) setTranslateError('所有段落都没翻成功，网络可能不通，先看原文吧')
        } else if (res.translated < res.total) {
          // 部分失败也要说清楚，否则用户只会看到「怎么还有几段英文」
          setTranslateError(
            `有 ${res.total - res.translated} 段没翻成（免费通道容易限流），点重试只补翻这些段`,
          )
        }
      } catch (err) {
        setTranslateError((err as Error).message)
        setView('source')
      } finally {
        setTranslating(false)
      }
    },
    [p.channel, p.store, p.target, p.azureKey, applyTranslated],
  )

  /**
   * 拉文档。
   *
   * `doc` 有值时按路径读那一份（在自述里点进来的另一个 md），没有时读仓库 README。
   * 两条路最后都落到 `parseMarkdown(原文)` —— 这就是「md 显示成代码」的修法：
   * 以前点进去走的是 CodePage，那边把每一行当代码行渲染，`## 标题` 就真的
   * 显示成 `## 标题`。内容本身没坏，是展示的地方选错了。
   */
  const load = useCallback(
    async (fresh = false) => {
      if (!p.client) return
      setLoading(true)
      setError(null)
      startedRef.current = false
      setTranslated(null)
      translatedRef.current = null
      setPending({ next: 0, remaining: 0 })
      setZhFile(null)
      setZhBlocks([])
      try {
        const path = curDoc?.path ?? null
        const f = path
          ? await p.client.readmeAt(owner, name, path)
          : (await p.client.readme(owner, name, fresh)).data
        setFile(f)
        if (!f) {
          setBlocks([])
          setError(path ? '这个文件读不到，可能已被改名或删除' : null)
          return
        }
        const parsed = parseMarkdown(f.text, {
          maxBlocks: 300,
          imageBase: rawBase(owner, name, p.repo.default_branch, f.path),
        })
        setBlocks(parsed)
        setView('source')
        // 原文本来就是中文，直接看原文
        if (looksChinese(f.text)) return

        // 只给「仓库自述」找自带的中文版：从自述点进去的别的文档（CHANGELOG、
        // 贡献指南）没有对应的中文版，去找只会多打一次目录请求
        if (path) {
          if (p.autoTranslate) {
            startedRef.current = true
            setView('zh')
            void doTranslate(parsed)
          }
          return
        }

        // 仓库带了中文版就直接显示：作者自己翻的，比机翻准，也不花翻译额度
        const zh = await p.client.chineseReadme(owner, name, f)
        if (zh && looksChinese(zh.text)) {
          setZhFile(zh)
          setZhBlocks(
            parseMarkdown(zh.text, {
              maxBlocks: 300,
              imageBase: rawBase(owner, name, p.repo.default_branch, zh.path),
            }),
          )
          setView('zh')
          return
        }
        if (p.autoTranslate) {
          startedRef.current = true
          setView('zh')
          void doTranslate(parsed)
        }
      } catch (err) {
        setError((err as Error).message)
      } finally {
        setLoading(false)
      }
    },
    [p.client, p.autoTranslate, p.repo.default_branch, curDoc?.path, owner, name, doTranslate],
  )

  /**
   * 换了一份文档：把上一份的译文、进度、错误全部清掉，再拉新的。
   *
   * 阅读器是常驻组件 —— 在自述里一路点下去，实例始终是同一个，不清就会
   * 「新文档上盖着旧文档的译文」。刷新同一份文件时不清（要保住译文）。
   */
  const loadedPathRef = useRef<string | null>(null)
  useEffect(() => {
    const path = curDoc?.path ?? null
    const reset = resetForDoc(loadedPathRef.current, path ?? '<readme>')
    if (reset) {
      setFile(reset.file)
      setBlocks(reset.blocks)
      setZhBlocks(reset.zhBlocks)
      setTranslated(reset.translated)
      setTranslateError(reset.translateError)
      setPending(reset.pending)
      setView(reset.view)
    }
    loadedPathRef.current = path ?? '<readme>'
    void load()
    // 只在打开时 / 换了文件时拉一次；同文件刷新走按钮
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [curDoc?.path])

  const shown = view === 'zh' ? (zhFile ? zhBlocks : (translated ?? blocks)) : blocks

  /** 目录跟着当前显示的这份走：切到原文就是原文的标题结构 */
  const toc = useMemo(() => buildToc(shown), [shown])
  const [tocOpen, setTocOpen] = useState(false)
  const [tocActive, setTocActive] = useState(0)
  const boxRef = useRef<HTMLDivElement>(null)

  /** 标题相对滚动容器的 y 坐标；拿不到的排到最后，不参与高亮 */
  const headingOffsets = useCallback(() => {
    const box = boxRef.current
    if (!box) return []
    const base = box.getBoundingClientRect().top - box.scrollTop
    return toc.map((t) => {
      const el = document.getElementById(tocAnchor(t.index))
      return el ? el.getBoundingClientRect().top - base : Number.MAX_SAFE_INTEGER
    })
  }, [toc])

  const jumpTo = useCallback((index: number) => {
    const el = document.getElementById(tocAnchor(index))
    const box = boxRef.current
    setTocOpen(false)
    if (!el || !box) return
    // 自己算偏移而不是用 scrollIntoView：后者会连带滚动外层，
    // 弹层场景下表现为「点一下整页跳走」，很难受
    const top =
      el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - 8
    box.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
  }, [])

  // 目录打开时才监听滚动：关着的时候没必要每帧算一次位置
  useEffect(() => {
    const box = boxRef.current
    if (!box || !tocOpen || toc.length === 0) return
    const onScroll = () => setTocActive(activeHeading(headingOffsets(), box.scrollTop))
    onScroll()
    box.addEventListener('scroll', onScroll, { passive: true })
    return () => box.removeEventListener('scroll', onScroll)
  }, [tocOpen, toc.length, headingOffsets])

  /**
   * 链接的基准目录跟着「当前显示的那份」走。
   * 中文版可能叫 `README.zh-CN.md` 躺在别的目录里，用英文版的路径算相对链接会指错。
   */
  const shownPath = view === 'zh' && zhFile ? zhFile.path : (file?.path ?? '')
  const linkCtx = useMemo<LinkContext>(
    () => ({
      owner,
      repo: name,
      branch: curDoc?.ref || p.repo.default_branch || 'main',
      basePath: shownPath,
      mirror: p.mirror,
      /**
       * 链接的第一站。
       *
       * 三层优先级：
       * 1. 外层说它管（整页阅读、代码页里的文档）—— 由它动栈，这里只问不跳；
       * 2. 外层没有入口（弹层模式）—— 同仓库的 md 就地换内容，不离开弹层；
       * 3. 剩下的交给下面常规解析（图片、代码、外站）。
       *
       * `probe` 一律原样透传：SpanText 在渲染期也会问一次，那一趟绝不能跳。
       */
      onHref: (h: string, probe?: boolean) => {
        if (p.onOpenLink) return probe ? p.onOpenLink(h, true) : p.onOpenLink(h)
        const d = docRefFromHref(h, owner, name, shownPath || 'README.md', curDoc?.ref || '')
        if (!d) return false
        if (p.onOpenDoc) {
          if (!probe) p.onOpenDoc(d)
          return true
        }
        if (!probe) {
          // 弹层里换读：只认 md / 纯文本，别的（图片、代码）还是照常跳
          setLocalDoc({ path: d.path, ...(d.ref ? { ref: d.ref } : {}) })
          if (boxRef.current) boxRef.current.scrollTop = 0
        }
        return true
      },
    }),
    [owner, name, p.repo.default_branch, curDoc?.ref, shownPath, p.mirror, p.onOpenLink, p.onOpenDoc],
  )

  /** `#某个小节` → 块下标 → 滚动。对不上就说清楚，别装作点了没反应 */
  const jumpAnchor = useCallback(
    (id: string) => {
      const idx = anchorIndexOf(shown, id)
      if (idx === null) {
        p.onToast(`自述里没有「${id}」这一节，可能指到别的文件去了`)
        return
      }
      jumpTo(idx)
    },
    [shown, jumpTo, p],
  )

  /**
   * 回到这一份文档时接上上次的位置。
   *
   * 从 `docs/x.md` 点到 `docs/y.md`，再点返回：栈顶换回 x，这个组件被复用，
   * 滚动条还停在 y 的位置。anchor 优先（点的是 `#某节` 就跳到那一节），
   * 否则用离开时记下的像素值。
   *
   * 只认这三个值，**不认 `p.doc` 这个对象本身**：App 每次渲染都会新建一个
   * 字面量，拿它当依赖会让这段逻辑反复重跑，把用户自己滚到的位置一次次
   * 重置回 0（表现是「往下滚一下，过一会儿自己弹回顶上」）。
   */
  const restoredRef = useRef('')
  const docPath = p.doc?.path ?? ''
  const docAnchor = p.doc?.anchor ?? ''
  const docScroll = p.doc?.scroll ?? 0
  useEffect(() => {
    const box = boxRef.current
    if (!box || !docPath || loading) return
    const key = `${docPath}#${docAnchor}@${docScroll}`
    if (restoredRef.current === key) return
    restoredRef.current = key
    /**
     * 位置只能在「正文真的铺上去之后」才设得进去：外面 180ms 那一下，
     * 文档还在 loading，`scrollHeight` 只有一屏，写进去的值会被浏览器夹成 0。
     * 这里等效果跑完（此时 blocks 已经是这一份的），再补一帧。
     */
    let raf = 0
    const put = () => {
      const el = boxRef.current
      if (!el) return
      if (docAnchor) {
        const idx = anchorIndexOf(shown, docAnchor)
        if (idx !== null) {
          jumpTo(idx)
          return
        }
      }
      /**
       * 谁在滚就写谁。阅读器有两种挂法：嵌在代码页里时它自己不滚（外层
       * `.page` 滚），是独立整页时它自己就在滚。以前只写 `el`，于是
       * 「从文件列表点进 md、滚到一半、点链接、再返回」永远回到顶部。
       */
      const target = docScroll > 0 ? docScroll : 0
      const page = document.querySelector('.page') as HTMLElement | null
      if (el.scrollHeight > el.clientHeight + 4) el.scrollTop = target
      else if (page) page.scrollTop = target
    }
    raf = requestAnimationFrame(put)
    return () => cancelAnimationFrame(raf)
    // `shown` / `jumpTo` 故意不进依赖：前者加载完才变，进依赖会让「刚接上的位置」
    // 立刻被第二次运行重置回顶部；后者只用到锚点下标，锚点本身已经在依赖里
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docPath, docAnchor, docScroll, loading])

  useEffect(() => {
    void load()
    // 只在打开时拉一次，依赖变化由 load 内部处理
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /* 弹层模式下是 sheet（圆角、抓取条、88vh 上限）；就地阅读时就是整页的一块 */
  const standalone = !p.doc

  return (
    <>
    <div className={standalone ? 'mask' : 'readerdoc'} onClick={standalone ? p.onClose : undefined}>
      <div
        className={standalone ? 'sheet' : 'readerdoc-body'}
        ref={boxRef}
        onClick={(e) => e.stopPropagation()}
        style={standalone ? { maxHeight: '88vh' } : undefined}
      >
        {standalone && <div className="grab" />}
        {/*
          弹层模式才画这条头：抓取条、标题、关闭/返回、重新拉取。
          整页阅读时外层已经有 PageHeader（返回 + 文件名 + 归属 + 看源码），
          再画一条就是同一个返回键出现两遍 —— 顶上重复一行标题，两个返回箭头
          挨在一起，按哪个都退一层，看着像坏了。
        */}
        {standalone ? (
          <div style={{ display: 'flex', alignItems: 'center', marginBottom: 8 }}>
            {/*
              在自述里点开了另一份文档时，标题左边给一个「回上一份」。
              这时右上角的关闭是「连这一摞一起收起」，不能拿它当返回用 ——
              点了就再也回不到刚才那份自述。
            */}
            {localDoc && (
              <button
                className="icon-btn"
                onClick={() => setLocalDoc(null)}
                aria-label="返回上一份"
                style={{ marginRight: 2 }}
              >
                <Icon name="chevron" size={17} style={{ transform: 'rotate(180deg)' }} />
              </button>
            )}
            <div style={{ minWidth: 0 }}>
              <h3 className="ellipsis">{localDoc ? baseName(localDoc.path) : '项目自述'}</h3>
              <div className="sheet-sub ellipsis">
                {p.repo.full_name}
                {file ? ` · ${view === 'zh' && zhFile ? zhFile.name : file.name}` : ''}
              </div>
            </div>
            <div className="spacer" />
            {toc.length > 0 && (
              <button
                className="icon-btn"
                onClick={() => setTocOpen((v) => !v)}
                aria-label="目录"
                aria-expanded={tocOpen}
                style={tocOpen ? { color: 'var(--blue)' } : undefined}
              >
                <Icon name="sort" size={15} />
              </button>
            )}
            <button className="icon-btn" onClick={() => void load(true)} aria-label="重新拉取">
              <Icon name="refresh" size={15} />
            </button>
            <button className="icon-btn" onClick={p.onClose} aria-label="关闭">
              <Icon name="close" size={16} />
            </button>
          </div>
        ) : (
          /* 整页阅读：只留一条工具行（文件名 / 目录 / 重新拉取），不再重复返回键 */
          <div className="reader-tools">
            {/* 文件名不在这写：外层 PageHeader 已经在写同一个名字，重复一遍只是噪音 */}
            <span className="ellipsis" />
            {toc.length > 0 && (
              <button
                className="icon-btn"
                onClick={() => setTocOpen((v) => !v)}
                aria-label="目录"
                aria-expanded={tocOpen}
                style={tocOpen ? { color: 'var(--blue)' } : undefined}
              >
                <Icon name="sort" size={15} />
              </button>
            )}
            <button className="icon-btn" onClick={() => void load(true)} aria-label="重新拉取">
              <Icon name="refresh" size={15} />
            </button>
          </div>
        )}


        {file && blocks.length > 0 && (
          <div className="seg" style={{ margin: '4px 0 8px' }}>
            <button
              className={view === 'zh' ? 'on' : ''}
              onClick={() => {
                setView('zh')
                if (zhFile) return
                if (!translated && !translating) {
                  if (seemsChinese) {
                    p.onToast('这份自述已经是中文，无需翻译')
                    setView('source')
                    return
                  }
                  void doTranslate(blocks)
                }
              }}
            >
              中文
            </button>
            <button className={view === 'source' ? 'on' : ''} onClick={() => setView('source')}>
              原文
            </button>
          </div>
        )}

        {zhFile && view === 'zh' && (
          <div className="chip" style={{ marginBottom: 8 }}>
            <Icon name="check" size={12} />
            仓库自带中文版 {zhFile.name}，未经过机翻
          </div>
        )}

        {translating && (
          <div className="md-status">
            <span className="spin" style={{ width: 12, height: 12 }} />
            正在翻译 {progress.total ? `${progress.done}/${progress.total}` : '…'}
          </div>
        )}

        {translateError && (
          <div className="warnbox" style={{ marginTop: 8 }}>
            <Icon name="warn" size={14} />
            <span>
              翻译没成功：{translateError}。可以先看原文，或换个通道再试。
              <button className="linkbtn" onClick={() => void doTranslate(blocks)}>
                重试
              </button>
            </span>
          </div>
        )}

        {loading && <div className="empty">正在拉取自述…</div>}

        {!loading && error && (
          <div className="warnbox" style={{ marginTop: 8 }}>
            <Icon name="warn" size={14} />
            <span>{error}</span>
          </div>
        )}

        {!loading && !error && !file && (
          <div className="empty">
            <b>这个仓库没有 README</b>
            作者还没写说明文档，可以看看仓库里的其他文件。
          </div>
        )}

        {!loading && file && blocks.length === 0 && (
          <div className="empty">
            <b>自述里没有可显示的文字</b>
            内容可能全是图片或徽章。
          </div>
        )}

        {!loading && shown.length > 0 && (
          <div className="md">
            {shown.map((b, i) =>
              renderBlock(b, i, view === 'source', p.mirror, linkCtx, jumpAnchor, p.onOpenRoute),
            )}
          </div>
        )}

        {!loading && !translating && !zhFile && pending.remaining > 0 && (
          <button
            className="btn ghost block"
            style={{ marginTop: 12 }}
            onClick={() => {
              setView('zh')
              void doTranslate(blocks, pending.next)
            }}
          >
            <Icon name="chevron" size={14} />
            继续翻译剩余 {pending.remaining} 段
          </button>
        )}

        {!loading && file && (
          <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
            <button
              className="btn ghost"
              style={{ flex: 1 }}
              onClick={() => {
                // 自述已经完整显示在这里了，网页版只留一个「复制地址」出口
                const url = `${githubUrlAt(p.mirror, p.repo.full_name)}#readme`
                void copyText(url).then((ok) => p.onToast(ok ? '自述地址已复制' : '复制失败'))
              }}
            >
              <Icon name="copy" size={14} />
              复制地址
            </button>
            {zhFile ? (
              <button
                className="btn ghost"
                style={{ flex: 1 }}
                onClick={() => setView(view === 'zh' ? 'source' : 'zh')}
              >
                <Icon name="repo" size={14} />
                看{view === 'zh' ? '英文原版' : '中文版'}
              </button>
            ) : (
              <button
                className="btn blue"
                style={{ flex: 1 }}
                onClick={() => {
                  if (!blocks.length) return
                  if (seemsChinese) {
                    p.onToast('已经是中文，不需要翻译')
                    return
                  }
                  setView('zh')
                  void doTranslate(blocks)
                }}
                disabled={translating || !p.store}
              >
                <Icon name="refresh" size={14} />
                {translating ? '翻译中…' : translated ? '重新翻译' : '翻译成中文'}
              </button>
            )}
          </div>
        )}

        {/*
          只给「有源码形态」的文档留这个口子：从自述点进来的 md 才能回到代码页，
          仓库自述没有对应的文件页（它在仓库主页上），给了反而指向别处。
        */}
        {p.doc?.path && (
          <button
            className="btn ghost block"
            style={{ marginTop: 10 }}
            onClick={() => p.onOpenSource?.(p.doc!.path)}
          >
            <Icon name="terminal" size={14} />
            看源码
          </button>
        )}

        <div className="hint" style={{ marginTop: 10 }}>
          {zhFile
            ? '上面显示的是仓库自带的中文版，原样呈现，未做机翻。'
            : p.channel === 'google'
              ? '当前使用 Google 通道，国内网络可能连不上，可在设置里换成 Edge 或 MyMemory。'
              : p.channel === 'edge'
                ? `当前使用 Edge 免密钥通道，单次能翻整篇。目标语言：${
                    TARGET_LANGS.find((t) => t.key === p.target)?.label ?? p.target
                  }。译文按内容缓存，同一份自述不会重复消耗额度。`
                : `机翻仅作参考，代码块与专有名词不翻译。译文按内容缓存，同一份自述不会重复消耗额度。目标语言：${
                    TARGET_LANGS.find((t) => t.key === p.target)?.label ?? p.target
                  }。`}
        </div>
      </div>
    </div>

      {/*
        目录做成浮层而不是流内面板：流内会把正文整体推下去，
        跳转位置算在「有目录」的布局上，一收起就偏。
      */}
      {tocOpen && toc.length > 0 && (
        <div className="toc-mask" onClick={() => setTocOpen(false)}>
          <div className="toc-panel" onClick={(e) => e.stopPropagation()}>
            <div className="toc-head">
              <span>目录</span>
              <span className="toc-count">{toc.length} 节</span>
            </div>
            <div className="toc-list">
              {toc.map((t, i) => (
                <button
                  key={t.index}
                  className={`toc-item${i === tocActive ? ' on' : ''}`}
                  style={{ paddingLeft: 10 + tocIndent(t.depth) }}
                  onClick={() => jumpTo(t.index)}
                >
                  {t.text}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  )
}

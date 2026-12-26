import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  boardOf,
  entriesFromBoard,
  etaSeconds,
  fastestRoute,
  formatEta,
  measureRoutes,
  modeHint,
  progressOf,
  rankRoutes,
  readSpeedBoard,
  routeDetail,
  routeLabelOf,
  routesWithoutSample,
  safeFileName,
  targetSummary,
  writeSpeedBoard,
  queueWithPicked,
  type DlSaveDir,
  type DownloadMode,
  type DownloadRoute,
  type DownloadTarget,
  type SpeedBoard,
  type SpeedEntry,
} from '../lib/download'
import { formatSpeed, selfMirrorBase } from '../lib/mirrors'
import { formatBytes, openDownload } from '../lib/update'
import {
  cancelInnerDownload,
  discardResume,
  downloadStatus,
  innerDownload,
  installApk,
  mimeOfName,
  nativeDownloadAvailable,
  saveToPublic,
  shareApk,
  setDownloadBackground,
  takePendingDownload,
} from '../lib/native-download'
import { appendRecord, makeRecord, recordFromPending } from '../lib/dl-history'
import { Icon } from './icons'

/**
 * 统一下载面板。
 *
 * 三个入口（检查更新的安装包、任意仓库的发行版附件、仓库源码 ZIP）都开到这里：
 * 线路表、测速、选线、进度、安装是同一套，不该各写三遍。
 *
 * 测速结果存在本机（localStorage），**按自然日一天只测一次**：候选线路是同一批
 * 代理，下 A 包测过的结果对 B 包同样成立，没必要每开一个包就重测一轮。
 * 跨过零点、或者用户点「重新测速」时才真的再拉一次。
 */
function hhmm(ts: number): string {
  const d = new Date(ts)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

type Phase = 'idle' | 'downloading' | 'installing' | 'done' | 'error'

interface Props {
  target: DownloadTarget
  /** 设置里的默认下载方式；面板里临时切的只影响这一单，不改全局 */
  mode: DownloadMode
  /**
   * 期望并发数：1 表示单线程。原生侧会先探 Range，服务器不认就自己退回单连接，
   * 所以这里传大一点最坏也只是没变快。
   */
  parts?: number
  onClose: () => void
  onToast: (msg: string) => void
  /** 需要鉴权的资源（CI 产物）才传；传了就会带到请求头里 */
  auth?: string | null
  /**
   * 下完把成品放哪儿。'inner' 只留 App 私有目录，'system' 另存到 下载/ghx，
   * 'ask' 弹系统「保存到」面板。另存是拷贝，不挪原件 —— 安装器仍走私有那份。
   */
  saveDir?: DlSaveDir
  /**
   * 装完是否保留私有目录里的安装包。默认 false：
   * 那个目录文件管理器进不去，留着只是占地方。另存到公共目录的副本不受影响。
   */
  keepApk?: boolean
}

export function DownloadSheet(p: Props) {
  const native = nativeDownloadAvailable()

  const [board, setBoard] = useState<SpeedBoard | null>(() => readSpeedBoard())
  const [entries, setEntries] = useState<SpeedEntry[]>(() =>
    entriesFromBoard(p.target.routes, readSpeedBoard()),
  )
  /** 这一个包用应用内还是交给浏览器。初始化自设置默认值，不写回设置 */
  const [mode, setMode] = useState<DownloadMode>(p.mode)
  const [probing, setProbing] = useState(false)
  const [probeDone, setProbeDone] = useState(0)
  const [probeTotal, setProbeTotal] = useState(0)
  const [picked, setPicked] = useState<string | null>(null)
  const [phase, setPhase] = useState<Phase>('idle')
  const [progress, setProgress] = useState<{
    bytes: number
    total: number
    kbps: number
    startedAt: number
    parts: number
  } | null>(null)
  const [err, setErr] = useState<string | null>(null)
  /** 正在唤起浏览器 / 正在建连的线路名，用来把「点了没反应」换成一句话 */
  const [launching, setLaunching] = useState(false)
  const [activeRoute, setActiveRoute] = useState('')
  const [savedPath, setSavedPath] = useState<string | null>(null)
  /** 另存到公共目录后的完整位置，空串表示没另存 */
  const [savedWhere, setSavedWhere] = useState('')
  /** 上次停下时已下的字节数；>0 表示有断点可续 */
  const [resumeAt, setResumeAt] = useState(0)
  const cancelledRef = useRef(false)
  const aliveRef = useRef(true)
  const phaseRef = useRef(phase)
  phaseRef.current = phase

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
    }
  }, [])

  /**
   * 下载中关闭面板（「后台下载」、点遮罩或右上角 X）后，把后续安装交给原生：
   * DownloadService 完成时会尝试直接跳安装器，失败则等 App 回前台补装。
   */
  useEffect(
    () => () => {
      if (phaseRef.current === 'downloading') void setDownloadBackground(true)
    },
    [],
  )

  /**
   * 进来先对账。
   *
   * 熄屏、切后台、WebView 被系统回收重建之后，原来那个下载 Promise 早就没了，
   * 但原生线程还在跑。这里问一句「是不是同一个文件在下」，是就接着显示进度，
   * 不是就明说「另一个文件在下」，别让用户又点一次把按钮点成死循环。
   */
  useEffect(() => {
    if (!native) return
    let stop = false
    void (async () => {
      const s = await downloadStatus()
      if (stop) return
      if (!s.running) {
        // 没在跑：看有没有上次留下的断点，进面板就明说能接着下
        if (s.resumable && (s.resumeBytes ?? 0) > 0) setResumeAt(s.resumeBytes ?? 0)
        return
      }
      if (s.fileName && s.fileName !== safeFileName(p.target.fileName)) {
        setErr(`另一个文件正在下载：${s.fileName}`)
        return
      }
      setPhase('downloading')
      setProgress({ bytes: s.bytes, total: s.total, kbps: s.kbps, startedAt: Date.now(), parts: s.parts ?? 1 })
    })()
    return () => {
      stop = true
    }
    // 只在挂载时对一次账
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /**
   * 下载中轮询原生状态。
   *
   * 进度事件在页面活着时是通的，但页面重建过一次之后监听就断了 ——
   * 轮询是那条路的兜底。两种情况同时存在也不冲突：谁先到算谁的，值都来自同一处。
   */
  useEffect(() => {
    if (phase !== 'downloading' || !native) return
    const timer = setInterval(() => {
      void (async () => {
        const s = await downloadStatus()
        if (!aliveRef.current) return
        if (s.running) {
          setProgress((prev) => ({
            bytes: s.bytes,
            total: s.total > 0 ? s.total : p.target.size,
            kbps: s.kbps,
            parts: s.parts ?? prev?.parts ?? 1,
            startedAt: prev?.startedAt ?? Date.now(),
          }))
          return
        }
        if (!s.hasResult) return
        if (s.path) {
          setSavedPath(s.path)
          setResumeAt(0)
          setPhase('done')
        } else {
          setErr(s.error ?? '下载已停止')
          if (s.resumable && (s.resumeBytes ?? 0) > 0) setResumeAt(s.resumeBytes ?? 0)
          setPhase('error')
        }
      })()
    }, 800)
    return () => clearInterval(timer)
  }, [phase, native, p.target.size])

  /**
   * 「应用内下载」在原生壳里对所有文件类型开放（下载器支持任意文件名、
   * Range 分片与断点续传）；网页端没有原生通道，仍走浏览器。
   *
   * 「交给浏览器」**不再按文件类型禁用**（以前安装包被 mustInner 锁死，
   * 只有设置里能改默认值，面板上那颗按钮是灰的）。用户要在这一单用浏览器下、
   * 并且把选中的加速线路直接交给浏览器，这是允许的：
   *  - 直达文件的镜像（url 型加速站）在浏览器里就能正常下；
   *  - 302 回 github.com 的站点浏览器里可能只看到仓库页，换一条再点就行；
   *  - 线路只跳用户选的那一条（见 start()），不再替他换线。
   */
  // 原生下载器支持任意文件名、断点续传与多线程分片，不再只给 APK 用。
  const canInner = native
  const effectiveMode: DownloadMode = canInner ? mode : 'outer'
  const busy = phase === 'downloading' || phase === 'installing'

  /**
   * 测速。传 only 就只测那几条（自动测速补齐缺的样本），不传则全测（用户点「重新测速」）。
   *
   * 并发 3 条，边测边点亮；测完把结果并进当天的看板，关闭面板再打开、甚至重启
   * App 都直接命中，不再拉流量。
   */
  const measure = useCallback(
    async (only?: DownloadRoute[]) => {
      const targets = only ?? p.target.routes
      if (probing || targets.length === 0) return
      setProbing(true)
      setProbeDone(0)
      setProbeTotal(targets.length)
      const acc: SpeedEntry[] = []
      await measureRoutes(targets, {
        onResult: (entry) => {
          acc.push(entry)
          if (!aliveRef.current) return
          setProbeDone(acc.length)
          setEntries((prev) => [...prev.filter((e) => e.route.url !== entry.route.url), entry])
        },
      })
      const next = boardOf(acc, Date.now(), readSpeedBoard())
      writeSpeedBoard(next)
      if (!aliveRef.current) return
      setBoard(next)
      setProbing(false)
    },
    [probing, p.target.routes],
  )

  /**
   * 打开就出结果：当天测过就直接用，一条请求都不发。
   *
   * 只有「看板过期」或「有线路还没样本」（比如用户刚加了自定义站）时才补测，
   * 而且只补缺的那几条 —— 不会因为多了一个站就把六条线路全拉一遍。
   * CI 产物不测：它只有一条线路，且必须带令牌，HEAD 会直接 401。
   */
  useEffect(() => {
    if (p.target.kind === 'artifact') return
    const today = readSpeedBoard()
    const missing = routesWithoutSample(p.target.routes, today)
    if (missing.length === 0) return
    void measure(missing)
    // 只在首次挂载时决定要不要测
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const ranked = useMemo(() => rankRoutes(entries), [entries])
  const best = fastestRoute(entries)
  /** 同一站点可能出现两行（源码 ZIP：codeload 直取 vs github 302），只写站名会分不清 */
  const bestDup = best ? p.target.routes.filter((r) => r.label === best.label).length > 1 : false

  /**
   * 实际下载顺序：按测速结果排（没测过就按原顺序）。
   *
   * 测速是一条条来的，中途只有前几条有结果。这里把「已测的」放前面、
   * 「还没测的」接在后面，行数始终等于候选总数 —— 否则测速一开始列表会
   * 从六行缩成两行，看起来像线路被删了。
   */
  const order = useMemo(() => {
    const all = p.target.routes
    let base = [...all]
    if (entries.length > 0) {
      const rankedRoutes = ranked.map((e) => e.route)
      const seen = new Set(rankedRoutes.map((r) => r.url))
      base = [...rankedRoutes, ...all.filter((r) => !seen.has(r.url))]
    }
    /*
     * 自建站钉在第 2 位（它自己最快就留在第 1）。
     *
     * 测速只拉 256 KB，CF Worker 冷启动、跨境回源这些开销全算在这一小段里，
     * 排出来常常比公共代理靠后；但公共代理说挂就挂、说限速就限速，自己的站
     * 不会。所以位置固定，速度照实显示在旁边，选不选由用户看着办。
     */
    const selfBase = selfMirrorBase().toLowerCase()
    const selfAt = selfBase ? base.findIndex((r) => (r.base ?? '').toLowerCase() === selfBase) : -1
    if (selfAt > 1) {
      const [self] = base.splice(selfAt, 1)
      base.splice(1, 0, self)
    }
    /*
     * 手动挑过的线路**不重排**，只做选中高亮。
     *
     * 以前把挑中的 splice 到第一行，列表当场跳动：想从下往上选的人刚点到目标行，
     * 它就窜去顶部，下一行又顶上来 —— 很难确认自己刚才点的是哪条。
     * 顺序交给测速排序（+ 自建站钉位）维持稳定，选中态只靠高亮框表达。
     */
    return base
  }, [entries, ranked, p.target.routes])

  /**
   * 认领这次下载的结果并写进本机历史。
   *
   * 优先用原生留下的「待认领」记录：它连「页面已经被销毁」的情况也覆盖了；
   * 取不到（比如网页端没有原生通道）才用调用方给的兜底值。
   * 同一个结果只会被记一次 —— 原生那边取走即清空。
   */
  async function claimRecord(fallback?: { ok: boolean; path?: string; error?: string }) {
    const pend = await takePendingDownload()
    if (pend) {
      appendRecord(
        recordFromPending({
          ...pend,
          repo: pend.repo || p.target.repo,
          tag: pend.tag || p.target.tag,
        }),
      )
      return
    }
    if (!fallback) return
    appendRecord(
      makeRecord({
        repo: p.target.repo,
        name: p.target.fileName,
        kind: p.target.kind,
        tag: p.target.tag,
        size: p.target.size,
        bytes: 0,
        status: fallback.ok ? 'done' : 'failed',
        ...(fallback.path ? { path: fallback.path } : {}),
        ...(fallback.error ? { error: fallback.error } : {}),
      }),
    )
  }

  async function start() {
    if (busy || launching || p.target.routes.length === 0) return
    setErr(null)
    cancelledRef.current = false

    /*
     * 手选过的线路排到最前，见 queueWithPicked。
     *
     * 用户点某一行就是在说「这条我信」—— 它可能在测速里排第四，也可能今天
     * 根本没样本（自建站刚加进来）。
     */
    const queue = queueWithPicked(order, picked)

    if (effectiveMode === 'outer') {
      /*
       * 交给浏览器：**用户选中哪条就给哪条，不探活、不换、不预热**。
       *
       * 这里以前有三层兜底（手选 → 预热 → 现场并发探活），每一层都在替用户
       * 做决定。最典型的翻车：他明明点了 A 站，探活认为 A 不通，于是把 B 站的
       * 地址交出去了 —— 浏览器里下到的东西不是他想下的站点；而且探活那几秒
       * 按钮处于 `probing`，`busy` 又不含这个状态，看起来就是「点了没反应」。
       *
       * 现在只剩一件事：把 `queue[0].url` 交给浏览器。能不能连上是浏览器的事，
       * 它自己会报错，用户自己会换一条再点 —— 这比软件偷偷替他换强得多。
       * 测速结果仍然影响 `queue[0]` 的默认顺序（用户没手选时），但一旦进了
       * 这一步，就不再有任何二次选择。
       */
      const url = queue[0].url
      try {
        setLaunching(true)
        await openDownload(url)
        if (!aliveRef.current) return
        setLaunching(false)
        setPhase('done')
        p.onToast('已交给浏览器下载，可在通知栏看进度')
      } catch (e) {
        if (!aliveRef.current) return
        setLaunching(false)
        setPhase('error')
        setErr(`无法唤起浏览器：${(e as Error).message}`)
      }
      return
    }

    /*
     * 应用内下载：**只下这一条线路**，不自动换。
     *
     * 以前这里按顺序最多试三条，11 秒没字节就换下一条（v1.8.0 加的）。结果是
     * 用户选了 A 站，实际却从 B 站下 —— 既不是他要的，也没法解释「为什么进度条
     * 走一半又回到 0」。用户的话很直白：我选了哪个就用哪个。
     *
     * 现在的规则：
     *  - 选中的（或排第一的）那条，从头下到尾；
     *  - 真失败了就停在这里，把哪条、什么错写清楚，让用户自己决定要不要换；
     *  - 原生的读/连超时照旧（那是「卡死不返回」的兜底，不是切线路），
     *    超时后报错，仍然**不**自动换线。
     */
    const route = queue[0]
    if (!route) return
    setActiveRoute(route.label)
    setPhase('downloading')
    setProgress({ bytes: 0, total: p.target.size, kbps: 0, startedAt: Date.now(), parts: p.parts ?? 1 })
    try {
      const res = await innerDownload({
        url: route.url,
        fileName: safeFileName(p.target.fileName),
        expectBytes: p.target.size,
        ...(route.auth && p.auth ? { headers: { Authorization: `Bearer ${p.auth}` } } : {}),
        repo: p.target.repo,
        kind: p.target.kind,
        ...(p.target.tag ? { tag: p.target.tag } : {}),
        ...(p.parts && p.parts > 1 ? { parts: p.parts } : {}),
        onProgress: (d) => {
          if (!aliveRef.current) return
          setProgress((prev) => ({
            bytes: d.bytes,
            total: d.total > 0 ? d.total : p.target.size,
            kbps: d.kbps,
            parts: d.parts ?? prev?.parts ?? 1,
            startedAt: prev?.startedAt ?? Date.now(),
          }))
        },
      })
      // 记录不依赖界面是否还活着：用户可能已经切走，包却下完了
      void claimRecord({ ok: true, path: res.path })
      if (!aliveRef.current) return
      setSavedPath(res.path)
      setResumeAt(0)

      // 另存在安装之前做：调起安装器之后本页就退到后台，复制可能被系统掐掉。
      // 本地拷一份 5–25 MB 通常不到一秒，不值得为这点时间把顺序反过来。
      const dir = p.saveDir ?? 'inner'
      if (dir !== 'inner') {
        const r = await saveToPublic({
          path: res.path,
          fileName: safeFileName(p.target.fileName),
          mime: mimeOfName(p.target.fileName),
          mode: dir,
        })
        if (!aliveRef.current) return
        if (r.saved) {
          // 'ask' 模式下系统返回的是用户挑的名字，别拿文件名冒充路径
          setSavedWhere(r.where || r.display || '')
        } else if (r.error) {
          // 另存失败不该挡安装 —— 私有那份是好的，装完照常能用
          p.onToast(`另存没成功：${r.error}`)
        }
      }

      /*
       * 只有安装包才需要调安装器；产物是 zip，下完就停在这里。
       *
       * 但「停在这里」不等于「没有出口」：以前这一支只弹一句「已保存」，
       * 面板上除了「关闭」什么都没有 —— 用户看着「下载完成」，却不知道包在哪、
       * 怎么打开。而它就在自己私有目录里，一步就能投到公共「下载」并交给系统查看器。
       * 所以这里不再自动弹任何东西（下个 CI 产物不该突然弹出选择器），
       * 只是让底部的「用别的应用打开」按钮出现在 done 状态（见下面的按钮分支）。
       */
      if (!p.target.installable) {
        setPhase('done')
        p.onToast(dir !== 'inner' ? '已下载并另存' : '已保存到 App 的下载目录')
        return
      }
      setPhase('installing')
      const r = await installApk(res.path, !p.keepApk)
      if (!aliveRef.current) return
      setPhase('done')
      if (r.needPermission) {
        setErr('系统需要你允许「安装未知应用」。已跳到设置页，允许后回到这里点「安装」。')
      } else {
        p.onToast('下载完成，已调起安装器')
      }
      return
    } catch (e) {
      const detail = (e as Error).message || '下载失败'
      // 「已取消」可能是原生侧告诉我们的：用户从通知栏按了取消
      if (cancelledRef.current || detail === '已取消') {
        // 取消不留记录，但要清掉待认领，免得下次启动冒出来
        void takePendingDownload()
        if (!aliveRef.current) return
        setPhase('idle')
        setProgress(null)
        return
      }
      void claimRecord({ ok: false, error: detail })
      if (!aliveRef.current) return
      setPhase('error')
      /*
       * 只报这一条线路的错。不提「自动换」—— 用户不关心软件内部原本打算
       * 怎么补救，他要的是「哪条失败了、为什么、我该干嘛」。
       */
      setErr(`${route.label}：${detail}。换一条线路再点一次下载即可。`)
    }
  }

  async function retryInstall() {
    if (!savedPath) return
    setErr(null)
    try {
      const r = await installApk(savedPath, !p.keepApk)
      if (r.needPermission) setErr('还没有拿到「安装未知应用」权限，请允许后再点一次。')
      else p.onToast('已调起安装器')
    } catch (e) {
      setErr((e as Error).message)
    }
  }

  /** 用户明确不想接着上次那条半截文件：删掉它，从头来 */
  async function clearResume() {
    await discardResume(safeFileName(p.target.fileName))
    setResumeAt(0)
    p.onToast('已清除断点，下次从头下载')
  }

  /**
   * 用别的软件打开：投到公共「下载/ghx」再弹选择器。
   *
   * 安装包和 CI 产物共用这一条出口 —— 两者都在同一个私有目录里，
   * 都需要先有一份在公共下载集合中，别的应用才认。
   */
  async function shareToOther() {
    if (!savedPath) return
    setErr(null)
    try {
      const r = await shareApk(savedPath)
      if (r.needPermission) setErr('系统需要你允许「安装未知应用」。已跳到设置页，允许后回来再点一次。')
      else p.onToast(r.exported ? '已投到「下载/ghx」，选一个应用打开' : '已打开')
    } catch (e) {
      setErr((e as Error).message)
    }
  }

  async function cancel() {
    cancelledRef.current = true
    await cancelInnerDownload()
    setPhase('idle')
    setProgress(null)
  }

  const pct = progress ? progressOf(progress.bytes, progress.total) : 0
  const eta = progress
    ? etaSeconds(progress.bytes, progress.total, Date.now() - progress.startedAt)
    : null

  const sizeText = p.target.size > 0 ? formatBytes(p.target.size) : '大小未知'

  return (
    <div className="mask" onClick={busy ? undefined : p.onClose}>
      <div className="sheet dl-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="grab" />
        <h3 className="ellipsis">{p.target.title}</h3>
        <div className="sheet-sub ellipsis">{targetSummary(p.target)}</div>

        {/* 体部滚动、底部按钮固定：线路再多，下载按钮也不会被推出屏幕 */}
        <div className="dl-body">

        <div className="dl-file">
          <span className="dl-file-ic">
            <Icon name={p.target.installable ? 'package' : 'download'} size={15} />
          </span>
          <span className="dl-file-main">
            <b className="mono ellipsis">{p.target.fileName}</b>
            <i>
              {sizeText}
              {p.target.kind === 'archive'
                ? ' · 源码 ZIP'
                : p.target.kind === 'apk'
                  ? ' · 安装包'
                  : p.target.kind === 'artifact'
                    ? ' · CI 产物'
                    : ' · 发行版附件'}
            </i>
          </span>
        </div>

        {resumeAt > 0 && !busy && (
          <div className="dl-note dl-resume">
            <span>
              上次下到 {formatBytes(resumeAt)}
              {p.target.size > 0 ? `（${progressOf(resumeAt, p.target.size)}%）` : ''}，继续会接着下
            </span>
            <button className="linkbtn" onClick={() => void clearResume()}>
              清除断点
            </button>
          </div>
        )}

        <div className="tgl-label" style={{ marginTop: 14 }}>
          下载方式
        </div>
        <div className="seg sm" style={{ margin: 0 }}>
          <button
            className={effectiveMode === 'inner' ? 'on' : ''}
            disabled={!canInner || busy}
            onClick={() => setMode('inner')}
          >
            应用内下载
          </button>
          <button
            className={effectiveMode === 'outer' ? 'on' : ''}
            disabled={busy}
            onClick={() => setMode('outer')}
          >
            交给浏览器
          </button>
        </div>
        <div className="hint" style={{ marginTop: 6 }}>
          {p.target.kind === 'artifact'
            ? effectiveMode === 'outer'
              ? '产物地址要带令牌，浏览器里打开多半会 401。真要试就点下面那颗按钮 —— App 不会拦你。'
              : '产物的地址要带令牌才能取，应用内下载是这条路上最稳的方式。浏览器里打开通常会 401。'
            : modeHint(effectiveMode, native, p.target.installable)}
        </div>

        <div className="dl-head">
          <span>
            线路
            {best ? (
              <em className="dl-best">
                {bestDup ? `${routeLabelOf(best)} · ${routeDetail(best)}` : routeLabelOf(best)} 最快
              </em>
            ) : null}
          </span>
          <button className="multi-all" disabled={probing || busy} onClick={() => void measure()}>
            {probing
              ? `测速中 ${probeDone}/${probeTotal}`
              : entries.length > 0
                ? '重新测速'
                : '开始测速'}
          </button>
        </div>

        {!probing && board && entries.length > 0 && (
          <div className="dl-note">今天 {hhmm(board.at)} 测过 · 每天自动测一次</div>
        )}

        <div className="multi-list dl-routes">
          {order.map((r, i) => {
            const hit = entries.find((e) => e.route.url === r.url)
            const on = picked ? picked === r.url : best ? best.url === r.url : i === 0
            const speedText = hit
              ? hit.result.status === 'ok'
                ? formatSpeed(hit.result.kbps)
                : hit.result.error ?? '不可用'
              : probing
                ? '测速中'
                : '未测'
            const tone = hit ? (hit.result.status === 'ok' ? ' ok' : ' bad') : ''
            return (
              <button
                key={r.url}
                className={`multi-row${on ? ' on' : ''}`}
                disabled={busy}
                onClick={() => setPicked(r.url)}
              >
                <span className={`multi-box${on ? ' on' : ''}`} aria-hidden>
                  {on && <Icon name="check" size={11} />}
                </span>
                <span className="multi-main">
                  <b className="ellipsis">{r.label}</b>
                  <i
                    className="ellipsis"
                    title={
                      r.official
                        ? '官方直连建连快、首包快，但长时段吞吐会掉，所以排在所有代理之后'
                        : undefined
                    }
                  >
                    {routeDetail(r)}
                    {r.official ? ' · 后段慢' : ''}
                  </i>
                </span>
                <span className={`dl-speed${tone}`}>{speedText}</span>
              </button>
            )
          })}
        </div>

        {phase === 'downloading' && progress && (
          <div className="dl-prog">
            <div className="multi-bar">
              <span style={{ width: `${pct}%` }} />
            </div>
            {progress.bytes === 0 && (
              <div className="dl-prog-line">
                <span className="ellipsis">
                  正在连接{activeRoute ? ` ${activeRoute}` : ''}…
                </span>
                <span>只下选中的这条</span>
              </div>
            )}
            <div className="dl-prog-line">
              <span>
                {formatBytes(progress.bytes)}
                {progress.total > 0 ? ` / ${formatBytes(progress.total)}` : ''} · {pct}%
              </span>
              <span>
                {progress.parts > 1 ? `${progress.parts} 路 · ` : ''}
                {formatSpeed(progress.kbps)}
                {eta != null ? ` · ${formatEta(eta)}` : ''}
              </span>
            </div>
          </div>
        )}

        {phase === 'installing' && (
          <div className="dl-prog-line" style={{ marginTop: 10 }}>
            <span>下载完成，正在调起安装器…</span>
          </div>
        )}

        {savedWhere && (
          <div className="dl-note">
            <span className="ellipsis">
              已另存到 <b className="mono">{savedWhere}</b>
            </span>
          </div>
        )}

        {phase === 'done' && savedPath && !savedWhere && (
          <div className="dl-note">
            <span className="ellipsis">
              已存到 App 的下载目录 · 点下面的按钮可以交给别的应用打开
            </span>
          </div>
        )}

        {err && <div className="errline">{err}</div>}

        <div className="hint" style={{ marginTop: 10, textAlign: 'center' }}>
          {p.target.kind === 'artifact'
            ? 'CI 产物要走令牌才能取，浏览器多半会 401；想试就在上面切到「交给浏览器」。产物有保留期限，过期后需要重新跑一次工作流。'
            : effectiveMode === 'inner'
              ? '点「后台下载」可以退出这一页，下载会在通知栏继续；回来还能接着看进度。测速只拉每条线路的前 256 KB。'
              : p.target.installable
                ? '把选中的那条线路交给浏览器：下载进度在通知栏，完成后点通知即可安装。打不开就换一条线路再点。'
                : '把选中的那条线路交给浏览器：进度在通知栏，完成后可直接打开，也能在下载目录里找到。打不开就换一条再点。'}
        </div>
        </div>

        <div className="btns dl-foot">
          {busy ? (
            <>
              <button className="btn ghost" onClick={() => void cancel()}>
                取消下载
              </button>
              <button
                className="btn primary"
                onClick={() => {
                  void setDownloadBackground(true)
                  p.onClose()
                }}
              >
                <Icon name="download" size={14} />
                后台下载
              </button>
            </>
          ) : (
            <button className="btn ghost" onClick={p.onClose}>
              {phase === 'done' ? '关闭' : '稍后'}
            </button>
          )}

          {phase === 'done' && savedPath && p.target.installable ? (
            <>
              <button className="btn ghost" onClick={() => void shareToOther()}>
                <Icon name="share" size={14} />
                用别的应用
              </button>
              <button className="btn primary" onClick={() => void retryInstall()}>
                <Icon name="package" size={14} />
                安装
              </button>
            </>
          ) : phase === 'done' && savedPath ? (
            /* 产物（zip）下完之后必须有一个「然后呢」：它不是安装包，没有安装器可调，
               唯一合理出口是交给系统查看器 / 解压软件。 */
            <button className="btn primary" onClick={() => void shareToOther()}>
              <Icon name="share" size={14} />
              打开 / 用其他应用
            </button>
          ) : (
            <button
              className="btn primary"
              disabled={busy || launching || p.target.routes.length === 0}
              onClick={() => void start()}
            >
              <Icon name={effectiveMode === 'inner' ? 'download' : 'external'} size={14} />
              {launching
                ? '正在唤起浏览器…'
                : phase === 'downloading'
                ? `下载中 ${pct}%`
                : effectiveMode === 'inner'
                  ? resumeAt > 0
                    ? p.target.installable
                      ? '继续下载并安装'
                      : '继续下载'
                    : p.target.installable
                      ? '下载并安装'
                      : '下载'
                  : '用浏览器下载'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

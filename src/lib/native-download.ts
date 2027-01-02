/**
 * 应用内下载的原生桥。
 *
 * WebView 里的 fetch 下不了 APK：一是跨域（加速站基本不给 ACAO 头），
 * 二是就算拿到字节，也没有地方写文件、更调不起安装器。所以这一层交给
 * 同工程里的 DownloaderPlugin（android/app/src/main/java/dev/zjkl/ghx/DownloadPlugin.java）：
 *
 *   下载 → 写到 getExternalFilesDir(DIRECTORY_DOWNLOADS)
 *        → FileProvider 授权 → ACTION_VIEW 拉起系统安装器
 *
 * 进度走插件的 notifyListeners，每 200ms 一帧，不会把 JS 线程刷爆。
 * 网页端（开发调试）没有这个插件，所有调用都直接返回 unsupported，
 * 由上层退回「交给浏览器」。
 */

import { can } from './platform'
import { capPlugin } from './platform/capacitor'
import { cancelDesktopDownload, desktopDownload, desktopDownloadAvailable, type DesktopProgress } from './desktop-download'
import type { DownloadKind } from './download'
import { parsePendingDownload, type PendingDownload } from './dl-history'

export interface NativeProgress {
  bytes: number
  total: number
  /** 瞬时速度 KB/s，原生侧按最近一秒的滑动窗口算 */
  kbps: number
  /** 实际并发数：1 表示单连接（线路不支持 Range，或用户选了单线程） */
  parts?: number
}

export interface NativeDownloadResult {
  path: string
  bytes: number
  ms: number
}

export interface InstallResult {
  opened: boolean
  /** Android 8+ 没给「安装未知应用」授权时为 true，此时已跳到系统设置页 */
  needPermission?: boolean
}

/** 下载目录里的一个文件（成品或半截） */
export interface DlDirFile {
  name: string
  bytes: number
  /** 修改时间，毫秒 */
  at: number
  /** 半截文件（断点），显示成「未完成」 */
  part: boolean
  apk: boolean
}

export interface DlDirInfo {
  files: DlDirFile[]
  totalBytes: number
  count: number
  error?: string
}

export interface DlClearResult {
  removed: number
  bytes: number
  /** 删不掉的个数（正在下载的那个会被跳过） */
  skipped: number
  error?: string
}

/**
 * 原生侧的下载快照。
 *
 * `running` 是「现在有没有在跑」，`hasResult` 是「上一次留下了结果」。
 * 两者互斥：跑的时候结果被清空，结束后 running 变 false、结果才出现。
 *
 * 为什么要这个查询：熄屏、切后台、WebView 被系统回收重建之后，
 * 原来那个 `download()` 的 Promise 已经跟着页面一起没了，下载却还在继续。
 * 回来时只能问一句「现在什么情况」。
 */
export interface NativeStatus {
  running: boolean
  hasResult: boolean
  bytes: number
  total: number
  kbps: number
  fileName: string
  /** 成功时才有 */
  path?: string
  /** 失败或取消时的中文原因 */
  error?: string
  /** 成功时才有：耗时毫秒 */
  ms: number
  /** 实际并发数，1 表示单连接 */
  parts?: number
  /** 这一次有没有真的切片 */
  chunked?: boolean
  /** 上次停下时已写入的字节数（没有下载在跑时才有意义） */
  resumeBytes?: number
  /** 有没有可以接着下的断点 */
  resumable?: boolean
  /** 本次是不是从断点接着下的 */
  resumed?: boolean
}

interface DownloaderBridge {
  download(o: {
    url: string
    fileName: string
    expectBytes?: number
    /** 需要鉴权的资源（CI 产物）才传；跨域重定向时原生侧会主动丢掉它 */
    headers?: Record<string, string>
    /** 只有下载记录用得上；界面被销毁时靠它把「下过什么」补回来 */
    repo?: string
    kind?: DownloadKind
    tag?: string
    /** 期望并发数，1 表示单线程。原生侧会按总长与硬上限再夹一次 */
    parts?: number
    /** 是否接着上次的断点下，默认 true */
    resume?: boolean
    /** 先清掉断点再下（用户点「重新下载」时） */
    reset?: boolean
  }): Promise<NativeDownloadResult>
  install(o: { path: string; autoDelete?: boolean }): Promise<InstallResult>
  share(o: { path: string }): Promise<InstallResult & { exported?: boolean }>
  cancel(): Promise<void>
  discard(o: { fileName: string }): Promise<void>
  status(): Promise<NativeStatus>
  exists(o: { paths: string[] }): Promise<{ exists: Record<string, boolean> }>
  list(): Promise<DlDirInfo>
  clear(): Promise<DlClearResult>
  takePending(): Promise<{ raw?: string }>
  /** 面板关闭交给后台时置位：APK 下完后原生服务会自动尝试跳安装器 */
  setBackground(o: { on: boolean }): Promise<void>
  notifyState(): Promise<{ needed: boolean; granted: boolean; enabled: boolean; visible: boolean }>
  openNotifySettings(): Promise<void>
  addListener(
    event: 'progress',
    cb: (data: NativeProgress) => void,
  ): Promise<{ remove: () => void | Promise<void> }>
}

const Downloader = capPlugin<DownloaderBridge>('Downloader')

/** 是否跑在原生壳里（网页调试时恒为 false） */
export function nativeDownloadAvailable(): boolean {
  return can('nativeDownload')
}

/**
 * 把插件抛出来的异常收敛成能贴到界面上的短句。
 *
 * 导出只为单测：这些映射每一条都对应一次真实的失败现场（401 是镜像要求先授权、
 * 没有数据是看门狗判死），改错一句就会让用户在「下载失败」后面看不到任何线索。
 */
export function humanError(err: unknown): string {
  const msg = (err as Error)?.message ?? String(err ?? '')
  if (/not implemented|not available/i.test(msg)) return '当前环境不支持应用内下载'
  if (/ENOSPC|No space left/i.test(msg)) return '手机存储空间不足'
  if (/EACCES|Permission denied/i.test(msg)) return '没有写入文件的权限'
  if (/Unable to resolve host|UnknownHost|ECONNREFUSED/i.test(msg)) return '线路连不上'
  // 原生看门狗的「等了 N 秒没有任何数据」原样透传 —— 它已经是一句人话，
  // 而且带上了具体秒数。注意上层**不再**据此换线路，只如实报错。
  if (/没有任何数据/.test(msg)) return msg
  if (/HTTP 401/.test(msg)) return '线路要求授权（HTTP 401），先在浏览器里打开一次该站'
  if (/HTTP 403/.test(msg)) return '线路拒绝了这次请求（HTTP 403）'
  if (/timeout|timed out/i.test(msg)) return '下载超时'
  if (/HTTP (\d{3})/.test(msg)) return `线路返回 ${/HTTP (\d{3})/.exec(msg)?.[1] ?? ''}`
  return msg.slice(0, 80) || '下载失败'
}

export interface InnerDownloadOptions {
  url: string
  fileName: string
  expectBytes?: number
  /** 需要鉴权的资源才传（CI 产物）；公开资源留空 */
  headers?: Record<string, string>
  /** 来源仓库，写下载记录用 */
  repo?: string
  kind?: DownloadKind
  tag?: string
  /** 期望并发数，1 表示单线程；不传由原生决定（默认 8 路） */
  parts?: number
  /** 是否接着上次的断点下，默认 true */
  resume?: boolean
  /** 先清掉断点再下 */
  reset?: boolean
  onProgress?: (p: NativeProgress) => void
}

/**
 * 应用内下载。返回落盘路径供随后安装。
 *
 * 不做「先 HEAD 探活」：这一步在原生侧会多一个往返，而下载本身失败时
 * 也会带着状态码回来，上层照样能换线路重试。
 */
export async function innerDownload(o: InnerDownloadOptions): Promise<NativeDownloadResult> {
  if (desktopDownloadAvailable()) {
    // 桌面壳：主进程流式下载（断点续传不支持，但大文件/断网不再依赖浏览器）
    // 桌面的取消按「最终落盘路径」索引；开始前只能先记名字，结束时清掉
    desktopActivePath = null
    const r = await desktopDownload({
      url: o.url,
      fileName: o.fileName,
      ...(o.headers ? { headers: o.headers } : {}),
      onProgress: (d: DesktopProgress) =>
        o.onProgress?.({ bytes: d.bytes, total: d.total, kbps: 0, parts: 1 }),
    })
    desktopActivePath = null
    return r
  }
  if (!nativeDownloadAvailable()) throw new Error('当前环境不支持应用内下载')
  let handle: { remove: () => void | Promise<void> } | null = null
  if (o.onProgress) {
    try {
      handle = await Downloader.addListener('progress', (d) => o.onProgress?.(d))
    } catch {
      // 监听不上不影响下载，只是没有进度条
    }
  }
  try {
    return await Downloader.download({
      url: o.url,
      fileName: o.fileName,
      expectBytes: o.expectBytes,
      ...(o.headers ? { headers: o.headers } : {}),
      ...(o.repo ? { repo: o.repo } : {}),
      ...(o.kind ? { kind: o.kind } : {}),
      ...(o.tag ? { tag: o.tag } : {}),
      ...(o.parts && o.parts > 1 ? { parts: o.parts } : {}),
      ...(o.resume === false ? { resume: false } : {}),
      ...(o.reset ? { reset: true } : {}),
    })
  } catch (err) {
    throw new Error(humanError(err))
  } finally {
    try {
      await handle?.remove()
    } catch {
      // 忽略
    }
  }
}

/**
 * 丢掉某个文件的断点。用户点「清除断点，重新下载」时调用 ——
 * 半截文件与账本一起删，下次从零开始。
 */
export async function discardResume(fileName: string): Promise<void> {
  if (!nativeDownloadAvailable()) return
  try {
    await Downloader.discard({ fileName })
  } catch {
    // 删不掉就算了，下次仍然是续传
  }
}

/**
 * 调起系统安装器。没有「未知来源」授权时会跳到设置页并返回 needPermission。
 *
 * @param autoDelete 装完后是否删掉 App 私有目录里的这个包。默认删 —— 那个目录
 *                   Android 11 起文件管理器进不去，留着用户既看不见也删不掉。
 *                   真正删除在原生侧 onResume 里，且确认装上了才动手。
 */
export async function installApk(path: string, autoDelete = true): Promise<InstallResult> {
  if (!nativeDownloadAvailable()) throw new Error('当前环境不支持直接安装')
  try {
    return await Downloader.install({ path, autoDelete })
  } catch (err) {
    throw new Error(humanError(err))
  }
}

/**
 * 用别的软件打开安装包：先投到公共「下载/ghx」，再弹系统「用哪个应用打开」。
 *
 * 私有目录 FileProvider 只能让本应用调安装器；要让系统「下载」、压缩软件、
 * 网盘也认，必须有一份在公共下载集合里。
 */
export async function shareApk(path: string): Promise<InstallResult & { exported?: boolean }> {
  if (!nativeDownloadAvailable()) throw new Error('当前环境不支持直接安装')
  try {
    return await Downloader.share({ path })
  } catch (err) {
    throw new Error(humanError(err))
  }
}

/** 下载面板已经关闭、完全交给后台：让原生在 APK 完成后自动跳安装器 */
export async function setDownloadBackground(on: boolean): Promise<void> {
  if (!nativeDownloadAvailable()) return
  try {
    await Downloader.setBackground({ on })
  } catch {
    // 旧原生壳没有这个方法时保持原行为：通知栏点安装
  }
}

/**
 * 看 App 私有下载目录里有什么、占多少。
 *
 * 网页端恒为空 —— 那边没有本地下载目录，设置页据此显示一句说明。
 */
export async function listDlFiles(): Promise<DlDirInfo> {
  if (!nativeDownloadAvailable()) return { files: [], totalBytes: 0, count: 0 }
  try {
    const r = await Downloader.list()
    return {
      files: Array.isArray(r?.files) ? r.files : [],
      totalBytes: Number(r?.totalBytes) || 0,
      count: Number(r?.count) || 0,
      error: r?.error,
    }
  } catch {
    return { files: [], totalBytes: 0, count: 0 }
  }
}

/** 清空私有下载目录；正在下载的那个会被跳过，skipped 里如实反映 */
export async function clearDlFiles(): Promise<DlClearResult> {
  if (!nativeDownloadAvailable()) return { removed: 0, bytes: 0, skipped: 0 }
  try {
    const r = await Downloader.clear()
    return {
      removed: Number(r?.removed) || 0,
      bytes: Number(r?.bytes) || 0,
      skipped: Number(r?.skipped) || 0,
      error: r?.error,
    }
  } catch (err) {
    return { removed: 0, bytes: 0, skipped: 0, error: humanError(err) }
  }
}

/** 取消当前下载（原生侧会关掉连接并删掉 .part；桌面按最终路径找那次下载） */
let desktopActivePath: string | null = null
export async function cancelInnerDownload(): Promise<void> {
  if (desktopDownloadAvailable()) {
    if (desktopActivePath) {
      try {
        await cancelDesktopDownload(desktopActivePath)
      } catch {
        // 取消是尽力而为
      }
      desktopActivePath = null
    }
    return
  }
  if (!nativeDownloadAvailable()) return
  try {
    await Downloader.cancel()
  } catch {
    // 取消是尽力而为，失败不打扰用户
  }
}

/**
 * 查询原生下载状态。网页端恒返回「没有在跑」——
 * 那边没有原生通道，也不存在「下载跑到一半页面没了」这种事。
 */
export async function downloadStatus(): Promise<NativeStatus> {
  if (!nativeDownloadAvailable()) {
    return { running: false, hasResult: false, bytes: 0, total: 0, kbps: 0, fileName: '', ms: 0 }
  }
  try {
    return await Downloader.status()
  } catch {
    return { running: false, hasResult: false, bytes: 0, total: 0, kbps: 0, fileName: '', ms: 0 }
  }
}

/**
 * 批量检查文件是否还在。
 *
 * 下载记录只存了路径，用户清过 App 存储、系统清理过缓存之后，路径就指空了。
 * 面板要能区分「还能装」与「只剩一条记录」，不能给一个点了报错的安装按钮。
 */
export async function filesExist(paths: string[]): Promise<Record<string, boolean>> {
  if (paths.length === 0 || !nativeDownloadAvailable()) return {}
  try {
    const r = await Downloader.exists({ paths })
    return r?.exists ?? {}
  } catch {
    return {}
  }
}

/**
 * 认领一条待记录的下载。取走即清空 —— 同一个结果不会被记两次。
 *
 * 正常时序下，下载一结束 DownloadSheet 立刻来取；页面不在了就留到下次启动，
 * 由 App 启动时兜一次。这样「熄屏下载完 → 回来」也能在记录里看到。
 */
export async function takePendingDownload(): Promise<PendingDownload | null> {
  if (!nativeDownloadAvailable()) return null
  try {
    const r = await Downloader.takePending()
    return parsePendingDownload(r?.raw)
  } catch {
    return null
  }
}

/**
 * 通知栏进度能不能看见。
 *
 * Android 13 起 POST_NOTIFICATIONS 是运行时权限，被拒时前台服务照跑、下载照旧，
 * 但通知被系统丢弃 —— 用户看到的就是「消息栏里一片空白，不知道下到哪了」。
 * 设置页和下载面板靠这个决定要不要提示「去开启」。
 */
export interface NotifyState {
  /** Android 13+ 才需要运行时授权 */
  needed: boolean
  granted: boolean
  /** 系统设置里本应用的通知总开关 */
  enabled: boolean
  /** 实际上能不能在消息栏看到进度 */
  visible: boolean
}

const NOTIFY_UNKNOWN: NotifyState = {
  needed: false,
  granted: true,
  enabled: true,
  visible: true,
}

export async function readNotifyState(): Promise<NotifyState> {
  if (!nativeDownloadAvailable()) {
    // 网页端没有消息栏这回事，交给调用方用 nativeDownloadAvailable 判断要不要显示
    return { needed: false, granted: true, enabled: true, visible: false }
  }
  try {
    const r = await Downloader.notifyState()
    return {
      needed: !!r?.needed,
      granted: !!r?.granted,
      enabled: !!r?.enabled,
      visible: !!r?.visible,
    }
  } catch {
    // 老壳没有这个接口：按「能看见」处理，别把正常的机器误标成关掉了
    return NOTIFY_UNKNOWN
  }
}

/** 跳到本应用的通知设置页，让用户自己把开关打开 */
export async function openNotifySettings(): Promise<void> {
  if (!nativeDownloadAvailable()) return
  try {
    await Downloader.openNotifySettings()
  } catch {
    // 跳不过去就只能作罢，不弹错误打断下载
  }
}

/* ---------------- 另存到公共目录 ---------------- */

/*
 * 实现放在 savefile.ts —— 那是 Exporter 插件唯一的 JS 门面。
 * 这里只做转出，免得同一个原生插件被 registerPlugin 注册两次。
 */
export { mimeOfName, saveToPublic, type SaveTargetResult } from './savefile'

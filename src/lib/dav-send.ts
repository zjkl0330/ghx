/**
 * 云盘请求的传输层：三个壳各走各的路。
 *
 * WebDAV 服务器基本都不发 CORS 头，浏览器里 fetch 一定会被预检拦下来。
 * 所以：
 *   · Android  → CapacitorHttp（原生请求，不发预检）；
 *   · Windows  → 主进程 net.fetch（同上）；
 *   · 浏览器   → 只能 fetch，失败时把「请在 App 里用」说清楚，别甩一句 Failed to fetch。
 *
 * 这里只做「怎么发」，协议细节在 webdav.ts。
 */
import { DavError, type DavRequest, type DavResponse, type DavTransport } from './webdav'
import { nativeHttpPlugin } from './platform/http'

function isNative(): boolean {
  const cap = (globalThis as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor
  return typeof cap?.isNativePlatform === 'function' ? cap.isNativePlatform() : false
}

const NATIVE_TIMEOUT = 20_000

/**
 * 原生通道：CapacitorHttp 的 method 是字符串，PROPFIND / MKCOL 都能原样发出去。
 *
 * 注意这里**不是**靠 `plugins.CapacitorHttp.enabled`：那个开关会让 WebView 接管
 * 所有 http(s) 请求（包括 GitHub API 与 ZIP 下载）。插件在 Bridge 里无条件注册，
 * 直接 request 就走 OkHttp —— 只影响这一条 WebDAV 通道。
 */
const nativeSend: DavTransport = async (req: DavRequest): Promise<DavResponse> => {
  const CapacitorHttp = await nativeHttpPlugin()
  if (!CapacitorHttp) throw new Error('当前环境没有原生 HTTP 通道')
  try {
    const res = await CapacitorHttp.request({
      url: req.url,
      method: req.method,
      headers: req.headers,
      data: req.body,
      responseType: 'text',
      connectTimeout: NATIVE_TIMEOUT,
      readTimeout: NATIVE_TIMEOUT,
    })
    const text = typeof res.data === 'string' ? res.data : JSON.stringify(res.data ?? '')
    return { status: res.status, text }
  } catch (err) {
    throw new DavError(`连不上服务器：${(err as Error).message}`, 0)
  }
}

/** 桌面通道：交给主进程，Node 侧没有同源策略 */
const desktopSend: DavTransport = async (req: DavRequest): Promise<DavResponse> => {
  const api = window.ghxDesktop
  if (!api?.davRequest) throw new DavError('桌面壳版本太旧，重新下载一个 exe', 0)
  const res = await api.davRequest(req)
  return { status: res.status, text: res.text }
}

/** 浏览器：能通就通，通不了把原因讲明白 */
const webSend: DavTransport = async (req: DavRequest): Promise<DavResponse> => {
  let res: Response
  try {
    res = await fetch(req.url, {
      method: req.method,
      headers: req.headers,
      body: req.body,
    })
  } catch {
    throw new DavError(
      '浏览器直连被同源策略拦住了（WebDAV 服务器通常不放行跨域）。用手机 App 或 Windows 桌面版就能存，那边走的是原生请求。',
      0,
    )
  }
  return { status: res.status, text: await res.text() }
}

export function pickDavTransport(): DavTransport {
  if (typeof window !== 'undefined' && window.ghxDesktop?.davRequest) return desktopSend
  if (isNative()) return nativeSend
  return webSend
}

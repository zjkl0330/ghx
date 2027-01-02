/**
 * 原生 HTTP 的唯一出口（R10 收口）。
 *
 * 此前 update / trends / mirrors / dav-send / actions-ext 五个文件各自
 * `await import('@capacitor/core')` 拿 CapacitorHttp —— 平台门面（R10）的
 * 验收口径是「所有原生调用统一走门面」，这五处都是漏网的。
 *
 * 这里不改变行为：返回结构仍与 CapacitorHttp 一致（status/headers/data），
 * 调用方只换 import 来源。桌面与网页没有这条通道，调用方先用 can('nativeHttp') 判。
 */

export interface NativeHttpResult {
  status: number
  headers: Record<string, string>
  /** JSON 对象、字符串或 ArrayBuffer（取决于 responseType） */
  data: unknown
}

export interface NativeHttpRequest {
  url: string
  method: string
  headers?: Record<string, string>
  /** 请求体；原生端会按 content-type 处理 */
  data?: unknown
  /** 'arraybuffer' 时 data 是 ArrayBuffer 或 base64 字符串（见 actions-ext 的归一化） */
  responseType?: 'json' | 'text' | 'arraybuffer'
  /** 原生层超时（毫秒）；0 表示不限 */
  connectTimeout?: number
  readTimeout?: number
}

type CapacitorHttpLike = {
  request(o: NativeHttpRequest): Promise<NativeHttpResult>
}

let cached: CapacitorHttpLike | null = null
let loaded = false

async function httpPlugin(): Promise<CapacitorHttpLike | null> {
  if (loaded) return cached
  loaded = true
  try {
    const mod = (await import('@capacitor/core')) as {
      CapacitorHttp?: CapacitorHttpLike
    }
    cached = mod.CapacitorHttp ?? null
  } catch {
    cached = null
  }
  return cached
}

/** 有没有原生 HTTP 通道（Android/iOS 原生壳才有；桌面与网页返回 null） */
export async function nativeHttpPlugin(): Promise<CapacitorHttpLike | null> {
  if (typeof window !== 'undefined' && (window as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.() !== true) {
    return null
  }
  return httpPlugin()
}

/** 便捷封装：非原生环境直接抛错，调用方自行降级到 fetch */
export async function nativeHttp(o: NativeHttpRequest): Promise<NativeHttpResult> {
  const plugin = await nativeHttpPlugin()
  if (!plugin) throw new Error('当前环境没有原生 HTTP 通道')
  return plugin.request(o)
}

/**
 * 反馈配图：读本地图片 → 缩到最长边 1440 → 压成 JPEG data URL。
 *
 * 为什么要压：手机原图动辄 5~10MB，直接 base64 会把请求体和 KV 都撑大；
 * 反馈里的截图只要看得清字，1440 宽足够。压缩全在本地完成，不上传原图。
 */

import { IMAGE_MAX_CHARS } from './feedback'

/** 示例：1440 宽的截图压到 JPEG 后一般 200~600KB */
export const IMAGE_MAX_EDGE = 1440
/** 原图上限；再大先自己裁一下，避免 WebView 解码吃掉内存 */
export const IMAGE_MAX_INPUT = 8 * 1024 * 1024

const EDGES = [IMAGE_MAX_EDGE, 1080, 800, 600, 420]

export function imageFileProblem(file: { type: string; size: number } | null): string | null {
  if (!file) return null
  if (!/^image\/(jpeg|png|webp)$/i.test(file.type)) return '只支持 JPG / PNG / WebP 图片'
  if (file.size > IMAGE_MAX_INPUT) return '原图超过 8MB，先裁一下再选'
  return null
}

/** 等比缩放，长边不超过 maxEdge；宽高至少 1 像素 */
export function fitSize(
  width: number,
  height: number,
  maxEdge: number = IMAGE_MAX_EDGE,
): { w: number; h: number } {
  const w = Math.max(1, Math.round(Number(width) || 0))
  const h = Math.max(1, Math.round(Number(height) || 0))
  const scale = Math.min(1, maxEdge / Math.max(w, h))
  return {
    w: Math.max(1, Math.round(w * scale)),
    h: Math.max(1, Math.round(h * scale)),
  }
}

export type ImageResult = { ok: true; dataUrl: string } | { ok: false; error: string }

interface Decoded {
  source: CanvasImageSource
  width: number
  height: number
  release: () => void
}

async function decode(file: File): Promise<Decoded> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file)
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        release: () => bitmap.close(),
      }
    } catch {
      // 有些 WebView 解不了 HEIC 之类的格式，交给 <img> 再试一次
    }
  }

  const url = URL.createObjectURL(file)
  const img = new Image()
  try {
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = () => reject(new Error('decode'))
      img.src = url
    })
  } catch (err) {
    URL.revokeObjectURL(url)
    throw err
  }
  return {
    source: img,
    width: img.naturalWidth,
    height: img.naturalHeight,
    release: () => URL.revokeObjectURL(url),
  }
}

/**
 * 压缩并返回 data URL。失败返回中文文案，不抛给界面。
 * 先降质量再降尺寸：文字截图对清晰度敏感，优先保住分辨率。
 */
export async function compressImage(
  file: File,
  maxChars: number = IMAGE_MAX_CHARS,
): Promise<ImageResult> {
  const problem = imageFileProblem(file)
  if (problem) return { ok: false, error: problem }

  let decoded: Decoded
  try {
    decoded = await decode(file)
  } catch {
    return { ok: false, error: '这张图片读不出来，换一张试试' }
  }

  try {
    if (!decoded.width || !decoded.height) {
      return { ok: false, error: '这张图片是空的，换一张试试' }
    }
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    if (!ctx) return { ok: false, error: '当前设备压不了图，先不传图片吧' }

    for (const edge of EDGES) {
      const { w, h } = fitSize(decoded.width, decoded.height, edge)
      canvas.width = w
      canvas.height = h
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, w, h)
      ctx.drawImage(decoded.source, 0, 0, w, h)
      for (let quality = 0.82; quality >= 0.4; quality -= 0.12) {
        const dataUrl = canvas.toDataURL('image/jpeg', quality)
        if (dataUrl.length <= maxChars) return { ok: true, dataUrl }
      }
    }
    return { ok: false, error: '图片压不下来，换一张小一点的' }
  } catch {
    return { ok: false, error: '这张图片处理失败，换一张试试' }
  } finally {
    decoded.release()
  }
}

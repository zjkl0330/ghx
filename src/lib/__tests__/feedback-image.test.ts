import { describe, expect, it } from 'vitest'
import { fitSize, imageFileProblem, IMAGE_MAX_INPUT } from '../feedback-image'

describe('反馈配图', () => {
  it('等比缩到最长边以内', () => {
    expect(fitSize(2880, 1440, 1440)).toEqual({ w: 1440, h: 720 })
    expect(fitSize(100, 3000, 1440)).toEqual({ w: 48, h: 1440 })
  })

  it('小图不放大，空尺寸兜底为 1 像素', () => {
    expect(fitSize(800, 600, 1440)).toEqual({ w: 800, h: 600 })
    expect(fitSize(0, 0, 1440)).toEqual({ w: 1, h: 1 })
  })

  it('只接受 JPEG / PNG / WebP，原图不超过 8MB', () => {
    expect(imageFileProblem(null)).toBeNull()
    expect(imageFileProblem({ type: 'image/jpeg', size: 1024 })).toBeNull()
    expect(imageFileProblem({ type: 'image/png', size: 1024 })).toBeNull()
    expect(imageFileProblem({ type: 'image/gif', size: 1024 })).toContain('只支持')
    expect(imageFileProblem({ type: 'image/jpeg', size: IMAGE_MAX_INPUT + 1 })).toContain('8MB')
  })
})

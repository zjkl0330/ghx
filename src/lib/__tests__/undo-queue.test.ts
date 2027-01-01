import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { UndoQueue } from '../undo-queue'

describe('撤销队列', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('只保留最后一条，5 秒后自动过期', async () => {
    const q = new UndoQueue(5000)
    const first = vi.fn(async () => undefined)
    const second = vi.fn(async () => undefined)
    q.push({ label: 'A', undo: first })
    q.push({ label: 'B', undo: second })
    expect(q.get()?.label).toBe('B')
    expect(await q.run()).toBe(true)
    expect(second).toHaveBeenCalledTimes(1)
    expect(first).not.toHaveBeenCalled()
    expect(q.get()).toBeNull()
  })

  it('过期后不再可撤销', () => {
    const q = new UndoQueue(5000)
    q.push({ label: 'A', undo: async () => undefined })
    vi.advanceTimersByTime(5001)
    expect(q.get()).toBeNull()
  })
})

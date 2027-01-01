/**
 * 短时撤销队列（对应 Tentako 的 "Most things can be undone for a few seconds"）。
 *
 * 只存最近一条操作：{ label, undo }。写操作本身已成功，撤销是「补一次反向请求」，
 * 失败时由调用方 toast 告诉用户去网页处理 —— 不会假装回滚成功。
 * 纯逻辑 + 计时由组件管理，方便单测。
 */
export interface UndoEntry {
  label: string
  undo: () => Promise<void>
}

export class UndoQueue {
  private current: UndoEntry | null = null
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly ttlMs = 5000, private readonly onChange?: () => void) {}

  get(): UndoEntry | null {
    return this.current
  }

  push(entry: UndoEntry): void {
    this.clearTimer()
    this.current = entry
    this.timer = setTimeout(() => {
      this.current = null
      this.timer = null
      this.onChange?.()
    }, this.ttlMs)
    this.onChange?.()
  }

  async run(): Promise<boolean> {
    const entry = this.current
    if (!entry) return false
    this.clear()
    await entry.undo()
    return true
  }

  clear(): void {
    this.clearTimer()
    if (this.current) {
      this.current = null
      this.onChange?.()
    }
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer)
      this.timer = null
    }
  }
}

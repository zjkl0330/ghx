/**
 * 请求次序闸门。
 *
 * 页面切换筛选时，旧请求还在路上。它晚到时如果照旧写 state，就会把刚渲染
 * 好的新列表换回旧筛选的内容 —— 慢网下最容易撞见：「已关闭」刷成「开启中」。
 * 旧请求失败时更糟，正常页面上会多压一条红字。
 *
 * 光靠「组件是否卸载」判断不够：切筛选不卸载组件，`alive` 一直是 true。
 * 所以每轮请求先领一张票，只有最新那张票能碰 state。
 *
 * ```ts
 * const ticket = gate.begin()
 * const v = await fetchSomething()
 * if (!gate.isCurrent(ticket)) return   // 这一轮已经被后来的请求顶掉了
 * setData(v)
 * ```
 */
export class LatestGate {
  private seq = 0

  /** 领一张新票。领到的那一刻，之前所有票立即作废 */
  begin(): number {
    this.seq += 1
    return this.seq
  }

  /** 这张票是不是仍然最新。**没领过票（0）永远不算最新** */
  isCurrent(ticket: number): boolean {
    return ticket > 0 && ticket === this.seq
  }

  /**
   * 作废所有在途票，但不领新票。
   *
   * 用于「条件变了、暂时不发新请求」的场合：在途的旧响应回来也不许写 state。
   */
  invalidate(): void {
    this.seq += 1
  }
}

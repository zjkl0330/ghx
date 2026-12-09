/**
 * 「现在该不该自动跑这个请求」。
 *
 * 后台轮询是最容易被忽视的额度消耗：通知每 5 分钟一次、流水线页 12 秒一次，
 * 用户早就切去别的应用了，App 还在替他把配额一点点花掉。手机时代这个代价
 * 是真金白银的流量与电量，不是「多几次请求无所谓」。
 *
 * 所以统一成一条判断，轮询的每一处都先问它：
 * ① 页面在不在前台（切后台 / 锁屏就不跑）；
 * ② 用户是不是正看着这一屏（看着才刷，切走了就别替他刷）；
 * ③ 刚刷过的不再刷（避免刚回来那一下连撞两次）。
 *
 * 写成纯函数是为了能对着表格断言 —— 散在四五个 useEffect 里的 `if` 迟早
 * 有一处漏掉，而漏掉的那一处不会报错，只会安静地扣配额。
 */

/** 轮询时用得到的那几个状态 */
export interface PollGate {
  /** 应用是否在前台。原生端来自 `appStateChange`，网页端来自 `visibilitychange` */
  active: boolean
  /** 那一屏现在用户看不看得见（页签没切走、没被别的路由压住、没被锁屏盖住） */
  visible: boolean
  /** 上次成功刷新的时间（毫秒）。0 表示还没刷过 */
  lastAt: number
  /** 现在 */
  now: number
  /** 两次刷新之间的最小间隔 */
  minGap: number
}

/** 该不该这次刷新 */
export function shouldPoll(g: PollGate): boolean {
  if (!g.active) return false
  if (!g.visible) return false
  // 时钟回拨过：当作没刷过，宁可多刷一次也别一直不刷
  if (g.lastAt <= 0) return true
  const age = g.now - g.lastAt
  if (age < 0) return true
  return age >= g.minGap
}

/**
 * 回到前台那一下要不要立刻补一次。
 *
 * 和 `shouldPoll` 分开是因为语义不同：前台定时器到点该不该刷，看的是最小间隔；
 * 「刚切回来」看的是「隔了这么久，值得补一次吗」—— 切出去两秒就回来，
 * 屏幕上那份几乎还是新的，补刷只是白花一次。
 */
export function shouldCatchUp(lastAt: number, now: number, minGap: number): boolean {
  if (lastAt <= 0) return true
  const age = now - lastAt
  if (age < 0) return true
  return age >= minGap
}

/**
 * 轮询周期随「有没有活正在干」变化。
 *
 * 流水线有任务在跑时 12 秒看一次是合理的；全程空闲还这么刷就纯属浪费。
 * 空闲时退到分钟级 —— 用户只是把这一屏摆着，没必要替他盯着。
 */
export function pollInterval(busy: boolean, busyMs: number, idleMs: number): number {
  if (busy) return Math.max(1_000, busyMs)
  return Math.max(busyMs, idleMs)
}

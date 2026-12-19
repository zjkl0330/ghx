/**
 * 无令牌模式（访客）开关。
 *
 * 开着时不读取保险库里的令牌，所有请求走 GitHub 匿名接口：
 * 公开仓库、用户、Issue / PR、用户与仓库搜索都能看，写操作全部关闭。
 * 关掉后回到正常模式，原来的令牌还在保险库里，没有被删。
 */

const KEY = 'ghx.guest'

export function readGuestMode(): boolean {
  try {
    return globalThis.localStorage?.getItem(KEY) === '1'
  } catch {
    return false
  }
}

export function writeGuestMode(on: boolean): void {
  try {
    if (on) globalThis.localStorage?.setItem(KEY, '1')
    else globalThis.localStorage?.removeItem(KEY)
  } catch {
    /* 隐私模式下写不进去，本次会话仍然生效 */
  }
}

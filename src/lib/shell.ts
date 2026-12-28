/**
 * 「这个页面跑在什么壳里」的对外名字。
 *
 * 实现在 `./platform` —— 平台判断、能力矩阵、事件订阅全在那一层，
 * 这里只转发三个判定函数，保留老路径是为了不把二十多个调用点一起改掉。
 * 新代码直接 import `./platform`，不要再往这里加东西。
 */
export { isHarmony, isNativeShell, shellKind } from './platform'
export { shellKindOf } from './platform/types'
export type { ShellKind } from './platform/types'

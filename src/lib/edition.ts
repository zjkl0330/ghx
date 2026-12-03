/**
 * 构建版本（edition）。
 *
 * 同一个代码库出两个包：
 * - `full`：手机 / 手表通用，带 22 MB 的 OPPO Sans；
 * - `mini`：只给手表，剔除字体与字体选择，安装包小一个数量级。
 *
 * 这个常量决定三件事，改的时候要一起改：
 * 1. 更新检查挑哪个 APK（`update.ts` 的 `pickApk`）；
 * 2. 设置里显不显示「界面字体」；
 * 3. `font.ts` 是不是强制系统字体。
 *
 * `typeof` 兜底是给 vitest 的：单测不走 vite 的 define，
 * 直接读会抛 ReferenceError。
 */
export type Edition = 'full' | 'mini'

export const EDITION: Edition = typeof __GHX_EDITION__ === 'undefined' ? 'full' : (__GHX_EDITION__ as Edition)

export const isMini = EDITION === 'mini'

/**
 * 中文输入法的按键判据。
 *
 * 为什么单独成文件：这不是某一处的特例，而是**所有**「回车提交」输入的共同前提。
 * 用拼音打字时，那个回车是「把候选词上屏」，不是「提交」；不区分的话，
 * 用户打「你好」按回车上屏，搜索框就把 `nihao` 搜了出去（口令框还会把口令
 * 判错一次、解锁失败次数 +1）。Windows 桌面用户几乎 100% 用输入法，
 * 移动端中文用户也一样，所以这条判断要跟着每个回车走。
 *
 * 判据取三样，任何一样成立就算「在组合中」：
 *
 *   - `isComposing`：标准属性，Chrome / Firefox / Safari 都发；
 *   - `nativeEvent.isComposing`：React 合成事件把原生事件裹了一层，
 *     属性留在 nativeEvent 上，直接读 e.isComposing 恒为 undefined；
 *   - `keyCode === 229`：老 Safari / 部分输入法在组合期间只给 229，
 *     不给 isComposing。
 *
 * 三条都不是「浏览器嗅探」，是同一件事的三种历史写法，取并集最稳。
 */
export type KeyLike = {
  key?: string
  keyCode?: number
  isComposing?: boolean
  nativeEvent?: { isComposing?: boolean } | null
}

/** 这次按键是不是输入法正在组词（此时回车属于输入法，不属于页面） */
export function isImeComposing(e: KeyLike | null | undefined): boolean {
  if (!e) return false
  if (e.isComposing === true) return true
  if (e.nativeEvent?.isComposing === true) return true
  // 229 是 IME 处理中的占位码；只在没有 isComposing 可读时才用它，
  // 因为个别旧 WebView 会把普通按键也报成 229（那种情况下宁可少提交一次）
  return e.keyCode === 229
}

/**
 * 是不是「真的要提交」的回车。
 *
 * 组合中的回车一律不算 —— 那一下属于输入法。Alt/Ctrl/Shift + 回车也不算，
 * 那是换行或别的快捷键。
 */
export function isCommitEnter(e: KeyLike | null | undefined): boolean {
  if (!e || e.key !== 'Enter') return false
  if (isImeComposing(e)) return false
  return true
}

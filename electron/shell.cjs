/*
 * 桌面壳里能脱离 Electron 跑的那部分逻辑。
 *
 * 抽出来的理由很朴素：右键菜单的模板、窗口位置的回读，都是「给一组输入、算一组输出」，
 * 不需要真的开一个窗口才能验证。放在这里就能用 `scripts/test-shell.mjs` 直接跑，
 * 出问题改一行、跑一次，不用起 Xvfb 等 Chromium。
 *
 * main.cjs 只负责把这里的输出接到 Electron 的 API 上（buildFromTemplate / setBounds）。
 */

/** 窗口最小尺寸，与 BrowserWindow 的 minWidth / minHeight 保持一致 */
const MIN_W = 400
const MIN_H = 520

/**
 * 右键菜单模板。
 *
 * Windows 上没有系统右键菜单 —— Electron 默认不弹任何东西，所以输入框里
 * 右键是死键：用户想把令牌粘进输入框，右键点下去什么也没有，只能突然想起
 * 要用 Ctrl+V。这是桌面版最容易让人「用不下去」的一处，不是锦上添花。
 *
 * 规则按「这里能做什么」给，不按「这是什么控件」给：
 *
 *   - 可编辑 + 有选中 → 剪切 / 复制 / 粘贴 / 全选
 *   - 可编辑 + 无选中 → 粘贴 / 全选（剪切与复制留着，但禁用，视觉上更可预期）
 *   - 只读区有选中 → 复制（README 里抄一段命令，桌面上只能 Ctrl+C 也行，
 *     但右键更顺手；这条也让「不可编辑」不等于「不能复制」）
 *   - 点在链接上 → 在浏览器打开（页面里外链一律交给系统浏览器，见 main.cjs）
 *   - 其余 → 空数组，main.cjs 据此不弹菜单（点空白处弹「刷新」会让窗口像个网页）
 *
 * 返回的是纯数据，不引用 Electron 类型：`role` 交给 buildFromTemplate 解释。
 */
function contextMenuTemplate(params) {
  const p = params || {}
  const flags = p.editFlags || {}
  const items = []

  if (p.linkURL && /^https?:\/\//i.test(p.linkURL)) {
    items.push({ id: 'open-link', label: '在浏览器中打开', url: p.linkURL })
    items.push({ type: 'separator' })
  }

  if (p.isEditable) {
    items.push({ id: 'cut', label: '剪切', role: 'cut', enabled: flags.canCut !== false })
    items.push({ id: 'copy', label: '复制', role: 'copy', enabled: flags.canCopy !== false })
    items.push({ id: 'paste', label: '粘贴', role: 'paste', enabled: flags.canPaste !== false })
    items.push({ type: 'separator' })
    items.push({ id: 'selectAll', label: '全选', role: 'selectAll' })
    return items
  }

  if (p.selectionText || flags.canCopy) {
    items.push({ id: 'copy', label: '复制', role: 'copy', enabled: true })
    return items
  }

  // 只有链接、没有别的：上面的分隔线是多余的
  if (items.length > 0) {
    items.pop()
    return items
  }
  return []
}

/**
 * 从上次记住的窗口位置算出这次开在哪儿。
 *
 * 三种情况要分开：
 *   1. 没有记录 → null，交给 Electron 用默认尺寸居中；
 *   2. 记录了但它在所有显示器之外（拔了扩展屏 / 分辨率变了）→ null，
 *      否则窗口会开在看不见的地方，用户以为程序没启动；
 *   3. 正常 → 夹到最小尺寸再返回。
 *
 * `workAreas` 传的是每块屏幕的工作区（不含任务栏），与 Electron 的
 * `display.workArea` 同形：{ x, y, width, height }。
 */
function restoreBounds(prev, workAreas) {
  if (!prev || typeof prev !== 'object') return null
  const { x, y, width, height } = prev
  if (![x, y, width, height].every((v) => typeof v === 'number' && Number.isFinite(v))) return null
  if (!Array.isArray(workAreas) || workAreas.length === 0) return null

  // 至少 80×40 露在屏幕里才算「看得见」—— 和早先的判定一致，
  // 但边界条件换成闭区间，避免刚好压线时判成不可见
  const visible = workAreas.some((a) => {
    return (
      x <= a.x + a.width - 80 &&
      x + width >= a.x + 80 &&
      y <= a.y + a.height - 40 &&
      y + height >= a.y
    )
  })
  if (!visible) return null

  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.max(MIN_W, Math.round(width)),
    height: Math.max(MIN_H, Math.round(height)),
  }
}

module.exports = { contextMenuTemplate, restoreBounds, MIN_W, MIN_H }

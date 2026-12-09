/*
 * 桌面壳纯逻辑的验收。跑法：node scripts/test-shell.mjs
 *
 * 不依赖 Electron、不启动窗口 —— 这两块逻辑本来就是纯函数，
 * 用真实窗口验证反而更慢、更容易被环境问题搅浑。
 */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { contextMenuTemplate, restoreBounds } = require('../electron/shell.cjs')

let pass = 0
const fail = []

function check(name, fn) {
  try {
    fn()
    pass++
  } catch (err) {
    fail.push(`${name}：${err.message}`)
  }
}

const ids = (items) => items.filter((i) => i.id).map((i) => i.id)
const sepCount = (items) => items.filter((i) => i.type === 'separator').length

/* ---------------- 右键菜单 ---------------- */

check('输入框里有选中：剪切 / 复制 / 粘贴 / 全选', () => {
  const t = contextMenuTemplate({
    isEditable: true,
    selectionText: 'ghp_xxx',
    editFlags: { canCut: true, canCopy: true, canPaste: true },
  })
  assert.deepEqual(ids(t), ['cut', 'copy', 'paste', 'selectAll'])
  assert.equal(sepCount(t), 1)
})

check('输入框空着：粘贴仍然可用（这是最常走的一条）', () => {
  const t = contextMenuTemplate({ isEditable: true, editFlags: { canPaste: true } })
  const paste = t.find((i) => i.id === 'paste')
  assert.ok(paste, '没有粘贴项')
  assert.equal(paste.enabled, true)
})

check('剪贴板没内容：粘贴置灰而不是消失', () => {
  const t = contextMenuTemplate({ isEditable: true, editFlags: { canPaste: false } })
  const paste = t.find((i) => i.id === 'paste')
  assert.ok(paste)
  assert.equal(paste.enabled, false)
})

check('只读区选中文字：只有复制', () => {
  const t = contextMenuTemplate({ isEditable: false, selectionText: 'npm i' })
  assert.deepEqual(ids(t), ['copy'])
  assert.equal(sepCount(t), 0)
})

check('点空白：不弹菜单', () => {
  assert.deepEqual(contextMenuTemplate({ isEditable: false }), [])
  assert.deepEqual(contextMenuTemplate({}), [])
})

check('链接上右键：在浏览器打开，末尾不留多余分隔线', () => {
  const t = contextMenuTemplate({ isEditable: false, isLink: true, linkURL: 'https://github.com/zjkl0330/ghx' })
  assert.deepEqual(ids(t), ['open-link'])
  assert.equal(sepCount(t), 0, '只有一项时不该有分隔线')
  assert.equal(t[0].url, 'https://github.com/zjkl0330/ghx')
})

check('非 http 链接不当链接处理（避免把 javascript: 丢给系统）', () => {
  const t = contextMenuTemplate({ isEditable: false, linkURL: 'javascript:alert(1)' })
  assert.deepEqual(t, [])
})

check('链接 + 输入框：先打开，再剪切那一组', () => {
  const t = contextMenuTemplate({
    isEditable: true,
    linkURL: 'https://example.com/x',
    editFlags: { canPaste: true },
  })
  assert.deepEqual(ids(t), ['open-link', 'cut', 'copy', 'paste', 'selectAll'])
  assert.equal(sepCount(t), 2)
})

/* ---------------- 窗口位置回读 ---------------- */

const SCREEN = [{ x: 0, y: 0, width: 1920, height: 1040 }]

check('正常记录：原样恢复', () => {
  const b = restoreBounds({ x: 200, y: 120, width: 1100, height: 780 }, SCREEN)
  assert.deepEqual(b, { x: 200, y: 120, width: 1100, height: 780 })
})

check('记录比最小尺寸还小：夹到 400×520', () => {
  const b = restoreBounds({ x: 10, y: 10, width: 120, height: 90 }, SCREEN)
  assert.equal(b.width, 400)
  assert.equal(b.height, 520)
})

check('整块落在所有屏幕之外（拔了扩展屏）：返回 null 走默认位置', () => {
  const b = restoreBounds({ x: 3000, y: 200, width: 1100, height: 780 }, SCREEN)
  assert.equal(b, null)
})

check('只露出一角（右边缘还露 120px）：仍算可见，不要平白丢失用户摆好的位置', () => {
  const b = restoreBounds({ x: 1800, y: 1000, width: 1100, height: 780 }, SCREEN)
  assert.ok(b, '露出一角却被判成不可见')
  assert.equal(b.x, 1800)
})

check('只露 70px：判定为不可见，回默认位置（摸不到窗口就没法挪回来）', () => {
  const b = restoreBounds({ x: 1850, y: 980, width: 1100, height: 780 }, SCREEN)
  assert.equal(b, null)
})

check('双屏：在第二块屏上的窗口也要认', () => {
  const two = [
    { x: 0, y: 0, width: 1920, height: 1040 },
    { x: 1920, y: 0, width: 2560, height: 1400 },
  ]
  const b = restoreBounds({ x: 2400, y: 300, width: 1100, height: 780 }, two)
  assert.ok(b)
  assert.equal(b.x, 2400)
})

check('记录缺字段 / 损坏：返回 null，不要让 NaN 传到 setBounds', () => {
  assert.equal(restoreBounds({ x: 1, y: 2 }, SCREEN), null)
  assert.equal(restoreBounds({ x: NaN, y: 2, width: 800, height: 600 }, SCREEN), null)
  assert.equal(restoreBounds(null, SCREEN), null)
  assert.equal(restoreBounds({ x: 0, y: 0, width: 800, height: 600 }, []), null)
})

/* ---------------- 汇总 ---------------- */

if (fail.length) {
  console.error(`✗ 桌面壳逻辑 ${fail.length} 项未通过：`)
  for (const f of fail) console.error('  - ' + f)
  process.exit(1)
}
console.log(`✓ 桌面壳逻辑全部通过（${pass} 项）`)

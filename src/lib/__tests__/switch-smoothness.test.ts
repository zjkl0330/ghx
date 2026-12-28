import { readFileSync } from 'node:fs'
import { resolve as resolvePath } from 'node:path'
import { describe, expect, it } from 'vitest'
import { EXIT_WINDOW_MS, resolveBack, sheetBackTarget, type BackState } from '../backnav'

/**
 * 切换流畅度（N2）的守护。
 *
 * 这一项没有「改一个函数就快了」的修法：审查下来三处点名的地方都没有阻塞点 ——
 * 返回栈是纯 switch（O(1)、不碰 DOM）、动作顺序只在 useState 初始化时读一次盘、
 * 列表已经是 useMemo 过的。真正的风险是**以后被改坏**：
 *
 *   · 有人把 `filtered` 的 useMemo 拆掉 → 每次渲染都对几百个仓库重排一次；
 *   · 有人把 `registerLocalBack` / `pushTo` 改成内联函数 → 弹层的返回订阅每帧重挂，
 *     安卓上每次都会走一次桥；
 *   · 有人往 `resolveBack` 里塞 DOM 读取 → 返回键从微秒变成可能卡在布局上。
 *
 * 所以这里把「现状」钉成断言。它不是性能测试（不做计时，不会在慢机器上抖），
 * 而是「不许退回成会卡的样子」的结构门禁。
 */
const APP = readFileSync(resolvePath(__dirname, '../../App.tsx'), 'utf8')
const BACKNAV = readFileSync(resolvePath(__dirname, '../backnav.ts'), 'utf8')

describe('列表计算不能落回渲染期', () => {
  it('仓库列表的筛选 + 排序 + 置顶仍由 useMemo 包着', () => {
    expect(/const filtered = useMemo\(\s*\(\) =>\s*applyPins\(\s*sortRepos\(\s*filterRepos\(/.test(APP)).toBe(true)
  })

  it('筛选依赖只包含真的会影响结果的五项', () => {
    const deps = /\[repos, query, visibility, sort, pins\]/.test(APP)
    expect(deps).toBe(true)
  })

  it('统计数字也是 memo 的，不顺带每次数一遍', () => {
    expect(/const counts = useMemo\(/.test(APP)).toBe(true)
  })
})

describe('回调引用要稳，否则订阅会每帧重挂', () => {
  it('registerLocalBack 是 useCallback —— 弹层的返回订阅靠它稳定', () => {
    expect(/const registerLocalBack = useCallback\(/.test(APP)).toBe(true)
  })

  it('pushTo / popTo / showToast / refreshNotify 都是 useCallback', () => {
    for (const name of ['pushTo', 'popTo', 'showToast', 'refreshNotify']) {
      expect(new RegExp(`const ${name} = useCallback\\(`).test(APP)).toBe(true)
    }
  })

  it('pushTo 不依赖任何会变的 state（依赖数组为空）', () => {
    // 它只读 ref 与纯函数；一旦挂上 state，每次 state 变化都会重建函数，
    // 进而把依赖它的 probeClipboard / 前后台订阅一起重建
    expect(/const pushTo = useCallback\([\s\S]*?\n  \}, \[\]\)/.test(APP)).toBe(true)
  })
})

describe('滚动位置恢复', () => {
  it('换页后先等一帧再写 scrollTop（页面刚挂上时内容是空的）', () => {
    expect(APP).toContain('requestAnimationFrame(put)')
    expect(APP).toContain('cancelAnimationFrame(raf)')
  })

  it('清理函数撤掉补写定时器，不给下一页留一个迟到的写入', () => {
    expect(/if \(timer\) clearTimeout\(timer\)/.test(APP)).toBe(true)
  })
})

describe('返回栈必须是纯判断', () => {
  const state: BackState = {
    screen: 'app',
    guardSheetOpen: false,
    routeDepth: 0,
    sheet: 'none',
    hasWorkflow: false,
    selectMode: false,
    tab: 'repos',
  }

  it('同一份状态调一千次结果不变（无副作用、无隐藏状态）', () => {
    const first = resolveBack(state)
    for (let i = 0; i < 1000; i += 1) expect(resolveBack(state)).toEqual(first)
  })

  it('resolveBack 不读 DOM、不读存储 —— 读一次布局就可能卡在返回键上', () => {
    const body = /export function resolveBack\(([\s\S]*?)\n\}/.exec(BACKNAV)?.[1] ?? ''
    expect(body).not.toBe('')
    expect(body).not.toMatch(/localStorage|document\.|window\./)
  })

  it('弹层回退只查表，不新建对象', () => {
    const a = sheetBackTarget('releases', false, 'none', 'detail')
    expect(a).toBe('detail')
    expect(sheetBackTarget('mirrors', false, 'update')).toBe('update')
  })

  it('退出确认的时间窗仍是 2 秒', () => {
    expect(EXIT_WINDOW_MS).toBe(2000)
  })
})

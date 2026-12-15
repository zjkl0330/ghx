import { describe, expect, it } from 'vitest'
import {
  EXIT_WINDOW_MS,
  exitDecision,
  resolveBack,
  restsOnReturn,
  sheetBackTarget,
  softKeyboardOpen,
  type BackState,
  type SheetName,
} from '../backnav'

function state(patch: Partial<BackState> = {}): BackState {
  return {
    screen: 'app',
    guardSheetOpen: false,
    routeDepth: 0,
    sheet: 'none',
    hasWorkflow: false,
    selectMode: false,
    tab: 'repos',
    ...patch,
  }
}

describe('sheetBackTarget', () => {
  it('发行版与复刻关掉后回到仓库详情', () => {
    expect(sheetBackTarget('releases', false)).toBe('detail')
    expect(sheetBackTarget('forks', false)).toBe('detail')
  })

  it('运行详情从工作流进来时回到工作流', () => {
    expect(sheetBackTarget('run', true)).toBe('workflow')
  })

  it('运行详情没有来源工作流时直接收起', () => {
    expect(sheetBackTarget('run', false)).toBe('none')
  })

  it('加速站面板从更新弹层进来时退回更新弹层', () => {
    expect(sheetBackTarget('mirrors', false, 'update')).toBe('update')
  })

  it('加速站面板从设置页进来时直接收起', () => {
    expect(sheetBackTarget('mirrors', false)).toBe('none')
    expect(sheetBackTarget('mirrors', false, 'none')).toBe('none')
  })

  it('多账号面板按来时的层级退回：详情页或复刻页', () => {
    expect(sheetBackTarget('multi', false, 'none', 'detail', 'detail')).toBe('detail')
    expect(sheetBackTarget('multi', false, 'none', 'detail', 'forks')).toBe('forks')
  })

  it('下载面板按来时的层级退回：更新弹层 / 发行版 / 详情', () => {
    expect(sheetBackTarget('download', false, 'none', 'detail', 'detail', 'update')).toBe('update')
    expect(sheetBackTarget('download', false, 'none', 'detail', 'detail', 'releases')).toBe('releases')
    expect(sheetBackTarget('download', false, 'none', 'detail', 'detail', 'detail')).toBe('detail')
    // 从仓库主页进来时没有上一层弹层，直接收起
    expect(sheetBackTarget('download', false)).toBe('none')
  })

  it('返回键把下载面板交给它自己的来源层级', () => {
    expect(resolveBack(state({ sheet: 'download', downloadReturn: 'update' }))).toEqual({
      kind: 'sheet',
      to: 'update',
    })
  })

  it('源码 ZIP 确认层退回它盖住的那一层', () => {
    // 仓库主页的 chip：没有上一层弹层，直接收起
    expect(sheetBackTarget('zipConfirm', false)).toBe('none')
    // 仓库详情里点「下载源码 ZIP」：退回去继续看详情
    expect(sheetBackTarget('zipConfirm', false, 'none', 'detail', 'detail', 'none', 'none', 'detail')).toBe(
      'detail',
    )
    expect(resolveBack(state({ sheet: 'zipConfirm', zipReturn: 'detail' }))).toEqual({
      kind: 'sheet',
      to: 'detail',
    })
  })

  it('APK 商店是从热门页拉起的全屏清单，返回直接收起', () => {
    expect(sheetBackTarget('apkstore', false)).toBe('none')
    expect(sheetBackTarget('feedback', false)).toBe('none')
    expect(resolveBack(state({ sheet: 'apkstore', tab: 'hot' }))).toEqual({ kind: 'sheet', to: 'none' })
  })

  it('详情从商店钻进来时，关掉回商店而不是掉回热门页', () => {
    expect(sheetBackTarget('detail', false, 'none', 'detail', 'detail', 'none', 'apkstore')).toBe('apkstore')
    expect(resolveBack(state({ sheet: 'detail', detailReturn: 'apkstore', tab: 'hot' }))).toEqual({
      kind: 'sheet',
      to: 'apkstore',
    })
  })

  it('详情从复刻列表钻进来时，关掉回复刻列表', () => {
    expect(resolveBack(state({ sheet: 'detail', detailReturn: 'forks' }))).toEqual({
      kind: 'sheet',
      to: 'forks',
    })
  })

  it('详情从列表/搜索/个人页进来时仍是直接收起', () => {
    expect(sheetBackTarget('detail', false)).toBe('none')
    expect(resolveBack(state({ sheet: 'detail', detailReturn: 'none' }))).toEqual({
      kind: 'sheet',
      to: 'none',
    })
  })

  it('通知线程挂在通知页上面，返回收回线程而不是退通知页', () => {
    expect(sheetBackTarget('thread', false)).toBe('none')
    expect(resolveBack(state({ sheet: 'thread', routeDepth: 1 }))).toEqual({ kind: 'sheet', to: 'none' })
  })

  it('三层链路逐层退：商店 → 详情 → 发行版 → 详情 → 商店 → 收起', () => {
    // 商店里点应用
    expect(resolveBack(state({ sheet: 'apkstore', tab: 'hot' }))).toEqual({ kind: 'sheet', to: 'none' })
    // 详情里点发行版
    expect(resolveBack(state({ sheet: 'releases', detailReturn: 'apkstore' }))).toEqual({
      kind: 'sheet',
      to: 'detail',
    })
    // 关掉详情
    expect(resolveBack(state({ sheet: 'detail', detailReturn: 'apkstore' }))).toEqual({
      kind: 'sheet',
      to: 'apkstore',
    })
  })

  it('其余弹层一律收起', () => {
    const others: SheetName[] = [
      'add',
      'visibility',
      'update',
      'detail',
      'create',
      'workflow',
      'repoPick',
    ]
    for (const s of others) expect(sheetBackTarget(s, false)).toBe('none')
  })
})

describe('resolveBack 层级顺序', () => {
  it('口令面板在最上层，先关它', () => {
    expect(resolveBack(state({ guardSheetOpen: true, sheet: 'detail', tab: 'settings' }))).toEqual({
      kind: 'close-guard',
    })
  })

  it('任意弹层优先于页签与多选', () => {
    expect(resolveBack(state({ sheet: 'detail', tab: 'stars', selectMode: true }))).toEqual({
      kind: 'sheet',
      to: 'none',
    })
  })

  it('子弹层退到详情而不是整屏收起', () => {
    expect(resolveBack(state({ sheet: 'releases' }))).toEqual({ kind: 'sheet', to: 'detail' })
    expect(resolveBack(state({ sheet: 'forks' }))).toEqual({ kind: 'sheet', to: 'detail' })
  })

  it('运行详情按来源回退', () => {
    expect(resolveBack(state({ sheet: 'run', hasWorkflow: true }))).toEqual({
      kind: 'sheet',
      to: 'workflow',
    })
    expect(resolveBack(state({ sheet: 'run' }))).toEqual({ kind: 'sheet', to: 'none' })
  })

  it('二级页面先退一层，而不是回首页', () => {
    expect(resolveBack(state({ routeDepth: 1, tab: 'stars' }))).toEqual({ kind: 'pop-screen' })
    expect(resolveBack(state({ routeDepth: 2, sheet: 'none' }))).toEqual({ kind: 'pop-screen' })
  })

  it('页面栈优先于多选与页签', () => {
    const action = resolveBack(state({ routeDepth: 1, selectMode: true, tab: 'stars' }))
    expect(action).toEqual({ kind: 'pop-screen' })
  })

  it('页面栈里的弹层仍然先关弹层', () => {
    expect(resolveBack(state({ routeDepth: 1, sheet: 'add' }))).toEqual({ kind: 'sheet', to: 'none' })
  })

  it('隐藏了仓库页签时，首页是底栏第一个可见项', () => {
    expect(resolveBack(state({ tab: 'stars', homeTab: 'stars' }))).toEqual({ kind: 'exit' })
    expect(resolveBack(state({ tab: 'hot', homeTab: 'stars' }))).toEqual({ kind: 'home' })
  })

  it('多选状态先退出多选', () => {
    expect(resolveBack(state({ selectMode: true }))).toEqual({ kind: 'exit-select' })
  })

  it('多选会盖过页签：即使同时在别的页签也先退多选', () => {
    expect(resolveBack(state({ selectMode: true, tab: 'stars' }))).toEqual({ kind: 'exit-select' })
  })

  it('非首页页签回到首页', () => {
    for (const tab of ['stars', 'hot', 'pipelines']) {
      expect(resolveBack(state({ tab }))).toEqual({ kind: 'home' })
    }
  })

  it('首页且无任何层级时才退出', () => {
    expect(resolveBack(state())).toEqual({ kind: 'exit' })
  })

  it('批量执行中不放行返回', () => {
    expect(resolveBack(state({ sheet: 'visibility', sheetLocked: true }))).toEqual({
      kind: 'blocked',
    })
  })

  it('同一弹层任务结束后又能正常关闭', () => {
    expect(resolveBack(state({ sheet: 'visibility', sheetLocked: false }))).toEqual({
      kind: 'sheet',
      to: 'none',
    })
  })

  it('任务锁定不会盖过更上层的口令面板', () => {
    expect(
      resolveBack(state({ guardSheetOpen: true, sheet: 'visibility', sheetLocked: true })),
    ).toEqual({ kind: 'close-guard' })
  })

  it('口令屏与锁定屏直接退出，不参与页面层级', () => {
    expect(resolveBack(state({ screen: 'unlock', sheet: 'detail' }))).toEqual({ kind: 'exit' })
    expect(resolveBack(state({ screen: 'locked', selectMode: true }))).toEqual({ kind: 'exit' })
  })
})

describe('exitDecision 双击退出', () => {
  it('第一次按只上膛', () => {
    expect(exitDecision(0, 1_000_000)).toBe('arm')
  })

  it('窗口内第二次按才退出', () => {
    expect(exitDecision(1_000, 2_400)).toBe('exit')
  })

  it('刚好到窗口边界算过期', () => {
    expect(exitDecision(1_000, 1_000 + EXIT_WINDOW_MS)).toBe('arm')
  })

  it('超出窗口要重新上膛', () => {
    expect(exitDecision(1_000, 1_000 + EXIT_WINDOW_MS + 1)).toBe('arm')
  })

  it('时间回拨不误判为退出', () => {
    expect(exitDecision(5_000, 4_000)).toBe('arm')
  })
})

describe('softKeyboardOpen 软键盘启发式', () => {
  it('视口与布局等高 → 键盘没开，焦点残留不吃返回', () => {
    expect(softKeyboardOpen(844, 844)).toBe(false)
    expect(softKeyboardOpen(800, 844)).toBe(false)
  })

  it('视口被压矮超过阈值 → 键盘开着，第一下只收键盘', () => {
    expect(softKeyboardOpen(500, 844)).toBe(true)
    expect(softKeyboardOpen(300, 844)).toBe(true)
  })

  it('阈值边界与自定义阈值', () => {
    expect(softKeyboardOpen(844 - 120, 844)).toBe(true)
    expect(softKeyboardOpen(844 - 120 + 1, 844)).toBe(false)
    expect(softKeyboardOpen(800, 844, 40)).toBe(true)
  })

  it('极端输入不误报：全屏、负差（时钟式异常高度）', () => {
    expect(softKeyboardOpen(1000, 844)).toBe(false)
    expect(softKeyboardOpen(0, 844)).toBe(true)
  })
})

describe('restsOnReturn：被整页顶掉的弹层，退回时要不要放回来', () => {
  it('挂在仓库上、有内容可看的几层放回来', () => {
    for (const s of ['readme', 'releases', 'forks', 'stargazers', 'detail'] as SheetName[]) {
      expect(restsOnReturn(s), s).toBe(true)
    }
  })

  it('办完事就走的表单不放回来', () => {
    for (const s of ['add', 'create', 'backup', 'secret', 'reveal', 'notice', 'download'] as SheetName[]) {
      expect(restsOnReturn(s), s).toBe(false)
    }
  })

  it('没有弹层时当然是 false', () => {
    expect(restsOnReturn('none')).toBe(false)
  })
})

/**
 * 返回键决策。
 *
 * 安卓的返回键语义是「退一层」，不是「退整个 App」。这里把层级单独算成纯函数，
 * 方便覆盖每一种组合，也避免以后新增弹层时忘了接进返回栈。
 */

export type SheetName =
  | 'none'
  | 'add'
  | 'visibility'
  /** 批量动作选择（归档 / 取消归档 / 加话题） */
  | 'batchpick'
  | 'update'
  | 'detail'
  | 'create'
  | 'releases'
  | 'forks'
  /** 谁 star 了这个仓库（从详情里点 Star 数字进来） */
  | 'stargazers'
  | 'workflow'
  | 'run'
  | 'repoPick'
  | 'sort'
  | 'readme'
  | 'mirrors'
  /** 新开 Issue / PR */
  | 'compose'
  /** 运行日志（从运行详情点进来） */
  | 'logs'
  /** 账号切换（多账号） */
  | 'accounts'
  /** 多账号批量动作（同时 star / 同时复刻） */
  | 'multi'
  /** 统一下载面板（更新包 / 发行版附件 / 源码 ZIP） */
  | 'download'
  /**
   * 源码 ZIP 的二级确认。
   *
   * 它和下载面板是两层：仓库页那排 chip 只有 20 多像素高，误点一下就会
   * 触发一轮测速（每条线路 256 KB），先问一句比事后解释便宜。
   */
  | 'zipConfirm'
  /** 下载记录（设置 → 本机数据） */
  | 'dlHistory'
  /** APK 商店（热门页入口的全屏清单） */
  | 'apkstore'
  /** 备份与恢复（设置 → 备份与恢复） */
  | 'backup'
  /** 某个账号的主 / 副密钥 */
  | 'secret'
  /** 主密钥查看密码的设置与清除 */
  | 'reveal'
  /** 通知线程详情（从通知页点进来） */
  | 'thread'
  /**
   * 公告弹层。
   *
   * 它没有「从哪进来」的说法：启动时自动弹，或从设置 → 关于手动打开，
   * 两种情况关掉都回到原来的位置。放在返回栈里只是为了让返回键能关它，
   * 而不是把整个 App 退掉。
   */
  | 'notice'
  /** 反馈与建议（我的 → 反馈与建议） */
  | 'feedback'

/** 首页页签：底栏第一项就是「首页」，返回时回到它 */
export const HOME_TAB = 'repos'

export interface BackState {
  /** app = 主界面；unlock / locked = 口令屏与锁定挡屏 */
  screen: 'app' | 'unlock' | 'locked'
  guardSheetOpen: boolean
  /**
   * 路由栈深度：个人页 / 设置 / 仓库 / Issue / 文件浏览都算一层。
   * 早期叫 screenDepth，路由化之后语义没变，名字改准确了。
   */
  routeDepth: number
  sheet: SheetName
  /** 运行详情是从工作流详情点进来的，返回时应回到上一层而不是直接关掉 */
  hasWorkflow: boolean
  selectMode: boolean
  tab: string
  /** 底栏第一个页签。用户可以把仓库页签藏起来，返回目标要跟着变 */
  homeTab?: string
  /** 弹层里有不可中断的任务（如在跑的批量改可见度），返回不放行 */
  sheetLocked?: boolean
  /** 加速站面板从哪个弹层进来的，返回时回到那一层 */
  mirrorReturn?: SheetName
  /** 自述/发行版/复刻从哪进来的：仓库详情弹层还是仓库主页 */
  subReturn?: SheetName
  /** 多账号面板从哪进来的：详情页还是复刻页 */
  multiReturn?: SheetName
  /** 下载面板从哪进来的：更新弹层、发行版面板还是仓库详情 */
  downloadReturn?: SheetName
  /** 源码 ZIP 确认层从哪进来的：仓库主页还是仓库详情弹层 */
  zipReturn?: SheetName
  /**
   * 仓库详情弹层从哪进来的：列表/搜索/个人页直接进来是 none；
   * 从 APK 商店或复刻列表钻进来时，返回要回到那一层。
   */
  detailReturn?: SheetName
}

export type BackAction =
  | { kind: 'exit' }
  | { kind: 'close-guard' }
  | { kind: 'sheet'; to: SheetName }
  | { kind: 'pop-screen' }
  | { kind: 'exit-select' }
  | { kind: 'home' }
  | { kind: 'blocked' }

/** 关闭某个弹层后应该回到哪里 */
export function sheetBackTarget(
  sheet: SheetName,
  hasWorkflow: boolean,
  mirrorReturn: SheetName = 'none',
  subReturn: SheetName = 'detail',
  multiReturn: SheetName = 'detail',
  downloadReturn: SheetName = 'none',
  detailReturn: SheetName = 'none',
  zipReturn: SheetName = 'none',
): SheetName {
  switch (sheet) {
    // 加速站是从更新弹层点进来的，退回去继续看更新说明，而不是整屏收起
    case 'mirrors':
      return mirrorReturn
    // 这几个是仓库详情的子页，关掉后回到详情，而不是整屏收起
    case 'releases':
    case 'forks':
    case 'readme':
    case 'stargazers':
      return subReturn
    // 详情也可能是「商店 → 应用」或「复刻列表 → 某个复刻」钻进来的，
    // 关掉后要回那一层，不能直接掉回页签
    case 'detail':
      return detailReturn
    // 多账号面板可能从详情进来，也可能从复刻页进来，各回各的
    case 'multi':
      return multiReturn
    // 下载面板三个入口：更新弹层、发行版面板、仓库详情
    case 'download':
      return downloadReturn
    // 确认层可能盖在仓库主页上，也可能盖在仓库详情弹层上
    case 'zipConfirm':
      return zipReturn
    case 'run':
      return hasWorkflow ? 'workflow' : 'none'
    case 'logs':
      return 'run'
    // 通知线程挂在通知页上面，关掉就是回通知列表
    case 'thread':
      return 'none'
    default:
      return 'none'
  }
}

/**
 * 决定这一次返回该做什么。从「最上面一层」往下找第一个可以退的层级：
 * 口令面板 → 任意弹层 → 审计页 → 多选 → 非首页页签 → 退出 App。
 */
export function resolveBack(state: BackState): BackAction {
  // 口令屏上没有可退的界面层级，返回就是离开 App
  if (state.screen !== 'app') return { kind: 'exit' }

  if (state.guardSheetOpen) return { kind: 'close-guard' }

  if (state.sheet !== 'none') {
    // 批量改可见度跑到一半时，界面上已经没有取消按钮，返回键也不该绕过
    if (state.sheetLocked) return { kind: 'blocked' }
    return {
      kind: 'sheet',
      to: sheetBackTarget(
        state.sheet,
        state.hasWorkflow,
        state.mirrorReturn,
        state.subReturn,
        state.multiReturn,
        state.downloadReturn,
        state.detailReturn,
        state.zipReturn,
      ),
    }
  }

  // 二级页面（个人页、设置、仓库、Issue、文件浏览…）先退一层
  if (state.routeDepth > 0) return { kind: 'pop-screen' }

  if (state.selectMode) return { kind: 'exit-select' }

  if (state.tab !== (state.homeTab ?? HOME_TAB)) return { kind: 'home' }

  return { kind: 'exit' }
}

/**
 * 这层弹层被整页顶掉之后，退回时要不要把它放回来。
 *
 * 只认「挂在仓库上、有内容可看」的那几层：自述、发行版、复刻、Star 名单，
 * 以及仓库详情本身。其它一律不放 —— 新建仓库、添加令牌、备份这些是
 * 「办完事就走」的表单，跳走再退回来时把人塞回半张填了一半的表，比直接
 * 回到原页更让人困惑。
 */
export function restsOnReturn(sheet: SheetName): boolean {
  switch (sheet) {
    case 'readme':
    case 'releases':
    case 'forks':
    case 'stargazers':
    case 'detail':
      return true
    default:
      return false
  }
}

/** 连按两次返回才退出的时间窗 */
export const EXIT_WINDOW_MS = 2000

/**
 * 软键盘是否真开着：可视视口比布局视口矮超过阈值即认为键盘弹出。
 *
 * WebView 里输入框的焦点在键盘收起后经常残留（点过搜索框、之后点别处，
 * `activeElement` 还是那个 input），如果返回键见到输入框就只 blur，
 * 用户就得按两下才真的退一层 ——「部分地方点一下、全部都得点两下」。
 * 所以键盘状态改用视口高度差判断：键盘弹起会把 visualViewport 压矮几百像素，
 * 没弹起时两者相等，焦点残留不算数。
 */
export function softKeyboardOpen(
  viewportHeight: number,
  innerHeight: number,
  threshold: number = 120,
): boolean {
  return innerHeight - viewportHeight >= threshold
}

/**
 * 根层的退出确认：第一次只提示，窗口内第二次才真退。
 * lastAt 为 0 表示还没按过。
 */
export function exitDecision(
  lastAt: number,
  now: number,
  windowMs: number = EXIT_WINDOW_MS,
): 'exit' | 'arm' {
  if (lastAt > 0 && now - lastAt >= 0 && now - lastAt < windowMs) return 'exit'
  return 'arm'
}

import { AbilityConstant, UIAbility, Want } from '@kit.AbilityKit'
import { hilog } from '@kit.PerformanceAnalysisKit'
import { window } from '@kit.ArkUI'

const TAG = 'ghx'
const DOMAIN = 0x0001

/**
 * 一个 Ability 装一个页面，页面里是一个 Web 组件。
 *
 * 这里刻意什么都不做：没有启动任务、没有通知、没有后台服务。整个应用
 * 就是「把 dist/ 渲染出来」，和桌面壳的 Electron main 是同一个角色。
 */
export default class EntryAbility extends UIAbility {
  onCreate(want: Want, launchParam: AbilityConstant.LaunchParam): void {
    hilog.info(DOMAIN, TAG, 'EntryAbility onCreate')
  }

  onWindowStageCreate(windowStage: window.WindowStage): void {
    windowStage.loadContent('pages/Index', (err) => {
      if (err.code) {
        hilog.error(DOMAIN, TAG, 'loadContent failed: %{public}s', JSON.stringify(err))
        return
      }
      // 状态栏用浅色文字：应用是深色底，跟着系统走会出现白底白字
      const win = windowStage.getMainWindowSync()
      win.setWindowSystemBarProperties({
        statusBarContentColor: '#FFFFFF',
        navigationBarContentColor: '#FFFFFF',
      }).catch(() => {
        // 个别设备不允许改，保持系统默认即可，不影响内容
      })
    })
  }

  onWindowStageDestroy(): void {
    hilog.info(DOMAIN, TAG, 'EntryAbility onWindowStageDestroy')
  }

  onDestroy(): void {
    hilog.info(DOMAIN, TAG, 'EntryAbility onDestroy')
  }
}

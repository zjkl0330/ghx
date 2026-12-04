import { Icon } from './icons'

/**
 * 手表顶栏的搜索入口。
 *
 * `.searchbtn` 在手机上 `display: none` —— 手机屏幕够宽，搜索框一直摆着就行，
 * 多一个图标反而是噪音。手表上它和折叠的搜索框成对出现。
 */
export function WatchSearchBtn(p: { onClick: () => void }) {
  return (
    <button className="icon-btn searchbtn" onClick={p.onClick} aria-label="搜索">
      <Icon name="search" size={17} />
    </button>
  )
}

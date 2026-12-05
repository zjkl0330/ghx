import { Icon } from './icons'
import type { DownloadTarget } from '../lib/download'

/**
 * 源码 ZIP 的二级确认。
 *
 * 为什么只给源码 ZIP 加，而不给安装包、发行版附件也加：
 *
 * - 仓库页那排 chip 是 20 多像素的方块，一次横向滚动就可能滑到「压缩包」上；
 * - 误点的代价不是「多一个弹层」，而是面板一开就自动补测速 ——
 *   每条线路拉 256 KB，五条候选就是 1.25 MB，走的是用户自己的流量；
 * - 安装包与附件都是从明确的列表里点进来的，本来就隔着两三层，不需要再问。
 *
 * 确认层只做一件事：把「仓库 / 分支 / 文件名」摊开给人看，点「继续」才
 * 进下载面板。面板里仍然要再点一次下载按钮，所以这里不是最后一道闸。
 */
interface Props {
  target: DownloadTarget
  onCancel: () => void
  onConfirm: () => void
}

export function ZipConfirmSheet({ target, onCancel, onConfirm }: Props) {
  return (
    <>
      <div className="mask" onClick={onCancel} />
      <div className="sheet">
        <div className="grab" />
        <h3>
          {/* 227px 圆屏在标题这一行只有 110px 左右可用，长标题会被圆角切掉两端 */}
          <span className="zip-title-full">下载源码压缩包？</span>
          <span className="zip-title-watch">下载源码？</span>
        </h3>
        <div className="sheet-sub ellipsis">{target.subtitle}</div>

        <div className="dl-file">
          <span className="dl-file-ic">
            <Icon name="download" size={15} />
          </span>
          <span className="dl-file-main">
            <b className="mono ellipsis">{target.fileName}</b>
            <i>源码 ZIP · 大小未知</i>
          </span>
        </div>

        <div className="hint" style={{ marginTop: 10 }}>
          GitHub 现场打包，不含 Git 历史与子模块；大仓库要等几秒才开始传。
        </div>
        <div className="hint zip-hint-2" style={{ marginTop: 6 }}>
          点「继续」进入下载面板 —— 会先测每条线路的前 256 KB 来选线，再开始下载。
        </div>

        <div className="btns" style={{ marginTop: 16 }}>
          <button className="btn ghost" style={{ flex: 1 }} onClick={onCancel}>
            取消
          </button>
          <button className="btn primary" style={{ flex: 1 }} onClick={onConfirm}>
            <Icon name="download" size={14} />
            继续
          </button>
        </div>
      </div>
    </>
  )
}

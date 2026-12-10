import { useLayoutEffect, useRef } from 'react'

/**
 * 底栏选中块：用「场」而不是「形状」来画。
 *
 * 为什么不用 CSS 药丸直接 transition 位置：
 * 药丸平移只是同一块色块在滑动，中间那一段永远是一块规整的圆角矩形，
 * 看不出「液体」—— 因为形状是画出来的，不是算出来的。
 *
 * 这里的做法（metaball / gooey）：
 * 1. 形状先被 Gaussian 模糊成一片「亮度场」，离本体越近 alpha 越高；
 * 2. 用 feColorMatrix 把 alpha 拉开对比（等价于阈值判定）：
 *    a * 22 - 8 > 0.5 才留下，其余全部转透明；
 * 3. 两团场靠近时在中间相加越过阈值 → 自动长出「桥」，离开后不足 → 桥自己收细断开。
 *
 * 所以融合不是「两个形状贴一起」，而是阈值线在场上重新划了一遍。
 *
 * 具体到导航栏：只有一个主块，靠「药丸 ↔ 球」的形变表达流动 —— 中段被捏成球，
 * 落地再涨回药丸。跨格的「两球相融」在这里做不到，原因见 render 前的注释。
 *
 * 兼容性：filter 作用在 SVG 内部元素上，Safari 与 Chromium WebView 都认；
 * 不认的 WebView 会退化成普通实心药丸，不会消失。
 */

/**
 * 一段动画的时长由动效档位给：跟手 300 / 标准 430（见 lib/motion.ts）。
 * 430 是「再长就跟手速脱节、再短就看不见流」的平衡点；
 * 跟手档愿意牺牲一点形变可读性，换切换后更快的落位。
 */

/** 高 46 的块最多捏到 42：只缩宽度会像「变窄的方块」，两头一起收才是被捏起来的液滴 */
const SQUEEZE_Y = 4

type Slot = { cx: number; cy: number; w: number; h: number }

interface Props {
  /** 当前选中的下标 */
  index: number
  /** 精简动效 / 兼容模式下为 false：直接落位，不跑动画 */
  animate: boolean
  /** 一次流动的毫秒数，由动效档位决定（跟手 300 / 标准 430） */
  duration: number
  /**
   * 拖动松手时手指停下的中心 x（相对底栏左上角）。不传 / null = 这次不是拖出来的。
   *
   * 只在这里「种」一次起点：拖动过程由 App 侧的一块 div 跟手（每帧改一次
   * transform，不惊动 React），松手时才把落点交给这个组件做吸附动画。
   * 否则每帧 setState 会把整个 App 重渲染一遍。
   */
  originX?: number | null
  /**
   * 起点被用掉了。
   *
   * 起点是一次性的：不清掉的话，下一次「点」另一个页签会从这个过期的拖动位置
   * 开始滑，看起来像从屏幕外飞进来。消费完立刻让父级置空。
   */
  onOriginUsed?: () => void
}

/** 读真实布局：offsetLeft/Width 已经把 padding、gap、dock 模式的差异算进去了 */
function readSlots(nav: HTMLElement | null): Slot[] {
  if (!nav) return []
  return Array.from(nav.querySelectorAll<HTMLButtonElement>('button')).map((b) => ({
    cx: b.offsetLeft + b.offsetWidth / 2,
    cy: b.offsetTop + b.offsetHeight / 2,
    w: b.offsetWidth,
    h: b.offsetHeight,
  }))
}

/**
 * 一个槽位画成矩形：宽高各内缩 2px，圆角取半高。
 *
 * 抽成函数是因为「点击落位」和「拖动跟手」两条路径都要画同一个形状，
 * 各写一遍迟早有一边忘了内缩，静止时能看出块比格子胖 2px。
 */
function putRect(lead: SVGRectElement, s: Slot) {
  const h = Math.max(2, s.h - 2)
  const w = Math.max(h, s.w - 2)
  lead.setAttribute('x', String(s.cx - w / 2))
  lead.setAttribute('y', String(s.cy - h / 2))
  lead.setAttribute('width', String(w))
  lead.setAttribute('height', String(h))
  lead.setAttribute('rx', String(h / 2))
}

const clamp01 = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : t)

/**
 * 先慢后快再慢，跟液体被吸走的速度曲线一致。
 * 不用 easeOut：那条曲线前 1/3 就冲到 60% 路程，中段的形变只剩一两帧，
 * 眼睛只看到「闪了一下」。
 */
const easeFlow = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2)

export function TabMetaball({ index, animate, duration, originX, onOriginUsed }: Props) {
  const svgRef = useRef<SVGSVGElement>(null)
  const leadRef = useRef<SVGRectElement>(null)
  /** 上一次画到的中心。连点或中途改尺寸时从这里续，而不是跳回旧格子 */
  const curX = useRef(0)
  const prevIndex = useRef(index)
  useLayoutEffect(() => {
    /*
     * 容器从 SVG 的父节点取，而不是让父级传 ref 进来。
     * 子组件的 useLayoutEffect 先于父元素 commit ref 执行，传进来的 navRef
     * 在首帧还是 null —— 那一下会静默跳过，直到第一次点 tab 才补上，
     * 表现就是「刚打开时选中块根本没画出来」。
     */
    const nav = svgRef.current?.parentElement as HTMLElement | null
    const lead = leadRef.current
    if (!nav || !lead) return

    let raf = 0
    const slots = readSlots(nav)
    if (!slots.length) return

    /** 一帧都不动画的落位：初次挂载、精简动效、兼容模式、尺寸变化 */
    const land = (i: number) => {
      const s = slots[Math.min(Math.max(i, 0), slots.length - 1)]
      if (!s) return
      putRect(lead, s)
      curX.current = s.cx
      nav.dataset.goo = 'on'
    }

    // 起点是一次性的：这次渲染用掉就通知父级清空（拖动松手才给，点击永远没有）
    if (originX != null) onOriginUsed?.()

    // 三处降级：用户选了「精简动效」、兼容模式（渲染进程崩过）、系统开了「减少动态效果」
    const safe = document.documentElement.dataset.safe === '1'
    const reduce = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    const canAnim = animate && !safe && !reduce

    if (!canAnim || prevIndex.current === index) {
      land(index)
      prevIndex.current = index
    } else {
      const to = slots[Math.min(Math.max(index, 0), slots.length - 1)]
      const h = Math.max(2, to.h - 2)
      const baseW = Math.max(h, to.w - 2)
      /*
       * 起点三选一：
       * - originX：这次是拖动松手，从手指离开的地方接着滑；
       * - curX：中途连点，从「上次画到哪儿」续，不跳回旧格子；
       * - to.cx：首次挂载或尺寸变化，没有历史。
       */
      const fromCx = originX ?? (curX.current || to.cx)
      const t0 = performance.now()
      // 兜底 1ms：calm 档理论上进不来动画分支，但除零会出 NaN 把整块抹掉
      const span = to.cx - fromCx
      const ms = Math.max(1, duration)

      // 动画期间描边/光晕得让位：它们挂在按钮上，不会跟着液体走
      nav.dataset.goo = 'moving'

      /*
       * 这里只有主块一个形状，不预埋终点球、也不留原地残滴。
       *
       * 原因：stdDeviation 6 的场，两个等半径球的球心距超过约 16px 就已经断开。
       * 一格宽 118px 的「跨格相融」在几何上不成立 —— 硬放一颗终点球，中途就是
       * 两个互不相干的圆；硬留一滴在起点，主块走远后它变成一颗孤零零的小点挂着
       * （切得快时还会同时挂好几颗），像残影不像液体。
       *
       * 所以液体感全交给主块自己的形变：药丸被捏成球、滑过去、再涨开。
       * 这是 16px 融合半径内唯一做得到、且不会留下脏东西的形态。
       */
      const frame = (now: number) => {
        const t = clamp01((now - t0) / ms)
        const x = fromCx + span * easeFlow(t)

        // 1.2 次方：让「还是药丸」的两端多留一会儿，收缩集中在路程中段
        const pinch = Math.sin(Math.PI * t) ** 1.2
        const w = Math.max(h, baseW - (baseW - h) * pinch)

        putRect(lead, { cx: x, cy: to.cy, w, h: h - SQUEEZE_Y * pinch })
        curX.current = x

        if (t < 1) raf = requestAnimationFrame(frame)
        else {
          land(index)
          prevIndex.current = index
        }
      }

      raf = requestAnimationFrame(frame)
    }

    /*
     * dock / float 切换、旋屏、字号变化都会改按钮尺寸，跟着重量一次。
     * 必须比对尺寸：observe() 的首次回调会无条件来一发，如果直接 land(index)，
     * 动画在启动的下一帧就被抹平了（表现是「点了没动，直接跳过去」）。
     */
    let lastSize = `${nav.offsetWidth}x${nav.offsetHeight}`
    const ro = new ResizeObserver(() => {
      const size = `${nav.offsetWidth}x${nav.offsetHeight}`
      if (size === lastSize) return
      lastSize = size
      const next = readSlots(nav)
      if (!next.length) return
      slots.length = 0
      slots.push(...next)
      cancelAnimationFrame(raf)
      land(index)
      prevIndex.current = index
    })
    ro.observe(nav)

    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
    }
  }, [index, animate, duration])

  return (
    <svg ref={svgRef} className="tab-goo" aria-hidden="true" focusable="false">
      <defs>
        <filter
          id="tab-goo-f"
          x="-25%"
          y="-110%"
          width="150%"
          height="320%"
          colorInterpolationFilters="sRGB"
        >
          {/*
            stdDeviation 是「场」的半径：越小只有真贴上才融合，越大隔空就粘。
            调它相当于调 smin 的 k —— 只是这里更贴近人眼对液体的直觉。
          */}
          <feGaussianBlur in="SourceGraphic" stdDeviation="6" result="field" />
          {/* alpha 阈值：a*22-8，a 在 0.386 处切一半，低于它的场全部丢掉 */}
          <feColorMatrix
            in="field"
            type="matrix"
            values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 22 -8"
            result="goo"
          />
          {/* 阈值化会留下 1px 硬边，收一道半像素的模糊当抗锯齿 */}
          <feGaussianBlur in="goo" stdDeviation="0.55" />
        </filter>
      </defs>
      <g filter="url(#tab-goo-f)">
        <rect ref={leadRef} rx="23" width="0" height="0" />
      </g>
    </svg>
  )
}

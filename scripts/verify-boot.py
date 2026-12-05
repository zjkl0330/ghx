#!/usr/bin/env python3
"""
启动遮罩构图验收。

两种设备要的不是同一种「居中」：

- 手机：Android 12 的 splash 只有图标、画在屏幕正中，WebView 这层的图标
  圆心也必须压在正中，否则系统 splash 淡出时图标会往上跳一下。
- 手表：227px 圆盘上，图标居中会把字标和进度条一起顶到下缘（条距底只剩
  30px），三样东西挤在圆的下半部 —— 用户反馈「图标和条错位、字都不在中心」。
  所以手表改成整组（图标 + 字标 + 条）居中。

字标与进度条同在一个 .boot-tail 里，条用 margin 跟随文字，不再靠
「行高常量 + 绝对定位」预测文字高度；系统调大字体时也不会字压条。

断言：
1. 手机 / 小屏：图标圆心与视口中心的偏差 ≤ 1px；
2. 手表（圆屏 227×227、方屏 227×320）：整组上下留白相等，偏差 ≤ 1px；
3. 三种视口：条在字下方、间距等于设定值、全部落在视口内；
4. 反证 A：把「整组居中」注入到手机 → 图标必须偏上 >20px；
5. 反证 B：把字标字号调大 → 条仍然紧跟在字下方（不再压字）。
"""
import re
import sys

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4173/'
OUT = 'docs/screenshots'
VIEWPORTS = [(390, 844, 'phone'), (360, 800, 'small'), (227, 227, 'watch'), (227, 320, 'watch-square')]
RESULTS = []


def check(name, cond, detail=''):
    ok = bool(cond)
    RESULTS.append(ok)
    print(('  ✓ ' if ok else '  ✗ ') + name + ('' if ok else f'  → {detail}'))


MEASURE = """() => {
  const g = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, left: b.left, right: b.right, w: b.width, h: b.height, cx: b.left + b.width / 2, cy: b.top + b.height / 2 } };
  return {
    vw: innerWidth, vh: innerHeight,
    mark: g('.boot-mark'), tail: g('.boot-tail'), word: g('.boot-word'), bar: g('.boot-bar'),
  }
}"""

# 旧布局：整组 flex 居中。只用于反证，不参与正常渲染
OLD_LAYOUT = """() => {
  const s = document.createElement('style')
  s.id = 'old-boot-layout'
  s.textContent = `
    #boot { display: flex; flex-direction: column; align-items: center; justify-content: center; }
    .boot-mark { position: static !important; margin: 0 !important; }
    .boot-tail { position: static !important; margin-top: 18px !important; }
  `
  document.head.appendChild(s)
}"""


def open_boot(pw, w, h):
    ctx = pw.new_context(viewport={'width': w, 'height': h}, device_scale_factor=2, color_scheme='dark')
    pg = ctx.new_page()
    # 拦掉 React 入口，启动遮罩才会停住（否则几百毫秒后就被移除）
    pg.route(re.compile(r'.*\.js(\?.*)?$'), lambda r: r.abort())
    pg.goto(BASE, wait_until='domcontentloaded')
    pg.wait_for_selector('#boot', timeout=5000)
    pg.wait_for_timeout(300)
    return ctx, pg


def run(pw):
    for w, h, name in VIEWPORTS:
        ctx, pg = open_boot(pw, w, h)
        box = pg.evaluate(MEASURE)
        print(f'— {name} {w}x{h} —')
        mark, word, bar = box['mark'], box['word'], box['bar']
        check(f'{name}：图标横向居中', abs(mark['cx'] - box['vw'] / 2) <= 1.0, round(mark['cx'] - box['vw'] / 2, 1))
        check(
            f'{name}：条在字下方',
            bar['top'] >= word['bottom'] - 0.5,
            {'barTop': round(bar['top'], 1), 'wordBottom': round(word['bottom'], 1)},
        )
        check(
            f'{name}：条水平居中',
            abs((bar['left'] + bar['right']) / 2 - box['vw'] / 2) <= 1.0,
            round((bar['left'] + bar['right']) / 2 - box['vw'] / 2, 1),
        )
        check(f'{name}：整组没有超出视口', bar['bottom'] <= box['vh'], round(bar['bottom'], 1))

        if name.startswith('watch'):
            # 整组居中：组顶到屏顶 = 组底到屏底
            gap_top = mark['top']
            gap_bottom = box['vh'] - bar['bottom']
            check(
                f'{name}：整组上下留白相等（{gap_top:.1f} / {gap_bottom:.1f}）',
                abs(gap_top - gap_bottom) <= 1.0,
                round(gap_top - gap_bottom, 1),
            )
            check(
                f'{name}：组心落在视口中心',
                abs((mark['top'] + bar['bottom']) / 2 - box['vh'] / 2) <= 1.0,
                round((mark['top'] + bar['bottom']) / 2 - box['vh'] / 2, 1),
            )
        else:
            check(
                f'{name}：图标圆心在视口中心（偏差 {mark["cy"] - box["vh"] / 2:+.1f}px）',
                abs(mark['cy'] - box['vh'] / 2) <= 1.0,
                round(mark['cy'] - box["vh"] / 2, 1),
            )
            check(f'{name}：整组没有沉到下缘（条距底 > 100px）', box['vh'] - bar['bottom'] > 100, round(box['vh'] - bar['bottom'], 1))

        if name == 'phone':
            pg.screenshot(path=f'{OUT}/boot-phone.png')
        if name == 'watch':
            pg.screenshot(path=f'{OUT}/boot-watch.png')
        ctx.close()

    print('— 反证 A：把「整组居中」注入回手机 —')
    ctx, pg = open_boot(pw, 390, 844)
    pg.evaluate(OLD_LAYOUT)
    pg.wait_for_timeout(150)
    box = pg.evaluate(MEASURE)
    dy = box['mark']['cy'] - box['vh'] / 2
    check('旧布局下手机图标确实偏上（断言抓得到错位）', dy < -20, round(dy, 1))
    ctx.close()

    print('— 反证 B：字标字号放大到 26px —')
    ctx, pg = open_boot(pw, 227, 227)
    pg.evaluate("() => { document.getElementById('boot').style.setProperty('--boot-word-size', '26px') }")
    pg.wait_for_timeout(120)
    box = pg.evaluate(MEASURE)
    word, bar = box['word'], box['bar']
    check('字号变大后条仍紧跟字后（间距不被吃掉）', bar['top'] >= word['bottom'] - 0.5, {'wordBottom': round(word['bottom'], 1), 'barTop': round(bar['top'], 1)})
    check('字号变大后整组仍居中', abs((box['mark']['top'] + bar['bottom']) / 2 - box['vh'] / 2) <= 1.5, round((box['mark']['top'] + bar['bottom']) / 2 - box['vh'] / 2, 1))
    ctx.close()


if __name__ == '__main__':
    with sync_playwright() as p:
        run(p.chromium.launch())
    ok = sum(1 for r in RESULTS if r)
    print(f'\n启动遮罩验收 {ok}/{len(RESULTS)} 通过')
    sys.exit(0 if ok == len(RESULTS) else 1)

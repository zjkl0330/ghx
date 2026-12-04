#!/usr/bin/env python3
"""
启动遮罩构图验收。

系统启动屏（Android 12 splash）把图标画在屏幕正中，WebView 这一层必须
把图标圆心也放在正中 —— 否则系统 splash 淡出时图标会往上跳一下，
看起来就是「徽章和下面的字都错位了」。

之前用 flex + justify-content: center 把「图标 + 字标 + 进度条」当一整组居中，
图标被下半部分顶高了 28.5px（手机）/ 18.5px（手表），这就是错位的来源。

断言：
1. 手机、小屏、手表三种视口，图标圆心与视口中心的偏差都不超过 1px；
2. 字标在图标下方、进度条在字标下方，且全部落在视口内；
3. 反证：把旧布局注入回去，偏差必须重新变大（>20px），证明断言不是恒真。
"""
import re
import sys

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4173/'
OUT = 'docs/screenshots'
VIEWPORTS = [(390, 844, 'phone'), (360, 800, 'small'), (227, 227, 'watch')]
RESULTS = []


def check(name, cond, detail=''):
    ok = bool(cond)
    RESULTS.append(ok)
    print(('  ✓ ' if ok else '  ✗ ') + name + ('' if ok else f'  → {detail}'))


MEASURE = """() => {
  const m = document.querySelector('.boot-mark').getBoundingClientRect()
  const w = document.querySelector('.boot-word').getBoundingClientRect()
  const b = document.querySelector('.boot-bar').getBoundingClientRect()
  return {
    vw: innerWidth, vh: innerHeight,
    mark: {x: m.left + m.width / 2, y: m.top + m.height / 2, w: m.width, h: m.height},
    word: {top: w.top, bottom: w.bottom, left: w.left, right: w.right},
    bar: {top: b.top, bottom: b.bottom, left: b.left, right: b.right},
  }
}"""

# 旧布局：整组 flex 居中。只用于反证，不参与正常渲染
OLD_LAYOUT = """() => {
  const s = document.createElement('style')
  s.id = 'old-boot-layout'
  s.textContent = `
    #boot { display: flex; flex-direction: column; align-items: center; justify-content: center; }
    .boot-mark { position: static !important; margin: 0 !important; width: 184px; height: 184px; }
    .boot-word { position: static !important; top: auto !important; margin-top: 18px !important; }
    .boot-bar { position: static !important; top: auto !important; left: auto !important; margin: 20px 0 0 !important; }
  `
  document.head.appendChild(s)
}"""


def open_boot(pw, w, h):
    ctx = pw.new_context(viewport={'width': w, 'height': h}, device_scale_factor=2, color_scheme='dark')
    pg = ctx.new_page()
    # 拦掉 React 入口，启动遮罩才会停住（否则 120ms 后就被移除）
    pg.route(re.compile(r'.*\.js(\?.*)?$'), lambda r: r.abort())
    pg.goto(BASE, wait_until='domcontentloaded')
    pg.wait_for_selector('#boot', timeout=5000)
    pg.wait_for_timeout(300)
    return ctx, pg


def run(pw):
    for w, h, name in VIEWPORTS:
        ctx, pg = open_boot(pw, w, h)
        box = pg.evaluate(MEASURE)
        dx = box['mark']['x'] - box['vw'] / 2
        dy = box['mark']['y'] - box['vh'] / 2
        print(f'— {name} {w}x{h} —')
        check(f'{name}：图标横向居中（偏差 {dx:+.1f}px）', abs(dx) <= 1.0, dx)
        check(f'{name}：图标纵向居中（偏差 {dy:+.1f}px）', abs(dy) <= 1.0, dy)
        check(f'{name}：字标在图标下方',
              box['word']['top'] >= box['mark']['y'] + box['mark']['h'] / 2,
              {'word': box['word']['top'], 'markBottom': box['mark']['y'] + box['mark']['h'] / 2})
        check(f'{name}：进度条在字标下方', box['bar']['top'] >= box['word']['bottom'], box['bar']['top'])
        check(f'{name}：进度条水平居中',
              abs((box['bar']['left'] + box['bar']['right']) / 2 - box['vw'] / 2) <= 1.0)
        check(f'{name}：整体没有超出视口', box['bar']['bottom'] <= box['vh'], box['bar']['bottom'])

        if name == 'phone':
            pg.screenshot(path=f'{OUT}/boot-phone.png')
        if name == 'watch':
            pg.screenshot(path=f'{OUT}/boot-watch.png')
        ctx.close()

    print('— 反证：把旧布局注入回去 —')
    ctx, pg = open_boot(pw, 390, 844)
    pg.evaluate(OLD_LAYOUT)
    pg.wait_for_timeout(120)
    box = pg.evaluate(MEASURE)
    dy = box['mark']['y'] - box['vh'] / 2
    check('旧布局下图标确实偏上（说明断言抓得到错位）', dy < -20, dy)
    ctx.close()


if __name__ == '__main__':
    with sync_playwright() as p:
        run(p.chromium.launch())
    ok = sum(1 for r in RESULTS if r)
    print(f'\n启动遮罩验收 {ok}/{len(RESULTS)} 通过')
    sys.exit(0 if ok == len(RESULTS) else 1)

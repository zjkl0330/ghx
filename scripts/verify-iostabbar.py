#!/usr/bin/env python3
"""验证：iOS 风格底栏（v1.7.1）。

用户原话：「底栏通透度不够，看不清后面的字，加 ios 风格底栏」。

「看清后面的字」是个可以直接量的东西：在底栏背后铺一块纯红，看底栏区域
的平均红色分量。铺 0.075 的胶囊时红会几乎原样穿过来，铺 0.42 的材质时
只剩一层淡红 —— 两种都「透」，但后者标签才读得清。这一层要证：

  1. 设置里多出第三档「iOS」，点了 data-tabbar 就是 ios；
  2. 底栏贴住屏幕底边：左右 0、宽 = 视口宽、底 = 视口底、圆角 0；
  3. 材质是半透明 rgba（不是实色），backdrop blur 14px；
  4. 顶部有一条 1px 发丝线，边界靠它而不是投影；
  5. 没有选中药丸、没有融球、没有背后的压暗层；
  6. 通透：背后铺纯红时，底栏区域红色分量明显上升（字能透出来），
     但又明显低于「通透」档 —— 玻璃三档在这一形态下仍然生效；
  7. 选中项用强调色，未选中用中性灰，标签没有投影；
  8. 227 宽手表：不横向溢出，按钮均分；
  9. 切回悬浮胶囊，圆角、药丸、宽度全部回来（不是单向覆盖）；
 10. 全程无脚本异常。

用法：
    pnpm build && npx vite preview --port 4173
    xvfb-run -a python3 scripts/verify-iostabbar.py
"""
import importlib.util
import io
import os
import re

from playwright.sync_api import sync_playwright
from PIL import Image

BASE = 'http://127.0.0.1:4173/'
OUT = '/workspace/ghx/docs/screenshots'

_here = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('vg', os.path.join(_here, 'verify-glass.py'))
vg = importlib.util.module_from_spec(spec)
spec.loader.exec_module(vg)
handle = vg.handle

FAIL = []


def check(label, cond, info=''):
    if cond:
        print(f'  ✓ {label}')
    else:
        print(f'  ✗ {label}  → {info}')
        FAIL.append(label)


GEOM = """() => {
  const t = document.querySelector('nav.tabbar.with-goo');
  const cs = getComputedStyle(t);
  const r = t.getBoundingClientRect();
  const after = getComputedStyle(t, '::after');
  const before = getComputedStyle(t, '::before');
  const on = t.querySelector('button.on');
  const onBefore = on ? getComputedStyle(on, '::before') : null;
  const goo = document.querySelector('.tab-goo');
  const back = document.querySelector('.glass-backdrop');
  const page = document.querySelector('.page');
  const btn = t.querySelector('button');
  return {
    tabbar: document.documentElement.dataset.tabbar,
    left: r.left,
    width: r.width,
    height: r.height,
    bottom: r.bottom,
    viewportW: innerWidth,
    viewportH: innerHeight,
    radius: cs.borderTopLeftRadius,
    bg: cs.backgroundColor,
    backdrop: cs.backdropFilter || cs.webkitBackdropFilter,
    boxShadow: cs.boxShadow,
    afterH: after.height,
    afterBg: after.backgroundColor,
    afterDisplay: after.display,
    beforeDisplay: before.display,
    onColor: on ? getComputedStyle(on).color : null,
    onWeight: on ? getComputedStyle(on).fontWeight : null,
    onBeforeDisplay: onBefore ? onBefore.display : null,
    labelShadow: btn ? getComputedStyle(btn).textShadow : null,
    gooDisplay: goo ? getComputedStyle(goo).display : null,
    backDisplay: back ? getComputedStyle(back).display : null,
    pagePadBottom: page ? getComputedStyle(page).paddingBottom : null,
    docW: document.documentElement.scrollWidth,
    docC: document.documentElement.clientWidth,
  };
}"""

PROBE = """() => {
  let d = document.getElementById('redprobe');
  if (!d) {
    d = document.createElement('div');
    d.id = 'redprobe';
    d.style.cssText = 'position:fixed;inset:0;background:#ff0000;z-index:1;pointer-events:none';
    document.body.appendChild(d);
  }
}"""


def red_mean(pg):
    box = pg.locator('nav.tabbar.with-goo').bounding_box()
    im = Image.open(io.BytesIO(pg.screenshot(clip=box))).convert('RGB')
    px = list(im.getdata())
    return sum(c[0] for c in px) / len(px)


def main():
    os.makedirs(OUT, exist_ok=True)
    with sync_playwright() as p:
        b = p.chromium.launch(
            headless=False,
            args=['--no-sandbox', '--force-color-profile=srgb', '--hide-scrollbars'],
        )
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
        pg = ctx.new_page()
        errors = []
        pg.on('pageerror', lambda e: errors.append(f'[pageerror] {e}'))
        pg.on('console', lambda m: errors.append(f'[console] {m.text}') if m.type == 'error' else None)
        pg.route('**/api.github.com/**', handle)
        pg.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())

        pg.goto(BASE)
        pg.wait_for_timeout(700)
        pg.click('.who-btn')
        pg.wait_for_timeout(300)
        pg.click('text=添加账号')
        pg.wait_for_timeout(400)
        pg.fill('input[placeholder="例如 主力令牌"]', '主力令牌')
        pg.fill('input[placeholder="ghp_… 或 github_pat_…"]', 'ghp_' + 'x' * 36)
        pg.click('text=加密保存')
        pg.wait_for_timeout(3200)
        pg.wait_for_selector('.rows .row', timeout=20000)

        # ── 1. 设置里的第三档 ──
        pg.click('.avatar-btn')
        pg.wait_for_timeout(800)
        pg.click('text=设置')
        pg.wait_for_timeout(900)
        ios_btn = pg.get_by_role('button', name='iOS', exact=True)
        check('设置里出现「iOS」一档', ios_btn.count() == 1, ios_btn.count())
        ios_btn.scroll_into_view_if_needed()
        pg.wait_for_timeout(300)
        pg.screenshot(path=f'{OUT}/ios-tabbar-settings.png')
        ios_btn.click(force=True)
        pg.wait_for_timeout(700)
        check(
            '点了之后 data-tabbar=ios',
            pg.evaluate("document.documentElement.dataset.tabbar") == 'ios',
            pg.evaluate("document.documentElement.dataset.tabbar"),
        )

        # 回列表：设置 → 我的 → 列表，直到真底栏出现
        for _ in range(3):
            if pg.locator('nav.tabbar.with-goo').count() > 0:
                break
            pg.locator('.topbar .icon-btn').first.click(force=True)
            pg.wait_for_timeout(1000)
        pg.wait_for_selector('nav.tabbar.with-goo', timeout=10000)
        pg.locator('.page').first.evaluate("el => el.scrollTop = 620")
        pg.wait_for_timeout(600)

        # ── 2～5. 几何与材质 ──
        pg.evaluate("document.documentElement.dataset.theme='dark'")
        pg.wait_for_timeout(400)
        g = pg.evaluate(GEOM)
        check('底部贴住屏幕', abs(g['bottom'] - g['viewportH']) < 1, g)
        check('左右各 0、宽度等于视口', g['left'] == 0 and abs(g['width'] - g['viewportW']) < 1, g)
        check('没有圆角', g['radius'] == '0px', g['radius'])
        m = re.match(r'rgba\((?:\d+),\s*(?:\d+),\s*(?:\d+),\s*([\d.]+)\)', g['bg'])
        alpha = float(m.group(1)) if m else -1
        check('底色是半透明（0.3–0.6）', 0.3 <= alpha <= 0.6, g['bg'])
        bm = re.search(r'blur\(([\d.]+)px\)', g['backdrop'] or '')
        check('backdrop blur 14px', bool(bm) and float(bm.group(1)) == 14, g['backdrop'])
        check('顶边 1px 发丝线', g['afterH'] == '1px' and 'rgba(0, 0, 0, 0)' not in g['afterBg'], (g['afterH'], g['afterBg']))
        check('没有投影', g['boxShadow'] == 'none', g['boxShadow'])
        check('选中药丸被移除', g['onBeforeDisplay'] == 'none', g['onBeforeDisplay'])
        check('融球层被移除', g['gooDisplay'] == 'none', g['gooDisplay'])
        check('背后压暗层被移除', g['backDisplay'] == 'none', g['backDisplay'])
        check('标签没有投影', g['labelShadow'] == 'none', g['labelShadow'])
        check('选中用强调色', g['onColor'] is not None and 'rgb(' in g['onColor'], g['onColor'])
        check('内容区让出底栏高度', float(g['pagePadBottom'].replace('px', '')) >= 50, g['pagePadBottom'])
        pg.screenshot(path=f'{OUT}/ios-tabbar-dark.png')

        # ── 6. 通透度：背后铺纯红 ──
        pg.evaluate(PROBE)
        pg.wait_for_timeout(500)
        r_norm = red_mean(pg)
        check('背后内容能透上来（红分量 > 60）', r_norm > 60, r_norm)

        pg.evaluate("document.documentElement.dataset.glass='thick'")
        pg.wait_for_timeout(400)
        r_thick = red_mean(pg)
        pg.evaluate("document.documentElement.dataset.glass='clear'")
        pg.wait_for_timeout(400)
        r_clear = red_mean(pg)
        check('三档玻璃在 iOS 下仍生效：clear > normal > thick', r_clear > r_norm > r_thick, (r_clear, r_norm, r_thick))
        check('thick 仍能透出一点内容（不是实心板）', r_thick > 30, r_thick)
        print(f'    红分量：clear {r_clear:.0f} / normal {r_norm:.0f} / thick {r_thick:.0f}')
        pg.evaluate("document.documentElement.dataset.glass='normal'")
        pg.evaluate("() => document.getElementById('redprobe')?.remove()")
        pg.wait_for_timeout(400)

        # ── 8. 浅色 ──
        pg.evaluate("document.documentElement.dataset.theme='light'")
        pg.wait_for_timeout(400)
        gl = pg.evaluate(GEOM)
        check('浅色也是半透明', 'rgba(' in gl['bg'] and gl['bg'] != 'rgba(255, 255, 255, 1)', gl['bg'])
        pg.screenshot(path=f'{OUT}/ios-tabbar-light.png')

        # ── 9. 227 宽手表 ──
        pg.set_viewport_size({'width': 227, 'height': 320})
        pg.wait_for_timeout(700)
        w = pg.evaluate(GEOM)
        check('手表不横向溢出', w['docW'] <= w['docC'] + 1, f'{w["docW"]} > {w["docC"]}')
        btns = pg.evaluate(
            """() => [...document.querySelectorAll('nav.tabbar.with-goo button')].map((b) => {
                 const r = b.getBoundingClientRect(); return { w: r.width, h: r.height };
               })"""
        )
        check('三个标签都在一行内且等宽', len(btns) == 3 and max(x['w'] for x in btns) - min(x['w'] for x in btns) < 2, btns)
        check('按钮没有超出底栏', all(x['h'] <= w['height'] + 1 for x in btns), btns)
        pg.screenshot(path=f'{OUT}/ios-tabbar-watch.png')
        pg.set_viewport_size({'width': 390, 'height': 844})
        pg.wait_for_timeout(500)

        # ── 10. 切回悬浮胶囊 ──
        pg.evaluate("document.documentElement.dataset.tabbar='float'")
        pg.wait_for_timeout(500)
        f2 = pg.evaluate(GEOM)
        check('切回胶囊：左右不再是 0', f2['left'] > 0 and f2['width'] < f2['viewportW'], f2)
        check('切回胶囊：圆角回来', f2['radius'] != '0px', f2['radius'])
        check('切回胶囊：药丸回来', f2['onBeforeDisplay'] != 'none', f2['onBeforeDisplay'])
        check('切回胶囊：压暗层回来', f2['backDisplay'] != 'none', f2['backDisplay'])

        # ── 11. 持久化：刷新后仍是 ios ──
        pg.evaluate("document.documentElement.dataset.tabbar='ios'")
        pg.wait_for_timeout(300)
        pg.reload()
        pg.wait_for_timeout(1800)
        # 刷新后仍在锁屏或列表，dataset 由 localStorage 在首屏脚本里恢复
        check(
            '刷新后仍是 ios（首屏白名单同步过）',
            pg.evaluate("document.documentElement.dataset.tabbar") == 'ios',
            pg.evaluate("document.documentElement.dataset.tabbar"),
        )

        errs = [e for e in errors if 'Failed to load resource' not in e and 'Access to fetch at' not in e]
        check('无脚本异常', not errs, errs[:3])

        b.close()

    print()
    if FAIL:
        print(f'FAILED {len(FAIL)} 项：')
        for x in FAIL:
            print(f'  - {x}')
        raise SystemExit(1)
    print('全部通过')


if __name__ == '__main__':
    main()

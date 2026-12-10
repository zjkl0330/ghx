#!/usr/bin/env python3
"""验证底栏滑块拖动（v1.9.6）。

用户给了一个 KernelSU 浮动底栏的 Web 复刻，说「我要他一模一样的底栏」。
那一版的手感有四件事，缺一件就不像：

  1. 选中块是一条能拖的滑块 —— 按住它横向拖，块跟手走，不是点一下跳一格；
  2. 松手吸附到最近一格，用弹性曲线落位；
  3. 拖过两端时整条胶囊被拉出去几像素再弹回（橡皮筋）；
  4. 按下去整条微缩、图标涨开。

ghx 的选中块本来是 SVG 融球（点击时捏成球再涨开），这里把「拖动」补上，
两条路径共用同一块形状：拖动时换成一块 div（每帧只改 transform，不惊动 React），
松手后把落点交给融球继续滑。

要证：
  1. 拖动时滑块跟手（位移与手指位移一致，不是整格跳）
  2. 拖动时原选中格不再高亮 —— 屏幕上同时说「我是选中」的只能有一个
  3. 拖过两端有橡皮筋，且位移不超过 4px
  4. 松手吸附到最近一格，data-drag 清掉，跟手滑块淡出
  5. **点击仍然生效** —— 用 setPointerCapture 会把随后的 click 也重定向到 nav，
     按钮从此点不动（踩过，三个页签全点不着）
  6. iOS 档不接管：那一档没有滑块，拖了不该切页签
  7. 五个页签时不横向溢出
  8. 无脚本异常

用法：
    pnpm build && npx vite preview --port 4173
    xvfb-run -a python3 scripts/verify-tabdrag.py
"""
import importlib.util
import os

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4173/'
OUT = '/workspace/ghx/docs/screenshots'

_here = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('va', os.path.join(_here, 'verify-apkstore.py'))
va = importlib.util.module_from_spec(spec)
spec.loader.exec_module(va)

FAIL = []


def check(label, cond, info=''):
    print(('  ✓ ' if cond else '  ✗ ') + label + ('' if cond else f'   ← {info}'))
    if not cond:
        FAIL.append(label)


GEOM = """() => {
  const nav = document.querySelector('.tabbar');
  const pill = document.querySelector('.tab-dragpill');
  const cs = getComputedStyle(pill);
  const tf = cs.transform;
  const x = tf === 'none' ? 0 : new DOMMatrixReadOnly(tf).m41;
  const btns = [...nav.querySelectorAll('button')];
  const on = btns.findIndex((b) => b.classList.contains('on'));
  const onColor = on >= 0 ? getComputedStyle(btns[on]).color : '';
  return {
    drag: nav.dataset.drag || '',
    panelX: nav.style.getPropertyValue('--panel-x') || '0px',
    pillOp: +cs.opacity,
    pillX: x,
    pillW: parseFloat(cs.width),
    gooOp: +getComputedStyle(document.querySelector('.tab-goo')).opacity,
    on,
    onColor,
    colors: btns.map((b) => getComputedStyle(b).color),
    count: btns.length,
    navW: nav.getBoundingClientRect().width,
    docW: document.documentElement.scrollWidth,
    viewW: innerWidth,
  };
}"""


def mid_of(pg, i):
    b = pg.locator('.tabbar button').nth(i).bounding_box()
    return b['x'] + b['width'] / 2, b['y'] + b['height'] / 2, b['width']


def main():
    os.makedirs(OUT, exist_ok=True)
    with sync_playwright() as p:
        b = p.chromium.launch(
            headless=False, args=['--no-sandbox', '--hide-scrollbars', '--force-color-profile=srgb']
        )
        pg, errors = va.new_page(b)
        pg.click('.tabbar button:has-text("仓库")')
        pg.wait_for_selector('.rows .row', timeout=20000)
        pg.evaluate("document.documentElement.dataset.theme='dark'")
        pg.wait_for_timeout(400)

        print('\n[1] 拖动：滑块跟手，旧格不再高亮')
        rest = pg.evaluate(GEOM)
        cx, cy, tw = mid_of(pg, 0)
        pg.mouse.move(cx, cy)
        pg.mouse.down()
        pg.mouse.move(cx + 24, cy, steps=6)
        a = pg.evaluate(GEOM)
        pg.mouse.move(cx + 64, cy, steps=6)
        c = pg.evaluate(GEOM)
        check('进入拖动态（data-drag=1）', a['drag'] == '1', a['drag'])
        check('跟手滑块显形', a['pillOp'] > 0.9, a['pillOp'])
        check('SVG 融球让位（不出现两个滑块）', a['gooOp'] == 0, a['gooOp'])
        check('滑块宽度 = 一格', abs(a['pillW'] - tw) < 1.5, (a['pillW'], tw))
        check(
            '位移跟手指一致（+40px 就多走 40px，不是跳到格边界）',
            abs((c['pillX'] - a['pillX']) - 40) < 4,
            (a['pillX'], c['pillX']),
        )
        # 起点是 padding 4px，格宽 tw：落在格边界上就说明还在整格吸附
        rel = (c['pillX'] - 4) % tw
        check('停在格与格之间（不是整格跳）', 8 < rel < tw - 8, (c['pillX'], rel))
        check(
            '原选中格的高亮被收回（屏幕上只有一个「选中」）',
            c['onColor'] != rest['onColor'],
            (rest['onColor'], c['onColor']),
        )
        pg.screenshot(path=f'{OUT}/tabdrag-160-dragging.png')

        print('\n[2] 拖过右端：橡皮筋')
        pg.mouse.move(cx + 600, cy, steps=10)
        e = pg.evaluate(GEOM)
        px = float(e['panelX'].replace('px', '') or 0)
        check('整条胶囊被拉出去（--panel-x 非 0）', abs(px) > 0.5, e['panelX'])
        check('拉出去不超过 4px（再远就像底栏自己在跑）', abs(px) <= 4.05, e['panelX'])
        check(
            '滑块停在最后一格，不会滑出底栏',
            abs(e['pillX'] - (4 + (e['count'] - 1) * tw)) < 3,
            (e['pillX'], e['count'], tw),
        )

        print('\n[3] 松手：吸附到最近一格')
        pg.mouse.up()
        pg.wait_for_timeout(900)
        f = pg.evaluate(GEOM)
        check('吸附到最后一格', f['on'] == f['count'] - 1, f['on'])
        check('data-drag 已清掉', f['drag'] == '', f['drag'])
        check('橡皮筋回位', abs(float(f['panelX'].replace('px', '') or 0)) < 0.1, f['panelX'])
        check('跟手滑块淡出、融球回来', f['pillOp'] < 0.05 and f['gooOp'] > 0.05, (f['pillOp'], f['gooOp']))
        check('新格恢复选中色', f['onColor'] != f['colors'][0], (f['onColor'], f['colors']))
        pg.screenshot(path=f'{OUT}/tabdrag-160-settled.png')

        print('\n[4] 点击仍然生效（setPointerCapture 会吞掉 click）')
        pg.locator('.tabbar button').nth(1).click()
        pg.wait_for_timeout(700)
        g = pg.evaluate(GEOM)
        check('点第二格切过去了', g['on'] == 1, g['on'])
        pg.locator('.tabbar button').nth(0).click()
        pg.wait_for_timeout(700)
        h = pg.evaluate(GEOM)
        check('再点第一格也切回来了', h['on'] == 0, h['on'])
        check('点击不会把拖动状态留在身上', h['drag'] == '' and h['pillOp'] < 0.05, (h['drag'], h['pillOp']))

        print('\n[5] 五个页签：不横向溢出')
        pg.click('.avatar-btn')
        pg.wait_for_timeout(800)
        pg.click('text=设置')
        pg.wait_for_timeout(900)
        for name in ('看板', '流水线'):
            chip = pg.locator(f'.chips button:has-text("{name}")')
            if chip.count() > 0:
                chip.first.click(force=True)
                pg.wait_for_timeout(400)
        for _ in range(3):
            if pg.locator('nav.tabbar.with-goo').count() > 0:
                break
            pg.locator('.topbar .icon-btn').first.click(force=True)
            pg.wait_for_timeout(900)
        pg.wait_for_selector('nav.tabbar.with-goo', timeout=10000)
        pg.wait_for_timeout(600)
        n = pg.locator('.tabbar button').count()
        check('底栏现在有 5 个页签', n == 5, n)
        if n == 5:
            i5 = pg.evaluate(GEOM)
            check('五个也比视口窄（不横向溢出）', i5['docW'] <= i5['viewW'] + 1, (i5['docW'], i5['viewW']))
            check('胶囊仍居中且留出边距', i5['navW'] < i5['viewW'] - 30, i5['navW'])
            b5 = pg.locator('.tabbar button').nth(4).bounding_box()
            nb = pg.locator('.tabbar').bounding_box()
            check(
                '最后一个按钮没顶出胶囊',
                b5['x'] + b5['width'] <= nb['x'] + nb['width'] + 1,
                (b5['x'] + b5['width'], nb['x'] + nb['width']),
            )
            pg.screenshot(path=f'{OUT}/tabdrag-160-five.png')

            print('\n[6] iOS 档不接管拖动')
            pg.click('.avatar-btn')
            pg.wait_for_timeout(800)
            pg.click('text=设置')
            pg.wait_for_timeout(900)
            ios = pg.get_by_role('button', name='iOS', exact=True)
            if ios.count() > 0:
                ios.first.scroll_into_view_if_needed()
                ios.first.click(force=True)
                pg.wait_for_timeout(700)
            for _ in range(3):
                if pg.locator('nav.tabbar.with-goo').count() > 0:
                    break
                pg.locator('.topbar .icon-btn').first.click(force=True)
                pg.wait_for_timeout(900)
            pg.wait_for_selector('nav.tabbar.with-goo', timeout=10000)
            pg.wait_for_timeout(500)
            j0 = pg.evaluate(GEOM)
            cx2, cy2, _ = mid_of(pg, 0)
            pg.mouse.move(cx2, cy2)
            pg.mouse.down()
            pg.mouse.move(cx2 + 200, cy2, steps=10)
            j1 = pg.evaluate(GEOM)
            pg.mouse.up()
            pg.wait_for_timeout(700)
            j2 = pg.evaluate(GEOM)
            check('iOS 档拖动不进拖动态', j1['drag'] == '' and j1['pillOp'] < 0.05, (j1['drag'], j1['pillOp']))
            check('iOS 档松手不切页签', j2['on'] == j0['on'], (j0['on'], j2['on']))

        bad = [e for e in errors if 'api.github.com' not in e and 'ERR_' not in e and 'CORS' not in e]
        check('无脚本异常', not bad, bad[:3])
        b.close()

    print()
    if FAIL:
        print(f'失败 {len(FAIL)} 项：')
        for f in FAIL:
            print('  -', f)
        raise SystemExit(1)
    print('ALL PASS')
    print(f'截图：{OUT}/tabdrag-160-*.png')


if __name__ == '__main__':
    main()

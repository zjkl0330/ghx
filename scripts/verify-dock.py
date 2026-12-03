#!/usr/bin/env python3
"""
手表底栏「下滑让位」验收（227×227 圆屏，真实触摸事件）。

要证明四件事：
1. 往下看列表时底栏真的滑出视口，内容能一直绘到表盘下缘；
2. 停手后它自己回来，回顶也一定在；
3. 隐藏时不吃点击（pointer-events: none），不会挡住或误触；
4. 手机上完全不生效 —— 底栏是常驻导航，收起会显得应用坏了。

底栏位移只用 transform，不动 padding：改 padding 会改 scrollHeight，
浏览器把 scrollTop 往回钳，滚动方向被读成「向上」，底栏立刻弹回来，
一来一回就是闪烁（这版实现里踩过）。
"""
import importlib.util
import re

from playwright.sync_api import sync_playwright

spec = importlib.util.spec_from_file_location('vs', 'scripts/verify-swipe.py')
vs = importlib.util.module_from_spec(spec)
spec.loader.exec_module(vs)

RESULTS = []


def check(name, cond, detail=''):
    ok = bool(cond)
    RESULTS.append(ok)
    print(('  ✓ ' if ok else '  ✗ ') + name + ('' if ok else f'  → {detail}'))


def bar_box(pg):
    return pg.evaluate("""() => {
      const b = document.querySelector('.tabbar')
      if (!b) return null
      const r = b.getBoundingClientRect()
      const cs = getComputedStyle(b)
      return {
        top: +r.top.toFixed(1), bottom: +r.bottom.toFixed(1),
        opacity: +cs.opacity, pe: cs.pointerEvents,
        dock: document.documentElement.getAttribute('data-dock') || '',
        vh: document.documentElement.clientHeight,
        scroll: (document.querySelector('.page') || {}).scrollTop || 0,
      }
    }""")


def wait_dock(pg, want, timeout=1500):
    """等 data-dock 变成想要的值（或清空），返回最终状态"""
    step = 50
    waited = 0
    while waited < timeout:
        d = pg.evaluate("() => document.documentElement.getAttribute('data-dock') || ''")
        if d == want:
            return True
        pg.wait_for_timeout(step)
        waited += step
    return False


def run_watch(pw, browser):
    print('— 227×227 圆屏 —')
    ctx = browser.new_context(viewport={'width': 227, 'height': 227}, device_scale_factor=2,
                              has_touch=True, is_mobile=True, color_scheme='dark')
    pg = ctx.new_page()
    errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.route('**/api.github.com/**', vs.handle)
    pg.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())
    vs.add_account(pg)
    pg.evaluate("() => { document.documentElement.dataset.form = 'watch-round' }")
    pg.wait_for_selector('.rows .row')
    pg.wait_for_timeout(500)

    a = bar_box(pg)
    check('初始底栏在视口内', a and a['bottom'] <= a['vh'] + 0.5, a)
    check('初始没有收起标记', a['dock'] == '', a['dock'])
    home_bottom = a['bottom']
    pg.screenshot(path='docs/screenshots/watch-dock-top.png')

    cdp = ctx.new_cdp_session(pg)
    # 手指上移 = 列表往下看
    vs.touch_swipe(cdp, 112, 152, 112, 76, steps=14)
    got = wait_dock(pg, 'away', 1200)
    d = bar_box(pg)
    check('下滑后底栏收起', got and d['dock'] == 'away', d)
    check('收起时整条移出视口', d['top'] >= d['vh'] - 0.5, d)
    check('收起时不透明度归零', d['opacity'] <= 0.05, d['opacity'])
    check('收起时不吃点击', d['pe'] == 'none', d['pe'])
    check('确实滚动了', d['scroll'] > 20, d['scroll'])
    # 等 transform 过渡结束再截：0.22s 的位移中途拍下来，底栏还挂在半空
    pg.wait_for_timeout(320)
    pg.screenshot(path='docs/screenshots/watch-dock-away.png')

    # —— 停手 0.7s 自己回来 ——
    pg.wait_for_timeout(1000)
    e = bar_box(pg)
    check('停手后底栏回位', e['dock'] == '' and abs(e['bottom'] - home_bottom) < 1.5, e)
    check('回位后恢复点击', e['pe'] != 'none', e['pe'])
    pg.screenshot(path='docs/screenshots/watch-dock-back.png')

    # —— 再收一次，然后往上滑一点：应当立刻回来，不必等 0.7s 定时器 ——
    vs.touch_swipe(cdp, 112, 152, 112, 76, steps=14)
    if wait_dock(pg, 'away', 1200):
        vs.touch_swipe(cdp, 112, 96, 112, 148, steps=10)
        back = wait_dock(pg, '', 500)
        check('上滑立刻唤回底栏', back, bar_box(pg))
    else:
        print('  · 第二次下滑没能收起，跳过上滑唤回')

    # —— 回顶必显示 ——
    pg.evaluate("() => { const p = document.querySelector('.page'); p.scrollTop = 0 }")
    pg.wait_for_timeout(400)
    f = bar_box(pg)
    check('回顶后底栏一定在', f['dock'] == '' and f['bottom'] <= f['vh'] + 0.5, f)

    check('无未捕获异常', not errors, errors[:2])
    ctx.close()


def run_phone(pw, browser):
    print('— 390×844 手机对照 —')
    ctx = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                              has_touch=True, is_mobile=True, color_scheme='dark')
    pg = ctx.new_page()
    pg.route('**/api.github.com/**', vs.handle)
    pg.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())
    vs.add_account(pg)
    pg.wait_for_selector('.rows .row')
    pg.wait_for_timeout(400)
    cdp = ctx.new_cdp_session(pg)
    vs.touch_swipe(cdp, 195, 620, 195, 300, steps=16)
    pg.wait_for_timeout(300)
    d = bar_box(pg)
    check('手机上滚列表不会收起底栏', d['dock'] == '' and d['bottom'] <= d['vh'] + 0.5, d)
    check('手机列表确实滚了', d['scroll'] > 20, d['scroll'])
    ctx.close()


def main():
    # 默认只有 3 条仓库，手机 844 高的视口根本滚不动，这里补到 12 条
    vs.REPOS[:] = [vs.repo_obj(i, f'repo{i}') for i in range(1, 13)]
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        try:
            run_watch(pw, browser)
            run_phone(pw, browser)
        finally:
            browser.close()
    passed = sum(1 for r in RESULTS if r)
    print(f'\n{passed}/{len(RESULTS)} 通过')
    return 0 if passed == len(RESULTS) else 1


if __name__ == '__main__':
    raise SystemExit(main())

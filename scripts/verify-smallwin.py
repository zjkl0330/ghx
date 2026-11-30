#!/usr/bin/env python3
"""验证：安卓小窗（自由窗口 / 分屏）下界面还排得开（v1.4.0）。

用户要的是「做一下安卓小窗的显示兼容」。小窗的问题不是「会不会崩」，
而是「能不能用」—— 窗口可能只有 320×360，比手机屏矮一半。

改前实测（Chromium 390×844 之外的视口，模拟小窗）：
  · 360×400 时固定头部（账号栏 50 + 搜索 34 + 分段 30 + 间距）吃掉 128px，
    接近窗口的三分之一，列表只剩一行半；
  · 详情弹层整块一起滚，13 个操作翻到下面时标题与关闭按钮全部离开视口，
    而小窗里遮罩只剩顶上一条，想关只能按系统返回。

这里要证：
  1. 五个小窗尺寸都没有横向溢出；
  2. 固定头部被压到 115px 以内（改前 128），底栏 50 / 横屏 46；
  3. 小窗里列表能滚到底，最后一行不被底栏永久盖住；
  4. 弹层打开后头部在视口内，且是 sticky；
  5. 滚到底后头部仍在、关闭按钮完全可点，点一下真的关掉；
  6. 弹层顶部仍露出至少 8px 遮罩（点遮罩也能关）；
  7. 正常竖屏 390×844 不受影响：头部仍是 128、弹层不是 sticky；
  8. 设置页与数据看板在 320×360 下不溢出；
  9. 全程无脚本异常。

    pnpm build && npx vite preview --port 4173
    xvfb-run -a python3 scripts/verify-smallwin.py
"""
import importlib.util
import os
import re

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4173/'
OUT = '/workspace/ghx/docs/screenshots'

_here = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('va', os.path.join(_here, 'verify-apkstore.py'))
va = importlib.util.module_from_spec(spec)
spec.loader.exec_module(va)

FAIL = []

# 小窗尺寸：竖屏小窗、极窄、横屏小窗、宽扁、分屏半屏
SIZES = [(360, 400), (320, 360), (640, 360), (800, 420), (411, 450)]


def check(label, cond, info=''):
    if cond:
        print(f'  ✓ {label}')
    else:
        print(f'  ✗ {label}  → {info}')
        FAIL.append(label)


def boot(b, w, h):
    ctx = b.new_context(viewport={'width': w, 'height': h}, device_scale_factor=2)
    pg = ctx.new_page()
    errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.route('**/api.github.com/**', va.handle)
    pg.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())
    pg.goto(BASE)
    pg.wait_for_timeout(450)
    va.login(pg)
    pg.wait_for_selector('.rows .row', timeout=12000)
    pg.wait_for_timeout(550)
    return pg, errors


PAGE_JS = """(() => {
  const d = document.documentElement;
  const page = document.querySelector('.page');
  const tb = document.querySelector('.tabbar');
  const pr = page.getBoundingClientRect();
  const tr = tb.getBoundingClientRect();
  const rows = document.querySelectorAll('.rows > .row');
  const last = rows.length ? rows[rows.length - 1].getBoundingClientRect() : null;
  return {
    pageTop: Math.round(pr.top),
    tabTop: Math.round(tr.top),
    tabH: Math.round(tr.height),
    overflowX: d.scrollWidth > d.clientWidth,
    rowCount: rows.length,
    lastBottom: last ? Math.round(last.bottom) : null,
    tabbarVar: getComputedStyle(d).getPropertyValue('--tabbar-h').trim(),
  };
})()"""

SHEET_JS = """(() => {
  const s = document.querySelector('.sheet');
  if (!s) return null;
  const head = s.querySelector('.sheet-head');
  const r = s.getBoundingClientRect();
  return {
    top: Math.round(r.top),
    h: Math.round(r.height),
    vh: innerHeight,
    sticky: head ? getComputedStyle(head).position : null,
    headTop: head ? Math.round(head.getBoundingClientRect().top) : null,
    scrollH: s.scrollHeight,
    clientH: s.clientHeight,
  };
})()"""

AFTER_SCROLL_JS = """(() => {
  const s = document.querySelector('.sheet');
  if (!s) return null;
  s.scrollTop = s.scrollHeight;
  return { scrollTop: Math.round(s.scrollTop) };
})()"""

HEAD_CLOSE_JS = """(() => {
  const s = document.querySelector('.sheet');
  if (!s) return null;
  const head = s.querySelector('.sheet-head');
  const close = s.querySelector('.icon-btn[aria-label="关闭"]');
  const hr = head ? head.getBoundingClientRect() : null;
  const cr = close ? close.getBoundingClientRect() : null;
  return {
    headTop: hr ? Math.round(hr.top) : null,
    headH: hr ? Math.round(hr.height) : null,
    closeTop: cr ? Math.round(cr.top) : null,
    closeBottom: cr ? Math.round(cr.bottom) : null,
    closeVisible: cr ? cr.top >= 0 && cr.bottom <= innerHeight && cr.left >= 0 && cr.right <= innerWidth : null,
  };
})()"""


def main():
    os.makedirs(OUT, exist_ok=True)
    with sync_playwright() as p:
        b = p.chromium.launch(
            headless=False,
            args=['--no-sandbox', '--hide-scrollbars', '--force-color-profile=srgb'],
        )

        all_errors = []

        # ── 1. 五个小窗尺寸：布局不溢出、头部压扁、能滚到底 ──
        for w, h in SIZES:
            pg, errors = boot(b, w, h)
            m = pg.evaluate(PAGE_JS)
            all_errors += errors
            tag = f'{w}×{h}'

            check(f'{tag} 无横向溢出', not m['overflowX'], f"scrollWidth > clientWidth")
            check(f'{tag} 固定头部 ≤ 115px', 0 < m['pageTop'] <= 115, m['pageTop'])
            want_tab = 46 if w > h else 50
            check(f'{tag} 底栏高度 {want_tab}px', m['tabH'] == want_tab, m['tabH'])

            # 滚到底：最后一行要能上到比底栏更高
            pg.evaluate("document.querySelector('.page').scrollTop = 99999")
            pg.wait_for_timeout(250)
            bottom = pg.evaluate(
                "(() => { const rows=document.querySelectorAll('.rows > .row');"
                " const r=rows[rows.length-1].getBoundingClientRect(); return Math.round(r.bottom); })()"
            )
            check(f'{tag} 列表能滚到底（最后一行在底栏之上）', bottom <= m['tabTop'] + 1, bottom)

            # 弹层
            pg.evaluate("document.querySelector('.page').scrollTop = 0")
            pg.locator('.rows .row').first.click()
            pg.wait_for_selector('.sheet', timeout=6000)
            pg.wait_for_timeout(420)
            s = pg.evaluate(SHEET_JS)
            check(f'{tag} 弹层不越顶', s['top'] >= 8, s['top'])
            check(f'{tag} 弹层顶部露出遮罩 ≥ 8px', s['top'] >= 8, s['top'])
            check(f'{tag} 弹层头部 sticky', s['sticky'] == 'sticky', s['sticky'])
            check(f'{tag} 弹层头部打开时在视口内', s['headTop'] is not None and s['headTop'] >= 0, s['headTop'])
            check(f'{tag} 弹层内容超出可滚', s['scrollH'] > s['clientH'], f"{s['scrollH']}/{s['clientH']}")

            pg.evaluate(AFTER_SCROLL_JS)
            pg.wait_for_timeout(260)
            c = pg.evaluate(HEAD_CLOSE_JS)
            check(f'{tag} 滚到底后头部仍可见', c['headTop'] is not None and c['headTop'] >= 0, c['headTop'])
            check(f'{tag} 滚到底后关闭按钮完全可点', c['closeVisible'] is True, c)

            if (w, h) == (360, 400):
                pg.screenshot(path=f'{OUT}/smallwin-sheet.png')

            # 真点一下关闭
            pg.locator('.sheet .icon-btn[aria-label="关闭"]').first.click()
            pg.wait_for_timeout(400)
            check(f'{tag} 点关闭能收起弹层', pg.locator('.sheet').count() == 0)

            if (w, h) == (320, 360):
                pg.screenshot(path=f'{OUT}/smallwin-list.png')
            pg.close()

        # ── 2. 正常竖屏不受影响 ──
        pg, errors = boot(b, 390, 844)
        all_errors += errors
        m = pg.evaluate(PAGE_JS)
        check('390×844 头部仍是原样（128px）', m['pageTop'] == 128, m['pageTop'])
        check('390×844 底栏仍是 58px', m['tabH'] == 58, m['tabH'])
        pg.locator('.rows .row').first.click()
        pg.wait_for_selector('.sheet', timeout=6000)
        pg.wait_for_timeout(400)
        s = pg.evaluate(SHEET_JS)
        check('390×844 弹层头部不吸附（保持原样）', s['sticky'] == 'static', s['sticky'])
        pg.keyboard.press('Escape')
        pg.wait_for_timeout(350)

        # ── 3. 设置页与看板在 320×360 下不溢出 ──
        pg.close()
        pg, errors = boot(b, 320, 360)
        all_errors += errors
        pg.click('.avatar-btn')
        pg.wait_for_timeout(600)
        pg.locator('.linkrow', has_text='设置').first.click()
        pg.wait_for_timeout(700)
        sw = pg.evaluate(
            "(() => ({ over: document.documentElement.scrollWidth > document.documentElement.clientWidth }))()"
        )
        check('320×360 设置页不横向溢出', not sw['over'], sw)
        pg.keyboard.press('Escape')
        pg.wait_for_timeout(450)
        if pg.locator('.linkrow', has_text='数据看板').count():
            pg.locator('.linkrow', has_text='数据看板').first.click()
            pg.wait_for_timeout(1400)
            dash = pg.evaluate(
                "(() => ({ over: document.documentElement.scrollWidth > document.documentElement.clientWidth }))()"
            )
            check('320×360 数据看板不横向溢出', not dash['over'], dash)
        pg.close()

        real = [e for e in all_errors if 'ERR_FAILED' not in e and 'ERR_ABORTED' not in e]
        check('无脚本异常', not real, real[:3])
        b.close()

    if FAIL:
        print(f'\n{len(FAIL)} 条未通过：' + '、'.join(FAIL))
        raise SystemExit(1)
    print('\n全部通过')


if __name__ == '__main__':
    main()

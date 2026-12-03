#!/usr/bin/env python3
"""
手表手势验收（227×227 圆屏，真实触摸事件）。

覆盖两件事：
1. 主界面左右滑 = 切页签，首尾不越界；
2. 二级页面 / 弹层右滑 = 返回上一层；左滑不动（那是想滚内容）。

同时反证三条容易做坏的：
- 竖直滑动必须仍然滚列表，不能被手势抢走；
- 滑动结束后不能把手指下面那行仓库点开；
- 弹层打开时右滑只收弹层，不能顺手把底下的页签也换了。

为什么不用 mouse 拖拽：桌面 Chromium 里鼠标拖动根本不滚动页面，
`touch-action` 与 `pointercancel` 也走不到，等于没测到真机路径。
这里用 CDP 直接投递触摸点，和手表一致。
"""
import json
import re
import sys
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4173/'
OUT = 'docs/screenshots'
OWNER = 'me'
RESULTS = []


def check(name, cond, detail=''):
    ok = bool(cond)
    RESULTS.append(ok)
    print(('  ✓ ' if ok else '  ✗ ') + name + ('' if ok else f'  → {detail}'))


USER = {
    'login': 'me', 'id': 1, 'name': '我', 'type': 'User', 'avatar_url': '',
    'html_url': 'https://github.com/me', 'public_repos': 3, 'followers': 1,
    'following': 0, 'created_at': '2020-01-01T00:00:00Z',
}


def repo_obj(i, name, lang='TypeScript'):
    return {
        'id': i, 'name': name, 'full_name': f'{OWNER}/{name}',
        'owner': {'login': OWNER, 'avatar_url': ''}, 'private': False,
        'visibility': 'public', 'archived': False, 'disabled': False,
        'description': f'{name} 的简介', 'language': lang,
        'stargazers_count': i * 3, 'forks_count': i,
        'pushed_at': '2026-11-28T10:00:00Z', 'created_at': '2024-03-09T08:00:00Z',
        'updated_at': '2026-11-28T10:00:00Z', 'default_branch': 'main',
        'topics': [], 'license': None, 'homepage': '', 'subscribers_count': 1,
        'permissions': {'admin': True, 'push': True, 'pull': True},
    }


REPOS = [repo_obj(1, 'ghx'), repo_obj(2, 'clist-cf', 'Python'), repo_obj(3, 'rin', 'JavaScript')]


def handle(route):
    url = route.request.url
    path = re.sub(r'^https://api\.github\.com', '', urlparse(url).path)

    def ok(body, status=200):
        route.fulfill(
            status=status, content_type='application/json',
            headers={
                'access-control-allow-origin': '*',
                'access-control-expose-headers': 'x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, x-oauth-scopes, link',
                'x-ratelimit-limit': '5000', 'x-ratelimit-remaining': '4900',
                'x-ratelimit-reset': '1793800000', 'x-oauth-scopes': 'repo',
            },
            body=json.dumps(body),
        )

    if path == '/user':
        return ok(USER)
    if path == '/user/repos':
        return ok(REPOS)
    if path == '/user/starred':
        return ok(REPOS[:2])
    if path == '/notifications':
        return ok([])
    if path == '/rate_limit':
        return ok({'resources': {'core': {'limit': 5000, 'remaining': 4900, 'reset': 1793800000}}})
    m = re.match(rf'^/repos/{OWNER}/([^/]+)$', path)
    if m:
        for r in REPOS:
            if r['name'] == m.group(1):
                return ok(r)
    if path.startswith(f'/repos/{OWNER}/'):
        return ok({})
    if path.startswith('/users/'):
        return ok({**USER, 'login': path.split('/')[2]})
    return ok({})


def add_account(pg):
    pg.goto(BASE)
    pg.wait_for_timeout(700)
    pg.click('.who-btn')
    pg.wait_for_timeout(350)
    pg.click('text=添加账号')
    pg.wait_for_timeout(450)
    pg.fill('input[placeholder="例如 主力令牌"]', '主力令牌')
    pg.fill('input[placeholder="ghp_… 或 github_pat_…"]', 'ghp_' + 'x' * 36)
    pg.click('text=加密保存')
    pg.wait_for_selector('text=/已添加|令牌已加密保存/', timeout=20000)
    pg.wait_for_timeout(2600)


def active_tab(pg):
    return pg.evaluate("""() => {
      const on = document.querySelector('.tabbar button.on')
      return on ? (on.textContent || '').trim() : ''
    }""")


def sheet_open(pg):
    return pg.evaluate("""() => {
      const m = document.querySelector('.mask')
      if (!m) return false
      const cs = getComputedStyle(m)
      return cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0'
    }""")


def scroll_top(pg):
    return pg.evaluate("""() => {
      const p = document.querySelector('.page')
      return p ? p.scrollTop : window.scrollY
    }""")


def touch_swipe(cdp, x0, y0, x1, y1, steps=10):
    """按帧投递触摸点。steps 越多，浏览器越容易把它当滚动而不是点按"""
    cdp.send('Input.dispatchTouchEvent', {
        'type': 'touchStart',
        'touchPoints': [{'x': x0, 'y': y0, 'radiusX': 4, 'radiusY': 4, 'force': 1}],
    })
    for i in range(1, steps + 1):
        cdp.send('Input.dispatchTouchEvent', {
            'type': 'touchMove',
            'touchPoints': [{
                'x': x0 + (x1 - x0) * i / steps,
                'y': y0 + (y1 - y0) * i / steps,
                'radiusX': 4, 'radiusY': 4, 'force': 1,
            }],
        })
    cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})


def swipe_left(cdp):
    touch_swipe(cdp, 168, 150, 66, 152)


def swipe_right(cdp):
    touch_swipe(cdp, 62, 150, 164, 152)


def run(pw, browser):
    ctx = browser.new_context(
        viewport={'width': 227, 'height': 227}, device_scale_factor=2,
        has_touch=True, is_mobile=True, color_scheme='dark',
    )
    pg = ctx.new_page()
    errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.route('**/api.github.com/**', handle)
    pg.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())

    add_account(pg)
    pg.evaluate("() => { document.documentElement.dataset.form = 'watch-round' }")
    pg.wait_for_selector('.rows .row', timeout=20000)
    pg.wait_for_timeout(400)
    cdp = ctx.new_cdp_session(pg)

    check('初始页签是仓库', active_tab(pg) == '仓库', active_tab(pg))

    # —— 左滑切到下一个页签 ——
    swipe_left(cdp)
    pg.wait_for_timeout(500)
    check('左滑切到下一个页签（星标）', active_tab(pg) == '星标', active_tab(pg))
    pg.screenshot(path=f'{OUT}/watch-swipe-left.png')

    # —— 右滑切回来 ——
    swipe_right(cdp)
    pg.wait_for_timeout(500)
    check('右滑切回上一个页签（仓库）', active_tab(pg) == '仓库', active_tab(pg))

    # —— 首尾边界：第一个再右滑不该跳到最后一页 ——
    swipe_right(cdp)
    pg.wait_for_timeout(400)
    check('第一个页签右滑不越界', active_tab(pg) == '仓库', active_tab(pg))

    # —— 竖直滑动必须还是滚列表 ——
    before = scroll_top(pg)
    # 从列表中部起手：195 那个高度落在底栏上，滚不动是应该的
    touch_swipe(cdp, 112, 150, 114, 84)
    pg.wait_for_timeout(500)
    after = scroll_top(pg)
    check('竖滑滚动了列表', after > before, f'{before} → {after}')
    check('竖滑没有切页签', active_tab(pg) == '仓库', active_tab(pg))

    pg.evaluate("""() => {
      const p = document.querySelector('.page')
      if (p) p.scrollTop = 0
      window.scrollTo(0, 0)
    }""")
    pg.wait_for_timeout(300)

    # —— 点行打开详情弹层 ——
    # 这里用鼠标坐标点：Playwright 的 tap 在 headless + is_mobile 下不合成 click，
    # 手势本身仍然全部走 CDP 触摸，不受影响
    box = pg.evaluate("""() => {
      const r = document.querySelector('.rows .row').getBoundingClientRect()
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
    }""")
    pg.mouse.click(box['x'], box['y'])
    pg.wait_for_timeout(900)
    check('点行打开仓库详情', sheet_open(pg))

    # —— 弹层里右滑 = 收弹层 ——
    swipe_right(cdp)
    pg.wait_for_timeout(700)
    check('详情弹层右滑收起', not sheet_open(pg))
    check('收弹层时没有顺手换页签', active_tab(pg) == '仓库', active_tab(pg))
    pg.wait_for_selector('.rows .row', timeout=5000)
    # 强制等两帧再截：CDP 触摸后合成层偶尔还停在手势前的画面
    pg.evaluate("() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))")
    pg.wait_for_timeout(250)
    pg.screenshot(path=f'{OUT}/watch-swipe-back.png')

    # —— 滑动本身不许点开下面那行 ——
    pg.wait_for_selector('.rows .row', timeout=10000)
    swipe_left(cdp)
    pg.wait_for_timeout(600)
    check('滑动结束没有误触列表行', not sheet_open(pg))
    swipe_right(cdp)
    pg.wait_for_timeout(500)

    # —— 路由页面（不是弹层）右滑也要能退 ——
    box = pg.evaluate("""() => {
      const r = document.querySelector('.rows .row').getBoundingClientRect()
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
    }""")
    pg.mouse.click(box['x'], box['y'])
    pg.wait_for_timeout(900)
    entered = pg.evaluate("""() => {
      const b = [...document.querySelectorAll('button')]
        .find((x) => (x.textContent || '').includes('仓库主页'))
      if (!b) return false
      b.click()
      return true
    }""")
    if entered:
        pg.wait_for_timeout(1000)
        check('从详情进入仓库主页（底栏消失）',
              pg.evaluate("() => !document.querySelector('.tabbar')"))
        swipe_right(cdp)
        pg.wait_for_timeout(800)
        check('仓库主页右滑退回列表',
              pg.evaluate("() => !!document.querySelector('.tabbar')"))
    else:
        print('  · 详情里没有「仓库主页」，跳过路由页返回')

    # —— 横向能滚的容器上横滑，不许切页签 ——
    wide = pg.evaluate("""() => {
      const seg = document.querySelector('.segrow .seg')
      if (!seg) return null
      for (let i = 0; i < 8; i += 1) {
        const b = document.createElement('button')
        b.textContent = '筛选条件' + i
        seg.appendChild(b)
      }
      const r = seg.getBoundingClientRect()
      return {
        over: seg.scrollWidth - seg.clientWidth,
        left: r.x,
        top: r.y,
        w: r.width,
        h: r.height,
      }
    }""")
    if wide and wide['over'] > 2:
        tab_before = active_tab(pg)
        # 起点和终点都落在容器内：手指移出元素时浏览器会中断滚动
        y_mid = wide['top'] + wide['h'] / 2
        touch_swipe(cdp, wide['left'] + wide['w'] * 0.8, y_mid,
                    wide['left'] + wide['w'] * 0.15, y_mid + 2, steps=14)
        pg.wait_for_timeout(500)
        check('筛选行横滑只滚自己，不切页签', active_tab(pg) == tab_before, active_tab(pg))
        check('筛选行确实滚动了',
              pg.evaluate("() => document.querySelector('.segrow .seg').scrollLeft") > 0)
    else:
        print('  · 筛选行没有超宽，跳过横滚排除用例')

    check('无未捕获异常', not errors, errors[:2])
    ctx.close()


def run_phone(pw, browser):
    """手机视口对照：手势不能误伤普通手机"""
    print('— 390×844 手机对照 —')
    ctx = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                              has_touch=True, is_mobile=True, color_scheme='dark')
    pg = ctx.new_page()
    pg.route('**/api.github.com/**', handle)
    pg.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())
    add_account(pg)
    pg.wait_for_selector('.rows .row', timeout=20000)
    pg.wait_for_timeout(400)
    cdp = ctx.new_cdp_session(pg)
    before = active_tab(pg)
    touch_swipe(cdp, 300, 400, 80, 402)
    pg.wait_for_timeout(500)
    check('手机上左滑不切页签（手势只在手表挂）', active_tab(pg) == before, active_tab(pg))
    ctx.close()


def main():
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        try:
            run(pw, browser)
            run_phone(pw, browser)
        finally:
            browser.close()
    passed = sum(1 for r in RESULTS if r)
    print(f'\n手势验收 {passed}/{len(RESULTS)} 通过')
    sys.exit(0 if passed == len(RESULTS) else 1)


if __name__ == '__main__':
    main()

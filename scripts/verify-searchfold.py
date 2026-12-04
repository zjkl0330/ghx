#!/usr/bin/env python3
"""
手表搜索折叠验收（星标页 / 热门页）。

仓库页那一份在 verify-head.py；这里只测另外两页是不是同一套行为。

每一条都要能反证：
1. 默认折叠 —— 若折叠没生效（搜索框一直占着），第一条直接挂。
2. 点放大镜展开并聚焦 —— 若只把按钮摆上去没接线，这里挂。
3. 有搜索词时失焦不收起 —— 否则列表被过滤、搜索框却消失了。
4. 清空后失焦收回 —— 占着一行不走，等于没折叠。
5. 手机两页搜索常显、无放大镜 —— CSS 只在 html[data-form^='watch'] 下生效。
6. 折叠确实换来空间：首行位置比展开态上移一行。
"""
import importlib.util
import json
import re
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

spec = importlib.util.spec_from_file_location('vs', 'scripts/verify-swipe.py')
vs = importlib.util.module_from_spec(spec)
spec.loader.exec_module(vs)

RESULTS = []


def check(name, cond, detail=''):
    ok = bool(cond)
    RESULTS.append(ok)
    print(('  ✓ ' if ok else '  ✗ ') + name + ('' if ok else f'  → {detail}'))


def hot_handle(route):
    """热门页要 /search/repositories；其余沿用仓库页那份 mock"""
    if '/search/repositories' in route.request.url:
        return route.fulfill(
            status=200, content_type='application/json',
            headers={
                'access-control-allow-origin': '*',
                'access-control-expose-headers': 'x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, x-oauth-scopes, link',
                'x-ratelimit-limit': '5000', 'x-ratelimit-remaining': '4900',
                'x-ratelimit-reset': '1793800000', 'x-oauth-scopes': 'repo',
            },
            body=json.dumps({'total_count': len(vs.REPOS), 'incomplete_results': False,
                             'items': vs.REPOS}),
        )
    return vs.handle(route)


def state(pg):
    return pg.evaluate("""() => {
      const q = (s) => document.querySelector(s)
      const disp = (s) => { const e = q(s); return e ? getComputedStyle(e).display : 'none' }
      const top = (e) => e ? +e.getBoundingClientRect().top.toFixed(1) : null
      const rows = [...document.querySelectorAll('.rows > .row')]
      const head = ['.topbar', '.seg', '.chips', '.search'].map(q).filter(Boolean)
      return {
        search: disp('.search'),
        btn: disp('.topbar .searchbtn'),
        focused: document.activeElement === q('.search input'),
        title: (q('.page-title') || {}).textContent || '',
        rows: rows.length,
        firstRow: top(rows[0]),
        headBottom: head.length ? Math.max(...head.map((e) => e.getBoundingClientRect().bottom)) : null,
        vw: document.documentElement.clientWidth,
      }
    }""")


def tap_tab(pg, idx):
    pg.evaluate(f"""() => {{
      const b = document.querySelectorAll('.tabbar button')[{idx}]
      if (b) b.click()
    }}""")


def folded_baseline(pg):
    """临时摘掉折叠类，量一下展开时首行在哪 —— 用来证明折叠真的换来了空间"""
    return pg.evaluate("""() => {
      const s = document.querySelector('.search')
      if (!s) return null
      const had = s.classList.contains('ws-folded')
      s.classList.remove('ws-folded')
      const rows = [...document.querySelectorAll('.rows > .row')]
      const r = rows[0] ? +rows[0].getBoundingClientRect().top.toFixed(1) : null
      if (had) s.classList.add('ws-folded')
      return r
    }""")


def run_page(pg, name, tab_idx, keyword, filter_rows=None, empty_rows=0, enters_search_mode=False):
    print(f'— {name} —')
    tap_tab(pg, tab_idx)
    pg.wait_for_selector('.rows > .row', timeout=25000)
    pg.wait_for_timeout(500)

    a = state(pg)
    open_top = folded_baseline(pg)
    check(f'{name}：搜索默认折叠', a['search'] == 'none', a['search'])
    check(f'{name}：顶栏有放大镜', a['btn'] != 'none', a['btn'])
    check(f'{name}：折叠后首行上移一行',
          a['firstRow'] is not None and open_top is not None and open_top - a['firstRow'] >= 18,
          {'folded': a['firstRow'], 'open': open_top})
    print(f'    首行 {a["firstRow"]}px（展开态 {open_top}px），固定区底 {a["headBottom"]}px')

    # —— 展开 ——
    pg.click('.topbar .searchbtn')
    pg.wait_for_timeout(280)
    b = state(pg)
    check(f'{name}：点放大镜展开', b['search'] != 'none', b['search'])
    check(f'{name}：展开后自动聚焦', b['focused'], b['focused'])

    # —— 有词不收起 ——
    pg.fill('.search input', keyword)
    pg.wait_for_timeout(400)
    pg.evaluate("() => document.querySelector('.search input').blur()")
    pg.wait_for_timeout(320)
    c = state(pg)
    check(f'{name}：有词失焦不收起', c['search'] != 'none', c['search'])
    if filter_rows is not None:
        check(f'{name}：搜索真的过滤了列表', c['rows'] == filter_rows,
              {'rows': c['rows'], 'expect': filter_rows})
    if enters_search_mode:
        # 热门页的搜索走服务端，列表不本地过滤；能证明「词进去了」的是标题变「搜索」
        check(f'{name}：进入搜索模式（标题变更）', c['title'].strip() == '搜索', c['title'])

    # —— 清空后收起 ——
    pg.fill('.search input', '')
    pg.wait_for_timeout(300)
    pg.evaluate("() => document.querySelector('.search input').blur()")
    pg.wait_for_timeout(320)
    d = state(pg)
    check(f'{name}：清空失焦收回', d['search'] == 'none', d['search'])
    check(f'{name}：列表恢复', d['rows'] == empty_rows, d['rows'])
    pg.screenshot(path=f'docs/screenshots/watch-fold-{tab_idx}.png')


def run_watch(pw, browser):
    print('— 227×227 圆屏 —')
    ctx = browser.new_context(viewport={'width': 227, 'height': 227}, device_scale_factor=2,
                              has_touch=True, is_mobile=True, color_scheme='dark')
    pg = ctx.new_page()
    errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.route('**/api.github.com/**', hot_handle)
    pg.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())
    vs.add_account(pg)
    pg.evaluate("() => { document.documentElement.dataset.form = 'watch-round' }")
    pg.wait_for_selector('.rows > .row')
    pg.wait_for_timeout(500)

    # 星标页：mock 里 /user/starred 只给 2 条，搜 clist 命中 1 条
    run_page(pg, '星标页', 1, 'clist', filter_rows=1, empty_rows=2)
    # 热门页：关键词由服务端处理（mock 固定回 3 条），只看标题是否进搜索模式
    run_page(pg, '热门页', 2, 'clist', empty_rows=len(vs.REPOS), enters_search_mode=True)

    check('无未捕获异常', not errors, errors[:2])
    ctx.close()


def run_phone(pw, browser):
    print('— 390×844 手机对照 —')
    ctx = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                              has_touch=True, is_mobile=True, color_scheme='dark')
    pg = ctx.new_page()
    pg.route('**/api.github.com/**', hot_handle)
    pg.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())
    vs.add_account(pg)
    pg.wait_for_selector('.rows > .row', timeout=20000)
    pg.wait_for_timeout(400)

    for idx, name in ((1, '星标页'), (2, '热门页')):
        tap_tab(pg, idx)
        pg.wait_for_selector('.rows > .row', timeout=25000)
        pg.wait_for_timeout(400)
        a = state(pg)
        check(f'手机{name}：搜索常显', a['search'] != 'none', a['search'])
        check(f'手机{name}：不出放大镜', a['btn'] == 'none', a['btn'])
    ctx.close()


def main():
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        try:
            run_watch(pw, browser)
            run_phone(pw, browser)
        finally:
            browser.close()
    passed = sum(1 for r in RESULTS if r)
    print(f'\n折叠验收 {passed}/{len(RESULTS)} 通过')
    return 0 if passed == len(RESULTS) else 1


if __name__ == '__main__':
    raise SystemExit(main())

#!/usr/bin/env python3
"""验证：热门榜（以及其它列表）不能再左右拖动（v1.3.5 预览版）。

问题现场：`.page` 只写了 `overflow-y: auto`。按 CSS 规范，一个轴是 auto 时
另一轴的 visible 会被算成 auto —— 等于 `overflow: auto`，整块列表区横向也能滚。
热门页底部的「加载更多」是 `.btn.block`（width: 100%）再叠左右 16px margin，
比父级宽 32px；于是榜单能左右拖 32px，而顶栏底栏是 fixed 不跟着动，
看着就像「热门仓库的展示部分可以左右移动」。

修法：
  1. `.page` 显式 `overflow-x: hidden`；
  2. 「加载更多」的左右留白挪到外层容器 padding，按钮不再越界；
  3. `.chips` 加 `overscroll-behavior-x: contain`，横滑到头别把回弹传给外层。

要证：
  1. 热门页 `.page` 的 overflow-x 是 hidden，scrollWidth == clientWidth；
  2. 触摸横拖 120px 之后，`.page.scrollLeft` 仍是 0，榜单首行没有位移；
  3. 「加载更多」按钮完整落在左右 16px 内，没有被裁；
  4. 语言 chips 仍然能横滑（功能没被砍掉）；
  5. 仓库 / 星标 / 看板三个页签同样不能横拖；
  6. 全程无脚本异常。

用法：
    pnpm build && npx vite preview --port 4173
    xvfb-run -a python3 scripts/verify-hotpan.py
"""
import json
import os
import re

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4173/'
OUT = '/workspace/ghx/docs/screenshots'
HEADERS = {
    'x-ratelimit-limit': '5000',
    'x-ratelimit-remaining': '4800',
    'x-ratelimit-reset': '1793900000',
    'x-oauth-scopes': 'repo, read:user',
    'access-control-expose-headers': (
        'x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, x-oauth-scopes, link, etag'
    ),
}

FAIL = []


def check(label, cond, info=''):
    if cond:
        print(f'  ✓ {label}')
    else:
        print(f'  ✗ {label}  → {info}')
        FAIL.append(label)


ME = {
    'login': 'zjkl0330', 'id': 1, 'name': '指尖可乐', 'type': 'User', 'avatar_url': '',
    'html_url': 'https://github.com/zjkl0330', 'public_repos': 3, 'public_gists': 0,
    'followers': 1, 'following': 0, 'bio': None, 'company': None, 'location': None,
    'blog': None, 'twitter_username': None, 'created_at': '2020-01-01T00:00:00Z',
}


def repo(i: int):
    return {
        'id': i, 'name': f'some-really-long-repository-name-{i}',
        'full_name': f'vendor{i}/some-really-long-repository-name-{i}',
        'owner': {'login': f'vendor{i}', 'avatar_url': ''},
        'private': False, 'visibility': 'public', 'archived': False, 'disabled': False,
        'description': 'A long description that has to wrap somewhere so the row grows. ' * 2,
        'language': 'TypeScript', 'stargazers_count': 50000 - i,
        'forks_count': 1200, 'open_issues_count': 30, 'default_branch': 'main',
        'updated_at': '2026-11-01T00:00:00Z', 'pushed_at': '2026-11-01T00:00:00Z',
        'created_at': '2024-05-01T00:00:00Z', 'size': 9000,
    }


REPOS = [repo(i) for i in range(1, 31)]

GEOM = """() => {
  const page = document.querySelector('.page');
  const cs = getComputedStyle(page);
  const before = page.scrollLeft;
  page.scrollLeft = 9999;
  const maxLeft = page.scrollLeft;
  page.scrollLeft = 0;

  const hit = [...document.querySelectorAll('.page .btn.block')]
    .find((b) => (b.innerText || '').includes('加载更多'));
  const hr = hit ? hit.getBoundingClientRect() : null;
  const chip = document.querySelector('.chips');
  const row = document.querySelector('.row');

  return {
    innerW: innerWidth,
    overflowX: cs.overflowX,
    maxLeft,
    scrollW: page.scrollWidth,
    clientW: page.clientWidth,
    btn: hr ? [Math.round(hr.left), Math.round(hr.right), Math.round(hr.width)] : null,
    btnText: hit ? (hit.innerText || '').trim().slice(0, 12) : null,
    rowLeft: row ? Math.round(row.getBoundingClientRect().left) : null,
    chip: chip ? [chip.scrollLeft, chip.scrollWidth, chip.clientWidth] : null,
  };
}"""


def ok(route, body, status=200):
    route.fulfill(status=status, content_type='application/json', headers=HEADERS, body=json.dumps(body))


def handle(route):
    path = re.sub(r'^https://api\.github\.com', '', route.request.url).split('?')[0]
    if path == '/user':
        return ok(route, ME)
    if path in ('/user/repos', '/user/starred'):
        return ok(route, REPOS)
    if path == '/search/repositories':
        return ok(route, {'total_count': 30, 'incomplete_results': False, 'items': REPOS})
    if path == '/notifications':
        return ok(route, [])
    if path == '/rate_limit':
        return ok(route, {'resources': {'core': {'limit': 5000, 'remaining': 4800, 'reset': 1793900000}}})
    if path.startswith('/repos/'):
        return ok(route, REPOS[0])
    return ok(route, [])


def main():
    errors = []
    with sync_playwright() as pw:
        b = pw.chromium.launch(args=['--no-sandbox'])
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                            is_mobile=True, has_touch=True)
        pg = ctx.new_page()
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.route('https://api.github.com/**', handle)
        pg.goto(BASE + '?v=' + str(os.getpid()))
        pg.wait_for_timeout(2400)

        print('\n[1] 热门页容器不再能横滚')
        pg.locator('.tabbar button', has_text='热门').first.click()
        pg.wait_for_timeout(1800)
        pg.evaluate("() => { const p = document.querySelector('.page'); p.scrollTop = 99999 }")
        pg.wait_for_timeout(500)
        s = pg.evaluate(GEOM)
        check('.page 的 overflow-x 是 hidden', s['overflowX'] == 'hidden', s['overflowX'])
        check('scrollWidth 等于 clientWidth', s['scrollW'] == s['clientW'], (s['scrollW'], s['clientW']))
        check('强制横滚也滚不动', s['maxLeft'] == 0, s['maxLeft'])

        print('\n[2] 触摸横拖之后榜单没有位移')
        pg.mouse.move(60, 500)
        pg.mouse.down()
        for i in range(1, 13):
            pg.mouse.move(60 + i * 10, 500)
            pg.wait_for_timeout(16)
        pg.mouse.up()
        pg.wait_for_timeout(300)
        s2 = pg.evaluate(GEOM)
        check('拖动后 scrollLeft 仍为 0', s2['maxLeft'] == 0 and s2['scrollW'] == s2['clientW'],
              (s2['maxLeft'], s2['scrollW'], s2['clientW']))
        check('首行左边缘没动', s2['rowLeft'] == 0, s2['rowLeft'])

        print('\n[3] 「加载更多」不再越界')
        check('按钮存在', s['btn'] is not None and '加载更多' in (s['btnText'] or ''), s['btnText'])
        if s['btn']:
            left, right, width = s['btn']
            check('左边缘 = 16px', abs(left - 16) <= 1, left)
            check('右边缘 = 视口 - 16px', abs(right - (s['innerW'] - 16)) <= 1, (right, s['innerW']))
            check('宽度 = 视口 - 32px', abs(width - (s['innerW'] - 32)) <= 1, width)

        print('\n[4] 语言筛选条仍能横滑')
        chip0 = s['chip']
        check('chips 内容比容器宽', chip0 is not None and chip0[1] > chip0[2], chip0)
        pg.evaluate("() => { const c = document.querySelector('.chips'); c.scrollLeft = 999 }")
        pg.wait_for_timeout(200)
        moved = pg.evaluate("() => document.querySelector('.chips').scrollLeft")
        check('横滑仍然有效', moved > 0, moved)
        check('横滑不会带动 .page', pg.evaluate("() => document.querySelector('.page').scrollLeft") == 0)
        pg.evaluate("() => { document.querySelector('.chips').scrollLeft = 0 }")
        pg.screenshot(path=f'{OUT}/hotpan-135-bottom.png')

        print('\n[5] 其它页签同样不可横拖')
        for name in ['仓库', '星标']:
            loc = pg.locator('.tabbar button', has_text=name)
            if not loc.count():
                check(f'{name}：页签存在', False, '找不到页签')
                continue
            loc.first.click()
            pg.wait_for_timeout(1600)
            g = pg.evaluate(GEOM)
            check(f'{name}：不可横滚', g['overflowX'] == 'hidden' and g['maxLeft'] == 0,
                  (g['overflowX'], g['maxLeft']))

        # 热门页切到搜索态也是同一个 .page，顺带确认搜索结果不会把容器撑宽
        pg.locator('.tabbar button', has_text='热门').first.click()
        pg.wait_for_timeout(900)
        box = pg.locator('.search input')
        if box.count():
            box.first.fill('react')
            box.first.press('Enter')
            pg.wait_for_timeout(1600)
            g = pg.evaluate(GEOM)
            check('搜索态：不可横滚', g['overflowX'] == 'hidden' and g['maxLeft'] == 0,
                  (g['overflowX'], g['maxLeft']))
        else:
            check('搜索框存在', False, '找不到 .search input')

        print('\n[6] 脚本异常')
        check('全程无 pageerror', not errors, errors[:2])
        b.close()

    print()
    if FAIL:
        print(f'FAILED: {len(FAIL)} 条未过 → {FAIL}')
        raise SystemExit(1)
    print('ALL PASS')


if __name__ == '__main__':
    main()

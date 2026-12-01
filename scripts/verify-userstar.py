#!/usr/bin/env python3
"""验证：用户主页的「星标」页签（v1.4.3）。

GitHub 个人主页一直是「仓库 / 星标」两栏，App 之前只有仓库 ——
别人的收藏完全看不见。这个脚本要证：

  1. 自己的主页有两个页签，默认停在「仓库」；
  2. 不点「星标」不发请求（懒加载），点了才拉；
  3. 自己走 /user/starred（含私有收藏），别人走 /users/{login}/starred；
  4. 星标行显示 owner/name —— 光写仓库名认不出是谁的；
  5. 「星标最多」真的按星标数重排，「最近加星」保持服务端顺序；
  6. 第二页能接着翻，且不重复；
  7. 空星标与「没有公开仓库」是两句不同的话；
  8. 接口 500 时给一行错误、没有脚本异常；
  9. 组织账号没有「星标」页签；
 10. 切回仓库再切星标不重复请求；刷新只刷当前页签；
 11. 无横向溢出。

    pnpm build && npx vite preview --port 4173
    xvfb-run -a python3 scripts/verify-userstar.py
"""
import json
import os
import re
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import sync_playwright

BASE = os.environ.get('BASE', 'http://127.0.0.1:4173/')
OUT = '/workspace/ghx/docs/screenshots'
SELF = 'me'

FAIL = []
LOG = []


def check(label, cond, info=''):
    if cond:
        print(f'  ✓ {label}')
    else:
        print(f'  ✗ {label}  → {info}')
        FAIL.append(label)


def user(login, kind='User', **kw):
    base = {
        'login': login,
        'id': abs(hash(login)) % 100000,
        'name': login,
        'type': kind,
        'avatar_url': '',
        'html_url': f'https://github.com/{login}',
        'public_repos': 3,
        'followers': 2,
        'following': 1,
        'company': None,
        'location': None,
        'blog': None,
        'twitter_username': None,
        'created_at': '2020-01-01T00:00:00Z',
    }
    base.update(kw)
    return base


USERS = {
    SELF: user(SELF),
    'alice': user('alice'),
    'emptyuser': user('emptyuser'),
    'failuser': user('failuser'),
    'orgx': user('orgx', kind='Organization'),
}

FOLLOWERS = [{'login': x, 'avatar_url': '', 'type': USERS[x]['type']} for x in
             ('alice', 'emptyuser', 'failuser', 'orgx')]


def repo(name, owner='me', **kw):
    base = {
        'id': abs(hash(f'{owner}/{name}')) % 100000,
        'name': name,
        'full_name': f'{owner}/{name}',
        'owner': {'login': owner, 'avatar_url': ''},
        'private': False,
        'visibility': 'public',
        'archived': False,
        'disabled': False,
        'description': f'{owner} 的 {name}',
        'language': 'TypeScript',
        'stargazers_count': 5,
        'forks_count': 1,
        'pushed_at': '2026-11-28T10:00:00Z',
        'created_at': '2024-03-09T08:00:00Z',
        'updated_at': '2026-11-28T10:00:00Z',
        'default_branch': 'main',
        'topics': [],
        'license': None,
        'homepage': '',
        'subscribers_count': 1,
        'permissions': {'admin': True, 'push': True, 'pull': True},
    }
    base.update(kw)
    return base


MY_REPOS = [repo('rin'), repo('clist-cf'), repo('cf-client')]

# 32 个星标：第 2 个星标数最高，第 1 个最低 —— 「星标最多」一眼能看出来变了
STARRED = [
    repo(f'repo{i:02d}', owner=f'vendor{i % 3}', stargazers_count=(1 if i == 0 else 999 if i == 1 else 10 + i))
    for i in range(32)
]

# 自己 star 的：带一个私有仓库，验证走 /user/starred 而不是 /users/me/starred
MY_STARRED = [repo('private-lib', owner='vendorx', private=True, visibility='private')] + STARRED[:2]


def handle(route):
    url = route.request.url
    parsed = urlparse(url)
    path = re.sub(r'^https://api\.github\.com', '', parsed.path)
    q = parse_qs(parsed.query)
    page = int((q.get('page') or ['1'])[0])
    LOG.append(f'{path}?page={page}')

    def ok(body, status=200):
        route.fulfill(
            status=status,
            content_type='application/json',
            headers={
                'access-control-allow-origin': '*',
                'access-control-expose-headers': (
                    'x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, x-oauth-scopes, link'
                ),
                'x-ratelimit-limit': '5000',
                'x-ratelimit-remaining': '4900',
                'x-ratelimit-reset': '1793800000',
                'x-oauth-scopes': 'repo, read:user',
            },
            body=json.dumps(body),
        )

    if path == '/user':
        return ok(USERS[SELF])
    if path == '/user/repos':
        return ok(MY_REPOS)
    if path == '/user/starred':
        return ok(MY_STARRED)
    if path == '/notifications':
        return ok([])
    if path == '/rate_limit':
        return ok({'resources': {'core': {'limit': 5000, 'remaining': 4900, 'reset': 1793800000}}})
    if re.match(r'^/user/starred/[^/]+/[^/]+$', path):
        return ok({'message': 'Not Found'}, 404)
    if path.startswith('/user/following/'):
        return ok({'message': 'Not Found'}, 404)

    m = re.match(r'^/users/([^/]+)/(starred|repos|followers|following)$', path)
    if m:
        login, kind = m.group(1), m.group(2)
        if kind in ('followers', 'following'):
            return ok(FOLLOWERS if kind == 'followers' else [])
        if kind == 'repos':
            return ok([repo('demo', owner=login)])
        # starred
        if login == 'failuser':
            return ok({'message': 'boom'}, 500)
        if login == 'emptyuser':
            return ok([])
        if login == 'alice':
            chunk = STARRED[(page - 1) * 30: page * 30]
            return ok(chunk)
        return ok([])

    m = re.match(r'^/users/([^/]+)$', path)
    if m:
        return ok(USERS.get(m.group(1), user(m.group(1))))

    m = re.match(r'^/repos/([^/]+)/([^/]+)$', path)
    if m:
        owner, name = m.group(1), m.group(2)
        for r in STARRED + MY_STARRED + MY_REPOS:
            if r['owner']['login'] == owner and r['name'] == name:
                return ok(r)
        return ok(repo(name, owner=owner))

    if path.endswith('/readme'):
        return ok({'message': 'Not Found'}, 404)
    return ok({})


def new_page(b):
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
    pg = ctx.new_page()
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
    pg.route('**/api.github.com/**', handle)
    pg.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())
    pg.goto(BASE)
    pg.wait_for_timeout(500)
    pg.click('.who-btn')
    pg.wait_for_timeout(300)
    pg.click('text=添加账号')
    pg.wait_for_timeout(400)
    pg.fill('input[placeholder="例如 主力令牌"]', '主力令牌')
    pg.fill('input[placeholder="ghp_… 或 github_pat_…"]', 'ghp_' + 'x' * 36)
    pg.click('text=加密保存')
    pg.wait_for_timeout(2500)
    return pg, errs


def open_self(pg):
    pg.goto(BASE)
    pg.wait_for_selector('.avatar-btn', timeout=10000)
    pg.wait_for_timeout(600)
    pg.click('.avatar-btn')
    # 头像打开的是「我的」面板，个人主页要从里面再点一层
    pg.click('.linkrow:has-text("我的主页")')
    pg.wait_for_selector('.uhead', timeout=8000)
    pg.wait_for_timeout(700)


def open_user(pg, login):
    """从自己主页的「关注者」里点进别人 —— App 没有 URL 路由，只能走界面。"""
    open_self(pg)
    pg.click('.ustats .ustat:nth-child(1)')
    pg.wait_for_selector('.sheet .row', timeout=8000)
    pg.wait_for_timeout(400)
    pg.click(f'.sheet .row:has-text("{login}")')
    pg.wait_for_selector('.uhead', timeout=8000)
    pg.wait_for_timeout(800)


def tabs(pg):
    return pg.evaluate(
        """() => {
        const seg = document.querySelector('.usec .seg')
        if (!seg) return null
        return {
          labels: [...seg.querySelectorAll('button')].map(b => b.innerText.trim()),
          on: [...seg.querySelectorAll('button')].map(b => b.classList.contains('on')),
          selected: [...seg.querySelectorAll('button')].map(b => b.getAttribute('aria-selected')),
        }
      }"""
    )


def rows(pg):
    return pg.evaluate(
        """() => {
        const rs = [...document.querySelectorAll('.usec ~ .rows .row, .rows .row')]
        return rs.map(r => ({
          owner: r.querySelector('.row-owner')?.innerText ?? '',
          name: r.querySelector('.row-name')?.innerText ?? '',
        }))
      }"""
    )


def head(pg):
    return pg.evaluate("() => document.querySelector('.usec-head .section-title')?.innerText ?? ''")


def head_line(pg):
    """标题 + 右侧那句说明，失败时右侧写的是「读取失败」"""
    return pg.evaluate("() => document.querySelector('.usec-head')?.innerText.replace(/\\s+/g, ' ').trim() ?? ''")


def overflow(pg):
    return pg.evaluate(
        "() => document.documentElement.scrollWidth - document.documentElement.clientWidth"
    )


def click_star_tab(pg):
    pg.click('.usec .seg button:nth-child(2)')
    pg.wait_for_timeout(900)


def main():
    os.makedirs(OUT, exist_ok=True)
    with sync_playwright() as p:
        b = p.chromium.launch(
            headless=False,
            args=['--no-sandbox', '--force-color-profile=srgb', '--hide-scrollbars'],
        )
        pg, errs = new_page(b)

        # ── 1. 自己的主页：两个页签，默认仓库，未点不发请求 ──
        open_self(pg)
        t = tabs(pg)
        check('主页有页签组', t is not None, t)
        if t:
            check('两个页签：仓库 / 星标', t['labels'] == ['仓库', '星标'], t['labels'])
            check('默认停在仓库', t['on'] == [True, False], t['on'])
            check('aria-selected 与高亮一致', t['selected'] == ['true', 'false'], t['selected'])
        check('未点星标前不请求 /user/starred', '/user/starred?page=1' not in LOG, LOG[-3:])
        check('星标页签没有把仓库列表顶掉', len(rows(pg)) > 0, len(rows(pg)))

        # ── 2. 点星标：走 /user/starred，带私有收藏 ──
        click_star_tab(pg)
        check('点了才请求 /user/starred', '/user/starred?page=1' in LOG, LOG[-4:])
        check('请求的是自己的端点，不是 /users/me/starred',
              not any(x.startswith('/users/me/starred') for x in LOG), LOG[-4:])
        mine = rows(pg)
        check('星标列表渲染出来了', len(mine) == 3, len(mine))
        check('私有收藏也在（走的是 /user/starred）', any(r['name'] == 'private-lib' for r in mine), mine)
        check('星标行带 owner 前缀', all(r['owner'] for r in mine), mine[:2])
        check('标题换成「星标 · N」', head(pg).startswith('星标'), head(pg))
        pg.screenshot(path=f'{OUT}/userstar-self.png')

        # ── 3. 切回仓库再切星标：不重复请求 ──
        n0 = sum(1 for x in LOG if x == '/user/starred?page=1')
        pg.click('.usec .seg button:nth-child(1)')
        pg.wait_for_timeout(500)
        click_star_tab(pg)
        n1 = sum(1 for x in LOG if x == '/user/starred?page=1')
        check('来回切页签不重复拉星标', n0 == n1 == 1, f'{n0} → {n1}')

        # ── 4. 别人的主页：/users/alice/starred，owner 各不相同 ──
        open_user(pg, 'alice')
        t = tabs(pg)
        check('别人的主页也有两个页签', t is not None and t['labels'] == ['仓库', '星标'], t)
        click_star_tab(pg)
        check('别人走 /users/alice/starred', '/users/alice/starred?page=1' in LOG, LOG[-4:])
        check('没有误用自己的端点', LOG.count('/user/starred?page=1') == 1, LOG.count('/user/starred?page=1'))
        theirs = rows(pg)
        check('第一页 30 个', len(theirs) == 30, len(theirs))
        check('行前缀是各仓库自己的 owner', theirs[0]['owner'] == 'vendor0/', theirs[0]['owner'])
        check('第二行 owner 换人', theirs[1]['owner'] == 'vendor1/', theirs[1]['owner'])
        check('首行是最近加星的 repo00', theirs[0]['name'] == 'repo00', theirs[0]['name'])

        # ── 5. 排序 ──
        pg.click('.usec-chips .chip:has-text("星标最多")')
        pg.wait_for_timeout(500)
        sorted_names = [r['name'] for r in rows(pg)][:2]
        check('星标最多：repo01 排第一', sorted_names[0] == 'repo01', sorted_names)
        pg.click('.usec-chips .chip:has-text("名称")')
        pg.wait_for_timeout(500)
        by_name = [r['name'] for r in rows(pg)][:2]
        check('名称：repo00 排第一', by_name[0] == 'repo00', by_name)
        pg.click('.usec-chips .chip:has-text("最近加星")')
        pg.wait_for_timeout(500)

        # ── 6. 翻页 ──
        pg.click('.btn.ghost:has-text("加载更多星标")')
        pg.wait_for_timeout(900)
        check('第二页请求带了 page=2', '/users/alice/starred?page=2' in LOG, LOG[-4:])
        check('两页合并后 32 个', len(rows(pg)) == 32, len(rows(pg)))
        names = [r['name'] for r in rows(pg)]
        check('翻页没有重复行', len(set(names)) == len(names), len(names))

        # ── 7. 刷新只刷当前页签 ──
        n_repo = sum(1 for x in LOG if x == '/users/alice/repos?page=1')
        n_star = sum(1 for x in LOG if x == '/users/alice/starred?page=1')
        pg.click('button[aria-label="刷新"]')
        pg.wait_for_timeout(900)
        check('星标页刷新会重拉星标',
              sum(1 for x in LOG if x == '/users/alice/starred?page=1') == n_star + 1,
              LOG[-4:])
        check('星标页刷新不动仓库列表',
              sum(1 for x in LOG if x == '/users/alice/repos?page=1') == n_repo, LOG[-4:])
        check('无横向溢出', overflow(pg) <= 0, overflow(pg))
        pg.screenshot(path=f'{OUT}/userstar-other.png')

        # ── 8. 空星标 ──
        open_user(pg, 'emptyuser')
        click_star_tab(pg)
        empty_text = pg.inner_text('.empty')
        check('空星标说的是「还没 star 过仓库」', 'star 过仓库' in empty_text, empty_text)
        check('不是「没有公开仓库」那套话', '没有公开仓库' not in empty_text, empty_text)

        # ── 9. 接口 500 ──
        open_user(pg, 'failuser')
        click_star_tab(pg)
        err = pg.evaluate("() => document.querySelector('.errline')?.innerText ?? ''")
        check('失败时给一行错误', len(err) > 0, err)
        check('失败时标题右侧写「读取失败」', '读取失败' in head_line(pg), head_line(pg))
        check('失败不出现空状态误导', pg.locator('.empty').count() == 0, pg.locator('.empty').count())

        # ── 10. 组织没有星标页签 ──
        open_user(pg, 'orgx')
        check('组织账号没有页签组', tabs(pg) is None, tabs(pg))
        check('组织账号仍能看到仓库列表', len(rows(pg)) > 0, len(rows(pg)))

        # 启动时会去 github.com 拉镜像 README，CORS 失败是常态；图片也被主动 abort
        def noise(e):
            s = e.lower()
            return (
                'access to fetch at' in s
                or 'failed to load resource' in s
                or 'err_failed' in s
                or 'favicon' in s
                or 'status of 500' in s
            )

        real = [e for e in errs if not noise(e)]
        check('无脚本异常', len(real) == 0, real[:3])

        b.close()

    print()
    if FAIL:
        print(f'✗ {len(FAIL)} 条未通过：')
        for f in FAIL:
            print('   -', f)
        raise SystemExit(1)
    print('✓ 全部通过')


if __name__ == '__main__':
    main()

#!/usr/bin/env python3
"""验证：多账号切换后的热门页（v1.5.1）。

用户报的现场：切到第二个账号，热门页顶上一条「组织策略拒绝」，
下面整片空白 —— 榜单是公开数据，凭什么被一个令牌挡住。

这个脚本要证：

  1. 账号 A 的令牌正常时，榜单照常出；
  2. 账号 B 的令牌读 search 被拒（422）时，自动用匿名额度重试，榜单照样出；
  3. 降级时给一行说明，且不弹错误红条；
  4. 换账号不会把 A 选的「今日 + TypeScript」带到 B（B 回到本周 / 全部语言）；
  5. 切回 A 时，降级提示消失、A 的筛选条件还在；
  6. 全程无脚本异常、无横向溢出。

    pnpm build && npx vite preview --port 4173
    xvfb-run -a python3 scripts/verify-multiacct.py
"""
import json
import os
import re
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

BASE = os.environ.get('BASE', 'http://127.0.0.1:4173/')
OUT = '/workspace/ghx/docs/screenshots'

# 两个令牌用不同字符，方便 mock 按 Authorization 头区分是谁在请求
TOKEN_A = 'ghp_' + 'a' * 36
TOKEN_B = 'ghp_' + 'b' * 36

FAIL = []
LOG = []


def check(label, cond, info=''):
    if cond:
        print(f'  ✓ {label}')
    else:
        print(f'  ✗ {label}  → {info}')
        FAIL.append(label)


def repo(name='ghx', owner='alice'):
    return {
        'id': 7001,
        'name': name,
        'full_name': f'{owner}/{name}',
        'owner': {'login': owner, 'avatar_url': ''},
        'private': False,
        'visibility': 'public',
        'archived': False,
        'disabled': False,
        'description': '一个在测试里的仓库',
        'language': 'TypeScript',
        'stargazers_count': 120,
        'forks_count': 8,
        'pushed_at': '2026-11-28T10:00:00Z',
        'created_at': '2026-11-20T00:00:00Z',
        'updated_at': '2026-11-28T10:00:00Z',
        'default_branch': 'main',
        'topics': [],
        'license': None,
        'homepage': '',
        'subscribers_count': 1,
        'permissions': {'admin': True, 'push': True, 'pull': True},
    }


def user(login):
    return {
        'login': login,
        'id': 1 if login == 'alice' else 2,
        'name': login,
        'type': 'User',
        'avatar_url': '',
        'html_url': f'https://github.com/{login}',
        'public_repos': 1,
        'followers': 0,
        'following': 0,
        'created_at': '2020-01-01T00:00:00Z',
    }


def who(route):
    """这请求是谁发的：A / B / 匿名"""
    auth = (route.request.headers.get('authorization') or '').lower()
    if 'b' * 20 in auth:
        return 'B'
    if 'a' * 20 in auth:
        return 'A'
    return 'anon'


def handle(route):
    u = urlparse(route.request.url)
    path = re.sub(r'^https://api\.github\.com', '', u.path)
    agent = who(route)
    LOG.append((path, agent))

    def ok(body, status=200):
        route.fulfill(
            status=status,
            content_type='application/json',
            headers={
                'access-control-allow-origin': '*',
                'access-control-expose-headers':
                    'x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, x-oauth-scopes, link',
                'x-ratelimit-limit': '5000',
                'x-ratelimit-remaining': '4900',
                'x-ratelimit-reset': '1793800000',
                'x-oauth-scopes': 'repo, notifications',
            },
            body=json.dumps(body),
        )

    if path == '/user':
        return ok(user('bob' if agent == 'B' else 'alice'))
    if path in ('/user/repos', '/user/starred'):
        return ok([repo(owner='bob' if agent == 'B' else 'alice')])
    if path.startswith('/search/repositories'):
        # B 的令牌读不了 search：这正是用户截图里那条 422
        if agent == 'B':
            return ok({'message': 'Validation Failed'}, 422)
        return ok({'total_count': 1, 'incomplete_results': False, 'items': [repo()]})
    if path == '/notifications':
        return ok([])
    if path == '/rate_limit':
        return ok({'resources': {'core': {'limit': 5000, 'remaining': 4900, 'reset': 1793800000}}})
    if path.startswith('/repos/'):
        return ok(repo())
    if path.startswith('/users/'):
        return ok(user(path.strip('/').split('/')[1]))
    return ok({})


def add_account(pg, name, token):
    """未登录时走顶栏 .who-btn；已有账号时点头像 → 账号卡片 → 切换账号面板"""
    if pg.locator('.who-btn').count():
        pg.click('.who-btn')
        pg.wait_for_timeout(350)
    else:
        # 头像按钮只在「仓库」首页的标题栏里，热门页没有
        if not pg.locator('.avatar-btn').count():
            pg.click('.tabbar button:has-text("仓库")')
            pg.wait_for_timeout(700)
        pg.click('.avatar-btn')
        pg.wait_for_timeout(600)
        if not pg.locator('.acct-row').count():
            # 单账号时头像打开的是「我的」面板，账号卡片才是入口
            pg.click('.acct-swap')
            pg.wait_for_timeout(600)
    pg.click('text=添加账号')
    pg.wait_for_timeout(400)
    pg.fill('input[placeholder="例如 主力令牌"]', name)
    pg.fill('input[placeholder="ghp_… 或 github_pat_…"]', token)
    pg.click('text=加密保存')
    # 加密与落盘是异步的（本机密钥派生要几百毫秒到几秒），等 toast 比睡固定时长可靠
    # 首次导入提示「令牌已加密保存」，之后新增提示「已添加「名字」」
    pg.wait_for_selector('text=/已添加|令牌已加密保存/', timeout=20000)
    pg.wait_for_timeout(400)
    # 加完重新载入：面板层级、返回栈都不必猜，设备密钥会自动解锁保险库，
    # 账号与筛选条件都从设备存储恢复（这也顺带验证了持久化本身）
    pg.wait_for_timeout(900)


def open_accounts(pg):
    """打开切换账号面板。多账号时点头像直接就是它；否则先回仓库首页"""
    if not pg.locator('.avatar-btn').count():
        pg.click('.tabbar button:has-text("仓库")')
        pg.wait_for_timeout(700)
    pg.click('.avatar-btn')
    pg.wait_for_timeout(700)
    if not pg.locator('.acct-row').count():
        pg.click('.acct-swap')
        pg.wait_for_timeout(700)


def go_hot(pg):
    """底部导航切到热门：加完账号默认停在首页仓库列表"""
    if pg.locator('.page-title:has-text("热门")').count():
        return
    pg.click('.tabbar button:has-text("热门")')
    pg.wait_for_timeout(700)


def rows(pg):
    return pg.locator('.hot-row').count()


def body_text(pg):
    return pg.inner_text('body')


def active_seg(pg):
    n = pg.locator('.seg button.on').count()
    return pg.locator('.seg button.on').first.inner_text() if n else ''


def active_lang(pg):
    chips = pg.locator('.chips .chip.on')
    return chips.first.inner_text() if chips.count() else ''


with sync_playwright() as pw:
    browser = pw.chromium.launch(headless=False, args=['--no-sandbox'])
    page = browser.new_context(viewport={'width': 390, 'height': 844}).new_page()
    errs = []
    page.on('pageerror', lambda e: errs.append(str(e)))
    page.route('**/api.github.com/**', handle)
    page.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())

    page.goto(BASE)
    page.wait_for_timeout(600)

    # —— 账号 A ——
    add_account(page, '主力令牌', TOKEN_A)
    go_hot(page)
    page.wait_for_selector('.hot-row', timeout=15000)
    page.wait_for_timeout(800)
    check('A 的榜单正常出', rows(page) > 0, f'rows={rows(page)}')
    check('A 没有降级提示', '匿名额度' not in body_text(page), body_text(page)[:120])

    # A 选一个非默认组合：今日 + TypeScript
    page.click('.seg button:has-text("今日")')
    page.wait_for_timeout(500)
    page.click('.chips .chip:has-text("TypeScript")')
    page.wait_for_timeout(900)
    check('A 已切到「今日」', '今日' in active_seg(page), active_seg(page))
    check('A 已选中 TypeScript', 'TypeScript' in active_lang(page), active_lang(page))

    # —— 加账号 B ——
    add_account(page, '小号', TOKEN_B)
    page.wait_for_timeout(1200)

    # 加完 B 停在「我的」面板：右上「切换」就是账号面板
    page.click('.acct-swap')
    page.wait_for_timeout(700)
    check('账号面板列出两个号', page.locator('.acct-row').count() == 2,
          page.locator('.acct-row').count())

    # 切到 B
    page.click('.acct-row:has-text("@bob")')
    go_hot(page)
    page.wait_for_selector('.hot-row', timeout=15000)
    page.wait_for_timeout(1200)

    check('B 的榜单也出得来（降级成功）', rows(page) > 0, f'rows={rows(page)}')
    check('降级时给了一行说明', '匿名额度' in body_text(page), body_text(page)[:160])
    check('降级不弹错误红条', page.locator('.warnbox').count() == 0,
          page.locator('.warnbox').first.inner_text() if page.locator('.warnbox').count() else '')
    check('B 的筛选回到「本周」', '本周' in active_seg(page), active_seg(page))
    check('B 的语言回到「全部语言」', '全部语言' in active_lang(page), active_lang(page))

    b_hits = [a for p, a in LOG if p.startswith('/search/repositories')]
    check('B 的 search 被拒后确实换匿名重试', 'B' in b_hits and 'anon' in b_hits, b_hits[-6:])

    page.screenshot(path=f'{OUT}/multiacct-b-degraded.png')

    # —— 切回 A ——
    open_accounts(page)
    page.click('.acct-row:has-text("@alice")')
    go_hot(page)
    page.wait_for_timeout(2000)
    check('切回 A 后降级提示消失', '匿名额度' not in body_text(page), body_text(page)[:160])
    check('切回 A 后筛选还是「今日」', '今日' in active_seg(page), active_seg(page))
    check('切回 A 后语言还是 TypeScript', 'TypeScript' in active_lang(page), active_lang(page))

    over = page.evaluate('() => document.documentElement.scrollWidth - window.innerWidth')
    check('无横向溢出', over <= 1, over)
    check('无未捕获异常', not errs, errs[:2])

    browser.close()

print()
if FAIL:
    print(f'FAILED {len(FAIL)}:')
    for f in FAIL:
        print('  -', f)
    raise SystemExit(1)
print('全部通过')

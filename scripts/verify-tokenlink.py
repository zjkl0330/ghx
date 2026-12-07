#!/usr/bin/env python3
"""验证：令牌页能一键跳去 GitHub 创建令牌（v1.8.2）。

用户原话：「比如说令牌页一键跳转到 github 令牌创建页」。

GitHub 不提供「创建 PAT」的接口，只能在网页上建。以前 App 只写了一句
「在 github.com/settings/tokens 生成后粘过来」—— 一段死文字，得自己
切浏览器、敲域名、一项项勾权限。这一层要证：

  1. 令牌库空态与「导入令牌」面板都有直达入口，是按钮不是文字；
  2. 点「去 GitHub 生成令牌」打开的是 tokens/new，不是列表页；
  3. scopes 预填完整、逗号不被转义成 %2C，描述带 ghx；
  4. 点「细粒度令牌」打开 personal-access-tokens/new（这个不能预填，只送人过去）；
  5. 点击后导入面板不消失（用户还要回来粘贴）；
  6. 手表 227 宽下入口不溢出、能点；
  7. 全程无脚本异常。

用法：
    pnpm build && npx vite preview --port 4173
    xvfb-run -a python3 scripts/verify-tokenlink.py
"""
import importlib.util
import json
import os
import re

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4173/'
OUT = '/workspace/ghx/docs/screenshots'
OWNER = 'zjkl0330'
CLASSIC = (
    'https://github.com/settings/tokens/new?'
    'scopes=repo,read:user,workflow,notifications,gist&description=ghx'
)
FINE = 'https://github.com/settings/personal-access-tokens/new'

_here = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('va', os.path.join(_here, 'verify-apkstore.py'))
va = importlib.util.module_from_spec(spec)
spec.loader.exec_module(va)

FAIL = []


def check(label, cond, info=''):
    if cond:
        print(f'  ✓ {label}')
    else:
        print(f'  ✗ {label}  → {info}')
        FAIL.append(label)


REPO = {
    'id': 1,
    'name': 'ghx',
    'full_name': f'{OWNER}/ghx',
    'owner': {'login': OWNER, 'avatar_url': ''},
    'private': False,
    'visibility': 'public',
    'archived': False,
    'disabled': False,
    'description': 'GitHub 本地控制台',
    'language': 'TypeScript',
    'stargazers_count': 46,
    'forks_count': 3,
    'open_issues_count': 0,
    'pushed_at': '2026-12-06T10:00:00Z',
    'updated_at': '2026-12-06T10:00:00Z',
    'created_at': '2026-01-01T08:00:00Z',
    'default_branch': 'main',
    'permissions': {'admin': True, 'maintain': True, 'push': True, 'pull': True},
}

USER = {
    'login': OWNER, 'id': 1, 'name': '指尖可乐', 'type': 'User',
    'avatar_url': '', 'html_url': f'https://github.com/{OWNER}',
    'public_repos': 3, 'public_gists': 0, 'followers': 128, 'following': 12,
    'bio': None, 'company': None, 'location': None, 'blog': None,
    'created_at': '2025-03-01T08:00:00Z',
}


def handle(route):
    path = re.sub(r'^https://api\.github\.com', '', route.request.url).split('?')[0]
    if path == '/user':
        body = USER
    elif path == '/user/repos':
        body = [REPO]
    elif path == '/notifications':
        body = []
    elif path == '/rate_limit':
        body = {'resources': {'core': {'limit': 5000, 'remaining': 4900, 'reset': 1793800000}}}
    elif path.startswith('/users/'):
        segs = path.strip('/').split('/')
        body = USER if len(segs) == 2 else []
    elif path.startswith('/repos/') and '/contents' in path:
        body = []
    elif path.endswith('/branches') or path.endswith('/commits'):
        body = []
    else:
        body = {}
    route.fulfill(
        status=200,
        content_type='application/json',
        headers={
            'access-control-allow-origin': '*',
            'access-control-expose-headers': (
                'x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, x-oauth-scopes, link'
            ),
            'x-ratelimit-limit': '5000',
            'x-ratelimit-remaining': '4900',
            'x-ratelimit-reset': '1793800000',
            'x-oauth-scopes': 'repo, read:user, workflow, notifications',
        },
        body=json.dumps(body),
    )


def stub_open(pg):
    # 应用别处也会顺手调 window.open()（无参），只记真正带地址的
    pg.evaluate(
        "window.__opened = []; window.open = (u) => {"
        " if (u) window.__opened.push(String(u)); return null }"
    )


def opened(pg):
    pg.wait_for_timeout(400)
    return pg.evaluate('window.__opened')


def toast_text(pg):
    n = pg.locator('.toast').count()
    return '' if n == 0 else ' '.join(pg.locator('.toast').all_inner_texts()).strip()


def main():
    os.makedirs(OUT, exist_ok=True)
    with sync_playwright() as p:
        b = p.chromium.launch(
            headless=False,
            args=['--no-sandbox', '--force-color-profile=srgb', '--hide-scrollbars'],
        )
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
        ctx.grant_permissions(['clipboard-read', 'clipboard-write'], origin=BASE)
        pg = ctx.new_page()
        errors = []
        pg.on('pageerror', lambda e: errors.append(f'[pageerror] {e}'))
        pg.on('console', lambda m: errors.append(f'[console] {m.text}') if m.type == 'error' else None)
        pg.route('**/api.github.com/**', handle)
        pg.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())
        pg.route(
            re.compile(r'^https://(raw\.)?github\.com/'),
            lambda r: r.fulfill(
                status=200, content_type='text/plain',
                headers={'access-control-allow-origin': '*'}, body='',
            ),
        )
        pg.goto(BASE)
        pg.wait_for_timeout(600)
        va.login(pg)
        pg.wait_for_selector('.rows .row', timeout=20000)

        # 进设置 → 令牌保险库
        if pg.locator('button:has-text("设置")').count() == 0:
            pg.click('.avatar-btn')
            pg.wait_for_timeout(800)
        pg.click('button:has-text("设置")')
        pg.wait_for_timeout(800)
        pg.click('.linkrow:has-text("令牌保险库")')
        pg.wait_for_timeout(800)
        check('进入令牌保险库', pg.locator('.tk, .empty').count() >= 1)

        # 打开导入面板
        pg.click('button[aria-label="添加令牌"]')
        pg.wait_for_selector('.sheet', timeout=8000)
        pg.wait_for_timeout(400)
        check('导入面板里有「去 GitHub 生成令牌」', pg.locator('.sheet .linkrow:has-text("去 GitHub 生成令牌")').count() == 1)
        check('入口是 role=button 的按钮', pg.locator('.sheet button.linkrow:has-text("去 GitHub 生成令牌")').count() == 1)

        stub_open(pg)
        pg.locator('.sheet .linkrow:has-text("去 GitHub 生成令牌")').click()
        got = opened(pg)
        check('打开的是 tokens/new 而不是列表页', got and got[-1] == CLASSIC, got)
        check('scopes 逗号未被转义', got and '%2C' not in got[-1], got)
        check('描述预填 ghx', got and 'description=ghx' in got[-1], got)
        check('面板没有关掉（还要回来粘贴）', pg.locator('.sheet').count() == 1)

        stub_open(pg)
        pg.locator('.sheet .linkbtn:has-text("细粒度令牌")').click()
        got2 = opened(pg)
        check('细粒度入口走 personal-access-tokens/new', got2 and got2[-1] == FINE, got2)

        pg.screenshot(path=f'{OUT}/tokenlink-110-sheet.png')

        # ── 手表 227 宽 ──
        pg.evaluate("document.documentElement.dataset.form = 'watch-square'")
        pg.set_viewport_size({'width': 227, 'height': 320})
        pg.wait_for_timeout(700)
        w = pg.evaluate(
            """(() => ({
              sw: document.documentElement.scrollWidth,
              cw: document.documentElement.clientWidth,
              row: document.querySelectorAll('.sheet .linkrow').length,
            }))()"""
        )
        check('手表 227 宽不横向溢出', w['sw'] <= w['cw'] + 1, f'{w["sw"]} > {w["cw"]}')
        check('手表上入口仍在', w['row'] >= 1, w)

        # 手表上没有能用的系统浏览器；落到内置 WebView 会卡在 GitHub 登录页，
        # 所以这一档应该改成「复制链接」，而不是硬开
        stub_open(pg)
        pg.evaluate('navigator.clipboard.writeText("__clean__")')
        pg.locator('.sheet .linkrow:has-text("去 GitHub 生成令牌")').click()
        pg.wait_for_timeout(500)
        copied = pg.evaluate('navigator.clipboard.readText()')
        tw = toast_text(pg)
        check('手表上改为复制创建地址', copied == CLASSIC, copied)
        check('手表上没有去开 WebView', pg.evaluate('window.__opened.length') == 0)
        check('手表提示去手机打开', '手机' in tw, tw)
        pg.screenshot(path=f'{OUT}/tokenlink-111-watch.png')

        check('全程没有脚本异常', not errors, errors[:4])

        print()
        if FAIL:
            print(f'✗ {len(FAIL)} 项未通过：' + '；'.join(FAIL))
            raise SystemExit(1)
        print('✓ 全部通过')


if __name__ == '__main__':
    main()

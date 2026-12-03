#!/usr/bin/env python3
"""备份「复制到剪贴板」的验收。

三条要证明的事：
1. 勾着「连同令牌密钥」但没填密码时，点复制只报错，剪贴板不动；
2. 填了密码后点复制，剪贴板里是一份能 parse 的备份 JSON，且**没有令牌明文**；
3. 取消勾选密钥再复制，剪贴板里换成不含密钥的那份（回执跟着变）。

用 mock 的 GitHub API 跑，不消耗真令牌；剪贴板权限由浏览器上下文显式授予。
用法：xvfb-run -a python3 scripts/verify-copybackup.py
"""
import json
import re
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4173/'
PASS = 'verify-pass-2026'
RESULTS = []


def check(name, cond, detail=''):
    ok = bool(cond)
    RESULTS.append(ok)
    print(('  ✓ ' if ok else '  ✗ ') + name + ('' if ok else f'  → {detail}'))


USER = {'login': 'me', 'id': 1, 'name': '我', 'type': 'User', 'avatar_url': '',
        'html_url': 'https://github.com/me', 'public_repos': 1, 'followers': 0,
        'following': 0, 'created_at': '2020-01-01T00:00:00Z'}
REPO = {'id': 1, 'name': 'ghx', 'full_name': 'me/ghx', 'owner': {'login': 'me'},
        'private': False, 'visibility': 'public', 'archived': False, 'disabled': False,
        'description': '测试仓库', 'language': 'TypeScript', 'stargazers_count': 3,
        'forks_count': 1, 'pushed_at': '2026-11-28T10:00:00Z', 'default_branch': 'main',
        'topics': [], 'license': None, 'homepage': '', 'subscribers_count': 1,
        'created_at': '2024-03-09T08:00:00Z', 'updated_at': '2026-11-28T10:00:00Z',
        'permissions': {'admin': True, 'push': True, 'pull': True}}


def handle(route):
    path = re.sub(r'^https://api\.github\.com', '', urlparse(route.request.url).path)

    def ok(body, status=200):
        route.fulfill(status=status, content_type='application/json',
                      headers={'access-control-allow-origin': '*',
                               'access-control-expose-headers': 'x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, x-oauth-scopes, link',
                               'x-ratelimit-limit': '5000', 'x-ratelimit-remaining': '4900',
                               'x-ratelimit-reset': '1793800000', 'x-oauth-scopes': 'repo'},
                      body=json.dumps(body))

    if path == '/user': return ok(USER)
    if path == '/user/repos': return ok([REPO])
    if path == '/user/starred': return ok([])
    if path == '/notifications': return ok([])
    if path == '/rate_limit':
        return ok({'resources': {'core': {'limit': 5000, 'remaining': 4900, 'reset': 1793800000}}})
    if path == '/repos/me/ghx': return ok(REPO)
    return ok({})


def login(pg):
    pg.goto(BASE)
    pg.wait_for_timeout(700)
    pg.click('.who-btn')
    pg.wait_for_timeout(300)
    pg.click('text=添加账号')
    pg.wait_for_timeout(400)
    pg.fill('input[placeholder="例如 主力令牌"]', '验收令牌')
    pg.fill('input[placeholder="ghp_… 或 github_pat_…"]', 'ghp_' + 'x' * 36)
    pg.click('text=加密保存')
    pg.wait_for_selector('text=/已添加|令牌已加密保存/', timeout=20000)
    pg.wait_for_timeout(2600)


def open_backup(pg):
    pg.click('.avatar-btn')
    pg.wait_for_timeout(400)
    pg.locator('button.linkrow', has_text='设置').first.click()
    pg.wait_for_timeout(500)
    pg.click('text=导出 / 恢复')
    pg.wait_for_selector('text=复制备份内容', timeout=10000)
    pg.wait_for_timeout(300)


def clipboard(pg):
    return pg.evaluate("() => navigator.clipboard.readText()")


def main():
    with sync_playwright() as pw:
        browser = pw.chromium.launch(args=['--no-sandbox', '--hide-scrollbars'])
        ctx = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                                  color_scheme='dark')
        ctx.grant_permissions(['clipboard-read', 'clipboard-write'], origin=BASE)
        pg = ctx.new_page()
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.route('**/api.github.com/**', handle)
        pg.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())

        login(pg)
        open_backup(pg)
        check('导出面板有「复制备份内容」按钮', pg.locator('text=复制备份内容').count() == 1)

        # ① 勾着密钥、密码空着：只报错，剪贴板保持空
        pg.evaluate("() => navigator.clipboard.writeText('sentinel')")
        pg.click('text=复制备份内容')
        pg.wait_for_timeout(500)
        err = pg.locator('.err').first.inner_text() if pg.locator('.err').count() else ''
        check('没填密码点复制会拦下', '密码' in err, err)
        check('拦下时剪贴板没被动过', clipboard(pg) == 'sentinel', clipboard(pg))

        # ② 填 8 位以上密码再复制：剪贴板是一份合法 JSON，且没有令牌明文
        pg.fill('#bkpass', PASS)
        pg.click('text=复制备份内容')
        pg.wait_for_selector('text=/已复制/', timeout=15000)
        pg.wait_for_timeout(400)
        raw = clipboard(pg)
        try:
            data = json.loads(raw)
        except Exception as e:  # noqa: BLE001
            check('剪贴板内容是合法 JSON', False, f'{e}: {raw[:80]}')
            data = {}
        check('剪贴板内容是合法 JSON', isinstance(data, dict) and 'counts' in data, raw[:120])
        check('带密钥的备份里没有令牌明文', 'ghp_' + 'x' * 36 not in raw)
        check('备份里账号数为 1', data.get('counts', {}).get('accounts') == 1, data.get('counts'))
        check('回执写明了体积', '已复制' in pg.locator('.bk-done').last.inner_text())

        # ③ 取消勾选密钥：剪贴板换成不含密钥的那份
        pg.click('text=连同令牌密钥一起导出')
        pg.wait_for_timeout(200)
        pg.click('text=复制备份内容')
        pg.wait_for_timeout(1200)
        raw2 = clipboard(pg)
        check('取消密钥后仍能复制', raw2 != raw and len(raw2) > 50)
        data2 = json.loads(raw2) if raw2 else {}
        check('这份里 secrets 计数为 0', data2.get('counts', {}).get('secrets') == 0, data2.get('counts'))

        # ④ 云盘页把「Google 云端硬盘怎么存」写在明面上，别让人以为功能缺失
        pg.click('.seg button:has-text("云盘")')
        pg.wait_for_timeout(400)
        page_text = pg.locator('body').inner_text()
        check('云盘页说明了 Google 云端硬盘的存法', 'Google 云端硬盘' in page_text, page_text[:200])
        pg.screenshot(path='docs/screenshots/backup-dav-note.png')

        check('无未捕获异常', not errors, errors)

        pg.screenshot(path='docs/screenshots/backup-copy.png')
        browser.close()

    print(f'\n{sum(RESULTS)}/{len(RESULTS)} 通过')
    return 0 if all(RESULTS) else 1


if __name__ == '__main__':
    raise SystemExit(main())

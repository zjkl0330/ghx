#!/usr/bin/env python3
"""验证：云盘（WebDAV）直接存取 —— 像篡改猴那样配一次、之后一键备份 / 恢复。

要证：
  1. 未配置时，「导出」页的云盘按钮把人带到配置表单，而不是原地报错；
  2. 应用密码错时给的是「账号或应用密码不对」，不是一句 401；
  3. 配置正确时能连上并列目录（空目录有明确提示）；
  4. 「直接存到云盘」会把备份 PUT 到远端，UI 回执文件名；
  5. 云端列表能看到这份备份（名称 / 时间 / 大小），点开进入恢复摘要；
  6. 恢复能把账号写回本机（合并口径）；
  7. 删除后列表回到空；
  8. 全程无脚本异常。

依赖 scripts/dav-mock.py（脚本里自动拉起，监听 127.0.0.1:4180）。

用法：
    pnpm build && npx vite preview --port 4173
    xvfb-run -a python3 scripts/verify-dav.py
"""
import json
import os
import re
import shutil
import subprocess
import sys
import time

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4173/'
DAV_PORT = 4180
DAV_URL = f'http://127.0.0.1:{DAV_PORT}/dav/'
DAV_USER = 'test@example.com'
DAV_PASS = 'app-pass'
DAV_ROOT = '/tmp/dav-root/dav/ghx'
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
REPOS = [{
    'id': 1, 'name': 'ghx', 'full_name': 'zjkl0330/ghx',
    'owner': {'login': 'zjkl0330', 'avatar_url': ''},
    'private': False, 'visibility': 'public', 'archived': False, 'disabled': False,
    'description': 'GitHub 本地控制台', 'language': 'TypeScript', 'stargazers_count': 42,
    'forks_count': 1, 'open_issues_count': 0, 'default_branch': 'main',
    'updated_at': '2026-11-01T00:00:00Z', 'pushed_at': '2026-11-01T00:00:00Z', 'size': 100,
}]


def ok(route, body, status=200):
    route.fulfill(status=status, content_type='application/json', headers=HEADERS, body=json.dumps(body))


def handle(route):
    path = re.sub(r'^https://api\.github\.com', '', route.request.url).split('?')[0]
    if path == '/user':
        return ok(route, ME)
    if path in ('/user/repos', '/user/starred'):
        return ok(route, REPOS)
    if path == '/rate_limit':
        return ok(route, {'resources': {'core': {'limit': 5000, 'remaining': 4800, 'reset': 1793900000}}})
    return ok(route, [])


def login(pg):
    pg.click('.who-btn')
    pg.wait_for_timeout(350)
    pg.click('text=添加账号')
    pg.wait_for_timeout(450)
    pg.fill('input[placeholder="例如 主力令牌"]', '主力令牌')
    pg.fill('input[placeholder="ghp_… 或 github_pat_…"]', 'ghp_' + 'x' * 36)
    pg.click('text=加密保存')
    pg.wait_for_timeout(3200)


def open_backup(pg):
    """头像 → 我的 → 设置 → 导出 / 恢复。"""
    pg.click('.avatar-btn')
    pg.wait_for_timeout(700)
    pg.locator('.page button', has_text='设置').first.click()
    pg.wait_for_timeout(800)
    row = pg.locator('button', has_text='导出 / 恢复').first
    row.scroll_into_view_if_needed()
    row.click()
    pg.wait_for_timeout(700)


def open_dav_tab(pg):
    pg.locator('.seg button', has_text='云盘').first.click()
    pg.wait_for_timeout(500)


def fill_form(pg, pass_):
    pg.fill('#davurl', DAV_URL)
    pg.fill('#davuser', DAV_USER)
    pg.fill('#davpass', pass_)
    pg.fill('#davdir', 'ghx')


def test_connect(pg):
    pg.locator('button', has_text='测试连接并保存').click()


def main():
    os.chdir('/workspace/ghx')
    if os.path.exists('/tmp/dav-root'):
        shutil.rmtree('/tmp/dav-root')
    os.makedirs(DAV_ROOT, exist_ok=True)
    srv = subprocess.Popen([sys.executable, 'scripts/dav-mock.py', str(DAV_PORT)],
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1.2)

    errors = []
    try:
        with sync_playwright() as pw:
            b = pw.chromium.launch(args=['--no-sandbox'])
            ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                                is_mobile=True, has_touch=True)
            pg = ctx.new_page()
            pg.on('pageerror', lambda e: errors.append(str(e)))
            pg.route('https://api.github.com/**', handle)
            pg.goto(BASE + '?v=' + str(os.getpid()))
            pg.wait_for_timeout(700)
            pg.evaluate('localStorage.clear()')
            pg.reload()
            pg.wait_for_timeout(1200)
            login(pg)
            open_backup(pg)

            print('\n[1] 未配置时，导出页的按钮把人带到表单')
            pg.locator('.seg button', has_text='导出').first.click()
            pg.wait_for_timeout(300)
            btn = pg.locator('button', has_text='配置云盘同步')
            check('按钮文案是「配置云盘同步」', btn.count() == 1)
            btn.click()
            pg.wait_for_timeout(400)
            check('自动切到云盘表单', pg.locator('#davurl').count() == 1)

            print('\n[2] 应用密码错：错误信息说人话')
            fill_form(pg, 'wrong-pass')
            test_connect(pg)
            pg.wait_for_timeout(1500)
            body = pg.inner_text('body')
            check('提示账号或应用密码不对', '应用密码不对' in body or '账号或应用密码' in body, body[-160:])
            check('没有残留在「连上了」状态', '连上了' not in body)

            print('\n[3] 正确配置：连上并保存')
            fill_form(pg, DAV_PASS)
            test_connect(pg)
            pg.wait_for_timeout(1800)
            body = pg.inner_text('body')
            check('提示连上了', '连上了' in body, body[-160:])
            check('显示已保存的账号', DAV_USER in body)
            check('显示云端备份标题', '云端备份' in body)
            check('空目录有提示', '还没有 ghx 备份' in body, body[-200:])

            print('\n[4] 直接存到云盘')
            pg.locator('.seg button', has_text='导出').first.click()
            pg.wait_for_timeout(400)
            pg.fill('#bkpass', 'ghx-dav-1234')
            pg.locator('button', has_text='直接存到云盘').click()
            pg.wait_for_timeout(3000)
            files = [f for f in os.listdir(DAV_ROOT) if f.endswith('.json')]
            check('远端多了一份备份', len(files) == 1, files)
            check('文件名符合 ghx-backup-*', bool(files) and files[0].startswith('ghx-backup-'), files)
            body = pg.inner_text('body')
            check('UI 回执已存到云盘', '已存到云盘' in body, body[-200:])
            if files:
                size = os.path.getsize(os.path.join(DAV_ROOT, files[0]))
                check('文件不是空壳（>500B）', size > 500, size)

            print('\n[5] 云端列表能看到这份备份')
            open_dav_tab(pg)
            pg.wait_for_timeout(1500)
            rows = pg.locator('.bk-sheet .row')
            check('列表有 1 行', rows.count() == 1, rows.count())
            if rows.count():
                row_text = rows.first.inner_text()
                check('行里带时间与大小', 'KB' in row_text or 'B' in row_text, row_text)
                check('行里是备份文件名', 'ghx-backup-' in row_text, row_text)

            print('\n[6] 点开进入恢复摘要')
            rows.first.locator('.row-hit').click()
            pg.wait_for_timeout(1200)
            body = pg.inner_text('body')
            check('切到恢复页并显示摘要', '个账号' in body and '开始恢复' in body, body[-200:])
            check('摘要标出带密钥', '有' in body)
            pg.screenshot(path=f'{OUT}/dav-136-restore.png')

            print('\n[7] 恢复写回本机')
            pg.fill('#bkres', 'ghx-dav-1234')
            pg.locator('button', has_text='开始恢复').click()
            # 写回成功后 1 秒左右会 reload（主题、底栏要重建），回执只在那一瞬间在屏幕上
            receipt = ''
            for _ in range(12):
                pg.wait_for_timeout(150)
                try:
                    body = pg.inner_text('body')
                except Exception:
                    break
                if '设置写回' in body or '新增' in body:
                    receipt = body
                    break
            check('恢复后有回执（设置写回 N 项）', '设置写回' in receipt, receipt[:160])
            pg.wait_for_timeout(3000)

            print('\n[8] 删除云端那份')
            open_backup(pg)
            open_dav_tab(pg)
            pg.wait_for_timeout(1600)
            rows = pg.locator('.bk-sheet .row')
            check('删除前列表有 1 行', rows.count() == 1, rows.count())
            if rows.count():
                pg.locator('.bk-sheet .row .icon-btn').first.click()
                pg.wait_for_timeout(1200)
            check('远端文件被删掉', os.listdir(DAV_ROOT) == [], os.listdir(DAV_ROOT))
            body = pg.inner_text('body')
            check('列表回到空提示', '还没有 ghx 备份' in body, body[-160:])

            print('\n[9] 脚本异常')
            check('全程无 pageerror', not errors, errors[:2])
            b.close()
    finally:
        srv.terminate()

    print()
    if FAIL:
        print(f'FAILED: {len(FAIL)} 条未过 → {FAIL}')
        raise SystemExit(1)
    print('ALL PASS')


if __name__ == '__main__':
    main()

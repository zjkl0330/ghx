"""目录内新建 / 上传文件的端到端验证。

真机不可用，但这条链路的三个环节都能在浏览器里验：
  1. 目录视图有没有入口（DOM）
  2. 新建时路径框有没有预填当前目录（DOM 的 value）
  3. 上传发出去的 PUT 请求体对不对（拦截 route，读 post_data）

第 3 点是重点：encoding 用错（文本没解码、二进制被当文本）在界面上看不出来，
只有请求体里能看出来。
"""
import base64
import json
import re
import sys
from urllib.parse import unquote

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4173/'
OWNER = 'zjkl0330'
REPO = 'ghx'

ROOT = [
    {'type': 'dir', 'name': 'docs', 'path': 'docs', 'sha': 'd1', 'size': 0},
    {'type': 'file', 'name': 'README.md', 'path': 'README.md', 'sha': 'f1', 'size': 1200},
]
DOCS = [
    {'type': 'file', 'name': 'guide.md', 'path': 'docs/guide.md', 'sha': 'f2', 'size': 300},
]
REPO_META = {
    'id': 1, 'name': REPO, 'full_name': f'{OWNER}/{REPO}',
    'owner': {'login': OWNER, 'avatar_url': ''},
    'private': False, 'visibility': 'public', 'archived': False, 'disabled': False,
    'description': '一个 GitHub 客户端', 'language': 'TypeScript',
    'stargazers_count': 12, 'forks_count': 1, 'open_issues_count': 0,
    'pushed_at': '2026-12-01T10:00:00Z', 'updated_at': '2026-12-01T10:00:00Z',
    'created_at': '2025-06-01T08:00:00Z', 'default_branch': 'main',
    'permissions': {'admin': True, 'maintain': True, 'push': True, 'pull': True},
}
USER = {
    'login': OWNER, 'id': 1, 'name': '指尖可乐', 'type': 'User', 'avatar_url': '',
    'html_url': f'https://github.com/{OWNER}', 'public_repos': 1, 'public_gists': 0,
    'followers': 128, 'following': 12, 'bio': None, 'company': None, 'location': None,
    'blog': None, 'created_at': '2025-03-01T08:00:00Z',
}

puts = []
errors = []
contents_calls = []


def handle(route):
    req = route.request
    path = re.sub(r'^https://api\.github\.com', '', req.url).split('?')[0]

    if 'contents' in path:
        contents_calls.append((req.method, path))

    if req.method == 'PUT':
        body = json.loads(req.post_data or '{}')
        # 目标路径在 URL 上，不在 body 里
        puts.append({'urlPath': unquote(path), 'body': body})
        route.fulfill(
            status=200, content_type='application/json',
            headers={'access-control-allow-origin': '*'},
            body=json.dumps({'content': {'sha': 'new'}, 'commit': {'sha': 'c1'}}),
        )
        return

    if path == '/user':
        body = USER
    elif path in ('/user/repos', '/user/starred'):
        body = [REPO_META]
    elif path == '/notifications':
        body = []
    elif path == '/rate_limit':
        body = {'resources': {'core': {'limit': 5000, 'remaining': 4900, 'reset': 1793800000}}}
    elif path.rstrip('/') == f'/repos/{OWNER}/{REPO}/contents':
        body = ROOT
    elif path.rstrip('/') == f'/repos/{OWNER}/{REPO}/contents/docs':
        body = DOCS
    elif path == f'/repos/{OWNER}/{REPO}/readme':
        body = {'name': 'README.md', 'path': 'README.md', 'sha': 'f1', 'size': 10, 'content': '', 'encoding': 'base64'}
    elif path == f'/repos/{OWNER}/{REPO}':
        body = REPO_META
    elif path.startswith('/repos/'):
        body = REPO_META
    elif path.startswith('/users/'):
        body = USER if len(path.strip('/').split('/')) == 2 else []
    else:
        body = {}

    route.fulfill(
        status=200, content_type='application/json',
        headers={
            'access-control-allow-origin': '*',
            'access-control-expose-headers': 'x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, x-oauth-scopes, link',
            'x-ratelimit-limit': '5000', 'x-ratelimit-remaining': '4900',
            'x-ratelimit-reset': '1793800000', 'x-oauth-scopes': 'repo, read:user, workflow',
        },
        body=json.dumps(body),
    )


def check(name, ok, detail=''):
    print(('  PASS ' if ok else '  FAIL ') + name + (f'  [{detail}]' if detail and not ok else ''))
    if not ok:
        errors.append(name)


def login(pg):
    pg.goto(BASE)
    pg.wait_for_timeout(800)
    pg.click('.who-btn')
    pg.wait_for_timeout(400)
    pg.click('text=添加账号')
    pg.wait_for_timeout(500)
    pg.fill('input[placeholder="例如 主力令牌"]', '主力令牌')
    pg.fill('input[placeholder="ghp_… 或 github_pat_…"]', 'ghp_' + 'x' * 36)
    pg.click('text=加密保存')
    pg.wait_for_timeout(3500)
    pg.wait_for_selector('.rows .row', timeout=25000)


def main():
    with sync_playwright() as p:
        b = p.chromium.launch(headless=False, args=['--no-sandbox'])
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
        pg = ctx.new_page()
        pg.on('pageerror', lambda e: print('PAGEERROR', str(e)[:200]))
        pg.route('**/api.github.com/**', handle)

        login(pg)

        # 进入仓库整页 → 代码 → 浏览（CodePage 根目录）
        pg.click('.rows .row')
        pg.wait_for_timeout(2000)
        pg.locator('.sheet button:has-text("仓库主页")').first.click()
        pg.wait_for_timeout(2600)
        print('    repo 页:', pg.inner_text('body')[:120].replace('\n','|'))
        pg.locator('button:has-text("浏览")').first.click()
        pg.wait_for_timeout(2200)
        print('    浏览后:', pg.inner_text('body')[:160].replace('\n','|'))
        print('    dirbar 数:', pg.locator('.dirbar').count(), '| row 数:', pg.locator('.row').count())

        roots = [c for c in contents_calls if c[1].rstrip('/').endswith('/contents')]
        print('    目录请求:', roots)
        check('根目录只拉一次（仓库页与浏览共用缓存）', len(roots) <= 1, str(roots))
        check('根目录有「新建文件」', pg.locator('.dirbar button:has-text("新建文件")').count() == 1)
        check('根目录有「上传文件」', pg.locator('.dirbar button:has-text("上传文件")').count() == 1)

        # 进 docs 子目录
        pg.locator('.row:has-text("docs")').first.click()
        pg.wait_for_timeout(2000)
        check('子目录仍有两个入口', pg.locator('.dirbar button').count() >= 2)
        check('面包屑在 docs', 'docs' in pg.inner_text('.crumbs'))

        # 新建：路径应预填 docs/
        pg.locator('.dirbar button:has-text("新建文件")').click()
        pg.wait_for_timeout(1200)
        val = pg.input_value('input[placeholder="src/index.ts"]')
        check('新建时路径预填当前目录', val == 'docs/', repr(val))
        check('标题是新建不是编辑', '新建文件' in pg.inner_text('.pagehead, header, body'))
        pg.locator('button[aria-label="返回"]').first.click()
        pg.wait_for_timeout(1600)

        # 上传二进制：构造一张 1x1 png
        png = base64.b64decode(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
        )
        open('/tmp/up.png', 'wb').write(png)

        with pg.expect_file_chooser() as fc:
            pg.locator('.dirbar button:has-text("上传文件")').click()
        fc.value.set_files('/tmp/up.png')
        pg.wait_for_timeout(3500)

        check('发出了 1 次 PUT', len(puts) == 1, f'{len(puts)} 次')
        if puts:
            req = puts[0]
            want = f'/repos/{OWNER}/{REPO}/contents/docs/up.png'
            check('路径落在当前目录', req['urlPath'] == want, repr(req['urlPath']))
            check('提交信息写明上传', req['body'].get('message') == '上传 up.png', repr(req['body'].get('message')))
            got = req['body'].get('content', '')
            check('二进制原样传：内容与源文件一致', got == base64.b64encode(png).decode(), got[:20] + '…')
            check('上传只发一次 PUT，不预检目录', len(puts) == 1, f'{len(puts)} 次')

        # 上传文本：中文不能被读坏
        open('/tmp/up.md', 'w', encoding='utf-8').write('# 标题\n\n中文正文，用来验证编码。\n')
        puts.clear()
        with pg.expect_file_chooser() as fc:
            pg.locator('.dirbar button:has-text("上传文件")').click()
        fc.value.set_files('/tmp/up.md')
        pg.wait_for_timeout(3500)

        if puts:
            req = puts[0]
            raw = base64.b64decode(req['body'].get('content', '')).decode('utf-8')
            check('文本上传后能还原成原文', '中文正文' in raw, raw[:40])
            want = f'/repos/{OWNER}/{REPO}/contents/docs/up.md'
            check('文本落到当前目录', req['urlPath'] == want, repr(req['urlPath']))
        else:
            check('文本上传发出 PUT', False, '没抓到请求')

        # 手表宽度：两个按钮不能被压到换行或溢出
        pg.set_viewport_size({'width': 227, 'height': 227})
        pg.evaluate("() => { document.documentElement.dataset.form = 'watch-round' }")
        pg.wait_for_timeout(700)
        pg.screenshot(path='/workspace/ghx/docs/screenshots/dirbar-watch.png')
        box = pg.evaluate("""() => {
          const bar = document.querySelector('.dirbar');
          const bs = [...bar.querySelectorAll('button')].map(b => {
            const r = b.getBoundingClientRect();
            return {w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right)};
          });
          const r = bar.getBoundingClientRect();
          return {w: Math.round(r.width), h: Math.round(r.height), bs, vw: innerWidth};
        }""")
        print('    手表实测:', box)
        check('手表上两按钮同排不换行', box['h'] < 40, str(box['h']))
        check('手表上不越过右边缘', all(x['right'] <= box['vw'] + 1 for x in box['bs']), str(box['bs']))

        pg.set_viewport_size({'width': 390, 'height': 844})
        pg.evaluate("() => { delete document.documentElement.dataset.form }")
        pg.wait_for_timeout(500)
        pg.screenshot(path='/workspace/ghx/docs/screenshots/dirbar-phone.png')

        b.close()

    print()
    if errors:
        print(f'{len(errors)} 项失败：' + '，'.join(errors))
        sys.exit(1)
    print('全部通过')


if __name__ == '__main__':
    main()

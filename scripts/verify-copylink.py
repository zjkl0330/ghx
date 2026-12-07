#!/usr/bin/env python3
"""验证：文件列表里一行一个「一键复制网址」（v1.8.1）。

用户原话：「希望可以一键复制对应网址，方便我」。

以前想复制某个文件的 GitHub 地址，得先点进文件、再开右上「⋯」、再点复制；
如果在目录里，还要先记住文件名别点错。这一层要证：

  1. 目录里每一行都有复制按钮，点一下剪贴板就是该文件的 blob 地址；
  2. 点复制不会顺手把文件打开（还在目录里）；
  3. 中文文件名的地址按 UTF-8 百分号编码，粘贴出去能打开；
  4. 目录行复制的是 tree 地址，不是 blob；
  5. 操作条的「复制链接」给的是当前这一屏（子目录）的地址；
  6. 复制成功提示里带文件名，失败不假装成功；
  7. 手表 227 宽下行内按钮收起（168px 放不下三个图标），操作条仍可用；
  8. 全程无脚本异常。

用法：
    pnpm build && npx vite preview --port 4173
    xvfb-run -a python3 scripts/verify-copylink.py
"""
import importlib.util
import json
import os
import re

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4173/'
OUT = '/workspace/ghx/docs/screenshots'
OWNER = 'zjkl0330'
REPO = 'blog'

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


def item(name, path, kind='file', size=1741, html=None):
    return {
        'type': kind,
        'name': name,
        'path': path,
        'sha': 'sha-' + name,
        'size': size,
        'download_url': None if kind == 'dir' else f'https://raw.githubusercontent.com/{OWNER}/{REPO}/main/{path}',
        'html_url': html,
    }


FILES = [
    item('hello.md', 'blog-markdown/openlist/hello.md', html=f'https://github.com/{OWNER}/{REPO}/blob/main/blog-markdown/openlist/hello.md'),
    # 中文名故意不给 html_url：逼 App 自己编码，验证百分号转义
    item('自定义内容.txt', 'blog-markdown/openlist/自定义内容.txt', size=6656),
    item('自定义头部.txt', 'blog-markdown/openlist/自定义头部.txt', size=25600),
]
OPENLIST = [item('openlist', 'blog-markdown/openlist', 'dir', size=0)]
TREE_OPENLIST = f'https://github.com/{OWNER}/{REPO}/tree/HEAD/blog-markdown/openlist'

REPO_OBJ = {
    'id': 1,
    'name': REPO,
    'full_name': f'{OWNER}/{REPO}',
    'owner': {'login': OWNER, 'avatar_url': ''},
    'private': False,
    'visibility': 'public',
    'archived': False,
    'disabled': False,
    'description': '静态博客',
    'language': 'Markdown',
    'stargazers_count': 12,
    'forks_count': 1,
    'open_issues_count': 0,
    'pushed_at': '2026-12-05T10:00:00Z',
    'updated_at': '2026-12-05T10:00:00Z',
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
        body = [REPO_OBJ]
    elif path == '/notifications':
        body = []
    elif path == '/rate_limit':
        body = {'resources': {'core': {'limit': 5000, 'remaining': 4900, 'reset': 1793800000}}}
    elif path.startswith('/users/'):
        segs = path.strip('/').split('/')
        body = USER if len(segs) == 2 else []
    elif path == f'/repos/{OWNER}/{REPO}':
        body = REPO_OBJ
    elif path == f'/repos/{OWNER}/{REPO}/contents':
        body = [item('blog-markdown', 'blog-markdown', 'dir', size=0)]
    elif path == f'/repos/{OWNER}/{REPO}/contents/blog-markdown':
        body = OPENLIST
    elif path == f'/repos/{OWNER}/{REPO}/contents/blog-markdown/openlist':
        body = FILES
    elif '/contents/' in path:
        body = []
    elif path.endswith('/branches') or path.endswith('/commits') or path.endswith('/releases'):
        body = []
    elif path.endswith('/readme'):
        body = {}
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


def toast_text(pg):
    n = pg.locator('.toast').count()
    return '' if n == 0 else ' '.join(pg.locator('.toast').all_inner_texts()).strip()


def open_openlist(pg):
    pg.locator('.rows .row', has_text=REPO).first.click()
    pg.wait_for_selector('.sheet .actrow', timeout=8000)
    pg.wait_for_timeout(300)
    pg.locator('.actrow', has_text='仓库主页').first.click()
    pg.wait_for_selector('.repohead', timeout=10000)
    pg.wait_for_timeout(600)
    pg.locator('.btn', has_text='浏览').click()
    pg.wait_for_selector('.dirbar', timeout=10000)
    pg.wait_for_timeout(500)
    pg.locator('.rows .row', has_text='blog-markdown').first.click()
    pg.wait_for_timeout(900)
    pg.locator('.rows .row', has_text='openlist').first.click()
    pg.wait_for_selector('.rows .row', timeout=10000)
    pg.wait_for_timeout(600)


SNAP = """(() => ({
  dirbar: document.querySelectorAll('.dirbar').length,
  rows: [...document.querySelectorAll('.rows .row')].map((r) => ({
    name: (r.querySelector('.row-name') || {}).textContent || '',
    copy: !!r.querySelector('.row-copy'),
    copyDisplay: r.querySelector('.row-copy')
      ? getComputedStyle(r.querySelector('.row-copy')).display : null,
  })),
  copyCount: document.querySelectorAll('.row-copy').length,
  width: document.documentElement.scrollWidth,
  client: document.documentElement.clientWidth,
}))()"""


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
        # 应用会顺手预取 README 之类；真实 github.com 在无网沙箱里回 CORS 空头，
        # 会污染「全程无异常」的断言 —— 统一给空文本，别让它打到网络
        pg.route(
            re.compile(r'^https://(raw\.)?github\.com/'),
            lambda r: r.fulfill(
                status=200,
                content_type='text/plain',
                headers={'access-control-allow-origin': '*'},
                body='',
            ),
        )
        pg.goto(BASE)
        pg.wait_for_timeout(600)
        va.login(pg)

        open_openlist(pg)
        s0 = pg.evaluate(SNAP)
        check('进到 openlist 目录，3 个文件', len(s0['rows']) == 3, s0['rows'])
        check('每一行都有复制按钮', s0['copyCount'] == 3, s0['copyCount'])
        check('手机上复制按钮可见', all(r['copyDisplay'] != 'none' for r in s0['rows']), s0['rows'])
        check('页面不横向溢出', s0['width'] <= s0['client'] + 1, f'{s0["width"]} > {s0["client"]}')

        # ── 1. 一键复制文件链接（有 html_url 的走 html_url） ──
        pg.evaluate('navigator.clipboard.writeText("__clean__")')
        pg.locator('.rows .row', has_text='hello.md').locator('.row-copy').click()
        pg.wait_for_timeout(500)
        got = pg.evaluate('navigator.clipboard.readText()')
        t = toast_text(pg)
        check(
            'hello.md 一键复制到 blob 地址',
            got == f'https://github.com/{OWNER}/{REPO}/blob/main/blog-markdown/openlist/hello.md',
            got,
        )
        check('提示里带文件名', '已复制 hello.md 的链接' in t, t)
        s1 = pg.evaluate(SNAP)
        check('复制没有把文件打开（仍在目录）', s1['dirbar'] == 1 and len(s1['rows']) == 3, s1)
        pg.screenshot(path=f'{OUT}/copylink-100-dir.png')

        # ── 2. 中文文件名自己编码 ──
        pg.locator('.rows .row', has_text='自定义内容.txt').locator('.row-copy').click()
        pg.wait_for_timeout(500)
        got2 = pg.evaluate('navigator.clipboard.readText()')
        # 没有 html_url 时按 HEAD 拼：HEAD 由 GitHub 解析到默认分支，不猜 main
        want2 = (
            f'https://github.com/{OWNER}/{REPO}/blob/HEAD/blog-markdown/openlist/'
            '%E8%87%AA%E5%AE%9A%E4%B9%89%E5%86%85%E5%AE%B9.txt'
        )
        check('中文名按 UTF-8 百分号编码', got2 == want2, got2)
        t2 = toast_text(pg)
        check('提示带中文文件名', '自定义内容.txt 的链接' in t2, t2)

        # ── 3. 操作条复制当前目录 ──
        pg.evaluate('navigator.clipboard.writeText("__clean__")')
        pg.locator('.dirbar .dir-copy').click()
        pg.wait_for_timeout(500)
        got3 = pg.evaluate('navigator.clipboard.readText()')
        t3 = toast_text(pg)
        check('操作条复制的是当前子目录 tree 地址', got3 == TREE_OPENLIST, got3)
        check('操作条提示是「已复制 本页链接」', '已复制 本页链接' in t3, t3)

        # ── 4. 目录行复制 tree 而不是 blob ──
        # 回上一级：blog-markdown 里只有 openlist 一个目录
        pg.locator('.topbar .icon-btn[aria-label="返回"]').first.click()
        pg.wait_for_timeout(900)
        row = pg.locator('.rows .row', has_text='openlist').first
        if row.locator('.row-copy').count():
            row.locator('.row-copy').click()
            pg.wait_for_timeout(500)
            got4 = pg.evaluate('navigator.clipboard.readText()')
            check('目录行复制 tree 地址', got4 == TREE_OPENLIST, got4)
        else:
            check('目录行有复制按钮', False, 'not found')

        # ── 5. 手表：行内收起，操作条还在 ──
        # 先回到 openlist 这一层（3 个文件）
        pg.locator('.rows .row', has_text='openlist').first.click()
        pg.wait_for_timeout(900)
        # 浏览器里不会自动换表壳（applyWatchForm 只在启动时跑一次），
        # 手动打上原生本该注入的 data-form，验的是同一条 CSS
        pg.set_viewport_size({'width': 227, 'height': 320})
        pg.evaluate("document.documentElement.dataset.form = 'watch-square'")
        pg.wait_for_timeout(600)
        sw = pg.evaluate(SNAP)
        check('手表上仍是 3 个文件', len(sw['rows']) == 3, sw['rows'])
        check('手表上行内复制按钮全部收起', all(r['copyDisplay'] == 'none' for r in sw['rows']), sw['rows'])
        check('手表上操作条复制仍可点', pg.locator('.dirbar .dir-copy').count() == 1)
        check('手表 227 宽不溢出', sw['width'] <= sw['client'] + 1, f'{sw["width"]} > {sw["client"]}')
        pg.screenshot(path=f'{OUT}/copylink-101-watch.png')
        pg.evaluate("document.documentElement.dataset.form = 'phone'")
        pg.set_viewport_size({'width': 390, 'height': 844})

        check('全程没有脚本异常', not errors, errors[:5])

        print()
        if FAIL:
            print(f'✗ {len(FAIL)} 项未通过：' + '；'.join(FAIL))
            raise SystemExit(1)
        print('✓ 全部通过')


if __name__ == '__main__':
    main()

#!/usr/bin/env python3
"""
仓库提交历史：入口、整库 vs 文件级、分页、点进详情。

为什么要有这一条：

  路由、页面、分页、diff 全都写好了，`CommitsPage` 本来就支持空 `path`
  （标题从「文件历史」变成「提交历史」），`routeTitle` 也分得清 ——
  **唯独入口漏了**：CodePage 里那颗 clock 按钮被 `p.path !== ''` 包着，
  注释还写着「目录根上不给入口」。于是「整个仓库的提交历史」在界面上
  没有任何入口，只有 README 里恰好写了 `/commits` 链接才进得去。

  这正是 FEATURES.md 开头警告的那类丢失：名字在、类型对、集合差看不出来，
  只有点一下才知道点不到。所以这里真浏览器点一遍，而不是 grep 代码。

要证：
  1. 仓库代码页根目录有「提交历史」按钮（v1.9.8 补的入口）；
  2. 点进去是**整库**历史：请求不带 `path=` 参数，标题是「提交历史」；
  3. 列表显示提交信息首行与 7 位短 sha；
  4. 「加载更早」能翻页，翻完给「已到最早一条，共 N 条」，且 sha 不重复；
  5. 点一条进详情：说明、改动文件数、逐文件 diff 都在；
  6. 返回回到列表，列表不用重新拉一遍（还在）；
  7. 进子目录后按钮变成「这个路径的提交历史」，进去标题是「文件历史」，
     请求带 `path=src` —— 两个入口不能串味；
  8. 全程无脚本异常。
"""
import hashlib
import json
import re
import sys
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4173/'
OWNER, REPO = 'me', 'ghx'
RESULTS = []


def check(name, cond, detail=''):
    ok = bool(cond)
    RESULTS.append(ok)
    print(('  ✓ ' if ok else '  ✗ ') + name + ('' if ok else f'  → {detail}'))


USER = {
    'login': OWNER, 'id': 1, 'name': '我', 'type': 'User', 'avatar_url': '',
    'html_url': f'https://github.com/{OWNER}', 'public_repos': 1, 'followers': 1,
    'following': 0, 'created_at': '2020-01-01T00:00:00Z',
}


def repo_obj():
    return {
        'id': 7, 'name': REPO, 'full_name': f'{OWNER}/{REPO}',
        'owner': {'login': OWNER, 'avatar_url': ''}, 'private': False,
        'visibility': 'public', 'archived': False, 'disabled': False,
        'description': '测试', 'language': 'TypeScript', 'stargazers_count': 3,
        'forks_count': 0, 'pushed_at': '2026-11-28T10:00:00Z',
        'created_at': '2024-03-09T08:00:00Z', 'updated_at': '2026-11-28T10:00:00Z',
        'default_branch': 'main', 'topics': [], 'license': None, 'homepage': '',
        'subscribers_count': 1,
        'permissions': {'admin': True, 'push': True, 'pull': True},
    }


ROOT_CONTENTS = [
    {'type': 'dir', 'name': 'src', 'path': 'src', 'sha': 'd1', 'size': 0},
    {'type': 'file', 'name': 'README.md', 'path': 'README.md', 'sha': 'f1', 'size': 120},
    {'type': 'file', 'name': 'package.json', 'path': 'package.json', 'sha': 'f2', 'size': 80},
]

SRC_CONTENTS = [
    {'type': 'file', 'name': 'main.tsx', 'path': 'src/main.tsx', 'sha': 'f3', 'size': 60},
]


def sha_of(i):
    """可预测但不雷同的 40 位 sha。
    早先用 `f'{i:040x}'`：7 位短 sha 全是 `0000000`，去重断言直接失效 ——
    mock 数据太「整」会把断言也变假。"""
    return hashlib.md5(f'commit-{i}'.encode()).hexdigest()


def commit_obj(i, msg, path_prefix=None):
    """第 i 条提交。"""
    return {
        'sha': sha_of(i),
        'commit': {
            'message': msg if path_prefix is None else f'{msg}\n\n动过 {path_prefix}',
            'author': {'name': '我', 'date': '2026-11-30T10:00:00Z'},
        },
        'author': {'login': OWNER},
        'parents': [{'sha': sha_of(i - 1)}] if i > 1 else [],
    }


# 第 1 页 5 条（带 next）、第 2 页 2 条（到底）。加起来 7 条。
PAGE1 = [commit_obj(7, 'feat: 第七次提交'), commit_obj(6, 'fix: 第六次'), commit_obj(5, 'docs: 第五次'),
         commit_obj(4, 'refactor: 第四次'), commit_obj(3, 'test: 第三次')]
PAGE2 = [commit_obj(2, 'chore: 第二次'), commit_obj(1, 'init: 第一次')]

DETAIL = {
    **commit_obj(7, 'feat: 第七次提交'),
    'stats': {'additions': 12, 'deletions': 3, 'total': 15},
    'files': [
        {'filename': 'src/a.ts', 'status': 'modified', 'additions': 9, 'deletions': 2,
         'patch': '@@ -1,3 +1,4 @@\n-const a = 1\n+const a = 2\n+const b = 3'},
        {'filename': 'src/b.ts', 'status': 'added', 'additions': 3, 'deletions': 1,
         'patch': '@@ -0,0 +1,3 @@\n+export const b = 1'},
    ],
}

SEEN = []


def handle(route):
    url = route.request.url
    parsed = urlparse(url)
    path = re.sub(r'^https://api\.github\.com', '', parsed.path)
    # 直接 split 成对，别再套一层下标 —— 之前写成 v[0]，'path=src' 被读成 's'
    query = dict(p.split('=', 1) for p in parsed.query.split('&') if '=' in p)
    SEEN.append((path, query))

    def ok(body, status=200, extra=None):
        headers = {
            'access-control-allow-origin': '*',
            'access-control-expose-headers': (
                'x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, '
                'x-oauth-scopes, link'
            ),
            'x-ratelimit-limit': '5000', 'x-ratelimit-remaining': '4900',
            'x-ratelimit-reset': '1793800000', 'x-oauth-scopes': 'repo',
        }
        if extra:
            headers.update(extra)
        route.fulfill(status=status, content_type='application/json',
                      headers=headers, body=json.dumps(body))

    if path == '/user':
        return ok(USER)
    if path in ('/user/repos', '/user/starred'):
        return ok([repo_obj()])
    if path == '/notifications':
        return ok([])
    if path == '/rate_limit':
        return ok({'resources': {'core': {'limit': 5000, 'remaining': 4900, 'reset': 1793800000}}})

    m = re.match(rf'^/repos/{OWNER}/{REPO}/commits/([0-9a-f]{{7,40}})/comments$', path)
    if m:
        return ok([])

    m = re.match(rf'^/repos/{OWNER}/{REPO}/commits/([0-9a-f]{{7,40}})$', path)
    if m:
        return ok(DETAIL)

    if path == f'/repos/{OWNER}/{REPO}/commits':
        page = int(query.get('page', '1'))
        # 整库 vs 文件级：带 path 的请求条数少一半，好区分
        if 'path' in query:
            return ok([commit_obj(9, 'fix: 只动过这个路径')])
        if page == 1:
            return ok(PAGE1, extra={
                'link': f'<https://api.github.com/repos/{OWNER}/{REPO}/commits?per_page=30&page=2>; rel="next"'
            })
        return ok(PAGE2)

    if path == f'/repos/{OWNER}/{REPO}/contents':
        return ok(ROOT_CONTENTS)
    if path == f'/repos/{OWNER}/{REPO}/contents/src':
        return ok(SRC_CONTENTS)
    if path == f'/repos/{OWNER}/{REPO}/languages':
        return ok({'TypeScript': 100})
    if path == f'/repos/{OWNER}/{REPO}/branches':
        return ok([{'name': 'main', 'commit': {'sha': 'a' * 40}}])
    if path == f'/repos/{OWNER}/{REPO}/tags':
        return ok([])
    if path.startswith(f'/repos/{OWNER}/{REPO}/releases'):
        return ok([])
    if path == f'/repos/{OWNER}/{REPO}/readme':
        return ok({'name': 'README.md', 'path': 'README.md', 'sha': 'f1',
                   'content': '', 'encoding': 'base64'})
    if path == f'/repos/{OWNER}/{REPO}/stargazers':
        return ok([])
    if path == f'/repos/{OWNER}/{REPO}/forks':
        return ok([])
    if path == f'/repos/{OWNER}/{REPO}/topics':
        return ok({'names': []})
    if path == f'/repos/{OWNER}/{REPO}/subscription':
        return ok({}, status=404)
    if path == f'/repos/{OWNER}/{REPO}':
        return ok(repo_obj())
    if path.startswith(f'/repos/{OWNER}/{REPO}/'):
        return ok({})
    if path.startswith('/users/'):
        return ok({**USER, 'login': path.split('/')[2]})
    return ok({})


def login(pg):
    """加一个账号，等保险库真的存下去 —— 与 verify-compare.py 同一套流程。"""
    pg.click('.who-btn')
    pg.wait_for_timeout(350)
    pg.click('text=添加账号')
    pg.wait_for_timeout(450)
    pg.fill('input[placeholder="例如 主力令牌"]', '主力')
    pg.fill('input[placeholder="ghp_… 或 github_pat_…"]', 'ghp_' + 'x' * 36)
    pg.click('text=加密保存')
    pg.wait_for_selector('text=/已添加|令牌已加密保存/', timeout=20000)
    pg.wait_for_timeout(1500)


def open_repo(pg):
    """首页列表 → 仓库详情 → 仓库主页（代码 tab）"""
    pg.wait_for_selector('.row', timeout=12000)
    pg.wait_for_timeout(500)
    pg.click(f'.row-name:has-text("{REPO}")')
    pg.wait_for_selector('.sheet', timeout=8000)
    pg.wait_for_timeout(500)
    pg.click('.actrow:has-text("仓库主页")')
    pg.wait_for_selector('.seg', timeout=8000)
    pg.wait_for_timeout(1200)


def main():
    with sync_playwright() as p:
        b = p.chromium.launch(headless=False, args=['--no-sandbox', '--hide-scrollbars'])
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
        pg = ctx.new_page()
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.route('**/api.github.com/**', handle)
        pg.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())
        pg.goto(BASE)
        pg.wait_for_timeout(450)
        login(pg)
        open_repo(pg)

        # ── 1. 根目录的入口 ──
        labels = pg.evaluate(
            "[...document.querySelectorAll('button[aria-label]')].map(e=>e.getAttribute('aria-label'))"
        )
        has_entry = '提交历史' in labels
        check('仓库代码页根目录有「提交历史」入口', has_entry, labels)
        if not has_entry:
            # 入口都没有，后面每一步都无从谈起 —— 直接收尾，别甩一串 traceback
            print('\n入口缺失，后面的用例跳过')
            print(f'1/{len(RESULTS)} 通过')
            pg.close(); ctx.close(); b.close()
            sys.exit(1)

        # ── 2. 点进去：整库 ──
        SEEN.clear()
        pg.locator('button[aria-label="提交历史"]').first.click()
        pg.wait_for_timeout(1200)

        head = pg.evaluate(
            "(() => { const h=document.querySelector('.phead'); return h? h.innerText : document.body.innerText.slice(0,200) })()"
        )
        check('标题是「提交历史」而不是「文件历史」', '提交历史' in head and '文件历史' not in head, head[:80])

        reqs = [q for path, q in SEEN if path.endswith('/commits')]
        check('整库历史请求不带 path 参数', reqs and all('path' not in q for q in reqs), reqs)

        items = pg.locator('.commit-item')
        check('列表出 5 条（第 1 页）', items.count() == 5, items.count())
        first = pg.evaluate(
            "(() => { const c=document.querySelector('.commit-item'); return c? c.innerText : '' })()"
        )
        check('显示提交信息首行', 'feat: 第七次提交' in first, first[:60])
        check('显示 7 位短 sha', re.search(r'\b[0-9a-f]{7}\b', first) is not None, first[:60])

        # ── 3. 分页 ──
        more = pg.locator('.more-wrap button')
        check('有「加载更早」按钮', more.count() == 1 and '加载更早' in more.first.inner_text(), more.count())
        more.first.click()
        pg.wait_for_timeout(1000)
        check('翻页后共 7 条', pg.locator('.commit-item').count() == 7, pg.locator('.commit-item').count())
        shas = pg.evaluate(
            "[...document.querySelectorAll('.commit-item code')].map(e=>e.textContent)"
        )
        check('翻页没有重复 sha', len(shas) == len(set(shas)), shas)
        tail = pg.evaluate("document.querySelector('.more-wrap')?.innerText ?? ''")
        check('到底给「已到最早一条，共 7 条」', '已到最早一条' in tail and '7' in tail, tail[:60])

        # ── 4. 点进详情 ──
        pg.locator('.commit-item').first.click()
        pg.wait_for_timeout(1200)
        det = pg.evaluate("document.querySelector('.page')?.innerText ?? ''")
        check('详情有提交说明', 'feat: 第七次提交' in det, det[:80])
        check('详情显示增删统计', '+' in det and '12' in det, det[:120])
        check('详情列出 2 个改动文件', '2 个文件' in det, det[:160])
        # DiffView 默认全折叠（defaultOpen ?? 0），要点开文件才看得到行
        check('详情有可展开的文件行', pg.locator('.diff-head').count() == 2, pg.locator('.diff-head').count())
        if pg.locator('.diff-head').count():
            pg.locator('.diff-head').first.click()
            pg.wait_for_timeout(400)
        check('展开后有 diff 内容', 'const a = 2' in pg.inner_text('.page'), 'no patch')

        # ── 5. 返回：列表还在，不重新拉 ──
        SEEN.clear()
        pg.locator('button[aria-label="返回"]').first.click()
        pg.wait_for_timeout(900)
        check('返回后列表仍是 7 条（没退回第 1 页）',
              pg.locator('.commit-item').count() == 7, pg.locator('.commit-item').count())
        back_reqs = [q for path, q in SEEN if path.endswith('/commits')]
        check('返回不重新请求提交列表（用已加载的）', not back_reqs, back_reqs)

        # ── 6. 子目录：文件级，别串味 ──
        pg.locator('button[aria-label="返回"]').first.click()
        pg.wait_for_timeout(1000)
        pg.locator('.file-row, .rows .row', has_text='src').first.click()
        pg.wait_for_timeout(1100)
        sub_labels = pg.evaluate(
            "[...document.querySelectorAll('button[aria-label]')].map(e=>e.getAttribute('aria-label'))"
        )
        check('子目录里按钮叫「这个路径的提交历史」',
              '这个路径的提交历史' in sub_labels, sub_labels)

        SEEN.clear()
        pg.locator('button[aria-label="这个路径的提交历史"]').first.click()
        pg.wait_for_timeout(1100)
        sub_head = pg.evaluate("document.body.innerText.slice(0, 300)")
        check('子目录进去标题是「文件历史」', '文件历史' in sub_head, sub_head[:80])
        sub_reqs = [q for path, q in SEEN if path.endswith('/commits')]
        check('文件级请求带 path=src', sub_reqs and any(q.get('path') == 'src' for q in sub_reqs), sub_reqs)
        check('文件级只出 1 条（mock 分流正确）',
              pg.locator('.commit-item').count() == 1, pg.locator('.commit-item').count())

        # ── 7. 无异常 ──
        real = [e for e in errors if 'ERR_FAILED' not in e and 'ERR_ABORTED' not in e]
        check('无脚本异常', not real, real[:3])

        pg.close()
        ctx.close()
        b.close()

    print()
    ok = sum(1 for r in RESULTS if r)
    print(f'{ok}/{len(RESULTS)} 通过')
    if ok != len(RESULTS):
        sys.exit(1)


if __name__ == '__main__':
    main()

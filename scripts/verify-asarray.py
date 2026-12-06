#!/usr/bin/env python3
"""验证：接口回了 HTTP 200 但不是数组时，列表页要退化成空态，不能显示 TypeError（v1.8.2 修）。

真实场景：代理 / 加速站把自己返回的限流页、登录页当作 200 的 JSON 原样透传，
或者镜像对某个端点未实现，回 `{}`。`api.ts` 的 `safeJson` 会把它包成
`{ message: '...' }` 而不抛错（这样红条里能显示对方给的原文）。
可列表函数写的是 `data ?? []` —— `{}` 不是 nullish，直接放行，
下游 `[...list]` 就抛 `TypeError: e is not iterable`，整页只剩一行洋文加「重试」。

这里把 `/branches`、`/tags`、`/releases` 都做成「200 + 对象」，走真实 UI：
  仓库主页 → 分支 → 断言不出现 TypeError，而是空态文案；
  分支页 → 标签 → 同上。

用法：
    pnpm build && npx vite preview --port 4173
    xvfb-run -a python3 scripts/verify-asarray.py
"""
import json
import re

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4173/'
OUT = '/workspace/ghx/docs/screenshots'
OWNER = 'zjkl0330'
REPO = 'ghx'
FAIL = []

TOKEN = 'ghp_' + 'a' * 36

CORS = {
    'access-control-allow-origin': '*',
    'access-control-expose-headers': (
        'x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, x-oauth-scopes, link'
    ),
    'x-ratelimit-limit': '5000',
    'x-ratelimit-remaining': '4900',
    'x-ratelimit-reset': '1793800000',
    'x-oauth-scopes': 'repo, read:user, workflow, notifications',
}

REPO_OBJ = {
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
    'login': 'alice', 'id': 11, 'name': 'Alice', 'type': 'User', 'avatar_url': '',
    'html_url': 'https://github.com/alice', 'public_repos': 1, 'public_gists': 0,
    'followers': 1, 'following': 1, 'bio': None, 'company': None, 'location': None,
    'blog': None, 'created_at': '2025-03-01T08:00:00Z',
}

# 代理的限流页：HTTP 200、JSON 对象、不是数组
NOT_ARRAY = {'message': 'rate limited by proxy, please retry later'}


def check(label, cond, info=''):
    if cond:
        print(f'  ✓ {label}')
    else:
        print(f'  ✗ {label}  → {info}')
        FAIL.append(label)


def make_api():
    def handle(route):
        path = re.sub(r'^https://api\.github\.com', '', route.request.url).split('?')[0]
        if path == '/user':
            body = USER
        elif path in ('/user/repos', '/user/starred'):
            body = [REPO_OBJ]
        elif path == '/notifications':
            body = []
        elif path == '/rate_limit':
            body = {'resources': {'core': {'limit': 5000, 'remaining': 4900, 'reset': 1793800000}}}
        elif path.endswith('/branches') or path.endswith('/tags') or path.endswith('/releases'):
            body = NOT_ARRAY
        elif path == f'/repos/{OWNER}/{REPO}':
            body = REPO_OBJ
        elif path.startswith('/repos/'):
            body = REPO_OBJ if '/contents' not in path else []
        else:
            body = {}
        route.fulfill(status=200, content_type='application/json', headers=CORS, body=json.dumps(body))

    return handle


def main():
    with sync_playwright() as p:
        b = p.chromium.launch(
            headless=False,
            args=['--no-sandbox', '--force-color-profile=srgb', '--hide-scrollbars'],
        )
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
        ctx.route('**/api.github.com/**', make_api())
        ctx.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())
        pg = ctx.new_page()
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.goto(BASE)
        pg.wait_for_timeout(700)
        pg.click('.who-btn')
        pg.wait_for_timeout(400)
        pg.click('text=添加账号')
        pg.wait_for_timeout(500)
        pg.fill('input[placeholder="例如 主力令牌"]', 'alice')
        pg.fill('input[placeholder="ghp_… 或 github_pat_…"]', TOKEN)
        pg.click('text=加密保存')
        pg.wait_for_selector('button.row', timeout=25000)

        print('[1] 仓库主页 → 分支（/branches 回对象）')
        pg.locator('button.row').first.click()
        pg.wait_for_timeout(1000)
        pg.click('text=仓库主页')
        pg.wait_for_timeout(1500)
        pg.locator('.chip', has_text='分支').first.click()
        pg.wait_for_timeout(2500)
        text = pg.locator('.page').last.inner_text() if pg.locator('.page').count() else pg.inner_text()
        check('没有出现 TypeError 原文', 'is not iterable' not in text, text[:160])
        check('显示「读不到分支」的空态', '读不到分支' in text, text[:160])
        check('仍能点「标签」（页面没塌）', pg.locator('text=标签').count() >= 1)
        pg.screenshot(path=f'{OUT}/asarray-branches.png')

        print('[2] 分支页 → 标签（/tags 回对象）')
        pg.locator('.seg button', has_text='标签').first.click()
        pg.wait_for_timeout(2000)
        text = pg.locator('.page').last.inner_text() if pg.locator('.page').count() else pg.inner_text()
        check('标签页也没有 TypeError', 'is not iterable' not in text, text[:160])
        check('标签页给出可读的空态（不是洋文报错）', '还没有标签' in text, text[:200])
        sub = pg.inner_text('.page-sub') if pg.locator('.page-sub').count() else ''
        check('副标题如实写 0 个分支 / 0 个标签', '0 个分支' in sub and '0 个标签' in sub, sub)

        print('[3] 页面级异常')
        check('没有 pageerror（错误被兜在数据层，不是被 Boundary 接住）', not errors, errors[:2])
        b.close()

    print()
    if FAIL:
        print(f'FAILED {len(FAIL)}: ' + '; '.join(FAIL))
        raise SystemExit(1)
    print('ALL PASS')


if __name__ == '__main__':
    main()

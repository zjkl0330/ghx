#!/usr/bin/env python3
"""验证：首页与星标页的列表接口回 HTTP 200 但不是数组时，不能说「map is not a function」（v1.9.0 修）。

v1.8.2 修了分支页同一类问题（`/branches` 回 `{}` → `[...list]` 抛 TypeError），
但 `api.ts` 里直接接列表端点的五处还是 `(data ?? []).map(...)` / `data ?? []`。
`{}` 不是 nullish，原样放行，`(data ?? []).map` 当场抛
`(intermediate value)...map is not a function`。

首页 `loadRepos` 外面有 try/catch，所以不是白屏 —— 更糟：这个 JS 内部错误被当成
「刷新失败」的**原因**原样塞进中文红条，用户看到的是「刷新失败：(intermediate value)…
map is not a function」。星标页同理，而且它连仓库列表都没有，整页只有这一行。

三段：
  A. `/user/repos` 回 `{message}` → 红条说「服务端返回的不是列表」，不出现 JS 原文；
  B. `/user/starred` 回 `{message}` → 星标页同样；
  C. 对照：同一环境把 `/user/repos` 改回真数组 → 列表正常、无红条（证明 A 不是假阳性）。

用法：
    pnpm build && npx vite preview --port 4173
    xvfb-run -a python3 scripts/verify-repolist-asarray.py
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

MODE = {'listBad': True, 'starBad': True}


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
        elif path == '/user/repos':
            body = NOT_ARRAY if MODE['listBad'] else [REPO_OBJ]
        elif path == '/user/starred':
            body = NOT_ARRAY if MODE['starBad'] else [REPO_OBJ]
        elif path == '/notifications':
            body = []
        elif path == '/rate_limit':
            body = {'resources': {'core': {'limit': 5000, 'remaining': 4900, 'reset': 1793800000}}}
        elif path == f'/repos/{OWNER}/{REPO}':
            body = REPO_OBJ
        else:
            body = REPO_OBJ if path.startswith('/repos/') and '/contents' not in path else []
        route.fulfill(status=200, content_type='application/json', headers=CORS, body=json.dumps(body))

    return handle


def sign_in(pg):
    pg.click('.who-btn')
    pg.wait_for_timeout(400)
    pg.click('text=添加账号')
    pg.wait_for_timeout(500)
    pg.fill('input[placeholder="例如 主力令牌"]', 'alice')
    pg.fill('input[placeholder="ghp_… 或 github_pat_…"]', TOKEN)
    pg.click('text=加密保存')
    # 列表本身在这一轮里是坏的，所以不能等 button.row —— 等账号面板收起即可
    pg.wait_for_selector('.tabbar', timeout=25000)
    pg.wait_for_timeout(1500)


def page_text(pg):
    return pg.locator('.page').last.inner_text() if pg.locator('.page').count() else pg.inner_text()


def warn_text(pg, timeout=6000):
    """取页面上第一块警告条的全文；没有就返回空串。"""
    try:
        pg.wait_for_selector('.warnbox', timeout=timeout)
    except Exception:
        return ''
    return pg.locator('.warnbox').first.inner_text()


def open_tab(pg, label):
    pg.locator('.tabbar button', has_text=label).first.click()
    pg.wait_for_timeout(2500)


def main():
    with sync_playwright() as p:
        b = p.chromium.launch(
            headless=False,
            args=['--no-sandbox', '--force-color-profile=srgb', '--hide-scrollbars'],
        )
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
        api = make_api()
        ctx.route('**/api.github.com/**', api)
        ctx.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())
        pg = ctx.new_page()
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.goto(BASE)
        pg.wait_for_timeout(700)
        sign_in(pg)
        pg.wait_for_timeout(1500)

        print('[0] 对照：/user/repos 回真数组时列表要正常（防假阳性）')
        MODE['listBad'] = False
        pg.reload()
        pg.wait_for_timeout(2500)
        text = page_text(pg)
        check('真数组下列表有此仓库', REPO in text, text[:160])
        check('真数组下没有警告条', warn_text(pg, 1500) == '')

        print('[A] 首页：/user/repos 回对象')
        MODE['listBad'] = True
        pg.reload()
        pg.wait_for_timeout(2500)
        err = warn_text(pg)
        print(f'    警告条：{err!r}')
        check('警告条里没有 JS 内部错误原文（is not iterable / is not a function）',
              ('is not iterable' not in err) and ('is not a function' not in err), err)
        check('警告条说的是「返回的不是列表」', ('不是列表' in err) or ('不是 JSON 数组' in err), err)
        check('没有叠出「。。」双句号', '。。' not in err, err)
        check('底栏仍在（页面没被整棵卸掉）', pg.locator('.tabbar').count() >= 1)
        pg.screenshot(path=f'{OUT}/repolist-asarray-home.png')

        print('[B] 星标：/user/starred 回对象')
        MODE['starBad'] = True
        open_tab(pg, '星标')
        err = warn_text(pg)
        text = page_text(pg)
        print(f'    警告条：{err!r}')
        check('星标页没有 JS 内部错误原文',
              ('is not iterable' not in text) and ('is not a function' not in text), err or text[:200])
        check('星标页给出「返回的不是列表」', ('不是列表' in err) or ('不是 JSON 数组' in err), err)
        pg.screenshot(path=f'{OUT}/repolist-asarray-stars.png')

        print('[C] 页面级异常')
        check('没有 pageerror', not errors, errors[:2])
        b.close()

    print()
    if FAIL:
        print(f'FAILED {len(FAIL)}: ' + '; '.join(FAIL))
        raise SystemExit(1)
    print('ALL PASS')


if __name__ == '__main__':
    main()

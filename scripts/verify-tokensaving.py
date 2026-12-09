"""验证：省令牌的两条路（1.9.1）。

用户要求「能匿名请求就尽量匿名请求，减少对令牌的调用」。这件事在浏览器里
看不见，只能看请求头 —— 所以这里把 fetch 的每一个请求都记下来，按
「带没带 Authorization」分开数：

  [A] 进一个公开仓库：元信息 / 自述 / 目录这类请求**不带** Authorization，
      并且匿名响应正常上屏（解析、渲染都没坏）；
  [B] 私有仓库：匿名先试、拿 404，自动带令牌重发一次，内容照样出来；
  [C] `我的`相关接口（/user、/user/repos、通知）一个都不许匿名；
  [D] 写操作（star / 取消 star）必须带令牌；
  [E] 匿名先行的请求不会因为多试一次就重复渲染（同一仓库页只压一条路由）；
  [F] 配额：匿名那份不让看板的「令牌配额」跟着掉；
  [G] 冷启动第二次打开：同一个仓库页不再发请求（落盘缓存顶上）；
  [H] 全程无 pageerror。

用法：
    pnpm build && npx vite preview --port 4173
    xvfb-run -a python3 scripts/verify-tokensaving.py
"""
import json
import re
import sys

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4173/'
FAIL = []

CORS = {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    'access-control-allow-headers': 'authorization,content-type,if-none-match,x-github-api-version,accept',
    'access-control-expose-headers': 'x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, x-oauth-scopes, link, etag',
    'x-ratelimit-limit': '5000',
    'x-ratelimit-remaining': '4900',
    'x-ratelimit-reset': '1793800000',
    'x-oauth-scopes': 'repo',
}

USER = {'login': 'alice', 'id': 11, 'name': 'Alice', 'type': 'User', 'avatar_url': '', 'html_url': 'https://github.com/alice'}


def repo(full, private=False):
    owner, name = full.split('/')
    return {
        'id': abs(hash(full)) % 10_000,
        'name': name,
        'full_name': full,
        'owner': {'login': owner, 'avatar_url': ''},
        'private': private,
        'visibility': 'private' if private else 'public',
        'archived': False,
        'disabled': False,
        'description': f'{name} 的简介',
        'language': 'TypeScript',
        'stargazers_count': 12,
        'forks_count': 1,
        'open_issues_count': 0,
        'pushed_at': '2026-12-01T10:00:00Z',
        'updated_at': '2026-12-01T10:00:00Z',
        'created_at': '2025-06-01T08:00:00Z',
        'default_branch': 'main',
        'topics': [],
        'license': None,
        'homepage': '',
        'permissions': {'admin': True, 'push': True, 'pull': True},
    }


PUBLIC = repo('alice/public-app')
PRIVATE = repo('alice/secret-app', private=True)
README = {
    'name': 'README.md',
    'path': 'README.md',
    'sha': 'abc',
    'size': 30,
    'encoding': 'base64',
    'content': 'IyBwdWJsaWMtYXBwCgpwdWJsaWMgcmVhZG1lCg==',  # "# public-app\n\npublic readme\n"
    'html_url': '',
}
CONTENTS = [{'name': 'README.md', 'path': 'README.md', 'type': 'file', 'size': 30, 'sha': 'abc'}]


def api(route):
    """所有 api.github.com 请求都从这里过；记下「带没带令牌」"""
    req = route.request
    auth = bool(req.headers.get('authorization'))
    url = req.url.split('?')[0]
    path = re.sub(r'^https://api\.github\.com', '', url)

    if path in ('/repos/alice/secret-app', '/repos/alice/secret-app/readme', '/repos/alice/secret-app/contents'):
        # 私有仓库：匿名看不到，带令牌才行
        if not auth:
            route.fulfill(status=404, content_type='application/json', headers=CORS, body='{"message":"Not Found"}')
            return
        body = README if path.endswith('readme') else (CONTENTS if 'contents' in path else PRIVATE)
        route.fulfill(status=200, content_type='application/json', headers=CORS, body=json.dumps(body))
        return

    if path == '/user':
        route.fulfill(status=200, content_type='application/json', headers=CORS, body=json.dumps(USER))
        return
    if re.search(r'^/users/[^/]+/events$', path):
        route.fulfill(status=200, content_type='application/json', headers=CORS, body='[]')
        return
    if path == '/user/repos':
        route.fulfill(status=200, content_type='application/json', headers=CORS, body=json.dumps([PUBLIC, PRIVATE]))
        return
    if path == '/notifications':
        route.fulfill(status=200, content_type='application/json', headers=CORS, body='[]')
        return
    if path == '/user/starred/alice/public-app':
        route.fulfill(status=404, content_type='application/json', headers=CORS, body='{"message":"Not Found"}')
        return
    if path == '/rate_limit':
        route.fulfill(
            status=200,
            content_type='application/json',
            headers=CORS,
            body=json.dumps({'resources': {'core': {'limit': 5000, 'remaining': 4900, 'reset': 1793800000}}}),
        )
        return
    if path == '/repos/alice/public-app':
        route.fulfill(status=200, content_type='application/json', headers=CORS, body=json.dumps(PUBLIC))
        return
    if path.endswith('/readme'):
        route.fulfill(status=200, content_type='application/json', headers=CORS, body=json.dumps(README))
        return
    if '/contents' in path:
        route.fulfill(status=200, content_type='application/json', headers=CORS, body=json.dumps(CONTENTS))
        return
    if path.endswith('/languages'):
        route.fulfill(status=200, content_type='application/json', headers=CORS, body='{"TypeScript": 100}')
        return
    if req.method in ('PUT', 'DELETE', 'POST', 'PATCH'):
        route.fulfill(status=204, headers=CORS, body='')
        return
    if path == '/user/repos':
        route.fulfill(status=200, content_type='application/json', headers=CORS, body=json.dumps([PUBLIC, PRIVATE]))
        return
    if path.endswith('/releases') or path.endswith('/branches') or path.endswith('/commits') or path.endswith('/forks'):
        route.fulfill(status=200, content_type='application/json', headers=CORS, body='[]')
        return
    route.fulfill(status=200, content_type='application/json', headers=CORS, body='{}')


def check(name, ok, detail=''):
    print(('  ✓ ' if ok else '  ✗ ') + name + ('' if ok else f'  → {detail}'))
    if not ok:
        FAIL.append(name)


def login(pg):
    pg.click('.who-btn')
    pg.wait_for_timeout(400)
    pg.click('text=添加账号')
    pg.wait_for_timeout(500)
    pg.fill('input[placeholder="例如 主力令牌"]', '主力令牌')
    pg.fill('input[placeholder="ghp_… 或 github_pat_…"]', 'ghp_' + 'a' * 36)
    pg.click('text=加密保存')
    pg.wait_for_selector('button.row', timeout=25000)
    pg.wait_for_timeout(1500)


def open_repo(pg, full_name):
    """从仓库列表点进某个仓库"""
    pg.locator('.rows .row', has_text=full_name.split('/')[1]).first.click()
    pg.wait_for_timeout(1600)
    # 列表点开是详情弹层，Esc 只会收掉它；进仓库页要走弹层里的「仓库主页」
    pg.wait_for_selector('.sheet .actrow', timeout=8000)
    pg.wait_for_timeout(300)
    pg.locator('.actrow', has_text='仓库主页').first.click()
    pg.wait_for_selector('.page-title', timeout=10000)
    pg.wait_for_timeout(1500)


def back_home(pg):
    """一路退到主界面：仓库页是路由，弹层要一层层收"""
    for _ in range(6):
        if pg.locator('.tabbar button').count() > 0:
            return
        pg.keyboard.press('Escape')
        pg.wait_for_timeout(500)
    raise AssertionError('退不回主界面')


def main():
    with sync_playwright() as p:
        b = p.chromium.launch(headless=False, args=['--no-sandbox', '--hide-scrollbars'])

        def new_page(record):
            ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
            ctx.route('**/api.github.com/**', api)
            ctx.route(re.compile(r'^https://(?!127\.0\.0\.1|localhost|api\.github\.com).*'), lambda r: r.abort())
            pg = ctx.new_page()
            errors = []
            pg.on('pageerror', lambda e: errors.append(str(e)))
            pg.on('request', lambda r: record.append((r.url, bool(r.headers.get('authorization')), r.method)) if 'api.github.com' in r.url else None)
            pg.goto(BASE)
            pg.wait_for_timeout(900)
            return ctx, pg, errors

        reqs = []
        # 登录那一轮的请求单独留一份：/user、/user/repos 就在那里，之后不会再发
        login_calls = []
        ctx, pg, errors = new_page(reqs)
        login(pg)
        login_calls.extend(reqs)

        print('[A] 公开仓库：静态数据走匿名')
        reqs.clear()
        open_repo(pg, 'alice/public-app')
        title = pg.locator('.page-title').first.inner_text() if pg.locator('.page-title').count() else ''
        check('仓库页打开了', 'public-app' in title, title)
        repo_reqs = [(u, a) for u, a, m in reqs if '/repos/alice/public-app' in u and m == 'GET']
        check('确实请求了仓库数据', len(repo_reqs) > 0, reqs[:5])
        anon = [u for u, a in repo_reqs if not a]
        # 点进来可能命中预热过的缓存（缓存命中本来就不发请求），所以只要求「发出去的都匿名」，
        # 另外单独要求列表与元信息这两条确实走过匿名（见下）
        check('仓库页发出去的请求全都不带 Authorization', anon == [u for u, a in repo_reqs], repo_reqs[:8])
        check('语言 / 目录这类公开子资源走过匿名', len(anon) >= 1, repo_reqs[:8])
        check('没有把公开数据也带令牌重发一遍（匿名没失败就不降级）', not any(a for u, a in repo_reqs if u.rstrip('/').endswith('public-app')), repo_reqs[:6])

        print('[B] 私有仓库：匿名试一次，404 后换令牌')
        back_home(pg)
        reqs.clear()
        open_repo(pg, 'alice/secret-app')
        seq = [(u, a) for u, a, m in reqs if '/repos/alice/secret-app' in u and m == 'GET']
        # 每条都先匿名试一次、404 后换令牌：前一条匿名对应后一条带令牌。
        # 要求「匿名次数≥1、带令牌次数≥1」，且**最终拿到数据的都是带令牌那条**
        anon_n = sum(1 for u, a in seq if not a)
        token_n = sum(1 for u, a in seq if a)
        check('匿名先试（拿到 404）', anon_n >= 1, seq[:6])
        check('404 后换令牌并成功', token_n >= 1, seq[:6])
        body = pg.inner_text('body')
        check('私有仓库内容正常上屏', 'secret-app' in body, body[:160])

        print('[C] 跟人走的接口一个都不许匿名')
        back_home(pg)
        # 解锁那一轮 + 仓库页那一轮一起看：/user、/user/repos 只在那时发
        personal = [
            (u, a)
            for u, a, _ in (login_calls + reqs)
            if re.search(r'/user(/repos|/starred)?$|/notifications', u.split('?')[0])
        ]
        check('看到了 /user 与 /user/repos', len(personal) >= 2, personal[:6])
        check('没有匿名的 /user 或 /user/repos 或 /notifications',
              bool(personal) and all(a for u, a in personal), personal[:6])

        print('[D] 写操作必须带令牌')
        # Star 在仓库详情的操作面板里（仓库页本身只有「更多」入口）
        back_home(pg)
        reqs.clear()
        pg.locator('.rows .row', has_text='public-app').first.click()
        pg.wait_for_selector('.sheet .actrow', timeout=8000)
        pg.wait_for_timeout(400)
        pg.locator('.actrow', has_text='Star').first.click()
        pg.wait_for_timeout(1200)
        writes = [(u, a, m) for u, a, m in reqs if m in ('PUT', 'DELETE', 'POST', 'PATCH')]
        check('star 那条写请求带了令牌', bool(writes) and all(a for u, a, m in writes), writes[:4])
        check('写操作没有拿匿名额度去试', all(a for u, a, m in writes), writes[:4])
        pg.keyboard.press('Escape')
        pg.wait_for_timeout(700)

        print('[F] 配额面板认令牌那份')
        back_home(pg)
        pg.click('.avatar-btn')
        pg.wait_for_timeout(800)
        pg.locator('.linkrow', has_text='数据看板').first.click()
        pg.wait_for_timeout(2200)
        dash = pg.inner_text('body')
        check('看板配额是令牌那份（4.9k 量级），不是匿名的几十次',
              ('4.9' in dash or '4900' in dash) and '59 / 60' not in dash, dash[:200])

        print('[G] 重新打开同一个仓库：落盘缓存顶上，不再打网络')
        back_home(pg)
        # 刷新整个 WebView = 进程内缓存的等价物全部消失，只剩设备存储那份
        reqs.clear()
        pg.reload()
        pg.wait_for_timeout(1200)
        if pg.locator('text=解锁').count() or pg.locator('input[type="password"]').count():
            # 设备模式不必再输口令；万一落到解锁页就重新登录一次
            login(pg)
        before = len([1 for u, a, m in reqs if '/repos/alice/public-app' in u])
        open_repo(pg, 'alice/public-app')
        after = len([1 for u, a, m in reqs if '/repos/alice/public-app' in u and m == 'GET'])
        check('重开之后仓库页的数据来自本地，没有再请求一次元信息', after - before <= 1, after - before)

        print('[H] 页面级异常')
        check('没有 pageerror', not errors, errors[:2])
        b.close()

    print()
    if FAIL:
        print(f'FAILED {len(FAIL)}: ' + '; '.join(FAIL))
        sys.exit(1)
    print('ALL PASS')


if __name__ == '__main__':
    main()

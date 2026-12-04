#!/usr/bin/env python3
"""
冷启动缓存验收：星标 / 热门 / 看板 三页在断网级别的慢网下也要第一帧有内容。

做法：
1. 正常网络走一遍三页，让它们把快照写进 localStorage（模拟用了一段时间）；
2. 用 CDP 给所有请求加 3 秒延迟，再 reload —— 相当于冷启动 + 慢网；
3. 每页在 600ms 内必须出现内容，并且不能出现「正在读取 / 正在拉取 / 正在加载」。

反证：把快照键删掉再 reload，同样 600ms 内应当什么都看不到 —— 说明上面的
「600ms 内有内容」确实是快照带来的，不是页面本来就这么快。
"""
import json
import re
import sys
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4173/'
OUT = 'docs/screenshots'
RESULTS = []


def check(name, cond, detail=''):
    ok = bool(cond)
    RESULTS.append(ok)
    print(('  ✓ ' if ok else '  ✗ ') + name + ('' if ok else f'  → {detail}'))


USER = {
    'login': 'me', 'id': 1, 'name': '我', 'type': 'User', 'avatar_url': '',
    'html_url': 'https://github.com/me', 'public_repos': 3, 'followers': 1,
    'following': 0, 'created_at': '2020-01-01T00:00:00Z',
}


def repo_obj(i, name, lang='TypeScript'):
    return {
        'id': i, 'name': name, 'full_name': f'me/{name}',
        'owner': {'login': 'me', 'avatar_url': ''}, 'private': False,
        'visibility': 'public', 'archived': False, 'disabled': False,
        'description': f'{name} 的简介', 'language': lang,
        'stargazers_count': i * 3, 'forks_count': i,
        'pushed_at': '2026-11-28T10:00:00Z', 'created_at': '2024-03-09T08:00:00Z',
        'updated_at': '2026-11-28T10:00:00Z', 'default_branch': 'main',
        'topics': [], 'license': None, 'homepage': '',
    }


REPOS = [repo_obj(1, 'ghx'), repo_obj(2, 'clist-cf', 'Python'), repo_obj(3, 'rin', 'JavaScript')]
STARS = [repo_obj(4, 'awesome-a'), repo_obj(5, 'awesome-b', 'Go'), repo_obj(6, 'awesome-c')]
HOT = [repo_obj(100 + i, f'hot{i}') for i in range(1, 31)]


def events():
    out = []
    for i in range(120):
        day = i % 14
        out.append({
            'id': str(i),
            'type': 'PushEvent',
            'created_at': f'2026-11-{28 - day:02d}T10:00:00Z',
            'repo': {'name': 'me/ghx'},
            'payload': {'size': 1, 'distinct_size': 1, 'commits': [{'sha': str(i)}]},
        })
    return out


def handle(route):
    url = route.request.url
    path = re.sub(r'^https://api\.github\.com', '', urlparse(url).path)

    def ok(body):
        route.fulfill(
            status=200, content_type='application/json',
            headers={
                'access-control-allow-origin': '*',
                'access-control-expose-headers': 'x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, x-oauth-scopes, link',
                'x-ratelimit-limit': '5000', 'x-ratelimit-remaining': '4900',
                'x-ratelimit-reset': '1793800000', 'x-oauth-scopes': 'repo',
            },
            body=json.dumps(body),
        )

    if path == '/user':
        return ok(USER)
    if path == '/user/repos':
        return ok(REPOS)
    if path == '/user/starred':
        return ok(STARS)
    if path == '/notifications':
        return ok([])
    if path == '/rate_limit':
        return ok({'resources': {'core': {'limit': 5000, 'remaining': 4900, 'reset': 1793800000}}})
    if path == '/search/repositories':
        return ok({'total_count': len(HOT), 'incomplete_results': False, 'items': HOT})
    if re.match(r'^/users/[^/]+/events$', path):
        return ok(events())
    if re.match(r'^/repos/[^/]+/[^/]+$', path):
        return ok(REPOS[0])
    if path.startswith('/repos/'):
        return ok({})
    return ok({})


def add_account(pg):
    pg.goto(BASE)
    pg.wait_for_timeout(700)
    pg.click('.who-btn')
    pg.wait_for_timeout(350)
    pg.click('text=添加账号')
    pg.wait_for_timeout(450)
    pg.fill('input[placeholder="例如 主力令牌"]', '主力令牌')
    pg.fill('input[placeholder="ghp_… 或 github_pat_…"]', 'ghp_' + 'x' * 36)
    pg.click('text=加密保存')
    pg.wait_for_selector('text=/已添加|令牌已加密保存/', timeout=20000)
    pg.wait_for_timeout(2600)


def slow(cdp, latency_ms):
    cdp.send('Network.enable')
    cdp.send('Network.emulateNetworkConditions', {
        'offline': False,
        'latency': latency_ms,
        'downloadThroughput': -1,
        'uploadThroughput': -1,
    })


def tab(pg, label):
    pg.click(f'.tabbar button:has-text("{label}")')


def texts(pg, sel):
    return pg.eval_on_selector_all(sel, 'els => els.map(e => e.textContent.trim())')


def run(pw, browser):
    ctx = browser.new_context(
        viewport={'width': 390, 'height': 844}, device_scale_factor=2,
        has_touch=True, is_mobile=True, color_scheme='dark',
    )
    pg = ctx.new_page()
    errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.route('**/api.github.com/**', handle)
    pg.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())

    add_account(pg)
    pg.wait_for_selector('.rows .row', timeout=25000)
    # 看板默认不在底栏，先把它打开（App 从 ghx.tabs 恢复页签配置）
    pg.evaluate("localStorage.setItem('ghx.tabs', JSON.stringify(['repos','stars','hot','dashboard']))")
    pg.reload(wait_until='domcontentloaded')
    pg.wait_for_selector('.tabbar button:has-text("看板")', timeout=30000)

    print('— A. 正常网络走一遍，生成快照 —')
    tab(pg, '星标')
    pg.wait_for_selector('.rows .row', timeout=20000)
    pg.wait_for_timeout(900)
    check('星标页有内容', len(pg.query_selector_all('.rows .row')) >= 3)

    tab(pg, '热门')
    pg.wait_for_selector('.rows .row', timeout=25000)
    pg.wait_for_timeout(1200)
    check('热门页有内容', len(pg.query_selector_all('.rows .row')) >= 30)

    tab(pg, '看板')
    pg.wait_for_selector('.dash-kpi b', timeout=25000)
    pg.wait_for_timeout(1200)
    check('看板有 KPI', len(pg.query_selector_all('.dash-kpi b')) >= 4)

    keys = pg.evaluate("() => Object.keys(localStorage).filter(k => k.startsWith('ghx.snap.stars') || k.startsWith('ghx.hot.v1.') || k.startsWith('ghx.dash.'))")
    check('三份快照都落到设备存储', len(keys) >= 3, keys)

    cdp = ctx.new_cdp_session(pg)
    slow(cdp, 3000)

    print('— B. 冷启动 + 3 秒网络延迟 —')
    pg.reload(wait_until='domcontentloaded')
    pg.wait_for_selector('.tabbar button', timeout=30000)

    tab(pg, '星标')
    try:
        pg.wait_for_selector('.rows .row', timeout=600)
        stars_ok = True
    except Exception:
        stars_ok = False
    body = pg.evaluate('document.body.innerText')
    check('冷启动 600ms 内星标已有行', stars_ok)
    check('不再出现「正在读取星标」', '正在读取星标' not in body)
    pg.wait_for_timeout(500)  # 让底栏滑块与颜色过渡走完，截图才和当前页签一致
    pg.screenshot(path=f'{OUT}/cache-stars-cold.png')

    tab(pg, '热门')
    try:
        pg.wait_for_selector('.rows .row', timeout=600)
        hot_ok = True
    except Exception:
        hot_ok = False
    body = pg.evaluate('document.body.innerText')
    check('冷启动 600ms 内热门已有行', hot_ok)
    check('不再出现「正在拉取」', '正在拉取' not in body)
    pg.wait_for_timeout(500)
    pg.screenshot(path=f'{OUT}/cache-hot-cold.png')

    tab(pg, '看板')
    try:
        pg.wait_for_selector('.dash-kpi b', timeout=600)
        dash_ok = True
    except Exception:
        dash_ok = False
    body = pg.evaluate('document.body.innerText')
    check('冷启动 600ms 内看板已有数字', dash_ok)
    check('不再出现「正在加载」', '正在加载' not in body)
    pg.wait_for_timeout(500)
    pg.screenshot(path=f'{OUT}/cache-dash-cold.png')

    # —— 反证：删掉快照，同样的 600ms 应该看不到内容 ——
    print('— C. 反证：断网 + 删掉快照 —')
    # 先掐断网络，等在飞的请求收尾 —— 否则它们回来时会把刚删掉的快照又写回去
    pg.unroute('**/api.github.com/**')
    pg.route('**/api.github.com/**', lambda r: r.abort())
    pg.wait_for_timeout(3500)
    pg.evaluate("""() => {
      for (const k of Object.keys(localStorage)) {
        if (k.startsWith('ghx.snap.stars') || k.startsWith('ghx.hot.v1.') || k.startsWith('ghx.dash.')) {
          localStorage.removeItem(k)
        }
      }
    }""")
    pg.reload(wait_until='domcontentloaded')
    pg.wait_for_selector('.tabbar button', timeout=30000)
    tab(pg, '星标')
    pg.wait_for_timeout(600)
    check('无快照时 600ms 内没有星标行', len(pg.query_selector_all('.rows .row')) == 0,
          len(pg.query_selector_all('.rows .row')))

    tab(pg, '看板')
    pg.wait_for_timeout(600)
    check('无快照时 600ms 内没有 KPI', len(pg.query_selector_all('.dash-kpi b')) == 0,
          len(pg.query_selector_all('.dash-kpi b')))

    check('全程无 JS 异常', not errors, errors[:3])
    ctx.close()
    browser.close()

    ok = sum(1 for r in RESULTS if r)
    print(f'\n通过 {ok}/{len(RESULTS)}')
    return 0 if ok == len(RESULTS) else 1


if __name__ == '__main__':
    with sync_playwright() as pw:
        sys.exit(run(pw, pw.chromium.launch()))

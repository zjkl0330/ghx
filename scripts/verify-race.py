#!/usr/bin/env python3
"""
Issues / PR 切换筛选的请求竞态验收。

要证明的不是「能切筛选」，而是「旧请求回来时不许碰新列表」：

  A. 挂起「开启中」的首屏请求，切到「已关闭」并渲染；
     再放行旧的「开启中」响应 —— 列表必须还是已关闭的那批。
     修复前这里会被整块换回「开启中」，也就是用户看到的那个 bug。
  B. 同样挂起，但让旧请求失败 —— 正常页面不许被压一条红字。
  C. 挂起「开启中」的加载更多，切筛选后再点一次加载更多（同样挂起），
     先放行旧页：新列表里不许出现旧页条目，按钮也不许从「加载中…」被打回。
     这条盯的是 useMore 的 busy / loading 被旧票清掉。
  D. PR 页同款首屏竞态。

反证：把 useLoad / useMore 里的 isCurrent 判断改成恒真，A / C 必须挂。
"""
import importlib.util
import json
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import sync_playwright

spec = importlib.util.spec_from_file_location('vs', 'scripts/verify-swipe.py')
vs = importlib.util.module_from_spec(spec)
spec.loader.exec_module(vs)

OWNER, REPO = vs.OWNER, 'ghx'
RESULTS = []

CORS = {
    'access-control-allow-origin': '*',
    'access-control-expose-headers': 'x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, x-oauth-scopes, link',
    'x-ratelimit-limit': '5000', 'x-ratelimit-remaining': '4900',
    'x-ratelimit-reset': '1793800000', 'x-oauth-scopes': 'repo',
}


def check(name, cond, detail=''):
    ok = bool(cond)
    RESULTS.append(ok)
    print(('  ✓ ' if ok else '  ✗ ') + name + ('' if ok else f'  → {detail}'))


def issue(n, state, title):
    return {
        'id': n, 'number': n, 'title': title, 'state': state,
        'user': {'login': 'someone', 'avatar_url': ''},
        'labels': [], 'comments': 0, 'milestone': None,
        'created_at': '2026-11-01T08:00:00Z',
        'updated_at': '2026-11-28T08:00:00Z',
        'body': '', 'html_url': f'https://github.com/{OWNER}/{REPO}/issues/{n}',
    }


def pull(n, state, title):
    return {
        'id': n + 5000, 'number': n, 'title': title, 'state': state,
        'user': {'login': 'someone', 'avatar_url': ''}, 'labels': [], 'draft': False,
        'created_at': '2026-11-01T08:00:00Z',
        'updated_at': '2026-11-28T08:00:00Z',
        'head': {'ref': 'feat'}, 'base': {'ref': 'main'}, 'merged_at': None,
        'html_url': f'https://github.com/{OWNER}/{REPO}/pull/{n}',
    }


OPEN1 = [issue(101, 'open', '开启中的问题 A'), issue(102, 'open', '开启中的问题 B')]
OPEN2 = [issue(103, 'open', '旧请求第二页 OPEN-P2')]
CLOSED1 = [issue(201, 'closed', '已关闭的问题 A'), issue(202, 'closed', '已关闭的问题 B')]
CLOSED2 = [issue(203, 'closed', '已关闭第二页')]
PULL_OPEN = [pull(11, 'open', '开启中的 PR A'), pull(12, 'open', '开启中的 PR B')]
PULL_CLOSED = [pull(21, 'closed', '已关闭的 PR A')]

HOLD = set()     # 要挂起的 kind（一次）
HELD = {}        # kind -> route，挂起中

ISSUE_BODY = {
    ('open', 1): OPEN1, ('open', 2): OPEN2,
    ('closed', 1): CLOSED1, ('closed', 2): CLOSED2,
}


def serve(route, kind, body):
    if kind in HOLD:
        HOLD.discard(kind)
        HELD[kind] = route
        return
    route.fulfill(status=200, content_type='application/json', headers=CORS,
                  body=json.dumps(body))


def handler(route):
    parsed = urlparse(route.request.url)
    path, q = parsed.path, parse_qs(parsed.query)

    if path.endswith('/issues'):
        state = (q.get('state') or ['open'])[0]
        page = int((q.get('page') or ['1'])[0])
        return serve(route, f'issues:{state}:{page}', ISSUE_BODY.get((state, page), []))

    if path.endswith('/pulls'):
        state = (q.get('state') or ['open'])[0]
        return serve(route, f'pulls:{state}:1', PULL_CLOSED if state == 'closed' else PULL_OPEN)

    return vs.handle(route)


def titles(pg):
    return pg.eval_on_selector_all('.rows .row-name', 'els => els.map(e => (e.textContent || "").trim())')


def wait(kind, pg, timeout_ms=8000):
    """等某个请求真的挂到手上了再往下走"""
    for _ in range(int(timeout_ms / 50)):
        if kind in HELD:
            return True
        pg.wait_for_timeout(50)
    return False


def release(kind):
    r = HELD.pop(kind)
    body = ISSUE_BODY.get((kind.split(':')[1], int(kind.split(':')[2])), []) if kind.startswith('issues') else (
        PULL_CLOSED if ':closed:' in kind else PULL_OPEN)
    r.fulfill(status=200, content_type='application/json', headers=CORS, body=json.dumps(body))


def kill(kind):
    """让旧请求以 500 收场：fetch 本身没失败，不会触发 send 里的重试，
    也不会写缓存 —— 这样才能稳定复现「旧请求失败」而不是「重试成功」。"""
    HELD.pop(kind).fulfill(status=500, content_type='application/json', headers=CORS,
                           body=json.dumps({'message': 'server error'}))


def goto_repo(pg):
    """仓库列表 → 详情弹层 → 仓库主页（停在代码页签）"""
    pg.click('.rows > .row .row-name')
    pg.wait_for_timeout(400)
    pg.click('text=仓库主页')
    pg.wait_for_selector('.seg button:has-text("Issues")', timeout=20000)


def run(pw, browser):
    ctx = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                              has_touch=True, is_mobile=True, color_scheme='dark')
    pg = ctx.new_page()
    errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.route('**/api.github.com/**', handler)
    vs.add_account(pg)
    pg.wait_for_selector('.rows > .row', timeout=20000)
    pg.wait_for_timeout(300)

    goto_repo(pg)

    print('— A. Issues：旧首屏晚到 —')
    HOLD.add('issues:open:1')
    pg.click('.seg button:has-text("Issues")')
    check('首屏请求已被挂起', wait('issues:open:1', pg), list(HELD))

    pg.click('.flt-bar .seg button:has-text("已关闭")')
    pg.wait_for_function(
        "() => [...document.querySelectorAll('.rows .row-name')].some(e => e.textContent.includes('已关闭的问题 A'))",
        timeout=15000)
    check('已关闭先渲染出来', titles(pg) == ['已关闭的问题 A', '已关闭的问题 B'], titles(pg))

    release('issues:open:1')
    pg.wait_for_timeout(600)
    check('旧响应晚到不覆盖列表', titles(pg) == ['已关闭的问题 A', '已关闭的问题 B'], titles(pg))

    print('— B. Issues：旧分页晚到 —')
    pg.click('.flt-bar .seg button:has-text("开启中")')
    pg.wait_for_timeout(500)
    check('回到开启中', titles(pg) == ['开启中的问题 A', '开启中的问题 B'], titles(pg))

    HOLD.add('issues:open:2')
    pg.click('.btn.ghost.block')
    check('旧分页请求已挂起', wait('issues:open:2', pg), list(HELD))

    pg.click('.flt-bar .seg button:has-text("已关闭")')
    pg.wait_for_timeout(600)
    HOLD.add('issues:closed:2')
    pg.click('.btn.ghost.block')
    check('新分页请求已挂起', wait('issues:closed:2', pg), list(HELD))

    release('issues:open:2')
    pg.wait_for_timeout(500)
    check('旧分页条目不进新列表', '旧请求第二页 OPEN-P2' not in titles(pg), titles(pg))
    btn = (pg.text_content('.btn.ghost.block') or '').strip()
    check('旧票不清新一轮的 busy（按钮仍是加载中）', btn == '加载中…', btn)

    release('issues:closed:2')
    pg.wait_for_timeout(600)
    check('新分页正常落地', '已关闭第二页' in titles(pg), titles(pg))

    print('— C. PR：旧请求失败 —')
    HOLD.add('pulls:open:1')
    pg.click('.seg button:has-text("PR")')
    check('PR 首屏请求已挂起', wait('pulls:open:1', pg), list(HELD))
    pg.wait_for_selector('.flt-bar', timeout=20000)
    pg.click('.flt-bar .seg button:has-text("已关闭")')
    pg.wait_for_timeout(500)
    kill('pulls:open:1')
    pg.wait_for_timeout(500)
    body_text = pg.evaluate('document.body.innerText')
    # 500 的文案是固定的「GitHub 服务异常，稍后重试」；旧票失效时它不该出现在页面上
    check('PR 旧请求失败不压红字', 'GitHub 服务异常' not in body_text, body_text[-160:])
    check('失败后 PR 列表仍是已关闭', titles(pg) == ['已关闭的 PR A'], titles(pg))

    print('— D. PR：旧首屏晚到 —')
    # 用「全部」这档重新发一次首屏请求：URL 与已缓存的 open / closed 都不同
    HOLD.add('pulls:all:1')
    pg.click('.flt-bar .seg button:has-text("全部")')
    check('PR 首屏请求已挂起', wait('pulls:all:1', pg), list(HELD))
    pg.click('.flt-bar .seg button:has-text("已关闭")')
    pg.wait_for_timeout(600)
    release('pulls:all:1')
    pg.wait_for_timeout(600)
    check('PR 旧响应不覆盖列表', titles(pg) == ['已关闭的 PR A'], titles(pg))

    check('无未捕获异常', not errors, errors[:2])
    ctx.close()


def main():
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        try:
            run(pw, browser)
        finally:
            browser.close()
    passed = sum(1 for r in RESULTS if r)
    print(f'\n竞态验收 {passed}/{len(RESULTS)} 通过')
    return 0 if passed == len(RESULTS) else 1


if __name__ == '__main__':
    raise SystemExit(main())

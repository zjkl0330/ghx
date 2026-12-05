#!/usr/bin/env python3
"""表情回应（Reactions）端到端验收。

要证明：
1. 折叠态不发请求 —— 一屏评论几十条，逐条拉 reactions 会把小时配额烧掉；
2. 展开后按 per_page=100 拉取，45 条里 40 个赞显示 40，而不是默认 30 条里的 25；
3. 点「赞」发 POST、计数 +1、按钮变选中；再点发 DELETE、计数回落、选中态消失；
4. 评论上的表情走 `issues/comments/{id}/reactions`，不是 issue 本体的路径；
5. 反证 A：mock 只在 per_page=100 时返回全量 —— 去掉这个参数就显示 25，断言必挂；
6. 反证 B：DELETE 路径必须带数字 id，带 content 直接 404，界面回滚、选中态不回退。

用法：
    python3 scripts/verify-reactions.py
"""

import importlib.util
import json
import re
import sys
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import sync_playwright

spec = importlib.util.spec_from_file_location('vs', 'scripts/verify-swipe.py')
vs = importlib.util.module_from_spec(spec)
spec.loader.exec_module(vs)

BASE = 'http://127.0.0.1:4173/'
OWNER, REPO, NUM = 'me', 'ghx', 1
CORS = {
    'access-control-allow-origin': '*',
    'access-control-expose-headers': 'x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, x-oauth-scopes, link, etag',
    'x-ratelimit-limit': '5000',
    'x-ratelimit-remaining': '4900',
    'x-ratelimit-reset': '1793800000',
    'x-oauth-scopes': 'repo',
}

PASS, FAIL = 0, 0
CALLS = []


def check(name, cond, detail=''):
    global PASS, FAIL
    if cond:
        PASS += 1
        print(f'  ✓ {name}')
    else:
        FAIL += 1
        print(f'  ✗ {name}  {detail}')


# ── 服务端状态：45 条反应，其中 40 个赞、5 个爱心 ──
def seed():
    out = [{'id': 1000 + i, 'content': '+1', 'user': {'login': f'u{i}'}} for i in range(40)]
    out += [{'id': 2000 + i, 'content': 'heart', 'user': {'login': f'h{i}'}} for i in range(5)]
    return out


REACTIONS = seed()
NEXT_ID = [9000]


ISSUE = {
    'number': NUM, 'title': '导出时文件名带斜杠会断',
    'state': 'open', 'state_reason': None,
    'body': '在标题里输入 `/` 之后，导出的文件名只剩后半段。',
    'user': {'login': 'reporter', 'avatar_url': ''},
    'labels': [], 'assignees': [], 'milestone': None,
    'comments': 1, 'created_at': '2026-11-20T10:00:00Z',
    'updated_at': '2026-11-28T10:00:00Z', 'closed_at': None, 'locked': False,
}

COMMENTS = [{
    'id': 555, 'body': '复现了，只在手表版出现。',
    'user': {'login': 'tester', 'avatar_url': ''},
    'created_at': '2026-11-27T09:00:00Z', 'updated_at': '2026-11-27T09:00:00Z',
}]


def cors_headers():
    return dict(CORS)


def handle(route):
    req = route.request
    u = urlparse(req.url)
    path = re.sub(r'^https://api\.github\.com', '', u.path)
    method = req.method
    CALLS.append((method, path + (('?' + u.query) if u.query else '')))

    def ok(body, status=200):
        route.fulfill(status=status, content_type='application/json',
                      headers=cors_headers(), body=json.dumps(body))

    if path == '/user':
        return ok(vs.USER)
    if path == '/user/repos':
        return ok(vs.REPOS)
    if path == '/notifications':
        return ok([])
    if path == '/rate_limit':
        return ok({'resources': {'core': {'limit': 5000, 'remaining': 4900, 'reset': 1793800000}}})

    # issue 本体
    if path == f'/repos/{OWNER}/{REPO}/issues/{NUM}':
        return ok(ISSUE)
    if path == f'/repos/{OWNER}/{REPO}/issues/{NUM}/comments':
        return ok(COMMENTS)
    if path == f'/repos/{OWNER}/{REPO}/issues/{NUM}/timeline':
        return ok([])
    if path == f'/repos/{OWNER}/{REPO}/issues':
        return ok([ISSUE])
    if path.endswith('/labels') or path.endswith('/milestones') or path.endswith('/collaborators'):
        return ok([])
    if path == f'/repos/{OWNER}/{REPO}':
        return ok(vs.REPOS[0])

    # ── issue 本体的 reactions ──
    base = f'/repos/{OWNER}/{REPO}/issues/{NUM}/reactions'
    cbase = f'/repos/{OWNER}/{REPO}/issues/comments/555/reactions'

    if path == base or path == cbase:
        if method == 'GET':
            per_page = (parse_qs(u.query).get('per_page') or ['30'])[0]
            # 反证 A：只有显式要 100 才给全量；默认 30 条里只有 25 个赞
            body = REACTIONS if per_page == '100' else REACTIONS[:30]
            return ok(body)
        if method == 'POST':
            data = json.loads(req.post_data or '{}')
            row = {'id': NEXT_ID[0], 'content': data.get('content'), 'user': {'login': 'me'}}
            NEXT_ID[0] += 1
            REACTIONS.append(row)
            return ok(row, 201)

    # DELETE 必须是 /reactions/{数字}；带 content 的路径一律 404（反证 B）
    if method == 'DELETE' and (path.startswith(base + '/') or path.startswith(cbase + '/')):
        m = re.match(rf'^(?:{re.escape(base)}|{re.escape(cbase)})/(\d+)$', path)
        if not m:
            return ok({'message': 'Not Found'}, 404)
        rid = int(m.group(1))
        for i, r in enumerate(REACTIONS):
            if r['id'] == rid:
                REACTIONS.pop(i)
                return route.fulfill(status=204, headers=cors_headers(), body='')
        return ok({'message': 'Not Found'}, 404)

    if path.startswith(f'/repos/{OWNER}/'):
        return ok({})
    if path.startswith('/users/'):
        return ok({**vs.USER, 'login': path.split('/')[2]})
    return ok({})


def goto_issue(pg):
    """仓库列表 → ghx 仓库主页 → Issues → 第一条 issue 详情"""
    pg.click(f'.rows > .row:has-text("{REPO}") .row-name')
    pg.wait_for_timeout(400)
    pg.click('text=仓库主页')
    pg.wait_for_selector('.seg button:has-text("Issues")', timeout=20000)
    pg.click('.seg button:has-text("Issues")')
    pg.wait_for_selector('.rows > .row', timeout=20000)
    pg.click('.rows > .row')
    pg.wait_for_selector('.detail-title', timeout=20000)


def rx_texts(pg):
    return pg.eval_on_selector_all(
        '.rxwrap > .reactions .rx',
        'els => els.map(e => (e.textContent || "").trim())',
    )


def rx_counts(pg):
    """第一个表情栏（issue 本体）里各胶囊的数字"""
    return pg.eval_on_selector_all(
        '.rxwrap >> nth=0 >> .reactions > .rx .rx-n',
        'els => els.map(e => (e.textContent || "").trim())',
    )


def first_rx(pg, label):
    """issue 本体这一栏里，数字匹配的那颗胶囊（避开展开面板里的同名按钮）"""
    return pg.locator('.rxwrap').nth(0).locator('.reactions > .rx', has_text=label).first


def rx_requests():
    return [c for c in CALLS if '/reactions' in c[1]]


def run(pw, browser):
    ctx = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                              has_touch=True, is_mobile=True, color_scheme='dark')
    pg = ctx.new_page()
    errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.route('**/api.github.com/**', handle)

    vs.add_account(pg)
    pg.wait_for_selector('.rows > .row', timeout=20000)
    goto_issue(pg)
    pg.wait_for_timeout(500)

    print('— A. 折叠态与懒加载 —')
    heads = pg.eval_on_selector_all('.rxwrap', 'els => els.length')
    check('issue 本体 + 一条评论各有一个表情入口', heads == 2, f'{heads} 个')
    texts = rx_texts(pg)
    check('折叠态只有 ☺（两个入口各一个）', texts == ['☺', '☺'], texts)
    check('折叠态没有发 reactions 请求', not rx_requests(), rx_requests())

    print('— B. 展开：per_page=100 才拿到全量 —')
    pg.click('.rxwrap >> nth=0 >> .rx-add')
    pg.wait_for_function(
        "() => document.querySelectorAll('.rxwrap .rx-panel .rx').length >= 8", timeout=15000)
    pg.wait_for_timeout(400)
    get = [c for c in rx_requests() if c[0] == 'GET']
    check('展开后发了一次 GET', len(get) == 1, get)
    check('GET 带 per_page=100', bool(get) and 'per_page=100' in get[0][1], get)
    counts = rx_counts(pg)
    check('40 个赞显示 40（默认只回 30 条）', '40' in counts, counts)
    check('5 个爱心显示 5', '5' in counts, counts)

    print('— C. 点赞 / 取消 —')
    n_react = len(REACTIONS)
    first_rx(pg, '40').click()
    pg.wait_for_timeout(700)
    post = [c for c in rx_requests() if c[0] == 'POST']
    check('点一次发 POST', len(post) == 1, post)
    check('POST 打到 issue 的 reactions', bool(post) and post[0][1].endswith(f'/issues/{NUM}/reactions'), post)
    check('计数从 40 变 41', '41' in rx_counts(pg), rx_counts(pg))
    on = pg.eval_on_selector('.rxwrap >> nth=0 >> .reactions > .rx:has-text("41")',
                             'e => e.classList.contains("on")')
    check('按钮变选中', on is True, on)
    check('服务端多了一条', len(REACTIONS) == n_react + 1, len(REACTIONS))

    first_rx(pg, '41').click()
    pg.wait_for_timeout(700)
    dels = [c for c in rx_requests() if c[0] == 'DELETE']
    check('再点一次发 DELETE', len(dels) == 1, dels)
    check('DELETE 路径带数字 id', bool(dels) and re.search(r'/reactions/\d+$', dels[0][1]), dels)
    check('计数回到 40', '40' in rx_counts(pg) and '41' not in rx_counts(pg), rx_counts(pg))
    check('服务端删回原样', len(REACTIONS) == n_react, len(REACTIONS))

    print('— D. 评论走 comments 路径 —')
    pg.click('.rxwrap >> nth=1 >> .rx-add')
    pg.wait_for_timeout(700)
    cget = [c for c in rx_requests() if c[0] == 'GET' and '/issues/comments/555/reactions' in c[1]]
    check('评论 reactions 走 issues/comments/{id}', len(cget) == 1, rx_requests()[-3:])
    check('评论展开出 8 个可选表情',
          pg.eval_on_selector_all('.rxwrap >> nth=1 >> .rx-panel .rx', 'els => els.length') == 8)

    print('— E. 失败回滚 —')
    # 先正常点一个赞，让「我的」那条存在；再把 DELETE 全改成 500
    first_rx(pg, '40').click()
    pg.wait_for_timeout(600)
    before = len(REACTIONS)
    check('准备：已点赞，计数 41', '41' in rx_counts(pg), rx_counts(pg))

    pg.unroute('**/api.github.com/**')
    pg.route('**/api.github.com/**', handle_fail_delete)

    first_rx(pg, '41').click()
    pg.wait_for_timeout(900)
    check('DELETE 失败时计数回滚到 41', '41' in rx_counts(pg), rx_counts(pg))
    still = pg.eval_on_selector('.rxwrap >> nth=0 >> .reactions > .rx:has-text("41")',
                                'e => e.classList.contains("on")')
    check('DELETE 失败时仍保持选中', still is True, still)
    check('DELETE 失败时服务端没删', len(REACTIONS) == before, len(REACTIONS))

    check('无未捕获异常', not errors, errors[:2])
    ctx.close()


def handle_fail_delete(route):
    """所有 DELETE 都 500，其余照常；用来验证乐观更新的回滚"""
    req = route.request
    path = urlparse(req.url).path
    if req.method == 'DELETE' and '/reactions/' in path:
        CALLS.append(('DELETE', path))
        return route.fulfill(status=500, content_type='application/json',
                             headers=cors_headers(), body=json.dumps({'message': 'boom'}))
    return handle(route)


def main():
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        try:
            run(pw, browser)
        finally:
            browser.close()
    print(f'\n通过 {PASS} · 失败 {FAIL}')
    sys.exit(1 if FAIL else 0)


if __name__ == '__main__':
    main()

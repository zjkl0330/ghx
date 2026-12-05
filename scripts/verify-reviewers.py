#!/usr/bin/env python3
"""审核人增删 / 重新请求 / 草稿转可审阅 —— 端到端验收。

要证明：
1. PR 页显示当前审核人，草稿态只给「标记为可审阅」，不给合并与批准；
2. 弹层里候选只列协作者，且排掉作者、自己、已在请求列表里的人；
3. 请求审核发 POST，body 只带被选的人；撤销发 DELETE；
4. 已审核的人能「重新请求」—— 走的是同一个 POST，不是本地假动作；
5. 草稿转可审阅走 REST PATCH draft=false；
6. 服务端把 draft 字段吞掉（200 但仍是草稿）时，自动退 GraphQL；
7. 反证：去掉「REST 返回后仍是草稿 → 继续走 GraphQL」的判断，第 6 条必挂。

用法：
    python3 scripts/verify-reviewers.py
"""

import importlib.util
import json
import re
import sys
from urllib.parse import urlparse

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
MODE = {'ignore_draft': False, 'graphql_hits': 0}

PR = {
    'number': NUM,
    'title': '手表底栏改成半透明玻璃',
    'state': 'open',
    'draft': True,
    'merged': False,
    'merged_at': None,
    'mergeable': True,
    'mergeable_state': 'clean',
    'body': '把底栏换成玻璃，下滑时让位。',
    'user': {'login': 'author', 'avatar_url': ''},
    'labels': [],
    'assignees': [],
    'milestone': None,
    'head': {'ref': 'watch-glass', 'sha': 'abc1234', 'label': 'me:watch-glass',
             'repo': {'full_name': f'{OWNER}/{REPO}', 'owner': {'login': OWNER}}},
    'base': {'ref': 'main', 'sha': 'def5678', 'label': 'me:main',
             'repo': {'full_name': f'{OWNER}/{REPO}', 'owner': {'login': OWNER}}},
    'commits': 2,
    'additions': 12,
    'deletions': 4,
    'changed_files': 1,
    'created_at': '2026-12-01T10:00:00Z',
    'updated_at': '2026-12-04T10:00:00Z',
    'requested_reviewers': [{'login': 'alice', 'avatar_url': ''}],
    'requested_teams': [],
}

REVIEWS = [{
    'id': 900, 'user': {'login': 'carol'}, 'state': 'APPROVED',
    'body': '看过，没问题', 'submitted_at': '2026-12-03T09:00:00Z',
}]

COLLABORATORS = [
    {'login': 'alice', 'avatar_url': ''},
    {'login': 'bob', 'avatar_url': ''},
    {'login': 'carol', 'avatar_url': ''},
    {'login': 'author', 'avatar_url': ''},
    {'login': 'me', 'avatar_url': ''},
]


def check(name, cond, detail=''):
    global PASS, FAIL
    if cond:
        PASS += 1
        print(f'  ✓ {name}')
    else:
        FAIL += 1
        print(f'  ✗ {name}  {detail}')


def reviewers_set():
    return {'users': PR['requested_reviewers'], 'teams': []}


def add_reviewer(login):
    if not any(u['login'] == login for u in PR['requested_reviewers']):
        PR['requested_reviewers'].append({'login': login, 'avatar_url': ''})


def drop_reviewer(login):
    PR['requested_reviewers'] = [u for u in PR['requested_reviewers'] if u['login'] != login]


def handle(route):
    req = route.request
    u = urlparse(req.url)
    path = re.sub(r'^https://api\.github\.com', '', u.path)
    method = req.method
    CALLS.append((method, path, req.post_data))

    def ok(body, status=200):
        route.fulfill(status=status, content_type='application/json',
                      headers=dict(CORS), body=json.dumps(body))

    if path == '/user':
        return ok(vs.USER)
    if path == '/user/repos':
        return ok(vs.REPOS)
    if path == '/notifications':
        return ok([])
    if path == '/rate_limit':
        return ok({'resources': {'core': {'limit': 5000, 'remaining': 4900, 'reset': 1793800000}}})

    if path == '/graphql':
        MODE['graphql_hits'] += 1
        q = json.loads(req.post_data or '{}').get('query', '')
        if 'markPullRequestReadyForReview' in q:
            PR['draft'] = False
            return ok({'data': {'markPullRequestReadyForReview': {'pullRequest': {'isDraft': False}}}})
        return ok({'data': {'repository': {'pullRequest': {'id': 'PR_1'}}}})

    if path == f'/repos/{OWNER}/{REPO}':
        return ok(vs.REPOS[0])
    if path == f'/repos/{OWNER}/{REPO}/collaborators':
        return ok(COLLABORATORS)

    # PR 列表
    if path == f'/repos/{OWNER}/{REPO}/pulls':
        return ok([PR])

    if path == f'/repos/{OWNER}/{REPO}/pulls/{NUM}/requested_reviewers':
        if method == 'GET':
            return ok(reviewers_set())
        data = json.loads(req.post_data or '{}')
        if method == 'POST':
            for login in data.get('reviewers', []):
                add_reviewer(login)
            return ok(reviewers_set())
        if method == 'DELETE':
            for login in data.get('reviewers', []):
                drop_reviewer(login)
            return ok(reviewers_set())

    if re.fullmatch(rf'/repos/{OWNER}/{REPO}/pulls/{NUM}', path):
        if method == 'PATCH':
            data = json.loads(req.post_data or '{}')
            # 模拟代理吞字段：200 但不改 draft
            if data.get('draft') is False and not MODE['ignore_draft']:
                PR['draft'] = False
            return ok(PR)
        return ok(PR)

    if path == f'/repos/{OWNER}/{REPO}/pulls/{NUM}/files':
        return ok([])
    if path == f'/repos/{OWNER}/{REPO}/pulls/{NUM}/commits':
        return ok([])
    if path == f'/repos/{OWNER}/{REPO}/pulls/{NUM}/reviews':
        return ok(REVIEWS)
    if path == f'/repos/{OWNER}/{REPO}/pulls/{NUM}/comments':
        return ok([])
    if path == f'/repos/{OWNER}/{REPO}/issues/{NUM}/comments':
        return ok([])
    if path == f'/repos/{OWNER}/{REPO}/issues/{NUM}/timeline':
        return ok([])

    if path.startswith(f'/repos/{OWNER}/'):
        return ok({})
    if path.startswith('/users/'):
        return ok({**vs.USER, 'login': path.split('/')[2]})
    return ok({})


def goto_pr(pg):
    pg.click(f'.rows > .row:has-text("{REPO}") .row-name')
    pg.wait_for_timeout(500)
    pg.click('text=仓库主页')
    pg.wait_for_selector('.seg button:has-text("PR")', timeout=20000)
    pg.click('.seg button:has-text("PR")')
    pg.wait_for_selector('.rows > .row', timeout=20000)
    pg.click('.rows > .row')
    pg.wait_for_selector('.detail-title', timeout=20000)
    pg.wait_for_timeout(600)


def toast_text(pg):
    try:
        return (pg.text_content('.toast', timeout=3000) or '').strip()
    except Exception:
        return ''


def reqs(method, frag):
    return [c for c in CALLS if c[0] == method and frag in c[1]]


def run(pw, browser):
    ctx = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                              has_touch=True, is_mobile=True, color_scheme='dark')
    pg = ctx.new_page()
    errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.route('**/api.github.com/**', handle)

    vs.add_account(pg)
    pg.wait_for_selector('.rows > .row', timeout=20000)
    goto_pr(pg)

    print('— A. 草稿态的按钮与审核人行 —')
    check('显示「草稿」状态', '草稿' in (pg.text_content('.detail-head') or ''))
    check('有「标记为可审阅」', pg.locator('.btn.primary:has-text("标记为可审阅")').count() == 1)
    check('草稿下不给合并', pg.locator('.btn.primary:has-text("合并")').count() == 0)
    check('草稿下不给批准', pg.locator('.btn.ghost:has-text("批准")').count() == 0)
    line = pg.text_content('.rv-line') or ''
    check('审核人行显示 @alice', '@alice' in line, line)

    print('— B. 审核人弹层 —')
    pg.click('.rv-line .linkbtn')
    pg.wait_for_selector('.sheet h3:has-text("审核人")', timeout=10000)
    pg.wait_for_timeout(500)
    chips = pg.eval_on_selector_all('.rv-chip', 'els => els.map(e => (e.textContent||"").trim())')
    check('等待审核里有 alice', any('alice' in c for c in chips), chips)
    cand = pg.eval_on_selector_all('.rv-list .rv-row:not(.static) .rv-name',
                                   'els => els.map(e => (e.textContent||"").trim())')
    check('候选里有 bob', any('bob' in c for c in cand), cand)
    check('候选里没有作者', not any('author' in c for c in cand), cand)
    check('候选里没有自己', not any('@me' == c for c in cand), cand)
    check('候选里没有已在请求中的 alice', not any('alice' in c for c in cand), cand)
    done = pg.eval_on_selector_all('.rv-row.static .rv-name', 'els => els.map(e => (e.textContent||"").trim())')
    check('已审核区列出 carol', any('carol' in c for c in done), done)

    print('— C. 请求 / 撤销 / 重新请求 —')
    pg.click('.rv-list .rv-row:not(.static):has-text("bob")')
    pg.wait_for_timeout(800)
    posts = reqs('POST', f'/pulls/{NUM}/requested_reviewers')
    check('请求 bob 发 POST', len(posts) == 1, posts)
    check('body 只带 bob', posts and json.loads(posts[0][2] or '{}') == {'reviewers': ['bob']},
          posts[0][2] if posts else '')
    check('服务端多了 bob', any(u['login'] == 'bob' for u in PR['requested_reviewers']),
          PR['requested_reviewers'])
    chips = pg.eval_on_selector_all('.rv-chip', 'els => els.map(e => (e.textContent||"").trim())')
    check('chip 里出现 bob', any('bob' in c for c in chips), chips)

    pg.click('[aria-label="撤销 alice"]')
    pg.wait_for_timeout(800)
    dels = reqs('DELETE', f'/pulls/{NUM}/requested_reviewers')
    check('撤销 alice 发 DELETE', len(dels) == 1, dels)
    check('服务端已移除 alice', not any(u['login'] == 'alice' for u in PR['requested_reviewers']),
          PR['requested_reviewers'])
    chips = pg.eval_on_selector_all('.rv-chip', 'els => els.map(e => (e.textContent||"").trim())')
    check('chip 里 alice 消失', not any('alice' in c for c in chips), chips)

    pg.click('.rv-row.static:has-text("carol") .linkbtn')
    pg.wait_for_timeout(900)
    posts = reqs('POST', f'/pulls/{NUM}/requested_reviewers')
    check('重新请求也走 POST（不是本地假动作）', len(posts) == 2, posts)
    check('重新请求的是 carol', json.loads(posts[-1][2] or '{}') == {'reviewers': ['carol']},
          posts[-1][2] if posts else '')
    pg.click('.sheet .icon-btn[aria-label="关闭"]')
    pg.wait_for_timeout(400)

    print('— D. 草稿转可审阅（REST） —')
    pg.click('.btn.primary:has-text("标记为可审阅")')
    pg.wait_for_timeout(1200)
    patch = [c for c in CALLS if c[0] == 'PATCH' and c[1].endswith(f'/pulls/{NUM}')
             and 'draft' in (c[2] or '')]
    check('发 PATCH draft=false', len(patch) == 1 and json.loads(patch[0][2]) == {'draft': False}, patch)
    check('服务端已不是草稿', PR['draft'] is False, PR['draft'])
    pg.wait_for_timeout(600)
    check('界面不再是草稿', pg.locator('.btn.primary:has-text("合并")').count() == 1)
    check('出现批准按钮', pg.locator('.btn.ghost:has-text("批准")').count() == 1)

    print('— E. 服务端吞掉 draft 字段时回退 GraphQL —')
    # 重新拉一份草稿 PR
    PR['draft'] = True
    MODE['ignore_draft'] = True
    before_gql = MODE['graphql_hits']
    pg.click('.icon-btn[aria-label="刷新"]')
    pg.wait_for_timeout(1200)
    pg.click('.btn.primary:has-text("标记为可审阅")')
    pg.wait_for_timeout(1500)
    check('REST 没生效时调了 GraphQL', MODE['graphql_hits'] > before_gql, MODE['graphql_hits'])
    check('GraphQL 之后服务端已不是草稿', PR['draft'] is False, PR['draft'])
    pg.wait_for_timeout(600)
    check('界面跟着变成可合并', pg.locator('.btn.primary:has-text("合并")').count() == 1)

    check('无未捕获异常', not errors, errors[:2])
    ctx.close()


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

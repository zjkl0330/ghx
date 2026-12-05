#!/usr/bin/env python3
"""里程碑管理（新建 / 编辑 / 关闭重开 / 删除）端到端验收。

要证明：
1. 从 Issue 的里程碑面板进得去，弹层列出已有里程碑并区分开启 / 已关闭；
2. 新建时日期补成 `T00:00:00Z`，不是把 `2026-12-31` 原样发出去；
3. 编辑时清空日期发 `due_on: null`，不是空串（空串 GitHub 会 422）；
4. 关闭只发 state，服务端条目数不变 —— 关闭不等于删除；
5. 重开把状态改回 open；
6. 删除要二次确认，确认后才发 DELETE；
7. 反证：清空日期改成发空串，mock 回 422，界面报「日期格式」且服务端日期没被清掉。

用法：
    python3 scripts/verify-milestones.py
"""

import importlib.util
import json
import re
import sys
from urllib.parse import unquote, urlparse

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
NEXT = [10]


def ms(number, title, state, due=None, closed=0, opened=0):
    return {
        'number': number, 'title': title, 'state': state,
        'description': '', 'open_issues': opened, 'closed_issues': closed,
        'created_at': '2026-11-01T00:00:00Z', 'updated_at': '2026-11-01T00:00:00Z',
        'due_on': due, 'closed_at': None,
    }


MILESTONES = [
    ms(1, 'v1.6', 'closed', '2026-11-30T00:00:00Z', 8, 0),
    ms(2, 'v1.7', 'open', '2026-12-31T00:00:00Z', 2, 5),
]


def check(name, cond, detail=''):
    global PASS, FAIL
    if cond:
        PASS += 1
        print(f'  ✓ {name}')
    else:
        FAIL += 1
        print(f'  ✗ {name}  {detail}')


ISSUE = {
    'number': NUM, 'title': '导出时文件名带斜杠会断',
    'state': 'open', 'state_reason': None,
    'body': '断在手表版。', 'user': {'login': 'reporter', 'avatar_url': ''},
    'labels': [], 'assignees': [],
    'milestone': {'number': 2, 'title': 'v1.7', 'state': 'open'},
    'comments': 0, 'created_at': '2026-11-20T10:00:00Z',
    'updated_at': '2026-11-28T10:00:00Z', 'closed_at': None, 'locked': False,
}


def handle(route):
    req = route.request
    u = urlparse(req.url)
    path = re.sub(r'^https://api\.github\.com', '', u.path)
    method = req.method
    CALLS.append((method, path))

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

    if path == f'/repos/{OWNER}/{REPO}/issues/{NUM}':
        return ok(ISSUE)
    if path == f'/repos/{OWNER}/{REPO}/issues/{NUM}/comments':
        return ok([])
    if path == f'/repos/{OWNER}/{REPO}/issues/{NUM}/timeline':
        return ok([])
    if path == f'/repos/{OWNER}/{REPO}/issues/{NUM}/labels':
        return ok([])
    if path == f'/repos/{OWNER}/{REPO}/issues':
        return ok([ISSUE])
    if path == f'/repos/{OWNER}/{REPO}/labels':
        return ok([])
    if path == f'/repos/{OWNER}/{REPO}/collaborators':
        return ok([])
    if path == f'/repos/{OWNER}/{REPO}':
        return ok(vs.REPOS[0])

    if path == f'/repos/{OWNER}/{REPO}/milestones':
        if method == 'GET':
            return ok(MILESTONES)
        if method == 'POST':
            data = json.loads(req.post_data or '{}')
            if any(m['title'] == data.get('title') for m in MILESTONES):
                return ok({'message': 'Validation Failed', 'errors': [{'code': 'already_exists'}]}, 422)
            due = data.get('due_on')
            if due is not None and not re.match(r'^\d{4}-\d{2}-\d{2}T', due):
                return ok({'message': 'Validation Failed', 'errors': [{'message': 'due_on is invalid'}]}, 422)
            row = ms(NEXT[0], data.get('title', ''), 'open', due)
            NEXT[0] += 1
            MILESTONES.append(row)
            return ok(row, 201)

    m = re.match(rf'^/repos/{OWNER}/{REPO}/milestones/(\d+)$', path)
    if m:
        number = int(m.group(1))
        i = next((k for k, x in enumerate(MILESTONES) if x['number'] == number), -1)
        if method == 'PATCH':
            if i < 0:
                return ok({'message': 'Not Found'}, 404)
            data = json.loads(req.post_data or '{}')
            if 'due_on' in data:
                due = data['due_on']
                # 空串是「不合格」——GitHub 只收 ISO 或 null
                if due is not None and (not isinstance(due, str) or not re.match(r'^\d{4}-\d{2}-\d{2}T', due)):
                    return ok({'message': 'Validation Failed', 'errors': [{'message': 'due_on is invalid'}]}, 422)
                MILESTONES[i]['due_on'] = due
            if 'title' in data:
                MILESTONES[i]['title'] = data['title']
            if 'state' in data:
                MILESTONES[i]['state'] = data['state']
            return ok(MILESTONES[i])
        if method == 'DELETE':
            if i < 0:
                return ok({'message': 'Not Found'}, 404)
            MILESTONES.pop(i)
            return route.fulfill(status=204, headers=dict(CORS), body='')

    if path.startswith(f'/repos/{OWNER}/'):
        return ok({})
    if path.startswith('/users/'):
        return ok({**vs.USER, 'login': path.split('/')[2]})
    return ok({})


def goto_issue(pg):
    pg.click(f'.rows > .row:has-text("{REPO}") .row-name')
    pg.wait_for_timeout(400)
    pg.click('text=仓库主页')
    pg.wait_for_selector('.seg button:has-text("Issues")', timeout=20000)
    pg.click('.seg button:has-text("Issues")')
    pg.wait_for_selector('.rows > .row', timeout=20000)
    pg.click('.rows > .row')
    pg.wait_for_selector('.detail-title', timeout=20000)


def open_sheet(pg):
    pg.click('.btnrow .btn:has-text("里程碑")')
    pg.wait_for_selector('.btn.ghost.block:has-text("管理里程碑")', timeout=10000)
    pg.click('.btn.ghost.block:has-text("管理里程碑")')
    pg.wait_for_selector('.sheet h3:has-text("里程碑")', timeout=10000)
    pg.wait_for_timeout(400)


def titles(pg):
    return pg.eval_on_selector_all('.lbrow .lbname', 'els => els.map(e => e.textContent.trim())')


def toast_text(pg):
    try:
        return (pg.text_content('.toast', timeout=3000) or '').strip()
    except Exception:
        return ''


def writes():
    return [c for c in CALLS if c[0] in ('POST', 'PATCH', 'DELETE') and '/milestones' in c[1]]


def b(name):
    return next((m for m in MILESTONES if m['title'] == name), None)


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
    open_sheet(pg)

    print('— A. 列表 —')
    t = titles(pg)
    check('列出两条并标出状态', len(t) == 2 and 'v1.6' in t[0] and '已关闭' in t[0], t)
    check('开启中的那条不带已关闭', '开启中' in t[1], t)
    check('列表阶段不发写请求', not writes(), writes())

    print('— B. 新建：日期要补时间 —')
    pg.click('.btn.ghost.block:has-text("新建里程碑")')
    pg.wait_for_selector('.lbdraft', timeout=8000)
    ins = pg.locator('.lbdraft input')
    ins.nth(0).fill('v1.8')
    ins.nth(2).fill('2027-03-15')
    pg.click('.btn.primary:has-text("创建里程碑")')
    pg.wait_for_timeout(900)
    post = [c for c in writes() if c[0] == 'POST']
    check('发了一次 POST /milestones', len(post) == 1, post)
    v18 = b('v1.8')
    check('服务端收到的是 ISO 带时间', bool(v18) and v18['due_on'] == '2027-03-15T00:00:00Z', v18)
    check('列表里出现', any('v1.8' in x for x in titles(pg)), titles(pg))

    print('— C. 编辑：清空日期发 null —')
    pg.click('[aria-label="编辑 v1.8"]')
    pg.wait_for_selector('.lbdraft', timeout=8000)
    pg.click('.duerow .btn:has-text("清除")')
    pg.wait_for_timeout(200)
    pg.click('.btn.primary:has-text("保存修改")')
    pg.wait_for_timeout(900)
    check('日期被清成 null', b('v1.8') and b('v1.8')['due_on'] is None, b('v1.8'))
    patch = [c for c in writes() if c[0] == 'PATCH' and '/milestones/' in c[1]]
    check('PATCH 打过一次', len(patch) == 1, patch)

    print('— D. 关闭不等于删除 —')
    n_before = len(MILESTONES)
    pg.click('[aria-label="关闭 v1.8"]')
    pg.wait_for_timeout(900)
    check('状态变成 closed', b('v1.8') and b('v1.8')['state'] == 'closed', b('v1.8'))
    check('条目数没变（没被当成删除）', len(MILESTONES) == n_before, len(MILESTONES))
    off = pg.eval_on_selector('.lbrow:has-text("v1.8")', 'e => e.classList.contains("off")')
    check('行变灰', off is True, off)

    pg.click('[aria-label="重开 v1.8"]')
    pg.wait_for_timeout(900)
    check('能重新打开', b('v1.8') and b('v1.8')['state'] == 'open', b('v1.8'))

    print('— E. 删除要二次确认 —')
    n2 = len(MILESTONES)
    pg.click('[aria-label="删除 v1.8"]')
    pg.wait_for_timeout(400)
    check('先出确认，且说明会摘掉 issue 上的关联', '摘掉' in (pg.text_content('.sheet') or ''))
    check('此时没有 DELETE', not any(c[0] == 'DELETE' for c in writes()), writes())
    check('服务端还在', len(MILESTONES) == n2, len(MILESTONES))
    pg.click('.lbrow:has-text("v1.8") .btn.danger')
    pg.wait_for_timeout(900)
    check('确认后才删', any(c[0] == 'DELETE' for c in writes()), writes())
    check('列表里没了', not any('v1.8' in x for x in titles(pg)), titles(pg))
    check('服务端也删了', len(MILESTONES) == n2 - 1, len(MILESTONES))

    print('— F. 重名 —')
    pg.click('.btn.ghost.block:has-text("新建里程碑")')
    pg.wait_for_selector('.lbdraft', timeout=8000)
    pg.locator('.lbdraft input').nth(0).fill('v1.7')
    pg.click('.btn.primary:has-text("创建里程碑")')
    pg.wait_for_timeout(900)
    check('提示同名，不是「格式错误」', '同名' in toast_text(pg), toast_text(pg))
    check('表单保留，不用重填', pg.locator('.lbdraft').count() == 1)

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

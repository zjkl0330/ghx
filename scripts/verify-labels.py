#!/usr/bin/env python3
"""标签管理（新建 / 改名 / 改色 / 删除）端到端验收。

要证明：
1. 从 Issue 的标签面板进得去，弹层列出仓库已有标签；
2. 新建：发 POST /labels，颜色从色板点选后不带 `#`，列表立刻出现；
3. 改名：走 PATCH 的 `new_name`，不是「新建一个再删旧的」；
4. 颜色非法在前端就拦住，不发请求（发出去只会吃 422）；
5. 删除必须二次确认：点垃圾桶只出提示，再点「删除」才发 DELETE；
6. 403 说清是 write 权限问题，不是网络错误；
7. 反证：把「点垃圾桶直接删」写回去，第 5 条的「先出提示、此时服务端未变」必挂。

用法：
    python3 scripts/verify-labels.py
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
LABELS = [
    {'name': 'bug', 'color': 'd73a4a', 'description': '确认是缺陷'},
    {'name': 'enhancement', 'color': 'a2eeef', 'description': ''},
]
MODE = {'fail_write': False}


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
    'body': '在标题里输入 `/` 之后，导出的文件名只剩后半段。',
    'user': {'login': 'reporter', 'avatar_url': ''},
    'labels': [{'name': 'bug', 'color': 'd73a4a', 'description': '确认是缺陷'}],
    'assignees': [], 'milestone': None, 'comments': 0,
    'created_at': '2026-11-20T10:00:00Z', 'updated_at': '2026-11-28T10:00:00Z',
    'closed_at': None, 'locked': False,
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
    if path == f'/repos/{OWNER}/{REPO}/milestones':
        return ok([])
    if path == f'/repos/{OWNER}/{REPO}/collaborators':
        return ok([])
    if path == f'/repos/{OWNER}/{REPO}':
        return ok(vs.REPOS[0])

    # ── 标签集合 ──
    if path == f'/repos/{OWNER}/{REPO}/labels':
        if method == 'GET':
            return ok(LABELS)
        if method == 'POST':
            if MODE['fail_write']:
                return ok({'message': 'Resource not accessible by personal access token'}, 403)
            data = json.loads(req.post_data or '{}')
            if any(l['name'] == data.get('name') for l in LABELS):
                return ok({'message': 'Validation Failed', 'errors': [{'code': 'already_exists'}]}, 422)
            row = {'name': data['name'], 'color': data['color'],
                   'description': data.get('description', '')}
            LABELS.append(row)
            return ok(row, 201)

    # ── 单个标签：PATCH 改名/改色，DELETE 删除 ──
    m = re.match(rf'^/repos/{OWNER}/{REPO}/labels/(.+)$', path)
    if m:
        from urllib.parse import unquote
        name = unquote(m.group(1))
        i = next((k for k, l in enumerate(LABELS) if l['name'] == name), -1)
        if method == 'PATCH':
            if MODE['fail_write']:
                return ok({'message': 'Resource not accessible by personal access token'}, 403)
            if i < 0:
                return ok({'message': 'Not Found'}, 404)
            data = json.loads(req.post_data or '{}')
            if 'new_name' in data:
                LABELS[i]['name'] = data['new_name']
            if 'color' in data:
                LABELS[i]['color'] = data['color']
            if 'description' in data:
                LABELS[i]['description'] = data['description']
            return ok(LABELS[i])
        if method == 'DELETE':
            if MODE['fail_write']:
                return ok({'message': 'Resource not accessible by personal access token'}, 403)
            if i < 0:
                return ok({'message': 'Not Found'}, 404)
            LABELS.pop(i)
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
    pg.click('.btnrow .btn:has-text("标签")')
    pg.wait_for_selector('.btn.ghost.block:has-text("管理标签")', timeout=10000)
    pg.click('.btn.ghost.block:has-text("管理标签")')
    pg.wait_for_selector('.sheet h3:has-text("标签")', timeout=10000)
    pg.wait_for_timeout(400)


def names(pg):
    return pg.eval_on_selector_all('.lbrow .lbname', 'els => els.map(e => e.textContent.trim())')


def toast_text(pg):
    try:
        return (pg.text_content('.toast', timeout=3000) or '').strip()
    except Exception:
        return ''


def writes():
    return [c for c in CALLS if c[0] in ('POST', 'PATCH', 'DELETE') and '/labels' in c[1]]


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
    check('弹层列出已有标签', names(pg) == ['bug', 'enhancement'], names(pg))
    check('列表阶段不发写请求', not writes(), writes())

    print('— B. 新建 —')
    pg.click('.btn.ghost.block:has-text("新建标签")')
    pg.wait_for_selector('.lbdraft', timeout=8000)
    inputs = pg.locator('.lbdraft input')
    inputs.nth(0).fill('needs-triage')
    pg.click('.swatches .swatch >> nth=2')          # fbca04
    inputs.nth(2).fill('等维护者看')
    pg.click('.btn.primary:has-text("创建标签")')
    pg.wait_for_timeout(900)
    post = [c for c in writes() if c[0] == 'POST']
    check('发了一次 POST /labels', len(post) == 1 and post[0][1] == f'/repos/{OWNER}/{REPO}/labels', post)
    check('新标签出现在列表', 'needs-triage' in names(pg), names(pg))
    check('服务端也有', any(l['name'] == 'needs-triage' for l in LABELS), LABELS and [l['name'] for l in LABELS])
    tri = next((l for l in LABELS if l['name'] == 'needs-triage'), {})
    check('颜色是点选的那一格（不带 #）', tri.get('color') == 'fbca04', tri)
    check('描述一并提交', tri.get('description') == '等维护者看', tri)

    print('— C. 改名 —')
    pg.click('[aria-label="编辑 needs-triage"]')
    pg.wait_for_selector('.lbdraft', timeout=8000)
    pg.locator('.lbdraft input').nth(0).fill('triage')
    pg.click('.btn.primary:has-text("保存修改")')
    pg.wait_for_timeout(900)
    patch = [c for c in writes() if c[0] == 'PATCH']
    check('PATCH 打到旧名字上', bool(patch) and patch[0][1].endswith('/labels/needs-triage'), patch)
    check('改的是 new_name，不是新建', any(l['name'] == 'triage' for l in LABELS) and not any(l['name'] == 'needs-triage' for l in LABELS),
          [l['name'] for l in LABELS])
    check('列表跟着变', 'triage' in names(pg) and 'needs-triage' not in names(pg), names(pg))

    print('— D. 非法颜色在前端拦住 —')
    before = len(writes())
    pg.click('.btn.ghost.block:has-text("新建标签")')
    pg.wait_for_selector('.lbdraft', timeout=8000)
    pg.locator('.lbdraft input').nth(0).fill('bad-color')
    pg.locator('.swatch-hex').fill('not-a-color')
    pg.click('.btn.primary:has-text("创建标签")')
    pg.wait_for_timeout(700)
    check('没有发出写请求', len(writes()) == before, writes()[before:])
    check('提示要 6 位十六进制', '6 位十六进制' in toast_text(pg), toast_text(pg))
    pg.click('.lbdraft .btn.ghost')
    pg.wait_for_timeout(300)

    print('— E. 删除要二次确认 —')
    n_before = len(LABELS)
    pg.click('[aria-label="删除 triage"]')
    pg.wait_for_timeout(500)
    check('先出确认提示', '摘掉' in (pg.text_content('.sheet') or '') or '不能撤销' in (pg.text_content('.sheet') or ''))
    check('此时还没有发 DELETE', not any(c[0] == 'DELETE' for c in writes()), writes())
    check('服务端也还没删', len(LABELS) == n_before, len(LABELS))
    pg.click('.lbrow:has-text("triage") .btn.danger')
    pg.wait_for_timeout(900)
    check('确认后才发 DELETE', any(c[0] == 'DELETE' and c[1].endswith('/labels/triage') for c in writes()), writes())
    check('列表里没了', 'triage' not in names(pg), names(pg))
    check('服务端也删了', len(LABELS) == n_before - 1, len(LABELS))

    print('— F. 403 说清是权限 —')
    MODE['fail_write'] = True
    pg.click('.btn.ghost.block:has-text("新建标签")')
    pg.wait_for_selector('.lbdraft', timeout=8000)
    pg.locator('.lbdraft input').nth(0).fill('no-perm')
    pg.click('.btn.primary:has-text("创建标签")')
    pg.wait_for_timeout(900)
    check('提示 write 权限，而不是「网络错误」', 'write 权限' in toast_text(pg), toast_text(pg))
    check('失败后表单还在，不用重填', pg.locator('.lbdraft').count() == 1)
    MODE['fail_write'] = False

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

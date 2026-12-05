#!/usr/bin/env python3
"""行内评论 + 提交评论 —— 端到端验收。

要证明：
1. 已有行内评论贴在正确的行下（按 path + line + side 对齐，不是按顺序铺）；
2. 新增行评论带 line=新文件行号、side=RIGHT、commit_id=head sha；
3. 删除行评论带 line=旧文件行号、side=LEFT —— 拿新行号发删除行会 422；
4. 回复走 `/pulls/{n}/comments/{id}/replies`，不再带行号；
5. 提交评论在提交详情页，走 `/commits/{sha}/comments`，与 issue 评论完全分开；
6. 反证：把删除行也算进新文件行号，第 3 条必挂。

用法：
    python3 scripts/verify-inline.py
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
SHA = 'abc1234'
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

PATCH = '\n'.join([
    '@@ -1,3 +1,4 @@',
    ' line one',
    '-old line',
    '+new line',
    '+extra line',
])

PR = {
    'number': NUM,
    'title': '底栏玻璃效果',
    'state': 'open',
    'draft': False,
    'merged': False,
    'merged_at': None,
    'mergeable': True,
    'mergeable_state': 'clean',
    'body': '改一下底栏。',
    'user': {'login': 'author', 'avatar_url': ''},
    'labels': [],
    'assignees': [],
    'milestone': None,
    'head': {'ref': 'glass', 'sha': SHA, 'label': f'me:glass',
             'repo': {'full_name': f'{OWNER}/{REPO}', 'owner': {'login': OWNER}}},
    'base': {'ref': 'main', 'sha': 'def5678', 'label': 'me:main',
             'repo': {'full_name': f'{OWNER}/{REPO}', 'owner': {'login': OWNER}}},
    'commits': 1,
    'additions': 2,
    'deletions': 1,
    'changed_files': 1,
    'created_at': '2026-12-01T10:00:00Z',
    'updated_at': '2026-12-04T10:00:00Z',
    'requested_reviewers': [],
}

FILES = [{
    'filename': 'src/a.ts', 'status': 'modified',
    'additions': 2, 'deletions': 1, 'changes': 3, 'patch': PATCH,
}]

COMMITS = [{'sha': SHA, 'commit': {'message': '调整底栏', 'author': {'name': 'me', 'date': '2026-12-04T10:00:00Z'}},
            'author': {'login': 'me'}}]

# 初始行内评论：挂在新增行（新文件第 2 行）
INLINE = [{
    'id': 501, 'body': '这个颜色对比度不够',
    'user': {'login': 'carol', 'avatar_url': ''},
    'path': 'src/a.ts', 'line': 2, 'original_line': 2, 'side': 'RIGHT',
    'commit_id': SHA, 'created_at': '2026-12-03T09:00:00Z',
    'in_reply_to_id': None, 'pull_request_review_id': 77,
}]

COMMIT_COMMENTS = []
NEXT_ID = {'v': 600}


def check(name, cond, detail=''):
    global PASS, FAIL
    if cond:
        PASS += 1
        print(f'  ✓ {name}')
    else:
        FAIL += 1
        print(f'  ✗ {name}  {detail}')


def handle(route):
    req = route.request
    u = urlparse(req.url)
    raw_path = re.sub(r'^https://api\.github\.com', '', u.path)
    path = raw_path.split('?')[0]
    method = req.method
    CALLS.append((method, raw_path, req.post_data))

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

    if path == f'/repos/{OWNER}/{REPO}':
        return ok(vs.REPOS[0])
    if path == f'/repos/{OWNER}/{REPO}/collaborators':
        return ok([])
    if path == f'/repos/{OWNER}/{REPO}/pulls':
        return ok([PR])

    if path == f'/repos/{OWNER}/{REPO}/pulls/{NUM}':
        return ok(PR)
    if path == f'/repos/{OWNER}/{REPO}/pulls/{NUM}/files':
        return ok(FILES)
    if path == f'/repos/{OWNER}/{REPO}/pulls/{NUM}/commits':
        return ok(COMMITS)
    if path == f'/repos/{OWNER}/{REPO}/pulls/{NUM}/reviews':
        return ok([])
    if path == f'/repos/{OWNER}/{REPO}/pulls/{NUM}/requested_reviewers':
        return ok({'users': [], 'teams': []})
    if path == f'/repos/{OWNER}/{REPO}/issues/{NUM}/comments':
        return ok([])
    if path == f'/repos/{OWNER}/{REPO}/issues/{NUM}/timeline':
        return ok([])

    # 行内评论集合
    if path == f'/repos/{OWNER}/{REPO}/pulls/{NUM}/comments':
        if method == 'GET':
            return ok(INLINE)
        if method == 'POST':
            data = json.loads(req.post_data or '{}')
            NEXT_ID['v'] += 1
            row = {
                'id': NEXT_ID['v'], 'body': data.get('body', ''),
                'user': {'login': 'me', 'avatar_url': ''},
                'path': data.get('path'), 'line': data.get('line'),
                'original_line': data.get('line'), 'side': data.get('side'),
                'commit_id': data.get('commit_id'),
                'created_at': '2026-12-05T10:00:00Z',
                'in_reply_to_id': None, 'pull_request_review_id': None,
            }
            INLINE.append(row)
            return ok(row, 201)

    m = re.fullmatch(rf'/repos/{OWNER}/{REPO}/pulls/{NUM}/comments/(\d+)/replies', path)
    if m and method == 'POST':
        root = int(m.group(1))
        data = json.loads(req.post_data or '{}')
        NEXT_ID['v'] += 1
        row = {
            'id': NEXT_ID['v'], 'body': data.get('body', ''),
            'user': {'login': 'me', 'avatar_url': ''},
            'path': 'src/a.ts', 'line': 2, 'original_line': 2, 'side': 'RIGHT',
            'commit_id': SHA, 'created_at': '2026-12-05T11:00:00Z',
            'in_reply_to_id': root, 'pull_request_review_id': None,
        }
        INLINE.append(row)
        return ok(row, 201)

    # 提交详情与提交评论
    if path == f'/repos/{OWNER}/{REPO}/commits/{SHA}':
        return ok({
            'sha': SHA,
            'commit': {'message': '调整底栏\n\n把底栏换成玻璃。', 'author': {'name': 'me', 'date': '2026-12-04T10:00:00Z'}},
            'author': {'login': 'me'},
            'stats': {'additions': 2, 'deletions': 1, 'total': 3},
            'files': [{'filename': 'src/a.ts', 'status': 'modified', 'additions': 2, 'deletions': 1, 'patch': PATCH}],
        })
    if path == f'/repos/{OWNER}/{REPO}/commits/{SHA}/comments':
        if method == 'GET':
            return ok(COMMIT_COMMENTS)
        if method == 'POST':
            data = json.loads(req.post_data or '{}')
            NEXT_ID['v'] += 1
            row = {
                'id': NEXT_ID['v'], 'body': data.get('body', ''),
                'user': {'login': 'me', 'avatar_url': ''},
                'created_at': '2026-12-05T12:00:00Z',
            }
            COMMIT_COMMENTS.append(row)
            return ok(row, 201)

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


def open_diff(pg):
    pg.click('.seg button:has-text("更改")')
    pg.wait_for_selector('.diff-file .diff-head', timeout=10000)
    pg.click('.diff-file .diff-head')
    pg.wait_for_selector('.diff-body .diff-line', timeout=10000)
    pg.wait_for_timeout(300)


def toast_text(pg):
    try:
        return (pg.text_content('.toast', timeout=3000) or '').strip()
    except Exception:
        return ''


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
    open_diff(pg)

    print('— A. 已有评论贴在对的行下 —')
    threads = pg.eval_on_selector_all('.cmt-thread', 'els => els.map(e => (e.textContent||"").trim())')
    check('只有一条线程', len(threads) == 1, len(threads))
    check('线程内容是 carol 那条', '颜色对比度' in (threads[0] if threads else ''), threads)
    # 线程应紧跟在新增行（第 2 行）之后
    after_add = pg.evaluate("""() => {
      const add = [...document.querySelectorAll('.diff-line.add')][0];
      if (!add) return false;
      return !!add.parentElement.querySelector(':scope > .cmt-thread');
    }""")
    check('线程挂在新增行所在的块下', after_add is True, after_add)

    print('— B. 对新增行发表评论 —')
    n_before = len(INLINE)
    pg.click('.diff-line.add >> nth=1')   # extra line，新文件第 3 行
    pg.wait_for_selector('.cmt-ed textarea', timeout=8000)
    pg.fill('.cmt-ed textarea', '这行可以合并上去')
    pg.click('.cmt-ed .btn.primary:has-text("评论")')
    pg.wait_for_timeout(1000)
    posts = [c for c in CALLS if c[0] == 'POST' and c[1].endswith(f'/pulls/{NUM}/comments')]
    check('发表走 POST /pulls/{n}/comments', len(posts) == 1, posts)
    body = json.loads(posts[0][2] or '{}') if posts else {}
    check('path 正确', body.get('path') == 'src/a.ts', body)
    check('line 是新文件第 3 行', body.get('line') == 3, body)
    check('side 是 RIGHT', body.get('side') == 'RIGHT', body)
    check('commit_id 是 head sha', body.get('commit_id') == SHA, body)
    check('服务端多了一条', len(INLINE) == n_before + 1, len(INLINE))
    check('输入框收起', pg.locator('.cmt-ed textarea').count() == 0)

    print('— C. 对删除行发表评论，必须用旧行号 + LEFT —')
    pg.click('.diff-line.del >> nth=0')
    # 软断言：行号或侧别算错时这里打不开，不能直接崩在 wait_for_selector
    opened = True
    try:
        pg.wait_for_selector('.cmt-ed textarea', timeout=4000)
    except Exception:
        opened = False
    check('删除行可以评论（行号没算进新文件）', opened, '点击后没有出现输入框')
    if opened:
        pg.fill('.cmt-ed textarea', '为什么删掉这行')
        pg.click('.cmt-ed .btn.primary:has-text("评论")')
        pg.wait_for_timeout(1000)
        posts = [c for c in CALLS if c[0] == 'POST' and c[1].endswith(f'/pulls/{NUM}/comments')]
        body = json.loads(posts[-1][2] or '{}') if len(posts) > 1 else {}
        check('删除行发第二次 POST', len(posts) == 2, len(posts))
        check('line 用旧文件行号 2', body.get('line') == 2, body)
        check('side 是 LEFT', body.get('side') == 'LEFT', body)

    print('— D. 回复线程 —')
    # 按内容选 501 那条的线程：前面还有删除行评论的线程，按序号选会选错
    pg.click('.cmt-thread:has-text("颜色对比度") .cmt-reply')
    pg.wait_for_selector('.cmt-thread .cmt-ed textarea', timeout=8000)
    pg.fill('.cmt-thread .cmt-ed textarea', '同意，改成 4.5:1')
    pg.click('.cmt-thread .cmt-ed .btn.primary:has-text("回复")')
    pg.wait_for_timeout(900)
    reps = [c for c in CALLS if c[0] == 'POST' and re.search(r'/pulls/\d+/comments/\d+/replies$', c[1])]
    check('回复走 /replies', len(reps) == 1, reps)
    check('回复挂在 501 下', bool(reps) and reps[0][1].endswith('/comments/501/replies'), reps)
    check('回复 body 正确', bool(reps) and json.loads(reps[0][2] or '{}') == {'body': '同意，改成 4.5:1'}, reps)
    check('线程里出现回复',
          '4.5:1' in (pg.text_content('.cmt-thread:has-text("颜色对比度")') or ''))

    print('— E. 提交评论 —')
    pg.click('.seg button:has-text("对话")')
    pg.wait_for_selector('.commitrow.linkable', timeout=10000)
    pg.click('.commitrow.linkable')
    pg.wait_for_selector('.commit-head', timeout=15000)
    pg.wait_for_timeout(500)
    check('提交页有评论区', pg.locator('.comment-form textarea').count() == 1)
    check('初始没有评论', '还没有人评论' in (pg.text_content('.page') or ''))
    pg.fill('.comment-form textarea', '这条提交的说明可以再详细点')
    pg.click('.comment-form .btn.primary:has-text("发送")')
    pg.wait_for_timeout(1000)
    cposts = [c for c in CALLS if c[0] == 'POST' and c[1].endswith(f'/commits/{SHA}/comments')]
    check('走 /commits/{sha}/comments', len(cposts) == 1, cposts)
    check('body 正确', bool(cposts) and json.loads(cposts[0][2] or '{}') == {'body': '这条提交的说明可以再详细点'}, cposts)
    check('不是 issue 评论端点', not any('/issues/' in c[1] for c in cposts), cposts)
    check('服务端多了一条', len(COMMIT_COMMENTS) == 1, len(COMMIT_COMMENTS))
    check('界面出现这条评论', '再详细点' in (pg.text_content('.page') or ''))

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

#!/usr/bin/env python3
"""
对比页的三处修复，都在这儿验：

1. 交换方向后旧结果必须当场清掉 —— 否则新标题下面挂着上一个方向的提交与 diff
2. 慢请求回来不能盖掉新方向 —— 靠请求序号挡住，脚本用两次连续交换逼它
3. GitHub 的硬上限（文件 300 / 提交 250）要有提示 —— 不然用户以为改动就这么多

第 2 条没法在 sync API 里精确制造「慢请求晚到」（route handler 里 sleep 会阻塞
整个事件循环），这里改成「连续交换两次、最终方向必须与标题一致」，能抓到
「后回来的旧响应把内容写反」这一类结果，抓不到纯时序，如实写在报告里。
"""
import json
import re
import sys
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4173/'
OUT = 'docs/screenshots'
OWNER, REPO = 'me', 'ghx'
RESULTS = []


def check(name, cond, detail=''):
    ok = bool(cond)
    RESULTS.append(ok)
    print(('  ✓ ' if ok else '  ✗ ') + name + ('' if ok else f'  → {detail}'))


USER = {
    'login': 'me', 'id': 1, 'name': '我', 'type': 'User', 'avatar_url': '',
    'html_url': 'https://github.com/me', 'public_repos': 1, 'followers': 1,
    'following': 0, 'created_at': '2020-01-01T00:00:00Z',
}


def repo_obj():
    return {
        'id': 7, 'name': REPO, 'full_name': f'{OWNER}/{REPO}',
        'owner': {'login': OWNER, 'avatar_url': ''}, 'private': False,
        'visibility': 'public', 'archived': False, 'disabled': False,
        'description': '测试', 'language': 'TypeScript', 'stargazers_count': 3,
        'forks_count': 0, 'pushed_at': '2026-11-28T10:00:00Z',
        'created_at': '2024-03-09T08:00:00Z', 'updated_at': '2026-11-28T10:00:00Z',
        'default_branch': 'main', 'topics': [], 'license': None, 'homepage': '',
        'subscribers_count': 1,
        'permissions': {'admin': True, 'push': True, 'pull': True},
    }


def commit(i, msg):
    return {'sha': f'{i:040x}', 'commit': {'message': msg, 'author': {'name': '我', 'date': '2026-11-30T10:00:00Z'}}, 'author': {'login': 'me'}}


def file_obj(i, name):
    return {
        'filename': name, 'status': 'modified', 'additions': 3, 'deletions': 1,
        'changes': 4, 'patch': f'@@ -1,2 +1,3 @@\n-old {i}\n+new {i}',
    }


NORMAL = {
    'status': 'ahead', 'ahead_by': 2, 'behind_by': 0, 'total_commits': 2,
    'commits': [commit(1, 'feat: 登录页'), commit(2, 'fix: 闪退')],
    'files': [file_obj(1, 'src/login.ts'), file_obj(2, 'src/app.ts')],
}

BEHIND = {
    'status': 'behind', 'ahead_by': 0, 'behind_by': 2, 'total_commits': 0,
    'commits': [], 'files': [],
}

# 截断场景：文件正好 300 个（顶到上限），提交实到 250 条但总数 400
BIG = {
    'status': 'diverged', 'ahead_by': 400, 'behind_by': 5, 'total_commits': 400,
    'commits': [commit(1000 + i, f'big commit {i}') for i in range(250)],
    'files': [file_obj(100 + i, f'src/gen/f{i}.ts') for i in range(300)],
}

MODE = {'big': False}


def handle(route):
    url = route.request.url
    path = re.sub(r'^https://api\.github\.com', '', urlparse(url).path)

    def ok(body, status=200):
        route.fulfill(
            status=status, content_type='application/json',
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
    if path in ('/user/repos', '/user/starred'):
        return ok([repo_obj()])
    if path == '/notifications':
        return ok([])
    if path == '/rate_limit':
        return ok({'resources': {'core': {'limit': 5000, 'remaining': 4900, 'reset': 1793800000}}})
    m = re.match(rf'^/repos/{OWNER}/{REPO}/branches$', path)
    if m:
        return ok([
            {'name': 'main', 'commit': {'sha': 'a' * 40}},
            {'name': 'feature/login', 'commit': {'sha': 'b' * 40}},
            {'name': 'big', 'commit': {'sha': 'c' * 40}},
        ])
    m = re.match(rf'^/repos/{OWNER}/{REPO}/tags$', path)
    if m:
        return ok([])
    m = re.match(rf'^/repos/{OWNER}/{REPO}/compare/(.+)$', path)
    if m:
        spec = m.group(1)
        if 'big' in spec:
            return ok(BIG)
        if 'main...feature/login' in spec:
            return ok(NORMAL)
        return ok(BEHIND)
    if path == f'/repos/{OWNER}/{REPO}':
        return ok(repo_obj())
    if path.startswith(f'/repos/{OWNER}/{REPO}/contents'):
        return ok([])
    if path.startswith(f'/repos/{OWNER}/{REPO}'):
        return ok({})
    if path.startswith('/users/'):
        return ok({**USER, 'login': path.split('/')[2]})
    return ok({})


def add_account(pg, name, token):
    pg.goto(BASE)
    pg.wait_for_timeout(700)
    pg.click('.who-btn')
    pg.wait_for_timeout(350)
    pg.click('text=添加账号')
    pg.wait_for_timeout(450)
    pg.fill('input[placeholder="例如 主力令牌"]', name)
    pg.fill('input[placeholder="ghp_… 或 github_pat_…"]', token)
    pg.click('text=加密保存')
    pg.wait_for_selector('text=/已添加|令牌已加密保存/', timeout=20000)
    pg.wait_for_timeout(1500)


def open_compare(pg, head):
    pg.goto(BASE)
    pg.wait_for_selector('.row', timeout=12000)
    pg.wait_for_timeout(500)
    pg.click(f'.row-name:has-text("{REPO}")')
    pg.wait_for_selector('.sheet', timeout=8000)
    pg.wait_for_timeout(500)
    pg.click('.actrow:has-text("仓库主页")')
    pg.wait_for_selector('.seg', timeout=8000)
    pg.wait_for_timeout(1200)
    pg.click('.chip:has-text("分支")')
    pg.wait_for_timeout(1000)
    pg.click('.chip:has-text("对比两个分支")')
    pg.wait_for_timeout(400)
    pg.select_option('.panel select >> nth=1', head)
    pg.click('.panel .btn.primary')
    pg.wait_for_selector('.detail-pills', timeout=10000)
    pg.wait_for_timeout(900)


def main():
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=False, args=['--no-sandbox'])
        ctx = browser.new_context(viewport={'width': 390, 'height': 844})
        pg = ctx.new_page()
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.route('**/api.github.com/**', handle)
        pg.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())

        # ── 0. 登录 ──
        add_account(pg, '主力令牌', 'ghp_' + 'x' * 36)
        print('— 正常对比 —')
        open_compare(pg, 'feature/login')

        pills = pg.inner_text('.detail-pills')
        check('统计显示 2 个提交 / 2 个文件', '2 个提交' in pills and '2 个文件' in pills, pills)
        check('未截断时文件数不带上限符号', '≥' not in pills, pills)
        body = pg.inner_text('body')
        check('未截断时没有「最多返回」提示', '最多返回' not in body, body[-160:])
        check('提交列表两条', pg.locator('.rows .row').count() == 2, pg.locator('.rows .row').count())

        # ── 1. 交换：旧结果必须当场消失 ──
        print('— 交换方向 —')
        pg.click('.btn:has-text("交换")')
        # setData(null) 在 effect 里跑，留一帧给它；新数据此时多半还没回来
        pg.wait_for_timeout(150)
        early = pg.inner_text('body')
        check('交换后旧提交已消失', 'feat: 登录页' not in early, '旧数据残留')
        check('交换后不再显示旧方向的统计', '领先 2' not in early, '旧统计残留')
        pg.wait_for_selector('.detail-pills', timeout=10000)
        pg.wait_for_timeout(600)
        after = pg.inner_text('.detail-pills')
        check('新方向统计是「领先 0 / 落后 2」', '领先 0' in after and '落后 2' in after, after)
        head_bar = pg.inner_text('.filebar')
        check('标题方向已对调', 'feature/login … main' in head_bar, head_bar)
        pg.screenshot(path=f'{OUT}/v151-compare-swapped.png')

        # ── 2. 连续交换两次：最终内容必须与标题方向一致 ──
        print('— 连按两次交换 —')
        # 进这段时方向已经是 feature/login … main（上面交换过一次）
        before = pg.inner_text('.filebar').replace('\n', ' ')
        pg.click('.btn:has-text("交换")')
        pg.wait_for_timeout(250)
        pg.click('.btn:has-text("交换")')
        pg.wait_for_timeout(1500)
        bar2 = pg.inner_text('.filebar')
        pills2 = pg.inner_text('.detail-pills')
        body2 = pg.inner_text('body')
        check('两次交换后回到起点方向', 'feature/login … main' in bar2 and 'feature/login' in before, bar2)
        check('统计与起点方向一致（领先 0 / 落后 2）', '领先 0' in pills2 and '落后 2' in pills2, pills2)
        check('没有把上一个方向的提交留在列表里', 'feat: 登录页' not in body2, '旧提交残留')

        # ── 3. 截断：300 文件 / 400 提交 ──
        print('— 截断提示 —')
        open_compare(pg, 'big')
        pills3 = pg.inner_text('.detail-pills')
        check('文件数顶到上限显示 ≥300', '≥300' in pills3, pills3)
        check('提交数显示「实到 / 总数」', '250 / 共 400' in pg.inner_text('.list-head'), pg.inner_text('.list-head'))
        text3 = pg.inner_text('body')
        check('文件截断有说明', '单次最多返回 300 个文件' in text3, text3[-200:])
        check('提交截断说明在列表上方（不用滚 250 行）',
              pg.evaluate("""() => {
                const head = document.querySelector('.list-head')
                const hint = [...document.querySelectorAll('.hint')].find(h => h.innerText.includes('一次最多返回 250 个提交'))
                if (!head || !hint) return false
                // 提示必须排在第一个提交行之前
                const row = document.querySelector('.rows .row')
                return !row || (hint.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
              }"""), '提示不在列表上方')
        check('diff 没有被截断提示挤坏', pg.locator('.diff-file').count() > 0, pg.locator('.diff-file').count())
        pg.screenshot(path=f'{OUT}/v151-compare-truncated.png')

        check('无横向溢出',
              pg.evaluate('() => document.documentElement.scrollWidth - document.documentElement.clientWidth') <= 0)
        check('无未捕获异常', not errors, errors[:2])

        browser.close()

    total, passed = len(RESULTS), sum(RESULTS)
    print(f'\n{passed}/{total} 通过')
    sys.exit(0 if passed == total else 1)


if __name__ == '__main__':
    main()

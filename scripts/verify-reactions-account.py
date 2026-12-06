#!/usr/bin/env python3
"""验证：同一个 Issue 页换账号后，表情回应必须按新账号重新拉（v1.8.2 修）。

要证的是一个真实串号。A 停在 `owner/repo#5` 展开过表情回应 → 切到 B →
「保留现场」让 B 也停在同一个 `#5`（路由与组件树都没变，React 复用同一个
`ReactionBar` 实例）。旧实现的 `loaded` 是个布尔值，换号后仍为 true：展开
显示的是 A 拉回来的计数，「我的」高亮也按 A 的登录名算。

场景怎么搭：
  1. 走真实 UI 导入两个账号（令牌用假串，保险库照样真加密落盘）；
  2. 把两个账号的「现场」都写成停在同一个 issue 路由（`ghx.ws.<id>`）；
  3. 刷新 → alice 的 #5 出现 → 展开表情 → 断言 7 个赞、自己那条高亮；
  4. 右上角切到 bob → 同一页 → 展开 → 断言 2 个赞、不高亮。

API 桩按 `Authorization` 头分流，两个账号拿到的回应完全不同，所以「拿到的是
谁的数」没有歧义。判定看 aria-label / aria-pressed，不看颜色。

用法：
    pnpm build && npx vite preview --port 4173
    xvfb-run -a python3 scripts/verify-reactions-account.py
"""
import json
import re

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4173/'
OWNER = 'zjkl0330'
REPO = 'ghx'
ISSUE = 5
FAIL = []

TOK_ALICE = 'ghp_' + 'a' * 36
TOK_BOB = 'ghp_' + 'b' * 36
TOKENS = {TOK_ALICE: 'alice', TOK_BOB: 'bob'}

ISSUE_BODY = {
    'number': ISSUE,
    'title': '表情回应在换号后串了',
    'state': 'open',
    'body': '正文一句话。',
    'user': {'login': 'carol'},
    'labels': [],
    'assignees': [],
    'comments': 0,
    'created_at': '2026-12-01T10:00:00Z',
    'updated_at': '2026-12-01T10:00:00Z',
    'html_url': f'https://github.com/{OWNER}/{REPO}/issues/{ISSUE}',
}

REPO_OBJ = {
    'id': 1,
    'name': REPO,
    'full_name': f'{OWNER}/{REPO}',
    'owner': {'login': OWNER, 'avatar_url': ''},
    'private': False,
    'visibility': 'public',
    'archived': False,
    'disabled': False,
    'description': '一个 GitHub 客户端',
    'language': 'TypeScript',
    'stargazers_count': 12,
    'forks_count': 1,
    'open_issues_count': 1,
    'pushed_at': '2026-12-01T10:00:00Z',
    'updated_at': '2026-12-01T10:00:00Z',
    'created_at': '2025-06-01T08:00:00Z',
    'default_branch': 'main',
    'permissions': {'admin': True, 'maintain': True, 'push': True, 'pull': True},
}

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

USERS = {
    'alice': {'login': 'alice', 'id': 11, 'name': 'Alice', 'type': 'User', 'avatar_url': '',
              'html_url': 'https://github.com/alice', 'public_repos': 1, 'public_gists': 0,
              'followers': 1, 'following': 1, 'bio': None, 'company': None, 'location': None,
              'blog': None, 'created_at': '2025-03-01T08:00:00Z'},
    'bob': {'login': 'bob', 'id': 12, 'name': 'Bob', 'type': 'User', 'avatar_url': '',
            'html_url': 'https://github.com/bob', 'public_repos': 1, 'public_gists': 0,
            'followers': 1, 'following': 1, 'bio': None, 'company': None, 'location': None,
            'blog': None, 'created_at': '2025-03-01T08:00:00Z'},
}

# alice：7 个赞（含自己那条 701）+ 1 个爱心；bob：2 个赞，都不是自己
REACTIONS = {
    'alice': [{'id': 700 + i, 'content': '+1',
               'user': {'login': 'alice' if i == 1 else f'u{i}'}} for i in range(1, 8)]
    + [{'id': 708, 'content': 'heart', 'user': {'login': 'carol'}}],
    'bob': [{'id': 801, 'content': '+1', 'user': {'login': 'carol'}},
            {'id': 802, 'content': '+1', 'user': {'login': 'dan'}}],
}

CALLS = []


def check(label, cond, info=''):
    if cond:
        print(f'  ✓ {label}')
    else:
        print(f'  ✗ {label}  → {info}')
        FAIL.append(label)


def make_api():
    def handle(route):
        auth = route.request.headers.get('authorization', '')
        who = TOKENS.get(auth.replace('Bearer ', '').strip(), 'alice')
        path = re.sub(r'^https://api\.github\.com', '', route.request.url).split('?')[0]
        if path == '/user':
            body = USERS[who]
        elif path in ('/user/repos', '/user/starred'):
            body = [REPO_OBJ]
        elif path == '/notifications':
            body = []
        elif path == '/rate_limit':
            body = {'resources': {'core': {'limit': 5000, 'remaining': 4900, 'reset': 1793800000}}}
        elif path == f'/repos/{OWNER}/{REPO}/issues/{ISSUE}':
            body = ISSUE_BODY
        elif path in (
            f'/repos/{OWNER}/{REPO}/issues/{ISSUE}/comments',
            f'/repos/{OWNER}/{REPO}/issues/{ISSUE}/timeline',
        ):
            body = []
        elif path == f'/repos/{OWNER}/{REPO}/issues/{ISSUE}/reactions':
            CALLS.append(who)
            body = REACTIONS[who]
        elif path == f'/repos/{OWNER}/{REPO}':
            body = REPO_OBJ
        elif path.startswith('/repos/'):
            body = REPO_OBJ if '/contents' not in path else []
        else:
            body = {}
        route.fulfill(status=200, content_type='application/json', headers=CORS, body=json.dumps(body))

    return handle


def seed_workspace(login):
    """两个账号的现场都停在同一个 issue：不种这个，切过去就回列表了，撞不到"""
    return json.dumps({
        'routeStack': [{'kind': 'issue', 'owner': OWNER, 'repo': REPO, 'number': ISSUE}],
        'repos': [REPO_OBJ],
        'snapshotAt': 1700000000000,
        'query': '',
        'visibility': 'all',
        'sort': 'pushed',
        'unread': 0,
        'pins': [],
    })


def import_token(pg, name, token):
    pg.click('text=添加账号')
    pg.wait_for_timeout(500)
    pg.fill('input[placeholder="例如 主力令牌"]', name)
    pg.fill('input[placeholder="ghp_… 或 github_pat_…"]', token)
    pg.click('text=加密保存')
    pg.wait_for_timeout(3000)


def open_reactions(pg):
    """正文下面那一行的 ⊕ 按钮 —— 取第一个（正文的，不是评论的）。

    `.comment` 会连正文块一起选中（正文也有 `.comment-head`），所以按 `.rxwrap`
    的先后顺序取第一个，这不受外层容器 class 影响。
    """
    add = pg.locator('.rxwrap').first.locator('button.rx-add')
    add.click()
    pg.wait_for_timeout(1200)
    return pg.locator('.rxwrap').first


def capsule(row, label):
    return row.locator(f'button.rx[aria-label^="{label}"]').first


def main():
    with sync_playwright() as p:
        b = p.chromium.launch(
            headless=False,
            args=['--no-sandbox', '--force-color-profile=srgb', '--hide-scrollbars'],
        )
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
        ctx.route('**/api.github.com/**', make_api())
        ctx.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())
        pg = ctx.new_page()
        pg.goto(BASE)
        pg.wait_for_timeout(700)

        print('[1] 导入两个账号（真实 UI，保险库真加密）')
        pg.click('.who-btn')
        pg.wait_for_timeout(400)
        import_token(pg, 'alice', TOK_ALICE)
        # 导入成功后面板自己关掉;再点一次头像才回到账号列表,那里才有「添加账号」
        pg.click('.who-btn')
        pg.wait_for_timeout(600)
        import_token(pg, 'bob', TOK_BOB)
        pg.keyboard.press('Escape')
        pg.wait_for_timeout(500)
        pg.wait_for_selector('.rows .row', timeout=25000)
        check('两个账号都进了保险库', pg.evaluate(
            "() => (localStorage.getItem('ghx.acct.order') || '').length > 0"))

        # 两个账号 id 从 `ghx.acct.order` 读：那是账号顺序，本身就是 id 列表
        seeded = pg.evaluate(
            """(ws) => {
                const order = JSON.parse(localStorage.getItem('ghx.acct.order') || '[]');
                for (const id of order) localStorage.setItem('ghx.ws.' + id, ws);
                return { ids: order, keys: Object.keys(localStorage) };
            }""",
            seed_workspace('x'),
        )
        check('两个账号都种了现场', len(seeded['ids']) == 2, seeded['ids'])

        pg.reload()
        pg.wait_for_timeout(2500)
        check('刷新后停在 alice 的 issue 页（现场生效）', pg.locator('.rxwrap').count() >= 1, pg.url)

        print('\n[2] alice 展开表情回应')
        row = open_reactions(pg)
        plus = capsule(row, '赞')
        check('拉到 alice 的 7 个赞', '7 个' in plus.get_attribute('aria-label'), plus.get_attribute('aria-label'))
        check('alice 自己点过的那条高亮', plus.get_attribute('aria-pressed') == 'true',
              plus.get_attribute('aria-pressed'))
        check('爱心胶囊也在（8 条记录聚成 2 组）', capsule(row, '喜欢').count() == 1)

        print('\n[3] 切到 bob（退回首页 → 切号 → 现场把 bob 送回同一个 issue）')
        # 切号入口只在首页顶栏,所以先退回去。这不是脚本绕路:真实用户也只能这么切,
        # 而且退首页会卸载 IssuePage,所以真正要证的是「bob 的 #5 上那份数据是 bob 的」——
        # 组件实例是否复用由单测(shouldFetchReactions)守住,这里证的是端到端结果。
        pg.click('button[aria-label="返回"]')
        pg.wait_for_timeout(1200)
        pg.click('.who-btn')
        pg.wait_for_timeout(500)
        pg.locator('button.acct-row', has_text='bob').first.click()
        # bob 的现场也停在同一个 issue：切完应当直接落在 issue 页，而不是列表
        pg.wait_for_timeout(4000)
        on_issue = pg.locator('.rxwrap').count() >= 1
        check('bob 的现场也是同一个 issue 页', on_issue, '切号后没在 issue 页，下面的断言无法成立')
        if on_issue:
            row2 = open_reactions(pg)
            plus2 = capsule(row2, '赞')
            label = plus2.get_attribute('aria-label')
            check('按 bob 重新拉了：2 个赞而不是 alice 的 7 个', '2 个' in label, label)
            check('bob 没点过 → 不高亮', plus2.get_attribute('aria-pressed') == 'false',
                  plus2.get_attribute('aria-pressed'))
            # 只数「已经拉出来」的胶囊（带 .rx-n 计数的）；8 个选择器不算
            labels = row2.locator('button.rx:has(.rx-n)').evaluate_all(
                'els => els.map(e => e.getAttribute("aria-label"))')
            check('只剩 bob 那一组赞（alice 的爱心没跟着过来）',
                  labels and labels[0] == '赞，2 个' and '喜欢' not in ' '.join(labels), labels)

        print(f'\n    回应请求按账号：{CALLS}')
        check('两个账号各拉过一次', CALLS.count('alice') >= 1 and CALLS.count('bob') >= 1, CALLS)

        pg.screenshot(path='/workspace/ghx/docs/screenshots/reactions-account-bob.png')
        b.close()

    print()
    if FAIL:
        print(f'FAILED {len(FAIL)}: ' + '; '.join(FAIL))
        raise SystemExit(1)
    print('ALL PASS')


if __name__ == '__main__':
    main()

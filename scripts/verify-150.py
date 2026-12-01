#!/usr/bin/env python3
"""验证：v1.5.0 的四项补齐。

  1. 仓库主页有「发行版」页签，列表能看、点进去面板直接展开对应的 tag；
  2. 分支页能进「对比」，统计 / 提交 / 文件都在，交换方向后 base 与 head 对调；
  3. 关 Issue 先问原因，选「不计划修复」时请求体是 state_reason=not_planned；
  4. 通知行能看单条订阅状态，取消订阅走 DELETE。

    pnpm build && npx vite preview --port 4173
    xvfb-run -a python3 scripts/verify-150.py
"""
import json
import os
import re
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import sync_playwright

BASE = os.environ.get('BASE', 'http://127.0.0.1:4173/')
OUT = '/workspace/ghx/docs/screenshots'
OWNER = 'me'
REPO = 'ghx'

FAIL = []
LOG = []          # (method, path)
BODIES = []       # (method, path, body)


def check(label, cond, info=''):
    if cond:
        print(f'  ✓ {label}')
    else:
        print(f'  ✗ {label}  → {info}')
        FAIL.append(label)


USER = {
    'login': OWNER,
    'id': 1,
    'name': '我',
    'type': 'User',
    'avatar_url': '',
    'html_url': f'https://github.com/{OWNER}',
    'public_repos': 1,
    'followers': 1,
    'following': 0,
    'created_at': '2020-01-01T00:00:00Z',
}


def repo(name=REPO, **kw):
    base = {
        'id': 7,
        'name': name,
        'full_name': f'{OWNER}/{name}',
        'owner': {'login': OWNER, 'avatar_url': ''},
        'private': False,
        'visibility': 'public',
        'archived': False,
        'disabled': False,
        'description': '一个测试仓库',
        'language': 'TypeScript',
        'stargazers_count': 3,
        'forks_count': 0,
        'pushed_at': '2026-11-28T10:00:00Z',
        'created_at': '2024-03-09T08:00:00Z',
        'updated_at': '2026-11-28T10:00:00Z',
        'default_branch': 'main',
        'topics': [],
        'license': None,
        'homepage': '',
        'subscribers_count': 1,
        'permissions': {'admin': True, 'push': True, 'pull': True},
    }
    base.update(kw)
    return base


def release(tag, title, pre=False, draft=False, when='2026-11-20T08:00:00Z', assets=1):
    return {
        'id': abs(hash(tag)) % 100000,
        'tag_name': tag,
        'name': title,
        'body': f'## {title}\n\n- 修了一些东西\n- 又修了一些',
        'draft': draft,
        'prerelease': pre,
        'created_at': when,
        'published_at': None if draft else when,
        'html_url': f'https://github.com/{OWNER}/{REPO}/releases/tag/{tag}',
        'assets': [
            {
                'id': abs(hash(tag + str(i))) % 100000,
                'name': f'ghx-{tag}-{i}.apk',
                'size': 21400000 + i,
                'download_count': 100 - i,
                'browser_download_url': f'https://example.com/ghx-{tag}-{i}.apk',
                'content_type': 'application/vnd.android.package-archive',
            }
            for i in range(assets)
        ],
    }


RELEASES = [
    release('v1.5.0', 'v1.5.0 正式版'),
    release('v1.4.3-beta', 'v1.4.3 预览', pre=True),
    release('v1.4.2', 'v1.4.2'),
    release('v1.4.1', 'v1.4.1'),
    release('v1.4.0-draft', 'v1.4.0 草稿', draft=True),
]

BRANCHES = [
    {'name': 'main', 'commit': {'sha': 'a' * 40}, 'protected': True},
    {'name': 'feature/login', 'commit': {'sha': 'b' * 40}, 'protected': False},
    {'name': 'fix/crash', 'commit': {'sha': 'c' * 40}, 'protected': False},
]

COMPARE = {
    'status': 'ahead',
    'ahead_by': 2,
    'behind_by': 0,
    'total_commits': 2,
    'commits': [
        {
            'sha': 'b' * 40,
            'commit': {
                'message': 'feat: 登录页\n\n第二行说明不该显示',
                'author': {'name': '我', 'date': '2026-11-27T09:00:00Z'},
            },
            'author': {'login': OWNER},
        },
        {
            'sha': 'd' * 40,
            'commit': {
                'message': 'fix: 修一个崩溃',
                'author': {'name': '我', 'date': '2026-11-26T09:00:00Z'},
            },
            'author': {'login': OWNER},
        },
    ],
    'files': [
        {
            'filename': 'src/login.tsx',
            'status': 'added',
            'additions': 42,
            'deletions': 0,
            'changes': 42,
            'patch': '@@ -0,0 +1,3 @@\n+export const a = 1\n+export const b = 2\n+export const c = 3',
        },
        {
            'filename': 'src/old.ts',
            'previous_filename': 'src/before.ts',
            'status': 'renamed',
            'additions': 1,
            'deletions': 1,
            'changes': 2,
            'patch': '@@ -1 +1 @@\n-old\n+new',
        },
    ],
}

ISSUE = {
    'id': 11,
    'number': 1,
    'title': '登录页在安卓 12 上闪退',
    'body': '点登录就退。',
    'state': 'open',
    'state_reason': None,
    'locked': False,
    'user': {'login': 'someone'},
    'labels': [],
    'assignees': [],
    'milestone': None,
    'comments': 0,
    'created_at': '2026-11-20T08:00:00Z',
    'updated_at': '2026-11-21T08:00:00Z',
    'html_url': f'https://github.com/{OWNER}/{REPO}/issues/1',
}

THREAD = {
    'id': 'thread-1',
    'unread': True,
    'reason': 'subscribed',
    'updated_at': '2026-11-30T10:00:00Z',
    'subject': {
        'title': '登录页在安卓 12 上闪退',
        'type': 'Issue',
        'url': f'https://api.github.com/repos/{OWNER}/{REPO}/issues/1',
    },
    'repository': {'full_name': f'{OWNER}/{REPO}', 'owner': {'login': OWNER}, 'name': REPO},
}


def handle(route):
    req = route.request
    u = urlparse(req.url)
    path = re.sub(r'^https://api\.github\.com', '', u.path)
    q = parse_qs(u.query)
    LOG.append((req.method, path))
    if req.method in ('POST', 'PATCH', 'PUT', 'DELETE'):
        try:
            BODIES.append((req.method, path, req.post_data))
        except Exception:
            pass

    def ok(body, status=200):
        route.fulfill(
            status=status,
            content_type='application/json',
            headers={
                'access-control-allow-origin': '*',
                'access-control-expose-headers': (
                    'x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, x-oauth-scopes, link'
                ),
                'x-ratelimit-limit': '5000',
                'x-ratelimit-remaining': '4900',
                'x-ratelimit-reset': '1793800000',
                'x-oauth-scopes': 'repo, read:user, notifications',
            },
            body=json.dumps(body),
        )

    if path == '/user':
        return ok(USER)
    if path in ('/user/repos', '/user/starred'):
        return ok([repo()])
    if path == '/notifications':
        return ok([THREAD])
    if path == '/rate_limit':
        return ok({'resources': {'core': {'limit': 5000, 'remaining': 4900, 'reset': 1793800000}}})

    m = re.match(r'^/notifications/threads/([^/]+)/subscription$', path)
    if m:
        if req.method == 'GET':
            return ok({'subscribed': True, 'ignored': False, 'reason': 'subscribed', 'created_at': '2026-11-01T00:00:00Z'})
        return ok({}, 204 if req.method == 'DELETE' else 200)

    m = re.match(r'^/notifications/threads/([^/]+)$', path)
    if m:
        return ok({}, 205 if req.method == 'DELETE' else 200)

    m = re.match(rf'^/repos/{OWNER}/{REPO}/releases$', path)
    if m:
        return ok(RELEASES)
    m = re.match(rf'^/repos/{OWNER}/{REPO}/releases/tags/([^/]+)$', path)
    if m:
        return ok(next((r for r in RELEASES if r['tag_name'] == m.group(1)), RELEASES[0]))
    m = re.match(rf'^/repos/{OWNER}/{REPO}/branches$', path)
    if m:
        return ok(BRANCHES)
    m = re.match(rf'^/repos/{OWNER}/{REPO}/tags$', path)
    if m:
        return ok([{'name': 'v1.5.0', 'commit': {'sha': 'a' * 40}}])
    m = re.match(rf'^/repos/{OWNER}/{REPO}/compare/(.+)$', path)
    if m:
        spec = m.group(1)
        if 'main...feature' in spec:
            return ok(COMPARE)
        # 交换后 head 是 main，方向相反
        return ok({**COMPARE, 'status': 'behind', 'ahead_by': 0, 'behind_by': 2, 'total_commits': 0, 'commits': [], 'files': []})
    m = re.match(rf'^/repos/{OWNER}/{REPO}/issues/1$', path)
    if m:
        if req.method == 'PATCH':
            return ok({**ISSUE, 'state': 'closed', 'state_reason': 'not_planned'})
        return ok(ISSUE)
    m = re.match(rf'^/repos/{OWNER}/{REPO}/issues/1/comments$', path)
    if m:
        return ok([])
    m = re.match(rf'^/repos/{OWNER}/{REPO}/issues$', path)
    if m:
        return ok([ISSUE])
    m = re.match(rf'^/repos/{OWNER}/{REPO}/contents.*$', path)
    if m:
        return ok(
            [
                {'type': 'file', 'name': 'README.md', 'path': 'README.md', 'sha': 'e' * 40, 'size': 120},
                {'type': 'file', 'name': 'package.json', 'path': 'package.json', 'sha': 'f' * 40, 'size': 300},
            ]
        )
    m = re.match(rf'^/repos/{OWNER}/{REPO}$', path)
    if m:
        return ok(repo())
    m = re.match(rf'^/repos/{OWNER}/{REPO}/.*$', path)
    if m:
        if path.endswith('/readme'):
            return ok({'message': 'Not Found'}, 404)
        return ok({})
    m = re.match(rf'^/repos/{OWNER}/{REPO}/commits/([0-9a-f]+)$', path)
    if m:
        return ok({'sha': m.group(1), 'commit': {'message': 'x', 'author': {'name': '我', 'date': '2026-11-27T09:00:00Z'}}, 'files': []})

    if path.startswith('/repos/'):
        return ok(repo())
    if path.startswith('/users/'):
        parts = path.strip('/').split('/')
        if len(parts) == 3 and parts[2] == 'repos':
            return ok([repo()])
        return ok({**USER, 'login': parts[1]})
    return ok({})


def new_page(b):
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
    pg = ctx.new_page()
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
    pg.route('**/api.github.com/**', handle)
    pg.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())
    pg.goto(BASE)
    pg.wait_for_timeout(500)
    pg.click('.who-btn')
    pg.wait_for_timeout(300)
    pg.click('text=添加账号')
    pg.wait_for_timeout(400)
    pg.fill('input[placeholder="例如 主力令牌"]', '主力令牌')
    pg.fill('input[placeholder="ghp_… 或 github_pat_…"]', 'ghp_' + 'x' * 36)
    pg.click('text=加密保存')
    pg.wait_for_timeout(2500)
    return pg, errs


def open_repo(pg):
    pg.goto(BASE)
    pg.wait_for_selector('.row', timeout=10000)
    pg.wait_for_timeout(400)
    # 点仓库名而不是整行：行中心的 star 图标会拦住冒泡，变成「加星」
    pg.click(f'.row-name:has-text("{REPO}")')
    pg.wait_for_selector('.sheet', timeout=8000)
    pg.wait_for_timeout(500)
    # 列表点开的是详情面板，仓库主页还要再点一层
    pg.click('.actrow:has-text("仓库主页")')
    pg.wait_for_selector('.seg', timeout=8000)
    pg.wait_for_timeout(1200)


def main():
    os.makedirs(OUT, exist_ok=True)
    with sync_playwright() as p:
        b = p.chromium.launch(
            headless=False,
            args=['--no-sandbox', '--force-color-profile=srgb', '--hide-scrollbars'],
        )
        pg, errs = new_page(b)

        # ── 1. 仓库页签：五个，含发行版 ──
        open_repo(pg)
        labels = pg.evaluate(
            "() => [...document.querySelectorAll('.seg button')].map(b => b.innerText.trim())"
        )
        check('仓库页签是 代码 / Issues / PR / 发行版 / 动作', labels == ['代码', 'Issues', 'PR', '发行版', '动作'], labels)
        seg5 = pg.evaluate(
            """() => {
            const btns = [...document.querySelectorAll('.seg button')]
            return btns.map(b => ({ w: Math.round(b.getBoundingClientRect().width), sh: b.scrollWidth }))
          }"""
        )
        check('五个页签都在一行里，没有换行', len({x['w'] for x in seg5}) == 1, seg5)
        check('文字没被裁掉（scrollWidth 不超过按钮宽）', all(x['sh'] <= x['w'] + 1 for x in seg5), seg5)

        # ── 2. 发行版列表 ──
        pg.click('.seg button:has-text("发行版")')
        pg.wait_for_timeout(900)
        rows = pg.evaluate(
            """() => [...document.querySelectorAll('.row')].map(r => r.innerText.replace(/\\s+/g, ' ').trim())"""
        )
        check('列出 5 个发行版', len(rows) == 5, rows[:2])
        check('有预发布标', any('预发布' in r for r in rows), rows)
        check('有草稿标', any('草稿' in r for r in rows), rows)
        check('行里带 tag 与日期', any('v1.5.0' in r and '2026-11-20' in r for r in rows), rows[0])
        check('行里带附件数与下载量', any('个附件' in r and '↓' in r for r in rows), rows[0])
        pg.screenshot(path=f'{OUT}/v150-releases-tab.png')

        # ── 3. 点某条：面板展开对应 tag ──
        pg.click('.row:has-text("v1.4.2")')
        pg.wait_for_selector('.sheet', timeout=8000)
        pg.wait_for_timeout(1000)
        opened = pg.evaluate(
            """() => {
            const heads = [...document.querySelectorAll('.rel-head')]
            return heads.map(h => ({
              tag: h.querySelector('.rel-tag')?.innerText ?? '',
              open: h.getAttribute('aria-expanded') === 'true',
            }))
          }"""
        )
        hit = [x for x in opened if x['tag'] == 'v1.4.2']
        check('面板里定位到 v1.4.2 且已展开', bool(hit) and hit[0]['open'], opened)
        pg.screenshot(path=f'{OUT}/v150-release-focus.png')
        pg.keyboard.press('Escape')
        pg.wait_for_timeout(800)

        # ── 4. 分支对比 ──
        open_repo(pg)
        pg.click('.chip:has-text("分支")')
        pg.wait_for_timeout(1000)
        pg.click('.chip:has-text("对比两个分支")')
        pg.wait_for_timeout(400)
        panel = pg.inner_text('.panel')
        check('对比面板有 base / head 两个下拉', panel.count('基准') == 1 and panel.count('对比（head）') == 1, panel[:80])
        pg.select_option('.panel select >> nth=1', 'feature/login')
        pg.click('.panel .btn.primary')
        pg.wait_for_selector('.detail-pills', timeout=8000)
        pg.wait_for_timeout(900)
        pills = pg.inner_text('.detail-pills')
        check('统计：领先 2 / 落后 0', '领先 2' in pills and '落后 0' in pills, pills)
        check('统计：2 个提交 / 2 个文件', '2 个提交' in pills and '2 个文件' in pills, pills)
        hint = pg.inner_text('.hint')
        check('一句话说清方向', 'feature/login 比 main 多 2 个提交' in hint, hint)
        subj = pg.inner_text('.row .row-name')
        check('提交只显示首行', subj == 'feat: 登录页', subj)
        check('diff 文件出现', pg.locator('.diff-file').count() == 2, pg.locator('.diff-file').count())
        check('重命名文件标出旧路径', '← src/before.ts' in pg.inner_text('.diff-file >> nth=1'), pg.inner_text('.diff-file >> nth=1')[:60])
        check('无横向溢出', pg.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth") <= 0)
        pg.screenshot(path=f'{OUT}/v150-compare.png')

        pg.click('.btn:has-text("交换")')
        pg.wait_for_timeout(1200)
        head = pg.inner_text('.filebar')
        check('交换后 base / head 对调', 'feature/login … main' in head, head)

        # ── 5. Issue 关闭原因 ──
        open_repo(pg)
        pg.click('.seg button:has-text("Issues")')
        pg.wait_for_timeout(900)
        pg.click('.row:has-text("登录页在安卓 12 上闪退")')
        pg.wait_for_timeout(1200)
        pg.click('.btn:has-text("关闭 Issue")')
        pg.wait_for_timeout(300)
        pick = pg.inner_text('.labelpick')
        check('关闭前先问原因', '已完成' in pick and '不计划修复' in pick, pick)
        pg.screenshot(path=f'{OUT}/v150-close-reason.png')
        BODIES.clear()
        pg.click('.chip:has-text("不计划修复")')
        pg.wait_for_timeout(1200)
        patch = [x for x in BODIES if x[0] == 'PATCH' and x[1].endswith('/issues/1')]
        body = json.loads(patch[0][2]) if patch else {}
        check('请求体带 state=closed', body.get('state') == 'closed', body)
        check('请求体带 state_reason=not_planned', body.get('state_reason') == 'not_planned', body)

        # ── 6. 通知订阅 ──
        pg.goto(BASE)
        pg.wait_for_selector('.bell-btn', timeout=8000)
        pg.click('.bell-btn')
        pg.wait_for_selector('.notif-row', timeout=8000)
        pg.wait_for_timeout(600)
        pg.click('button[aria-label="订阅设置"]')
        pg.wait_for_timeout(900)
        sub = pg.inner_text('.labelpick')
        check('展开后显示真实订阅状态', '已订阅' in sub, sub)
        BODIES.clear()
        pg.click('.labelpick .chip')
        pg.wait_for_timeout(900)
        dele = [x for x in BODIES if x[0] == 'DELETE' and '/subscription' in x[1]]
        check('取消订阅走 DELETE', len(dele) == 1, BODIES)
        after = pg.inner_text('.labelpick')
        check('点完变成「未订阅」', '未订阅' in after, after)
        pg.screenshot(path=f'{OUT}/v150-notif-sub.png')

        def noise(e):
            s = e.lower()
            return (
                'access to fetch at' in s
                or 'failed to load resource' in s
                or 'err_failed' in s
                or 'favicon' in s
                or 'status of 4' in s
                or 'status of 5' in s
            )

        real = [e for e in errs if not noise(e)]
        check('无脚本异常', len(real) == 0, real[:3])

        b.close()

    print()
    if FAIL:
        print(f'✗ {len(FAIL)} 条未通过：')
        for f in FAIL:
            print('   -', f)
        raise SystemExit(1)
    print('✓ 全部通过')


if __name__ == '__main__':
    main()

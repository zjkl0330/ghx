#!/usr/bin/env python3
"""验证：切账号 / 冷启动不再落在「我的」页（v1.3.1）。

用户反馈：「打开的界面怎么是个人主页而不是个人仓库界面」。查下来根因是
**现场恢复把「我的」也算进了「上次看到哪儿」**：

  · saveWorkspace / encodeWorkspace 原样存下 routeStack，里面可能带着
    profile（以及它上面的 settings / tokens / audit）；
  · activate() 切回账号时整份恢复，于是切回去第一屏就是「我的」个人页，
    想看的仓库列表反而要再退一层；
  · 冷启动读磁盘存档走的是同一条路，重启也一样撞上。

修法：新增 restorableStack()，从第一个面板类路由起整段丢掉（连同压在它上面的
子页），存盘、读盘、恢复三处都过一遍。这里要证：

  1. 在「我的」页切到另一个账号 → 落在仓库列表；
  2. 再切回来 → 仍是仓库列表，不是「我的」（修复前必挂）；
  3. 落盘存档里没有 profile 路由；
  4. 老存档（含 profile）重载后也不撞回「我的」；
  5. 仓库列表本身还能从现场恢复（裁的是配置页，不是所有页面）。

用法：
    pnpm build && npx vite preview --port 4173
    xvfb-run -a python3 scripts/verify-restore.py
"""
import json
import os
import re

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4173/'
OUT = '/workspace/ghx/docs/screenshots'
OWNER = 'zjkl0330'
REPO = 'ghx'

repo = {
    'id': 1,
    'name': REPO,
    'full_name': f'{OWNER}/{REPO}',
    'owner': {'login': OWNER, 'avatar_url': ''},
    'private': False,
    'visibility': 'public',
    'archived': False,
    'disabled': False,
    'description': '一个用来验证现场恢复的仓库',
    'language': 'TypeScript',
    'stargazers_count': 12,
    'forks_count': 2,
    'open_issues_count': 0,
    'pushed_at': '2026-11-21T09:12:00Z',
    'updated_at': '2026-11-21T09:12:00Z',
    'created_at': '2026-01-12T08:00:00Z',
    'default_branch': 'main',
    'permissions': {'admin': True, 'maintain': True, 'push': True, 'pull': True},
}

user = {
    'login': OWNER,
    'id': 1,
    'name': '指尖可乐',
    'type': 'User',
    'avatar_url': '',
    'html_url': f'https://github.com/{OWNER}',
    'public_repos': 1,
    'public_gists': 0,
    'followers': 128,
    'following': 12,
    'bio': '白天上学，晚上折腾自托管。',
    'company': None,
    'location': None,
    'blog': None,
    'twitter_username': None,
    'created_at': '2025-03-01T08:00:00Z',
}

HEADERS = {
    'x-ratelimit-limit': '5000',
    'x-ratelimit-remaining': '4871',
    'x-ratelimit-reset': '1793800000',
    'x-oauth-scopes': 'repo, read:user, workflow, notifications',
    'access-control-expose-headers': (
        'x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, '
        'x-oauth-scopes, link, etag'
    ),
}

FAIL = []


def check(label, cond, info=''):
    if cond:
        print(f'  ✓ {label}')
    else:
        print(f'  ✗ {label}  → {info}')
        FAIL.append(label)


def ok(route, body, status=200):
    route.fulfill(
        status=status, content_type='application/json', headers=HEADERS, body=json.dumps(body)
    )


def handle(route):
    path = re.sub(r'^https://api\.github\.com', '', route.request.url).split('?')[0]
    if path == '/user':
        return ok(route, user)
    if path == '/user/repos':
        return ok(route, [repo])
    if path == '/user/starred':
        return ok(route, [])
    if path == '/notifications':
        return ok(route, [])
    if path == '/rate_limit':
        return ok(
            route,
            {'resources': {'core': {'limit': 5000, 'remaining': 4871, 'reset': 1793800000}}},
        )
    if path.startswith('/repos/'):
        return ok(route, repo)
    return ok(route, [])


STATE = """() => ({
  title: (document.querySelector('.page-title') || {}).textContent || '',
  onHome: !!document.querySelector('.who-btn'),
  rows: document.querySelectorAll('.rows .row').length,
  ws: Object.entries(localStorage)
    .filter(([k]) => k.startsWith('ghx.ws.'))
    .map(([k, v]) => {
      let stack = []
      try { stack = JSON.parse(v).routeStack || [] } catch (e) {}
      return [k, stack.map((r) => r.kind)]
    }),
})"""


def add_account(pg, label, token):
    pg.click('text=添加账号')
    pg.wait_for_timeout(400)
    pg.fill('input[placeholder="例如 主力令牌"]', label)
    pg.fill('input[placeholder="ghp_… 或 github_pat_…"]', token)
    pg.click('text=加密保存')
    pg.wait_for_timeout(3500)


def switch_to(pg, label):
    """切到指定账号：仓库页点账号名，个人页点账号卡片，都能弹出账号面板。"""
    if pg.locator('.acct-list').count() == 0:
        if pg.locator('.who-btn').count():
            pg.click('.who-btn')
        else:
            pg.click('.profile-head-btn')
        pg.wait_for_timeout(600)
    pg.locator('.acct-row', has_text=label).first.click()
    pg.wait_for_timeout(3000)


def main():
    os.makedirs(OUT, exist_ok=True)
    with sync_playwright() as pw:
        b = pw.chromium.launch(
            headless=False,
            args=['--no-sandbox', '--force-color-profile=srgb', '--hide-scrollbars'],
        )
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
        pg = ctx.new_page()
        pg.emulate_media(color_scheme='light')
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.route('**/api.github.com/**', handle)
        pg.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())

        pg.goto(BASE)
        pg.wait_for_timeout(800)

        # ── 第一个账号 ────────────────────────────────────────────
        pg.click('.who-btn')
        pg.wait_for_timeout(300)
        add_account(pg, '主账号', 'ghp_' + 'a' * 36)
        pg.wait_for_timeout(1200)

        # 进「我的」：这就是用户说的个人主页
        pg.click('.avatar-btn')
        pg.wait_for_timeout(800)
        s = pg.evaluate(STATE)
        check('进「我的」页，标题是「我的」', s['title'] == '我的', s)
        pg.screenshot(path=f'{OUT}/restore-131-profile.png')

        # ── 从「我的」切到第二个账号 ──────────────────────────────
        pg.click('.profile-head-btn')
        pg.wait_for_timeout(500)
        add_account(pg, '第二账号', 'ghp_' + 'b' * 36)
        pg.wait_for_timeout(1500)
        if pg.locator('.page-title', has_text='我的').count():
            # 加完账号不一定自动切，手动点一下
            switch_to(pg, '第二账号')
        s = pg.evaluate(STATE)
        check('切到新账号后落在仓库列表，不是「我的」', s['onHome'] and s['title'] != '我的', s)

        # ── 再切回主账号：修复前这里会回到「我的」页 ───────────────
        switch_to(pg, '主账号')
        s = pg.evaluate(STATE)
        check('切回主账号后仍是仓库列表（不是个人主页）', s['onHome'] and s['title'] != '我的', s)
        check('主账号的仓库现场还在', s['rows'] > 0, s)
        pg.screenshot(path=f'{OUT}/restore-131-home.png')

        # ── 落盘存档里不该再有 profile ────────────────────────────
        kinds = [k for _, stack in s['ws'] for k in stack]
        check('存档 routeStack 不含 profile/settings/tokens/audit',
              not ({'profile', 'settings', 'tokens', 'audit'} & set(kinds)), s['ws'])
        check('至少存下了一份现场', len(s['ws']) > 0, s['ws'])

        # ── 老存档兜底：手写一份停在 profile 的存档，重载后不该撞回去 ──
        if s['ws']:
            key = s['ws'][0][0]
            pg.evaluate(
                """(key) => {
                    const ws = JSON.parse(localStorage.getItem(key))
                    ws.routeStack = [{ kind: 'profile' }, { kind: 'tokens' }]
                    localStorage.setItem(key, JSON.stringify(ws))
                }""",
                key,
            )
            pg.reload()
            pg.wait_for_timeout(3000)
            s2 = pg.evaluate(STATE)
            check('老存档带 profile，重载后也在仓库列表', s2['onHome'] and s2['title'] != '我的', s2)

        check('没有 JS 异常', not errors, errors)

        b.close()

    if FAIL:
        print(f'\n失败 {len(FAIL)} 项：' + '、'.join(FAIL))
        raise SystemExit(1)
    print('\n全部通过：切账号 / 冷启动不再落在「我的」页')


if __name__ == '__main__':
    main()

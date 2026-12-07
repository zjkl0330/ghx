#!/usr/bin/env python3
"""验证三个小功能（v1.8.2）：

  1. 长按 release 附件复制官方直链（正常点击仍然下载）；
  2. 通知按 reason 筛选（提及我 / 待审核 / 指派 / CI）；
  3. 令牌过期时间从响应头自动读取，首页提前提醒，过期变红。

全程用假接口：不碰真实 GitHub，也不需要任何真实令牌。

用法：
    pnpm build && npx vite preview --port 4173
    xvfb-run -a python3 scripts/verify-quickwins.py
"""
import datetime as dt
import importlib.util
import json
import os
import re

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4173/'
OUT = '/workspace/ghx/docs/screenshots'
OWNER = 'zjkl0330'
REPO = 'blog'

_here = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('va', os.path.join(_here, 'verify-apkstore.py'))
va = importlib.util.module_from_spec(spec)
spec.loader.exec_module(va)

FAIL = []


def check(label, cond, info=''):
    if cond:
        print(f'  ✓ {label}')
    else:
        print(f'  ✗ {label}  → {info}')
        FAIL.append(label)


def gh_time(days: int) -> str:
    t = dt.datetime.now(dt.timezone.utc) + dt.timedelta(days=days)
    return t.strftime('%Y-%m-%d %H:%M:%S UTC')


# 会被 handler 读取；重新加载页面时改它就能模拟「快到期 / 已过期」
STATE = {'exp': gh_time(5)}

USER = {
    'login': OWNER, 'id': 1, 'name': '指尖可乐', 'type': 'User',
    'avatar_url': '', 'html_url': f'https://github.com/{OWNER}',
    'public_repos': 1, 'public_gists': 0, 'followers': 1, 'following': 1,
    'bio': None, 'company': None, 'location': None, 'blog': None,
    'created_at': '2025-03-01T08:00:00Z',
}

REPO_OBJ = {
    'id': 1, 'name': REPO, 'full_name': f'{OWNER}/{REPO}',
    'owner': {'login': OWNER, 'avatar_url': ''},
    'private': False, 'visibility': 'public', 'archived': False, 'disabled': False,
    'description': '静态博客', 'language': 'Markdown',
    'stargazers_count': 1, 'forks_count': 0, 'open_issues_count': 0,
    'pushed_at': '2026-12-05T10:00:00Z', 'updated_at': '2026-12-05T10:00:00Z',
    'created_at': '2026-01-01T08:00:00Z', 'default_branch': 'main',
    'permissions': {'admin': True, 'maintain': True, 'push': True, 'pull': True},
}

RELEASES = [{
    'id': 10, 'tag_name': 'v9.9.9', 'name': 'v9.9.9',
    'body': '测试发行版', 'draft': False, 'prerelease': False,
    'created_at': '2026-12-01T00:00:00Z', 'published_at': '2026-12-01T00:00:00Z',
    'html_url': f'https://github.com/{OWNER}/{REPO}/releases/tag/v9.9.9',
    'assets': [
        {'id': 1, 'name': 'ghx-9.9.9.apk', 'size': 20_480_000, 'download_count': 3,
         'browser_download_url': f'https://github.com/{OWNER}/{REPO}/releases/download/v9.9.9/ghx-9.9.9.apk'},
    ],
}]

ASSET_URL = f'https://github.com/{OWNER}/{REPO}/releases/download/v9.9.9/ghx-9.9.9.apk'


def thread(i, reason, title, unread=True):
    return {
        'id': f'th-{i}', 'unread': unread, 'reason': reason,
        'updated_at': '2026-12-06T10:00:00Z',
        'subject': {'title': title, 'type': 'Issue', 'url': None},
        'repository': {'full_name': f'{OWNER}/{REPO}', 'name': REPO,
                       'owner': {'login': OWNER}},
    }


NOTIFS = [
    thread(1, 'mention', '有人 @ 你'),
    thread(2, 'team_mention', '@ 了你的团队'),
    thread(3, 'review_requested', '等你审这个 PR'),
    thread(4, 'assign', '派给你一个 issue'),
    thread(5, 'subscribed', '你关注的仓库有新动静'),
]


def handle(route):
    path = re.sub(r'^https://api\.github\.com', '', route.request.url).split('?')[0]
    if path == '/user':
        body = USER
    elif path == '/user/repos':
        body = [REPO_OBJ]
    elif path == '/notifications':
        body = NOTIFS
    elif path == '/rate_limit':
        body = {'resources': {'core': {'limit': 5000, 'remaining': 4900, 'reset': 1793800000}}}
    elif path == f'/repos/{OWNER}/{REPO}':
        body = REPO_OBJ
    elif path.endswith('/releases'):
        body = RELEASES
    elif '/contents' in path or '/readme' in path:
        body = [] if '/contents' in path else {}
    elif path.endswith('/releases/latest'):
        body = {}
    else:
        body = {}
    route.fulfill(
        status=200,
        content_type='application/json',
        headers={
            'access-control-allow-origin': '*',
            # 必须显式 expose，否则浏览器里 fetch 读不到这两个头
            'access-control-expose-headers': (
                'x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, '
                'x-oauth-scopes, link, github-authentication-token-expiration'
            ),
            'x-ratelimit-limit': '5000',
            'x-ratelimit-remaining': '4900',
            'x-ratelimit-reset': '1793800000',
            'x-oauth-scopes': 'repo, read:user, workflow, notifications',
            'github-authentication-token-expiration': STATE['exp'],
        },
        body=json.dumps(body),
    )


def toast_text(pg):
    n = pg.locator('.toast').count()
    return '' if n == 0 else ' '.join(pg.locator('.toast').all_inner_texts()).strip()


def close_top(pg):
    """只关最上面一层。下载面板是叠在发行版面板上的，多点几下会把发行版也关掉。"""
    pg.mouse.click(5, 5)
    pg.wait_for_timeout(400)


def main():
    os.makedirs(OUT, exist_ok=True)
    with sync_playwright() as p:
        b = p.chromium.launch(
            headless=False,
            args=['--no-sandbox', '--force-color-profile=srgb', '--hide-scrollbars'],
        )
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
        ctx.grant_permissions(['clipboard-read', 'clipboard-write'], origin=BASE)
        pg = ctx.new_page()
        errors = []
        pg.on('pageerror', lambda e: errors.append(f'[pageerror] {e}'))
        pg.on('console', lambda m: errors.append(f'[console] {m.text}') if m.type == 'error' else None)
        pg.route('**/api.github.com/**', handle)
        pg.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())
        pg.route(
            re.compile(r'^https://(raw\.)?github\.com/'),
            lambda r: r.fulfill(
                status=200, content_type='text/plain',
                headers={'access-control-allow-origin': '*'}, body='',
            ),
        )
        pg.goto(BASE)
        pg.wait_for_timeout(600)
        va.login(pg)

        # ── 1. 令牌到期提醒（5 天后过期） ──
        pg.wait_for_selector('.tokenbar', timeout=10000)
        bar = pg.locator('.tokenbar').inner_text()
        check('首页出现令牌到期提醒', '令牌还有' in bar, bar)
        check('剩余天数与响应头一致（5 天）', '5 天' in bar, bar)
        check('未过期时不标红', 'bad' not in (pg.locator('.tokenbar').get_attribute('class') or ''))
        pg.screenshot(path=f'{OUT}/quickwins-100-tokenbar.png')

        # 手表 227：提醒条不挤爆、尾巴收起
        pg.set_viewport_size({'width': 227, 'height': 320})
        pg.evaluate("document.documentElement.dataset.form = 'watch-square'")
        pg.wait_for_timeout(600)
        w = pg.evaluate("""(() => {
          const t = document.querySelector('.tokenbar');
          const em = t && t.querySelector('em');
          return {
            sw: document.documentElement.scrollWidth,
            cw: document.documentElement.clientWidth,
            em: em ? getComputedStyle(em).display : null,
          };
        })()""")
        check('手表 227 不横向溢出', w['sw'] <= w['cw'] + 1, w)
        check('手表上隐藏「去续期」尾巴', w['em'] == 'none', w)
        pg.screenshot(path=f'{OUT}/quickwins-101-tokenbar-watch.png')
        pg.evaluate("document.documentElement.dataset.form = 'phone'")
        pg.set_viewport_size({'width': 390, 'height': 844})
        pg.wait_for_timeout(400)

        # 点提醒条进令牌库；导入面板的说明已改口径
        pg.locator('.tokenbar').click()
        pg.wait_for_timeout(900)
        check('点提醒条进令牌库', '令牌保险库' in pg.locator('.topbar').first.inner_text(),
              pg.locator('.topbar').first.inner_text())
        pg.locator('.topbar .icon-btn[aria-label="添加令牌"]').click()
        pg.wait_for_timeout(700)
        sheet_text = ' '.join(pg.locator('.sheet').all_inner_texts())
        check('不再声称「GitHub 不会返回过期时间」', '不会在接口里返回过期时间' not in sheet_text)
        check('说明改成以响应头为准', '联网校验' in sheet_text and '过期时间' in sheet_text, sheet_text[:120])
        pg.screenshot(path=f'{OUT}/quickwins-102-addtoken.png')
        # 导入面板自己有取消按钮
        pg.locator('.sheet .btn.ghost').first.click()
        pg.wait_for_timeout(400)
        pg.locator('.topbar .icon-btn[aria-label="返回"]').click()
        pg.wait_for_timeout(600)

        # ── 2. 通知按原因筛选 ──
        pg.locator('.tabbar button', has_text='仓库').first.click()
        pg.wait_for_timeout(600)
        pg.locator('.bell-btn').click()
        pg.wait_for_timeout(1500)
        check('通知页出现原因筛选', pg.locator('.reason-chips').count() == 1)
        chips = pg.locator('.reason-chips .chip')
        labels = ' | '.join(chips.all_inner_texts())
        check('四类筛选都在', all(k in labels for k in ['提及我', '待审核', '指派给我', 'CI']), labels)
        rows_all = pg.locator('.notif-row').count()
        check('默认不按原因筛，5 条都在', rows_all == 5, rows_all)

        chips.filter(has_text='提及我').click()
        pg.wait_for_timeout(500)
        rows = pg.locator('.notif-row .row-name').all_inner_texts()
        check('「提及我」同时收 mention 与 team_mention', len(rows) == 2, rows)
        check('筛出来的是那两条', {'有人 @ 你', '@ 了你的团队'} == set(rows), rows)
        pg.screenshot(path=f'{OUT}/quickwins-110-notif-mention.png')

        chips.filter(has_text='CI').click()
        pg.wait_for_timeout(500)
        empty = pg.locator('.empty').inner_text() if pg.locator('.empty').count() else ''
        check('没有 CI 通知时给具体空态', '没有「CI」的通知' in empty, empty)
        check('空态下不是静默白屏', pg.locator('.notif-row').count() == 0)

        # 再点一次同一颗 = 取消
        chips.filter(has_text='CI').click()
        pg.wait_for_timeout(500)
        check('再点一次取消筛选', pg.locator('.notif-row').count() == 5)
        pg.locator('.topbar .icon-btn[aria-label="返回"]').click()
        pg.wait_for_timeout(500)

        # ── 3. 长按 release 附件复制直链 ──
        pg.locator('.rows .row', has_text=REPO).first.click()
        pg.wait_for_selector('.sheet .actrow', timeout=8000)
        pg.wait_for_timeout(300)
        pg.locator('.actrow', has_text='发行版').first.click()
        pg.wait_for_selector('.rel-head', timeout=8000)
        pg.wait_for_timeout(500)
        pg.locator('.rel-head').first.click()
        pg.wait_for_selector('.asset-link', timeout=8000)
        pg.wait_for_timeout(400)
        check('附件下有长按说明', '长按复制官方直链' in pg.locator('.asset-hint').inner_text())

        # 短按：照旧下载
        pg.locator('.asset-link').first.click()
        pg.wait_for_timeout(900)
        check('短按仍直接进下载面板', pg.locator('.dl-sheet').count() == 1)
        close_top(pg)
        pg.wait_for_timeout(300)
        # 关掉下载面板会回到发行版列表，但展开状态是组件内的，重新展开一次
        check('关掉下载面板回到发行版', pg.locator('.rel-head').count() == 1)
        pg.locator('.rel-head').first.click()
        pg.wait_for_selector('.asset-link', timeout=8000)
        pg.wait_for_timeout(300)

        # 长按：复制直链，且不弹下载
        pg.evaluate('navigator.clipboard.writeText("__clean__")')
        box = pg.locator('.asset-link').first.bounding_box()
        pg.mouse.move(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
        pg.mouse.down()
        pg.wait_for_timeout(800)
        pg.mouse.up()
        pg.wait_for_timeout(600)
        got = pg.evaluate('navigator.clipboard.readText()')
        t = toast_text(pg)
        check('长按复制的是官方直链', got == ASSET_URL, got)
        check('提示里带附件名', '已复制直链' in t and 'ghx-9.9.9.apk' in t, t)
        check('长按没有顺手触发下载', pg.locator('.dl-sheet').count() == 0)

        # 长按之后紧接着正常点一下，不应该被吞
        pg.locator('.asset-link').first.click()
        pg.wait_for_timeout(800)
        check('长按后的下一次点击照常下载', pg.locator('.dl-sheet').count() == 1)
        close_top(pg)
        pg.locator('.rel-head').first.click()
        pg.wait_for_selector('.asset-link', timeout=8000)
        pg.wait_for_timeout(300)

        # 桌面右键同样能复制
        pg.evaluate('navigator.clipboard.writeText("__clean__")')
        pg.locator('.asset-link').first.click(button='right')
        pg.wait_for_timeout(500)
        check('右键也能复制直链', pg.evaluate('navigator.clipboard.readText()') == ASSET_URL)
        pg.screenshot(path=f'{OUT}/quickwins-120-asset.png')

        # ── 4. 令牌已过期：提醒变红 ──
        STATE['exp'] = gh_time(-2)
        # 重新打开首页：刷新会恢复上次的路由（可能还停在仓库详情），提醒条只在列表页
        pg.goto(BASE)
        pg.wait_for_timeout(1500)
        # 刷新会恢复上次的路由（刚才停在仓库详情），返回一层才是列表页
        if pg.locator('.tokenbar').count() == 0:
            back = pg.locator('.topbar .icon-btn[aria-label="返回"]')
            if back.count() > 0:
                back.first.click()
                pg.wait_for_timeout(900)
        pg.wait_for_selector('.tokenbar', timeout=15000)
        bar2 = pg.locator('.tokenbar').inner_text()
        cls2 = pg.locator('.tokenbar').get_attribute('class') or ''
        check('过期后文案改为已过期', '已过期' in bar2, bar2)
        check('过期后是红色档', 'bad' in cls2, cls2)
        pg.screenshot(path=f'{OUT}/quickwins-130-expired.png')

        real = [e for e in errors if 'pageerror' in e]
        check('全程无脚本异常', not real, real[:3])

        b.close()

    print()
    if FAIL:
        print(f'FAILED {len(FAIL)}: ' + '; '.join(FAIL))
        raise SystemExit(1)
    print('ALL PASS')


if __name__ == '__main__':
    main()

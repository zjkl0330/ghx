#!/usr/bin/env python3
"""验证：点行内星标时写请求抖一下（第一次连接失败），要能自愈，不能直接报「连不上 GitHub」。

为什么查这个（v1.8.2）：用户反馈「点 star 会显示连不上 github」，而浏览仓库一切正常。
读请求（GET）在 `api.ts` 的 `send()` 里会重试一次，写请求一律不重试 ——
`retryable` 传的是 `method === 'GET'`。手机切基站、锁屏重连、代理抖一下的
单次失败，在浏览时被重试掩盖了，点 star 却直接冒红字，症状就是
「能看不能点」。而 star/unstar 恰恰是幂等的（PUT/DELETE 重复执行结果相同），
重试没有任何副作用。

两段：
  A. PUT 第一次失败、第二次 204 → 期望 toast 是「已 star」且星标点亮；
  B. DELETE 第一次失败、第二次 204 → 期望 toast 是「已取消 star」；
  C. 两次都失败（真断网）→ 仍要如实报错，不能假装成功。

用法：
    pnpm build && npx vite preview --port 4173
    xvfb-run -a python3 scripts/verify-starretry.py
"""
import json
import re

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4173/'
OUT = '/workspace/ghx/docs/screenshots'
OWNER = 'zjkl0330'
REPO = 'ghx'
FAIL = []
TOKEN = 'ghp_' + 'a' * 36

CORS = {
    'access-control-allow-origin': '*',
    'access-control-expose-headers': (
        'x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, x-oauth-scopes, link'
    ),
    'x-ratelimit-limit': '5000',
    'x-ratelimit-remaining': '4900',
    'x-ratelimit-reset': '1793800000',
    'x-oauth-scopes': 'repo, read:user',
}

REPO_OBJ = {
    'id': 1, 'name': REPO, 'full_name': f'{OWNER}/{REPO}',
    'owner': {'login': OWNER, 'avatar_url': ''},
    'private': False, 'visibility': 'public', 'archived': False, 'disabled': False,
    'description': '一个 GitHub 客户端', 'language': 'TypeScript',
    'stargazers_count': 12, 'forks_count': 1, 'open_issues_count': 0,
    'pushed_at': '2026-12-01T10:00:00Z', 'updated_at': '2026-12-01T10:00:00Z',
    'created_at': '2025-06-01T08:00:00Z', 'default_branch': 'main',
    'permissions': {'admin': True, 'maintain': True, 'push': True, 'pull': True},
}
USER = {
    'login': 'alice', 'id': 11, 'name': 'Alice', 'type': 'User', 'avatar_url': '',
    'html_url': 'https://github.com/alice', 'public_repos': 1,
}

# 每次用例重置：failFirst=只让第一次失败；failAll=全都失败
STATE = {'failFirst': True, 'failAll': False, 'hits': [], 'starred': False}


def check(label, cond, info=''):
    if cond:
        print(f'  ✓ {label}')
    else:
        print(f'  ✗ {label}  → {info}')
        FAIL.append(label)


def make_api():
    def handle(route):
        req = route.request
        path = re.sub(r'^https://api\.github\.com', '', req.url).split('?')[0]
        method = req.method

        if path.startswith('/user/starred/'):
            STATE['hits'].append(method)
            n = len(STATE['hits'])
            if STATE['failAll']:
                route.abort('failed')
                return
            if STATE['failFirst'] and n == 1:
                # 第一次连接失败：模拟手机切基站 / 代理抖一下
                route.abort('failed')
                return
            STATE['starred'] = method == 'PUT'
            # 204 不能带 body —— 传 '' 会让 Playwright 认成有体，请求变成失败的
            route.fulfill(status=204, headers=CORS)
            return

        if path == '/user':
            body = USER
        elif path == '/user/repos':
            body = [REPO_OBJ]
        elif path == '/user/starred':
            body = [REPO_OBJ] if STATE['starred'] else []
        elif path == '/notifications':
            body = []
        elif path == '/rate_limit':
            body = {'resources': {'core': {'limit': 5000, 'remaining': 4900, 'reset': 1793800000}}}
        else:
            body = REPO_OBJ if path.startswith('/repos/') and '/contents' not in path else []
        route.fulfill(status=200, content_type='application/json', headers=CORS, body=json.dumps(body))

    return handle


def toast_trace(pg, total_ms=3500, step=250):
    """盯着 toast 出现过的所有文案。

    toast 只活 2.6 秒，采样窗口比它长，所以不能只看「最后剩下什么」——
    要看「期间出现过什么」，否则会误判成没提示。
    """
    seen = []
    for _ in range(total_ms // step):
        pg.wait_for_timeout(step)
        if pg.locator('.toast').count():
            t = pg.locator('.toast').first.inner_text()
            if t and (not seen or seen[-1] != t):
                seen.append(t)
    return seen


def clear_toast(pg):
    """等旧 toast 自己消失 —— 不等就会读到上一动作的文案（导入账号那条会挂 2.6 秒）。"""
    for _ in range(20):
        if pg.locator('.toast').count() == 0:
            return
        pg.wait_for_timeout(300)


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
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.goto(BASE)
        pg.wait_for_timeout(700)
        pg.click('.who-btn')
        pg.wait_for_timeout(400)
        pg.click('text=添加账号')
        pg.wait_for_timeout(500)
        pg.fill('input[placeholder="例如 主力令牌"]', 'alice')
        pg.fill('input[placeholder="ghp_… 或 github_pat_…"]', TOKEN)
        pg.click('text=加密保存')
        pg.wait_for_selector('button.row', timeout=25000)
        pg.wait_for_timeout(1200)
        # 导入账号的「令牌已加密保存」toast 还在，先等它走完再开始
        clear_toast(pg)

        star = pg.locator('.row-star').first

        print('[0] 最普通的一次：PUT 直接回 204（v1.8.1 真机上就是这样报错的）')
        STATE.update(failFirst=False, failAll=False, hits=[], starred=False)
        before = star.inner_text()
        star.click()
        seen = toast_trace(pg)
        msg0 = ' | '.join(seen)
        print(f'    toast 过程={msg0!r}  按钮 {before!r} → {star.inner_text()!r}  请求 {STATE["hits"]}')
        check('204 不被当成网络错误', '连不上' not in msg0, msg0)
        check('提示「已 star」', '已 star' in msg0, msg0)
        check('星标被点亮', '★' in star.inner_text(), star.inner_text())
        check('只发一次请求（没必要的重发也不该有）', len(STATE['hits']) == 1, STATE['hits'])
        pg.screenshot(path=f'{OUT}/starretry-204.png')
        # 复位成未 star，后面的用例从头走
        STATE.update(failFirst=False, failAll=False, hits=[], starred=False)
        star.click()
        toast_trace(pg)
        clear_toast(pg)

        print('[A] star：PUT 第一次失败、第二次成功')
        STATE.update(failFirst=True, failAll=False, hits=[], starred=False)
        before = star.inner_text()
        star.click()
        seen = toast_trace(pg)
        msg = ' | '.join(seen)
        print(f'    toast 过程={msg!r}  按钮 {before!r} → {star.inner_text()!r}  请求 {STATE["hits"]}')
        check('没有报「连不上 GitHub」', '连不上' not in msg, msg)
        check('提示「已 star」', '已 star' in msg, msg)
        check('星标被点亮', '★' in star.inner_text() and '☆' not in star.inner_text(), star.inner_text())
        check('确实重发了一次（请求数 = 2）', len(STATE['hits']) == 2, STATE['hits'])
        pg.screenshot(path=f'{OUT}/starretry-on.png')
        clear_toast(pg)

        print('[B] unstar：DELETE 第一次失败、第二次成功')
        STATE.update(failFirst=True, failAll=False, hits=[], starred=True)
        star.click()
        msg = ' | '.join(toast_trace(pg))
        print(f'    toast 过程={msg!r}  按钮 → {star.inner_text()!r}  请求 {STATE["hits"]}')
        check('没有报「连不上 GitHub」', '连不上' not in msg, msg)
        check('提示「已取消 star」', '已取消' in msg, msg)
        check('星标熄灭', '☆' in star.inner_text(), star.inner_text())
        check('确实重发了一次（请求数 = 2）', len(STATE['hits']) == 2, STATE['hits'])
        clear_toast(pg)

        print('[C] 两次都失败（真断网）：必须如实报错，不能假装成功')
        STATE.update(failFirst=True, failAll=True, hits=[], starred=False)
        before = star.inner_text()
        star.click()
        msg = ' | '.join(toast_trace(pg))
        print(f'    toast 过程={msg!r}  按钮 {before!r} → {star.inner_text()!r}  请求 {STATE["hits"]}')
        check('如实报错（含「连不上」）', '连不上' in msg, msg)
        check('星标没有被点亮（不谎报成功）', '☆' in star.inner_text(), star.inner_text())

        print('[D] 页面级异常')
        check('没有 pageerror', not errors, errors[:2])
        b.close()

    print()
    if FAIL:
        print(f'FAILED {len(FAIL)}: ' + '; '.join(FAIL))
        raise SystemExit(1)
    print('ALL PASS')


if __name__ == '__main__':
    main()

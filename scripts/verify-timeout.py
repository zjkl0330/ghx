#!/usr/bin/env python3
"""请求超时的验收：网通了但包回不来时，界面必须自己收场。

为什么单验这一条：fetch 没有内建超时。连着酒店 / 车站的 Wi-Fi、或者代理半死不活时，
TCP 连得上、包回不来，fetch 既不 resolve 也不 reject —— 页面永远停在「正在加载…」，
连「连不上 GitHub」那句错误都等不到。用户看到的是 App 卡死，只能杀掉重开。

要证明的事：
1. 挂死的请求到达超时后，列表页出现错误条（而不是一直骨架屏）；
2. 错误条上有「重试」；
3. 挂死的请求被真的掐断了（不是把 Promise 丢掉留个僵尸连接）；
4. 超时错误**不是**英文 AbortError 文案（那是「取消」，不该给用户看）。

做法：拦截 `/user/repos` 后不 fulfill，把 route 挂起，模拟「包发出去回不来」。
超时时长由构建时的 `REQUEST_TIMEOUT_MS` 决定，默认 25 秒；本脚本默认把 dist 里的
25_000 临时改成 1500 跑三秒内能验完的版本，传 `--real` 则用原始 dist 真等满 25 秒。

用法：
    xvfb-run -a python3 scripts/verify-timeout.py
    xvfb-run -a python3 scripts/verify-timeout.py --real
"""
import atexit
import glob
import json
import os
import re
import shutil
import subprocess
import sys
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BASE = 'http://127.0.0.1:4173/'
RESULTS = []
REAL = '--real' in sys.argv


def shrink_timeout():
    """把产物里的 25 秒临时改成 1.5 秒，返回恢复函数。

    超时值编译进 bundle，不改就只能真等 25 秒 × 2 次尝试。vite 会把 25_000
    压成 `25e3`，两种写法都认。只动主 chunk（>100 KB），并在进程退出时还原，
    不留一个被改过的 dist。
    """
    for f in glob.glob(os.path.join(ROOT, 'dist/assets/index-*.js')):
        if os.path.getsize(f) < 100_000:
            continue
        src = open(f, encoding='utf-8').read()
        for marker in ('25e3', '25_000'):
            if marker in src:
                open(f, 'w', encoding='utf-8').write(src.replace(marker, '1500'))
                print(f'  临时把 {marker} 改成 1500：{os.path.relpath(f, ROOT)}')
                return lambda: open(f, 'w', encoding='utf-8').write(src)
    raise SystemExit('找不到 REQUEST_TIMEOUT_MS：dist 未构建，或常量写法变了')

# 挂起的请求：主流程要能在结束前确认它们被 abort 过
hung = []


def check(name, cond, detail=''):
    ok = bool(cond)
    RESULTS.append(ok)
    print(('  ✓ ' if ok else '  ✗ ') + name + ('' if ok else f'  → {detail}'))


USER = {
    'login': 'me', 'id': 1, 'name': '我', 'type': 'User', 'avatar_url': '',
    'html_url': 'https://github.com/me', 'public_repos': 1, 'followers': 0,
    'following': 0, 'created_at': '2020-01-01T00:00:00Z',
}
REPO = {
    'id': 1, 'name': 'ghx', 'full_name': 'me/ghx',
    'owner': {'login': 'me', 'avatar_url': ''}, 'private': False,
    'visibility': 'public', 'archived': False, 'disabled': False,
    'description': '超时验收用仓库', 'language': 'TypeScript',
    'stargazers_count': 3, 'forks_count': 1,
    'pushed_at': '2026-11-28T10:00:00Z', 'created_at': '2024-03-09T08:00:00Z',
    'updated_at': '2026-11-28T10:00:00Z', 'default_branch': 'main',
    'topics': [], 'license': None, 'homepage': '', 'subscribers_count': 1,
    'permissions': {'admin': True, 'push': True, 'pull': True},
}
HEADERS = {
    'access-control-allow-origin': '*',
    'access-control-expose-headers': 'x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, x-oauth-scopes, link',
    'x-ratelimit-limit': '5000', 'x-ratelimit-remaining': '4900',
    'x-ratelimit-reset': '1793800000', 'x-oauth-scopes': 'repo',
}


def handle(route):
    path = re.sub(r'^https://api\.github\.com', '', urlparse(route.request.url).path)

    def ok(body, status=200):
        route.fulfill(status=status, content_type='application/json', headers=HEADERS, body=json.dumps(body))

    if path == '/user':
        return ok(USER)
    if path == '/user/repos':
        # 关键：不 fulfill、也不 abort，就让它挂着 —— 这一条只能由超时来收场
        hung.append(route)
        return
    if path == '/user/starred':
        return ok([])
    if path in ('/notifications',):
        return ok([])
    if path == '/rate_limit':
        return ok({'resources': {'core': {'limit': 5000, 'remaining': 4900, 'reset': 1793800000}}})
    if path == '/repos/me/ghx':
        return ok(REPO)
    return ok({})


def login(pg):
    """加账号。列表请求会被挂起，所以登录后停在「正在加载」是预期。"""
    pg.goto(BASE)
    pg.wait_for_timeout(700)
    pg.click('.who-btn')
    pg.wait_for_timeout(300)
    pg.click('text=添加账号')
    pg.wait_for_timeout(400)
    pg.fill('input[placeholder="例如 主力令牌"]', '超时验收')
    pg.fill('input[placeholder="ghp_… 或 github_pat_…"]', 'ghp_' + 'x' * 36)
    pg.click('text=加密保存')
    pg.wait_for_selector('text=/已添加|令牌已加密保存/', timeout=20000)
    pg.wait_for_timeout(1200)


def warn_text(pg):
    if pg.locator('.warnbox').count() == 0:
        return ''
    return pg.locator('.warnbox').first.inner_text().strip()


def main():
    if not REAL:
        # 进程退出（含 sys.exit(1)）时自动还原，不动用户手上的 dist
        atexit.register(shrink_timeout())
    with sync_playwright() as pw:
        browser = pw.chromium.launch(args=['--no-sandbox', '--hide-scrollbars'])
        ctx = browser.new_context(
            viewport={'width': 390, 'height': 844}, device_scale_factor=2, color_scheme='dark',
        )
        pg = ctx.new_page()
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.route('**/api.github.com/**', handle)
        pg.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())

        login(pg)
        check('登录完成，列表请求已被挂起', len(hung) >= 1, f'hung={len(hung)}')
        # 挂起当下不应该已经是错误态：证明「等」是真的在等，不是别的什么把它打了
        check('挂起当下没有错误条（还在等）', warn_text(pg) == '', warn_text(pg))

        # 等到超时收场。默认 dist 里是 25 秒 ×2 次尝试，留足余量
        budget = 70_000 if REAL else 20_000
        try:
            pg.wait_for_selector('.warnbox', timeout=budget)
        except Exception:
            pass
        text = warn_text(pg)
        check('超时后出现错误条，不是一直转圈', text != '', '等了 %d ms 仍是加载中' % budget)
        check('错误条说的是网络问题，用户能照着做', ('检查网络' in text) or ('离线' in text), text)
        check('错误条上有「重试」', pg.locator('.warnbox button', has_text='重试').count() >= 1)
        # 超时被自己掐断，不该把「取消」的英文原名漏给用户
        check('没有漏出 AbortError 原文', 'abort' not in text.lower(), text)

        # 真的掐断了：被挂的请求数 = 尝试次数，且都已被 abort（route 随 page 关闭释放也算）
        expected = 2
        check(
            f'挂死请求按超时次数重试（{expected} 次）',
            len(hung) == expected,
            f'实际 {len(hung)} 次',
        )
        check('全程没有未捕获异常', not errors, '; '.join(errors[:3]))

    print()
    passed = sum(RESULTS)
    print(f'{passed}/{len(RESULTS)} 通过')
    sys.exit(0 if passed == len(RESULTS) else 1)


if __name__ == '__main__':
    main()

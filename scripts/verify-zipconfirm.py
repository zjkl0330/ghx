#!/usr/bin/env python3
"""源码 ZIP 的二级确认 —— 端到端验收。

要证明：
1. 仓库页点「压缩包」先出确认层，不直接开下载面板；
2. 确认层显示要下的文件名与「大小未知」，不发任何下载 / 测速请求；
3. 点「取消」只收确认层，人还在仓库页，仍然零请求；
4. 点「继续」才进下载面板，此时才出现测速请求；
5. 源码 ZIP 只能交给浏览器（应用内下载对安装包才有意义），面板如实说；
6. 反证：把确认分支去掉（archive 直接 openDownload），第 1 条必挂。

用法：
    python3 scripts/verify-zipconfirm.py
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
OWNER, REPO = 'me', 'ghx'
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
# 所有打到 codeload / archive 的请求：确认层出现期间必须是 0
ARCHIVE_HITS = []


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

    if path == f'/repos/{OWNER}/{REPO}':
        return ok(vs.REPOS[0])
    # 仓库页根目录：返回空数组，别让 listDir 走到 {} 分支抛「不是目录」
    if re.fullmatch(rf'/repos/{OWNER}/{REPO}/contents/?', path):
        return ok([])

    if path.startswith(f'/repos/{OWNER}/'):
        return ok({})
    if path.startswith('/users/'):
        return ok({**vs.USER, 'login': path.split('/')[2]})
    return ok({})


def block_archive(route):
    """把真实的 codeload / archive 请求拦下来并记账，别真去连外网。"""
    ARCHIVE_HITS.append(route.request.url)
    route.abort()


def goto_repo(pg):
    pg.click(f'.rows > .row:has-text("{REPO}") .row-name')
    pg.wait_for_timeout(500)
    pg.click('text=仓库主页')
    pg.wait_for_selector('.chip:has-text("压缩包")', timeout=20000)
    pg.wait_for_timeout(500)


def confirm_open(pg):
    return pg.locator('.sheet h3:has-text("下载源码压缩包？")').count() > 0


def dl_open(pg):
    return pg.locator('.dl-sheet').count() > 0


def run(pw, browser):
    ctx = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                              has_touch=True, is_mobile=True, color_scheme='dark')
    pg = ctx.new_page()
    errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.route('**/api.github.com/**', handle)
    pg.route(re.compile(r'.*(archive/refs/heads/|codeload\.github\.com).*'), block_archive)

    vs.add_account(pg)
    pg.wait_for_selector('.rows > .row', timeout=20000)
    goto_repo(pg)

    print('— A. 点「压缩包」先出确认，不直接进面板 —')
    pg.click('.chip:has-text("压缩包")')
    pg.wait_for_timeout(700)
    check('出现确认层', confirm_open(pg), pg.locator('.sheet h3').all_text_contents())
    check('没有直接打开下载面板', not dl_open(pg))
    check('确认前零下载请求', len(ARCHIVE_HITS) == 0, ARCHIVE_HITS[:3])

    sheet_text = pg.text_content('.sheet') or ''
    check('显示文件名 ghx-main.zip', 'ghx-main.zip' in sheet_text, sheet_text[:120])
    check('标明大小未知', '大小未知' in sheet_text, sheet_text[:120])
    check('说明是先测速再下', '256 KB' in sheet_text, sheet_text[:160])

    print('— B. 取消：只收层，人还在仓库页 —')
    if not confirm_open(pg):
        # 反证时走的这条：确认层根本没出现，后面的「点取消」没有目标可点
        check('确认层缺失，后续步骤无法进行', False, 'A 段的失败已经定位到原因')
        check('无未捕获异常', not errors, errors[:2])
        ctx.close()
        return
    pg.click('.sheet .btn.ghost:has-text("取消")')
    pg.wait_for_timeout(500)
    check('确认层收起', not confirm_open(pg))
    check('仍在仓库页（压缩包按钮还在）', pg.locator('.chip:has-text("压缩包")').count() == 1)
    check('取消全程零下载请求', len(ARCHIVE_HITS) == 0, ARCHIVE_HITS[:3])

    print('— C. 继续：进下载面板，此时才测速 —')
    pg.click('.chip:has-text("压缩包")')
    pg.wait_for_timeout(500)
    pg.click('.sheet .btn.primary:has-text("继续")')
    pg.wait_for_selector('.dl-sheet', timeout=10000)
    pg.wait_for_timeout(1200)
    check('下载面板打开', dl_open(pg))
    check('面板标题是源码压缩包', '源码压缩包' in (pg.text_content('.dl-sheet') or ''))
    check('确认后才出现下载/测速请求', len(ARCHIVE_HITS) > 0, len(ARCHIVE_HITS))
    check('面板显示 ghx-main.zip', 'ghx-main.zip' in (pg.text_content('.dl-sheet') or ''))

    print('— D. 源码 ZIP 只能交给浏览器 —')
    text = pg.text_content('.dl-sheet') or ''
    check('下载按钮是「用浏览器下载」',
          pg.locator('.dl-sheet .btn.primary:has-text("用浏览器下载")').count() == 1, text[-200:])
    check('不给「应用内下载」可选',
          pg.locator('.dl-sheet .seg button:has-text("应用内下载")').is_disabled())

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

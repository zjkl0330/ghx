#!/usr/bin/env python3
"""令牌优先级的端到端验收。

要证明：
1. 多账号时令牌保险库按优先级排列，第一条标「默认」；
2. 上移一位后顺序变化，并立刻落盘到 ghx.acct.order；
3. 冷启动（reload）激活的是优先级第一条，而不是导入顺序第一条；
4. 反证：清掉顺序记录后，冷启动回到导入顺序 —— 证明默认确实由这份顺序决定。

用法：
    python3 scripts/verify-tokenorder.py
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
OUT = 'docs/screenshots'

# 两个不同令牌，mock 按 Authorization 头区分归属
TOK_A = 'ghp_' + 'a' * 36
TOK_B = 'ghp_' + 'b' * 36
LOGIN_BY_TOKEN = {TOK_A: 'alpha', TOK_B: 'beta'}

PASS, FAIL = 0, 0


def check(name, cond, detail=''):
    global PASS, FAIL
    if cond:
        PASS += 1
        print(f'  ✓ {name}')
    else:
        FAIL += 1
        print(f'  ✗ {name}  {detail}')


def fulfill(route, body, status=200):
    route.fulfill(
        status=status,
        content_type='application/json',
        headers={
            'access-control-allow-origin': '*',
            'access-control-expose-headers': 'x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, x-oauth-scopes, link',
            'x-ratelimit-limit': '5000',
            'x-ratelimit-remaining': '4900',
            'x-ratelimit-reset': '1793800000',
            'x-oauth-scopes': 'repo',
        },
        body=json.dumps(body),
    )


def handle(route):
    req = route.request
    path = re.sub(r'^https://api\.github\.com', '', urlparse(req.url).path)
    if path == '/user':
        auth = req.headers.get('authorization', '')
        tok = auth[7:] if auth.lower().startswith('bearer ') else ''
        login = LOGIN_BY_TOKEN.get(tok, 'alpha')
        return fulfill(route, {**vs.USER, 'login': login, 'name': login})
    return vs.handle(route)


def who_text(pg):
    return (pg.evaluate("() => document.querySelector('.who-btn')?.innerText || ''") or '').strip()


def wait_who(pg, needle, timeout=20000):
    try:
        pg.wait_for_function(
            "t => (document.querySelector('.who-btn')?.innerText || '').includes(t)",
            arg=needle,
            timeout=timeout,
        )
        return True
    except Exception:
        return False


def add_account(pg, name, token, first=False):
    pg.click('.who-btn')
    pg.wait_for_timeout(400)
    pg.click('text=添加账号')
    pg.wait_for_timeout(450)
    pg.fill('input[placeholder="例如 主力令牌"]', name)
    pg.fill('input[placeholder="ghp_… 或 github_pat_…"]', token)
    pg.click('text=加密保存')
    pg.wait_for_selector('text=/已添加|令牌已加密保存|令牌已加密/', timeout=20000)
    pg.wait_for_timeout(2200)


def open_vault(pg):
    pg.click('.avatar-btn')
    pg.wait_for_timeout(450)
    pg.locator('button.linkrow', has_text='令牌保险库').first.click()
    pg.wait_for_timeout(600)
    pg.wait_for_selector('.tk-keys', timeout=15000)


def vault_rows(pg):
    """保险库里的顺序：[(名称, 序号徽章)]"""
    names = pg.locator('.tk .tk-name').all_inner_texts()
    ranks = pg.locator('.tk .tk-rank').all_inner_texts()
    return [(n.strip(), (ranks[i] if i < len(ranks) else '').strip()) for i, n in enumerate(names)]


def read_order(pg):
    return pg.evaluate("() => { try { return JSON.parse(localStorage.getItem('ghx.acct.order') || '[]') } catch { return [] } }")


def main():
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        ctx = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
        pg = ctx.new_page()
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)[:200]))
        pg.route('**/api.github.com/**', handle)

        print('— A. 导入两个账号 —')
        pg.goto(BASE)
        pg.wait_for_timeout(800)
        add_account(pg, '主号', TOK_A)
        pg.wait_for_selector('.rows .row', timeout=25000)
        check('第一个账号自动激活', wait_who(pg, 'alpha'), who_text(pg))

        add_account(pg, '小号', TOK_B)
        check('新增账号不抢当前会话', 'alpha' in who_text(pg), who_text(pg))

        print('— B. 保险库按优先级排列 —')
        open_vault(pg)
        rows = vault_rows(pg)
        print('    顺序:', rows)
        check('两条令牌都在', len(rows) == 2, rows)
        check('导入顺序 = 初始优先级', [r[0] for r in rows] == ['主号', '小号'], rows)
        check('第一条标「默认」', rows[0][1] == '默认', rows[0])
        check('第二条标序号', rows[1][1] == '#2', rows[1])
        order0 = read_order(pg)
        check('顺序已落盘', len(order0) == 2, order0)
        pg.screenshot(path=f'{OUT}/token-order-1.png')

        print('— C. 上移小号 —')
        pg.locator('.tk').nth(1).locator('.tk-up').click()
        pg.wait_for_timeout(500)
        rows = vault_rows(pg)
        print('    上移后:', rows)
        check('小号排到第一', [r[0] for r in rows] == ['小号', '主号'], rows)
        check('默认徽章跟着走', rows[0][1] == '默认' and rows[1][1] == '#2', rows)
        order1 = read_order(pg)
        check('新顺序已落盘', order1[0] == order0[1] and order1[1] == order0[0], (order0, order1))
        check('第一位上移按钮禁用', pg.locator('.tk').nth(0).locator('.tk-up').is_disabled())
        pg.screenshot(path=f'{OUT}/token-order-2.png')

        print('— D. 冷启动按优先级激活 —')
        pg.reload(wait_until='domcontentloaded')
        pg.wait_for_selector('.rows .row', timeout=30000)
        check('冷启动激活的是优先级第一条（beta）', wait_who(pg, 'beta'), who_text(pg))

        print('— E. 反证：清掉顺序 —')
        pg.evaluate("() => localStorage.removeItem('ghx.acct.order')")
        pg.reload(wait_until='domcontentloaded')
        pg.wait_for_selector('.rows .row', timeout=30000)
        check('没有顺序时退回导入顺序（alpha）', wait_who(pg, 'alpha'), who_text(pg))

        check('没有 JS 异常', len(errors) == 0, errors[:3])
        browser.close()

    print(f'\n通过 {PASS}，失败 {FAIL}')
    return 0 if FAIL == 0 else 1


if __name__ == '__main__':
    sys.exit(main())

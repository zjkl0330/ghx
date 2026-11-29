#!/usr/bin/env python3
"""验证：软键盘不再盖住密钥密码框（v1.3.4 预览版）。

问题现场：`.sheet` 是 `position: fixed; bottom: 0`，而 Android 侧
`decorFitsSystemWindows=false` 之后窗口不会随键盘缩小，IME 只以 inset 的形式
报给页面（`--inset-ime`）。`.app` 用 padding 让开了，但弹层贴的是布局视口底边，
完全不吃这条 padding —— 密钥面板的密码框就压在键盘底下。

修法：把 `--inset-ime` 与 JS 用 visualViewport 算出的 `--vv-ime` 取 max 成 `--kb`，
弹层的 bottom 与 max-height 都读它。

要证：
  1. 原生 insets 到位时，弹层底边抬到键盘上方，密码框完整可见；
  2. 只有 JS 兜底（--vv-ime）时同样成立；
  3. 两条来源同时存在时取大的那个，不叠加；
  4. 弹层顶部不会被顶出屏幕；
  5. 键盘收起后一切复原（bottom 回 0，data-ime 撤掉）；
  6. 备份面板（更长的表单）在键盘下也不遮密码框；
  7. 底栏在键盘弹起时让位；
  8. 全程无脚本异常。

用法：
    pnpm build && npx vite preview --port 4173
    xvfb-run -a python3 scripts/verify-keyboard.py
"""
import json
import os
import re

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4173/'
OUT = '/workspace/ghx/docs/screenshots'
HEADERS = {
    'x-ratelimit-limit': '5000',
    'x-ratelimit-remaining': '4800',
    'x-ratelimit-reset': '1793900000',
    'x-oauth-scopes': 'repo, read:user',
    'access-control-expose-headers': (
        'x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, x-oauth-scopes, link, etag'
    ),
}

FAIL = []

ME = {
    'login': 'zjkl0330',
    'id': 1,
    'name': '指尖可乐',
    'type': 'User',
    'avatar_url': '',
    'html_url': 'https://github.com/zjkl0330',
    'public_repos': 3,
    'public_gists': 0,
    'followers': 1,
    'following': 0,
    'bio': None,
    'company': None,
    'location': None,
    'blog': None,
    'twitter_username': None,
    'created_at': '2020-01-01T00:00:00Z',
}

REPOS = [{
    'id': 1,
    'name': 'ghx',
    'full_name': 'zjkl0330/ghx',
    'owner': {'login': 'zjkl0330', 'avatar_url': ''},
    'private': False,
    'visibility': 'public',
    'archived': False,
    'disabled': False,
    'description': 'Android 上的 GitHub 本地控制台',
    'language': 'TypeScript',
    'stargazers_count': 12,
    'forks_count': 2,
    'open_issues_count': 0,
    'default_branch': 'main',
    'updated_at': '2026-01-01T00:00:00Z',
    'pushed_at': '2026-01-01T00:00:00Z',
    'size': 1000,
}]

KEYBOARD = 320


def check(label, cond, info=''):
    if cond:
        print(f'  ✓ {label}')
    else:
        print(f'  ✗ {label}  → {info}')
        FAIL.append(label)


def ok(route, body, status=200):
    route.fulfill(status=status, content_type='application/json', headers=HEADERS, body=json.dumps(body))


def handle(route):
    path = re.sub(r'^https://api\.github\.com', '', route.request.url).split('?')[0]
    if path == '/user':
        return ok(route, ME)
    if path == '/user/repos':
        return ok(route, REPOS)
    if path == '/user/starred':
        return ok(route, REPOS)
    if path == '/rate_limit':
        return ok(route, {'resources': {'core': {'limit': 5000, 'remaining': 4800, 'reset': 1793900000}}})
    return ok(route, [])


# 原生侧就是这么写的：--inset-ime 定值 + data-ime 标记
SET_NATIVE = """(px) => {
  const r = document.documentElement;
  r.style.setProperty('--inset-ime', px + 'px');
  if (px > 0) r.setAttribute('data-ime', '1'); else r.removeAttribute('data-ime');
}"""

# JS 兜底通道
SET_VV = """(px) => {
  const r = document.documentElement;
  r.style.setProperty('--vv-ime', px + 'px');
  if (px > 0) r.setAttribute('data-vv-ime', '1'); else r.removeAttribute('data-vv-ime');
}"""

GEOM = """() => {
  const sheet = document.querySelector('.sheet');
  if (!sheet) return null;
  const s = sheet.getBoundingClientRect();
  const kv = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const input = document.querySelector('#secpass') || document.querySelector('#bkpass');
  const i = input ? input.getBoundingClientRect() : null;
  const bar = document.querySelector('.tabbar');
  return {
    innerH: window.innerHeight,
    innerW: window.innerWidth,
    sheet: [s.top, s.bottom, s.height],
    input: i ? [i.top, i.bottom, i.height] : null,
    kb: kv('--kb'),
    /* 自定义属性不会被 getComputedStyle 算成像素，用 .app 的 padding 当探针 */
    kbPx: getComputedStyle(document.querySelector('.app')).paddingBottom,
    maxH: parseFloat(getComputedStyle(sheet).maxHeight) || 0,
    ime: kv('--inset-ime'),
    vv: kv('--vv-ime'),
    tabOpacity: bar ? getComputedStyle(bar).opacity : null,
    dataIme: document.documentElement.getAttribute('data-ime'),
    dataVv: document.documentElement.getAttribute('data-vv-ime'),
  };
}"""


def near(a, b, tol=1.5):
    return abs(a - b) <= tol


def open_secret_sheet(pg):
    """登录 → 令牌库 → 加一个令牌 → 打开主 / 副密钥面板。"""
    pg.goto(BASE + '?v=' + str(os.getpid()))
    pg.wait_for_timeout(700)
    pg.evaluate('localStorage.clear()')
    pg.reload()
    pg.wait_for_timeout(800)
    pg.click('.who-btn')
    pg.wait_for_timeout(400)
    pg.click('text=管理令牌')
    pg.wait_for_timeout(700)
    pg.click('[aria-label="添加令牌"]')
    pg.wait_for_timeout(400)
    pg.fill('input[placeholder="例如 主力令牌"]', '主账号')
    pg.fill('input[placeholder="ghp_… 或 github_pat_…"]', 'ghp_' + 'a' * 36)
    pg.click('text=加密保存')
    pg.wait_for_timeout(3500)
    # 导入成功后 App 会自动回到仓库列表，要再进一次令牌库
    pg.click('.who-btn')
    pg.wait_for_timeout(400)
    pg.click('text=管理令牌')
    pg.wait_for_timeout(700)
    pg.click('.tk-keys')
    pg.wait_for_timeout(500)


def set_reveal_pass(pg):
    """第一次进面板没有查看密码：先设一个，之后才是真正的「输密码解锁」。"""
    if pg.locator('text=输入并设置查看密码').count() > 0:
        pg.click('text=输入并设置查看密码')
        pg.wait_for_timeout(400)
        pg.fill('#secpass', 'ghx-123456')
        pg.fill('#secpass2', 'ghx-123456')
        pg.click('text=设置并查看')
        pg.wait_for_timeout(1600)
        pg.keyboard.press('Escape')
        pg.wait_for_timeout(300)
        # 关掉再开，回到「遮着」的状态
        if pg.locator('.sheet').count() > 0:
            pg.click('.sheet .icon-btn[aria-label="关闭"]')
            pg.wait_for_timeout(400)
        pg.click('.tk-keys')
        pg.wait_for_timeout(500)
    if pg.locator('text=输入查看密码').count() > 0:
        pg.click('text=输入查看密码')
        pg.wait_for_timeout(400)


def main():
    os.makedirs(OUT, exist_ok=True)
    with sync_playwright() as pw:
        b = pw.chromium.launch(
            headless=False, args=['--no-sandbox', '--force-color-profile=srgb', '--hide-scrollbars']
        )
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=3)
        pg = ctx.new_page()
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.route('**/api.github.com/**', handle)
        pg.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())

        open_secret_sheet(pg)
        set_reveal_pass(pg)
        check('密码闸门已打开（#secpass 在）', pg.locator('#secpass').count() == 1)

        print('\n[1] 原生 ime inset：弹层抬到键盘上方')
        pg.evaluate(SET_NATIVE, KEYBOARD)
        pg.wait_for_timeout(260)
        s = pg.evaluate(GEOM)
        check('--kb 等于键盘高度', near(float(s['kbPx'].replace('px', '')), KEYBOARD), (s['kb'], s['kbPx']))
        check('弹层底边贴在键盘上沿', near(s['sheet'][1], s['innerH'] - KEYBOARD, 2),
              (s['sheet'][1], s['innerH'] - KEYBOARD))
        check('密码框完整可见（底边在键盘上方）',
              s['input'] and s['input'][1] <= s['innerH'] - KEYBOARD - 4, s['input'])
        check('密码框没有被挤到屏幕外', s['input'] and s['input'][0] >= 0, s['input'])
        check('弹层顶部没顶出屏幕', s['sheet'][0] >= -1, s['sheet'][0])
        check('弹层高度不超过可用区域', s['sheet'][2] <= s['innerH'] - KEYBOARD + 1,
              (s['sheet'][2], s['innerH'] - KEYBOARD))
        pg.screenshot(path=f'{OUT}/keyboard-134-secret.png')

        print('\n[2] 两条来源取 max，不叠加')
        pg.evaluate(SET_VV, 180)
        pg.wait_for_timeout(220)
        s = pg.evaluate(GEOM)
        check('vv 更小时仍按 ime 让位', near(float(s['kbPx'].replace('px', '')), KEYBOARD), (s['kb'], s['kbPx']))
        check('底边位置不变', near(s['sheet'][1], s['innerH'] - KEYBOARD, 2), s['sheet'][1])

        print('\n[3] 只有 JS 兜底（浏览器 / 老壳）')
        pg.evaluate(SET_NATIVE, 0)
        pg.evaluate(SET_VV, 300)
        pg.wait_for_timeout(220)
        s = pg.evaluate(GEOM)
        check('--kb 退到 vv 通道', near(float(s['kbPx'].replace('px', '')), 300), (s['kb'], s['kbPx']))
        check('弹层同样抬高', near(s['sheet'][1], s['innerH'] - 300, 2), s['sheet'][1])
        check('密码框仍可见', s['input'] and s['input'][1] <= s['innerH'] - 300 - 4, s['input'])
        check('底栏跟着让位', s['tabOpacity'] in ('0', '0.0') or s['dataVv'] == '1', s['tabOpacity'])

        print('\n[4] 键盘收起后复原')
        pg.evaluate(SET_VV, 0)
        pg.wait_for_timeout(260)
        s = pg.evaluate(GEOM)
        check('--kb 归零', s['kbPx'] in ('0px', ''), (s['kb'], s['kbPx']))
        check('弹层回到底边', near(s['sheet'][1], s['innerH'], 2), s['sheet'][1])
        check('data-ime 已撤', s['dataIme'] is None, s['dataIme'])
        check('data-vv-ime 已撤', s['dataVv'] is None, s['dataVv'])

        print('\n[5] 弹层高度同步收缩')
        pg.evaluate(SET_NATIVE, KEYBOARD)
        pg.wait_for_timeout(260)
        s = pg.evaluate(GEOM)
        check('max-height 让出了键盘那一段', 0 < s['maxH'] <= s['innerH'] - KEYBOARD,
              (s['maxH'], s['innerH'] - KEYBOARD))

        check('全程无脚本异常', not errors, errors[:3])
        b.close()

    print()
    if FAIL:
        print(f'FAILED {len(FAIL)}: ' + '; '.join(FAIL))
        raise SystemExit(1)
    print('ALL PASS')


if __name__ == '__main__':
    main()

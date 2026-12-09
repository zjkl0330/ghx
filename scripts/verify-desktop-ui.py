"""验证：桌面窗口下的界面尺寸与输入法交互（Windows 用户天天踩的那几处）。

`verify-desktop.py` 守的是「壳起来了、托管的是 dist」；这一份守的是**用起来**：

  [A] 1100×780（默认窗口）下内容列是 860px 居中一列，不是被拉满整屏；
  [B] 400×520（最小窗口）下不横向溢出 —— 用户把窗口拖到最小是常态；
  [C] 输入法组词期间，搜索框不发请求、按回车也不提交；
  [D] 组词结束后补发一次，且只补一次（不能因为挡住而永远不搜）；
  [E] 正常打字仍然只发一次（修复不能把「边打边搜」弄没）；
  [F] 全程无 pageerror。

右键菜单与窗口位置回读不在这里 —— 它们不依赖 Chromium，跑 `node scripts/test-shell.mjs`。

用法：
    pnpm build && npx vite preview --port 4173
    xvfb-run -a python3 scripts/verify-desktop-ui.py
"""
import json
import re
import sys

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4173/'
FAIL = []

CORS = {
    'access-control-allow-origin': '*',
    'access-control-expose-headers': 'x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, x-oauth-scopes, link',
    'x-ratelimit-limit': '5000',
    'x-ratelimit-remaining': '4900',
    'x-ratelimit-reset': '1793800000',
    'x-oauth-scopes': 'repo',
}

REPOS = [
    {
        'id': 1, 'name': 'ghx', 'full_name': 'alice/ghx', 'private': False, 'visibility': 'public',
        'owner': {'login': 'alice', 'avatar_url': ''}, 'description': 'GitHub 本地控制台',
        'language': 'TypeScript', 'stargazers_count': 12, 'forks_count': 1, 'open_issues_count': 0,
        'pushed_at': '2026-12-01T10:00:00Z', 'updated_at': '2026-12-01T10:00:00Z',
        'created_at': '2025-06-01T08:00:00Z', 'default_branch': 'main',
    },
    {
        'id': 2, 'name': 'notes', 'full_name': 'alice/notes', 'private': True, 'visibility': 'private',
        'owner': {'login': 'alice', 'avatar_url': ''}, 'description': '随手记',
        'language': 'Markdown', 'stargazers_count': 0, 'forks_count': 0, 'open_issues_count': 0,
        'pushed_at': '2026-11-20T10:00:00Z', 'updated_at': '2026-11-20T10:00:00Z',
        'created_at': '2025-01-01T08:00:00Z', 'default_branch': 'main',
    },
]


def check(name, ok, detail=''):
    print(('  ✓ ' if ok else '  ✗ ') + name + ('' if ok else f'  → {detail}'))
    if not ok:
        FAIL.append(name)


def api(route):
    req = route.request
    path = re.sub(r'^https://api\.github\.com', '', req.url).split('?')[0]

    if path == '/user':
        body = {'login': 'alice', 'id': 11, 'name': 'Alice', 'type': 'User'}
    elif path == '/user/repos':
        body = REPOS
    elif path == '/user/starred':
        body = []
    elif path == '/search/repositories':
        body = {'total_count': len(REPOS), 'incomplete_results': False, 'items': REPOS}
    elif path == '/rate_limit':
        body = {'resources': {'core': {'limit': 5000, 'remaining': 4900, 'reset': 1793800000}}}
    elif path == '/notifications':
        body = []
    elif req.method in ('PUT', 'POST', 'PATCH', 'DELETE'):
        route.fulfill(status=204, headers=CORS, body='')
        return
    else:
        body = {}

    route.fulfill(status=200, content_type='application/json', headers=CORS, body=json.dumps(body))


def login(pg):
    pg.click('.who-btn')
    pg.wait_for_timeout(400)
    pg.click('text=添加账号')
    pg.wait_for_timeout(500)
    pg.fill('input[placeholder="例如 主力令牌"]', '主力令牌')
    pg.fill('input[placeholder="ghp_… 或 github_pat_…"]', 'ghp_' + 'a' * 36)
    pg.click('text=加密保存')
    pg.wait_for_selector('button.row', timeout=25000)
    pg.wait_for_timeout(1500)


def back_home(pg):
    """一路退回主界面（底栏出现即停）。搜索页、我的页都是路由，要一层层退。"""
    for _ in range(6):
        if pg.locator('.tabbar button').count() > 0:
            return
        if pg.locator('.topbar button[aria-label="返回"]').count():
            pg.locator('.topbar button[aria-label="返回"]').first.click()
        else:
            pg.keyboard.press('Escape')
        pg.wait_for_timeout(600)
    raise AssertionError('退不回主界面')


def new_page(b, w, h):
    ctx = b.new_context(viewport={'width': w, 'height': h}, device_scale_factor=1)
    ctx.route('**/api.github.com/**', api)
    ctx.route(re.compile(r'^https://(?!127\.0\.0\.1|localhost|api\.github\.com).*'), lambda r: r.abort())
    # 桌面壳在页面脚本之前注入这个标记，前端据此切到桌面断点（见 src/main.tsx）
    ctx.add_init_script(
        "Object.defineProperty(window,'ghxDesktop',{value:{desktop:true,platform:'win32',electron:'33.4.11'}});"
    )
    pg = ctx.new_page()
    errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    reqs = []
    pg.on('request', lambda r: reqs.append(r.url) if '/search/repositories' in r.url else None)
    pg.goto(BASE)
    pg.wait_for_timeout(900)
    login(pg)
    pg.wait_for_timeout(1500)
    return ctx, pg, errors, reqs


def main():
    with sync_playwright() as p:
        b = p.chromium.launch(headless=False, args=['--no-sandbox'])

        print('[A] 默认窗口 1100×780：内容列 860 居中')
        ctx, pg, errors, reqs = new_page(b, 1100, 780)
        check('桌面标记生效', pg.evaluate("document.documentElement.getAttribute('data-desktop')") == '1')
        box = pg.evaluate("""(() => {
          const el = document.querySelector('.rows') || document.querySelector('.page');
          const r = el.getBoundingClientRect();
          return { x: r.x, w: r.width, vw: innerWidth };
        })()""")
        check('内容列宽 860（不是拉满 1100）', 820 <= box['w'] <= 880, box)
        center = box['x'] + box['w'] / 2
        check('内容列水平居中', abs(center - box['vw'] / 2) <= 2, box)
        check('没有横向溢出', pg.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'))
        pg.screenshot(path='docs/screenshots/desktop-1100.png')

        print('[B] 最小窗口 400×520：不横向溢出')
        pg.set_viewport_size({'width': 400, 'height': 520})
        pg.wait_for_timeout(700)
        check('400 宽不横向溢出', pg.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'),
              pg.evaluate('[document.documentElement.scrollWidth, innerWidth]'))
        check('底栏还在（没被挤没）', pg.locator('.tabbar button').count() >= 2)
        pg.set_viewport_size({'width': 1100, 'height': 780})
        pg.wait_for_timeout(600)

        print('[C] 搜索页：组词中不发请求，回车也不提交')
        pg.click('.avatar-btn')
        pg.wait_for_timeout(700)
        pg.locator('.linkrow', has_text='搜索').first.click()
        pg.wait_for_timeout(900)
        inp = pg.locator('.search input').first
        inp.click()
        pg.wait_for_timeout(250)
        reqs.clear()
        cdp = ctx.new_cdp_session(pg)
        cdp.send('Input.imeSetComposition', {'text': 'nihao', 'selectionStart': 5, 'selectionEnd': 5})
        pg.wait_for_timeout(600)
        check('组词中一个搜索请求都没发', len(reqs) == 0, len(reqs))
        pg.keyboard.press('Enter')
        pg.wait_for_timeout(700)
        check('组词中按回车没有提交（这下的回车属于输入法）', len(reqs) == 0, len(reqs))
        check('输入框没被清空', inp.input_value() == 'nihao', inp.input_value())

        print('[D] 组词结束后，回车照常能搜（修复不能过度）')
        cdp.send('Input.insertText', {'text': '你好'})
        pg.wait_for_timeout(300)
        reqs.clear()
        pg.keyboard.press('Enter')
        pg.wait_for_timeout(1200)
        check('组词结束后回车能提交', len(reqs) == 1, len(reqs))

        print('[E] 热门页边打边搜：组词期间停手，上屏后补一次')
        back_home(pg)
        pg.locator('.tabbar button', has_text='热门').first.click()
        pg.wait_for_timeout(1600)
        hot = pg.locator('.search input').first
        hot.click()
        pg.wait_for_timeout(300)
        reqs.clear()
        for t in ['n', 'ni', 'nih', 'niha', 'nihao']:
            cdp.send('Input.imeSetComposition', {'text': t, 'selectionStart': len(t), 'selectionEnd': len(t)})
            pg.wait_for_timeout(120)
        pg.wait_for_timeout(900)
        check('组词期间一次都没搜', len(reqs) == 0, len(reqs))
        cdp.send('Input.insertText', {'text': '你好'})
        pg.wait_for_timeout(1400)
        check('上屏后补了一次', len(reqs) == 1, [u.split('q=')[1].split('&')[0] for u in reqs])
        check('补的是组好的词，不是拼音', bool(reqs) and 'q=nihao' not in reqs[0], reqs[:1])
        pg.wait_for_timeout(900)
        check('没有重复发', len(reqs) == 1, len(reqs))

        print('[F] 正常打字仍然只发一次（边打边搜没被弄没）')
        hot.fill('')
        pg.wait_for_timeout(800)
        reqs.clear()
        pg.keyboard.type('godot', delay=60)
        pg.wait_for_timeout(1500)
        check('五个字母只触发一次请求', len(reqs) == 1, [u.split('q=')[1].split('&')[0] for u in reqs])

        print('[G] 全程无 pageerror')
        check('没有 pageerror', len(errors) == 0, errors[:3])

        ctx.close()
        b.close()

    print()
    if FAIL:
        print(f'✗ {len(FAIL)} 项未通过：')
        for f in FAIL:
            print('  - ' + f)
        sys.exit(1)
    print('✓ 桌面窗口与输入法交互全部通过')


if __name__ == '__main__':
    main()

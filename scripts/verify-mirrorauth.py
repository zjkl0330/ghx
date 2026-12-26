"""验证：加速站加了访问密钥（探活恒 401）时，测速不能把它当成「站挂了」。

背景：自建反代在浏览器里输一次密钥后靠 Cookie 放行，而探活走的是原生 HTTP，
拿不到那份 Cookie —— 401 会一直存在。v1.8.3 之前 401 被判成 fail，于是：

  1. 面板上一行红色「HTTP 401」，看着像站废了；
  2. 手动点一次「测试所有站点」就会把当前站换成别人的站（旧逻辑是
     「有最快的就切」，手动测速也切）—— 用户看到的就是「一没流量就切走」。

本脚本在 mock 下造出「一个 401 站 + 一个正常站」：

  [A] 401 站显示「需授权」（琥珀色 warn），不是红色不可用；
  [B] 它旁边有「去授权」入口；
  [C] 手动测速后，当前站仍是这个 401 站（不会被换走）；
  [D] 相反对照：打开「自动选最快」再测，会切到正常站（auto 语义没坏）。

用法：
    pnpm build && npx vite preview --port 4173
    xvfb-run -a python3 scripts/verify-mirrorauth.py
"""
import json
import re
import sys

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4173/'
OUT = 'docs/screenshots'
SELF = 'https://gh.zjkl0330.dpdns.org'
PUBLIC = 'https://gh-proxy.com'

FAIL = []


def check(name, ok, detail=''):
    print(('  ✓ ' if ok else '  ✗ ') + name + ('' if ok else f'  → {detail}'))
    if not ok:
        FAIL.append(name)


CORS = {
    'access-control-allow-origin': '*',
    'access-control-expose-headers': 'x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, x-oauth-scopes, link',
    'x-ratelimit-limit': '5000',
    'x-ratelimit-remaining': '4900',
    'x-ratelimit-reset': '1793800000',
    'x-oauth-scopes': 'repo',
}

USER = {'login': 'alice', 'id': 11, 'name': 'Alice', 'type': 'User', 'avatar_url': '', 'html_url': 'https://github.com/alice'}
REPO = {
    'id': 1, 'name': 'ghx', 'full_name': 'zjkl0330/ghx',
    'owner': {'login': 'zjkl0330', 'avatar_url': ''}, 'private': False, 'visibility': 'public',
    'archived': False, 'disabled': False, 'description': 'd', 'language': 'TypeScript',
    'stargazers_count': 12, 'forks_count': 1, 'open_issues_count': 0,
    'pushed_at': '2026-12-01T10:00:00Z', 'updated_at': '2026-12-01T10:00:00Z',
    'created_at': '2025-06-01T08:00:00Z', 'default_branch': 'main', 'permissions': {'admin': True},
}

HITS = []


def api(route):
    path = re.sub(r'^https://api\.github\.com', '', route.request.url).split('?')[0]
    if path == '/user':
        body = USER
    elif path == '/user/repos':
        body = [REPO]
    elif path == '/notifications':
        body = []
    elif path == '/rate_limit':
        body = {'resources': {'core': {'limit': 5000, 'remaining': 4900, 'reset': 1793800000}}}
    elif path.startswith('/repos/zjkl0330/ghx/releases'):
        body = []
    else:
        body = [] if path.startswith('/repos') else {}
    route.fulfill(status=200, content_type='application/json', headers=CORS, body=json.dumps(body))


def mirror(route):
    """镜像站：自建 401，公共站 200 + 256 KB（够探针的最低量）"""
    url = route.request.url
    HITS.append(url)
    if url.startswith(SELF):
        route.fulfill(
            status=401,
            content_type='text/plain; charset=utf-8',
            headers={'www-authenticate': 'ZJKL realm="gh proxy"'},
            body='401 Unauthorized: 需要在浏览器中先完成一次授权',
        )
        return
    route.fulfill(status=200, content_type='text/plain', body='x' * (256 * 1024))


def preload():
    store = {
        'overrides': {},
        'custom': [
            {'id': 'zjkl', 'label': '自建加速', 'base': SELF, 'style': 'url'},
            {'id': 'proxy', 'label': '公共加速', 'base': PUBLIC, 'style': 'url'},
        ],
    }
    return (
        "try{"
        f"localStorage.setItem('ghx.mirror.store', {json.dumps(json.dumps(store))});"
        f"localStorage.setItem('ghx.mirror', {json.dumps(SELF)});"
        "localStorage.setItem('ghx.mirror.auto','off');"
        "localStorage.setItem('ghx.mirror.default.accels.v2','1');"
        "}catch(e){}"
    )


def login(pg):
    pg.click('.who-btn')
    pg.wait_for_timeout(400)
    pg.click('text=添加账号')
    pg.wait_for_timeout(500)
    pg.fill('input[placeholder="例如 主力令牌"]', '主力令牌')
    pg.fill('input[placeholder="ghp_… 或 github_pat_…"]', 'ghp_' + 'a' * 36)
    pg.click('text=加密保存')
    pg.wait_for_selector('button.row', timeout=25000)
    pg.wait_for_timeout(1200)


def open_mirrors(pg):
    pg.click('.avatar-btn')
    pg.wait_for_timeout(700)
    pg.locator('.page button', has_text='设置').first.click()
    pg.wait_for_timeout(700)
    # 「下载加速」是 <label>，按钮里显示的是站点名，不能按按钮文本找
    field = pg.locator('.field', has_text='下载加速').first
    field.scroll_into_view_if_needed(timeout=8000)
    field.locator('button.linkrow').first.click()
    pg.wait_for_selector('.mrow-wrap', timeout=6000)
    pg.wait_for_timeout(400)


def run_probe(pg):
    """点「测试所有站点」并等它跑完（按钮文案会回到原样）"""
    btn = pg.locator('.sheet button', has_text='测试所有站点').first
    btn.scroll_into_view_if_needed()
    btn.click()
    for _ in range(60):
        pg.wait_for_timeout(500)
        txt = btn.inner_text()
        if '测速中' not in txt and '测试所有站点' in txt:
            return
    raise AssertionError('测速没有结束')


def row_of(pg, base):
    return pg.locator('.mrow-box', has_text=base.replace('https://', '')).first


def main():
    with sync_playwright() as p:
        b = p.chromium.launch(headless=False, args=['--no-sandbox', '--hide-scrollbars'])
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
        ctx.add_init_script(preload())
        ctx.route('**/api.github.com/**', api)
        ctx.route(re.compile(r'.*gh\.zjkl0330\.dpdns\.org.*'), mirror)
        ctx.route(re.compile(r'.*gh-proxy\.com.*'), mirror)
        ctx.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())
        pg = ctx.new_page()
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.goto(BASE)
        pg.wait_for_timeout(900)
        login(pg)
        open_mirrors(pg)

        print('[0] 面板打开且当前站是自建站')
        on0 = pg.locator('.mrow-box.on').first.inner_text()
        check('当前站是自建加速', SELF.replace('https://', '') in on0, on0)

        print('[A] 手动测速：401 站显示「需授权」，不是红色不可用')
        run_probe(pg)
        row = row_of(pg, SELF)
        stat = row.locator('.mrow-stat').first
        st_text = stat.inner_text()
        st_cls = stat.get_attribute('class') or ''
        print(f'    状态文案={st_text!r} class={st_cls!r}')
        check('文案是「需授权」', '需授权' in st_text, st_text)
        check('带 warn 样式（琥珀色，不是红）', 'warn' in st_cls, st_cls)

        print('[B] 需授权的站给出「去授权」入口')
        check('有「去授权」按钮', row.locator('button', has_text='去授权').count() == 1)

        print('[C] 手动测速不擅自换掉当前站')
        on1 = pg.locator('.mrow-box.on').first.inner_text()
        print(f'    当前站={on1!r}')
        check('当前站仍是自建加速', SELF.replace('https://', '') in on1, on1)
        toast = pg.locator('.toast').first.inner_text() if pg.locator('.toast').count() else ''
        check('没有「已选用最快」的提示', '已选用最快' not in toast, toast)
        pg.screenshot(path=f'{OUT}/mirrorauth-locked.png')

        print('[D] 对照：打开「自动选最快」后，才允许切到可用站')
        pg.locator('.seg button', has_text='自动选最快').first.click()
        pg.wait_for_timeout(600)
        run_probe(pg)
        on2 = pg.locator('.mrow-box.on').first.inner_text()
        print(f'    当前站={on2!r}')
        check('自动模式下切到了公共加速', PUBLIC.replace('https://', '') in on2, on2)

        print('[E] 页面级异常')
        check('没有 pageerror', not errors, errors[:2])
        b.close()

    print()
    if FAIL:
        print(f'FAILED {len(FAIL)}: ' + '; '.join(FAIL))
        sys.exit(1)
    print('ALL PASS')


if __name__ == '__main__':
    main()

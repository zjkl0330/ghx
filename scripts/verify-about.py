"""验证：我的 → 关于 这一页（作者 / 功能 / 免责 / 官网）。

守的是四件事，少一件这个页面就算没做完：

  [A] 「我的 → 版本」里真有「关于 ghx」入口（和当前版本同组），点进去是独立一页，标题与版本对；
  [B] 两个作者都在，头像真的加载出来了（naturalWidth > 0）——
      只看 <img> 存在是没用的，src 写错时浏览器照样有一个空盒子；
  [C] 四组功能 + 五条免责声明全在；
  [D] 「官方网站」点下去打开的是 https://zjkl0330.github.io/ghx/（拦 window.open，不真开）；
  [E] 返回键退回「我的」，再退一层才回主界面 —— 不能在关于里一下掉出 App；
  [F] 280px 手表宽度下不横向溢出。

用法：
    pnpm build && npx vite preview --port 4173
    xvfb-run -a python3 scripts/verify-about.py
"""
import json
import re
import sys

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4173/'
OUT = 'docs/screenshots'
SITE = 'https://zjkl0330.github.io/ghx/'

# 版本号从 package.json 读，不写死：这个脚本每次发版都要跑，写死就得每次都改，
# 忘了改就会拿旧版本号去断言新包（而且它报的是「入口副标题不对」，看着像 UI 坏了）。
VERSION = 'v' + json.load(open('package.json', encoding='utf-8'))['version']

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
    else:
        body = [] if path.startswith('/repos') else {}
    route.fulfill(status=200, content_type='application/json', headers=CORS, body=json.dumps(body))


def stub_open():
    """把 window.open 换成记账：外链不该真弹一个标签页，但必须点得出东西"""
    return "window.__opened = []; window.open = function (u) { window.__opened.push(String(u)); return null; };"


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


def open_profile(pg):
    """头像按钮直接就进「我的」——关于页的入口就在这一页的「版本」组里"""
    pg.click('.avatar-btn')
    pg.wait_for_timeout(700)


def title_now(pg):
    """顶栏标题。退过头时页面压根没有 .page-title，直接取会抛 30s 超时，
    那种报错看不出是哪一步坏了，所以这里退化成一句可读的占位文案"""
    t = pg.locator('.page-title')
    if t.count() == 0:
        return '(没有顶栏标题，已经退出子页)'
    return t.first.inner_text()


def open_about(pg):
    row = pg.locator('button.linkrow', has_text='关于 ghx').first
    row.scroll_into_view_if_needed(timeout=8000)
    pg.wait_for_timeout(250)
    row.click()
    pg.wait_for_selector('.about-brand', timeout=8000)
    pg.wait_for_timeout(500)


def main():
    with sync_playwright() as p:
        b = p.chromium.launch(headless=False, args=['--no-sandbox', '--hide-scrollbars'])
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
        ctx.add_init_script(stub_open())
        ctx.route('**/api.github.com/**', api)
        # 只拦外站，本地静止资源要放行（头像读不到就看不见了）
        ctx.route(re.compile(r'^https://(?!127\.0\.0\.1|localhost|api\.github\.com).*'), lambda r: r.abort())
        pg = ctx.new_page()
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.goto(BASE)
        pg.wait_for_timeout(900)
        login(pg)
        open_profile(pg)

        print('[A] 「我的 → 版本」里有入口，点进去是独立一页')
        row = pg.locator('button.linkrow', has_text='关于 ghx').first
        check('入口存在', row.count() == 1)
        entry = row.inner_text().replace('\n', ' · ')
        check('入口副标题写明内容', '官方网站' in entry, entry)
        # 入口必须和「当前版本」在同一张面板里：那些脚本只认版本号，挪走了要能立刻发现
        panel_text = pg.locator('.panel', has=pg.locator('.kv-row', has_text='当前版本')).first.inner_text()
        check('和「当前版本」同组', VERSION in panel_text and '关于 ghx' in panel_text, panel_text[:80])
        # 设置页不该再留第二条路，两处入口迟早有一处忘了改
        pg.locator('.page button', has_text='设置').first.click()
        pg.wait_for_timeout(600)
        check(
            '设置页里没有重复的关于入口',
            pg.locator('button.linkrow', has_text='关于 ghx').count() == 0,
        )
        pg.click('.topbar button[aria-label="返回"]')
        pg.wait_for_timeout(600)
        open_about(pg)
        title = title_now(pg)
        check('页面标题是「关于」', title == '关于', title)
        sub = pg.locator('.page-sub').first.inner_text()
        check('副标题带版本与「无遥测」', VERSION in sub and '无遥测' in sub, sub)

        print('[B] 两个作者，头像真加载')
        names = pg.locator('.about-author .about-a-top b').all_inner_texts()
        check('作者是 827802685 与 zjkl0330', names == ['827802685', 'zjkl0330'], names)
        roles = pg.locator('.about-author .about-role').all_inner_texts()
        check('角色是原作者 / 现在的维护者', roles == ['原作者', '现在的维护者'], roles)
        avatars = pg.evaluate(
            "[...document.querySelectorAll('.about-ava')].map(i => ({src: i.currentSrc.split('/').pop(), w: i.naturalWidth}))"
        )
        print(f'    头像={avatars}')
        check('两张头像都解码成功（naturalWidth>0）', all(a['w'] > 0 for a in avatars) and len(avatars) == 2, avatars)

        print('[C] 四组功能 + 五条免责')
        groups = pg.locator('.about-feat .about-feat-head b').all_inner_texts()
        check('功能分组齐全', groups == ['账号与安全', '仓库与代码', '阅读与协作', '发现与数据'], groups)
        items = pg.locator('.about-feat-list li').count()
        check('功能条目 12 条', items == 12, items)
        legal = pg.locator('.about-legal li').all_inner_texts()
        check('免责声明 5 条', len(legal) == 5, len(legal))
        joined = ''.join(legal)
        check('免责里写明非官方与不可撤销', 'GitHub, Inc.' in joined and '不可撤销' in joined)
        pg.evaluate('document.querySelector(".page").scrollTo(0, 0)')
        pg.wait_for_timeout(350)
        pg.screenshot(path=f'{OUT}/about-page.png')

        print('[D] 官方网站点得开')
        link = pg.locator('button.linkrow', has_text='官方网站').first
        check('官网一行显示域名', 'zjkl0330.github.io/ghx' in link.inner_text(), link.inner_text())
        link.scroll_into_view_if_needed()
        link.click()
        pg.wait_for_timeout(300)
        opened = pg.evaluate('window.__opened')
        print(f'    打开={opened}')
        check('打开的是官网首页', opened == [SITE], opened)

        print('[E] 返回键一层一层退（App 自己管返回栈，不走浏览器 history）')
        pg.click('.topbar button[aria-label="返回"]')
        pg.wait_for_timeout(600)
        # 关于是从「我的」进来的，退一次就该落在「我的」，而不是一路退到主界面
        back_title = title_now(pg)
        check('退回「我的」', back_title == '我的', back_title)
        check('还留在子页（顶栏仍有返回）', pg.locator('.topbar button[aria-label="返回"]').count() == 1)
        # 上一步就该退到「我的」；如果它已经退过头了，这里没有返回键可点，
        # 留个判断让后面几段照跑，一次拿到完整清单而不是卡在异常上
        if pg.locator('.topbar button[aria-label="返回"]').count():
            pg.click('.topbar button[aria-label="返回"]')
            pg.wait_for_timeout(600)
        check('再退才回主界面', pg.locator('.topbar button[aria-label="返回"]').count() == 0)
        check('主界面回来了（头像入口还在）', pg.locator('.avatar-btn').count() == 1)

        print('[F] 280px 手表宽度不横向溢出')
        w = b.new_context(viewport={'width': 280, 'height': 300}, device_scale_factor=2)
        w.add_init_script(stub_open())
        w.route('**/api.github.com/**', api)
        w.route(re.compile(r'^https://(?!127\.0\.0\.1|localhost|api\.github\.com).*'), lambda r: r.abort())
        pw = w.new_page()
        pw.goto(BASE)
        pw.wait_for_timeout(900)
        login(pw)
        open_profile(pw)
        open_about(pw)
        overflow = pw.evaluate('document.documentElement.scrollWidth - window.innerWidth')
        print(f'    溢出={overflow}px')
        check('没有横向溢出', overflow <= 0, overflow)
        pw.screenshot(path=f'{OUT}/about-watch.png')

        print('[G] 页面级异常')
        check('没有 pageerror', not errors, errors[:2])
        b.close()

    print()
    if FAIL:
        print(f'FAILED {len(FAIL)}: ' + '; '.join(FAIL))
        sys.exit(1)
    print('ALL PASS')


if __name__ == '__main__':
    main()

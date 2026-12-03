"""验证：设置里的「保存位置」（应用内 / 系统下载 / 每次询问）。

这一层能证的是**开关本身可靠**：默认应用内、切了会落盘、刷新还记得、
切回浏览器下载后整块消失。真正的落盘位置由原生侧 ExporterPlugin.saveDownload 决定
（MediaStore 的 Download/ghx），网页端跑不到，只能靠真机验证——
所以这里不假装测过那条路，只保证「用户点下去，存的值是对的」。

用法：
    pnpm build && npx vite preview --port 4173
    xvfb-run -a python3 scripts/verify-dlsavedir.py
"""
import json
import os
import re

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4173/'
OUT = '/workspace/ghx/docs/screenshots'
OWNER = 'zjkl0330'

REPOS = [
    {
        'id': 1,
        'name': 'ghx',
        'full_name': f'{OWNER}/ghx',
        'owner': {'login': OWNER, 'avatar_url': ''},
        'private': False,
        'visibility': 'public',
        'archived': False,
        'disabled': False,
        'description': '一个 GitHub 客户端',
        'language': 'TypeScript',
        'stargazers_count': 12,
        'forks_count': 1,
        'open_issues_count': 0,
        'pushed_at': '2026-11-18T10:00:00Z',
        'updated_at': '2026-11-18T10:00:00Z',
        'created_at': '2025-06-01T08:00:00Z',
        'default_branch': 'main',
        'permissions': {'admin': True, 'maintain': True, 'push': True, 'pull': True},
    }
]

USER = {
    'login': OWNER, 'id': 1, 'name': '指尖可乐', 'type': 'User',
    'avatar_url': '', 'html_url': f'https://github.com/{OWNER}',
    'public_repos': 1, 'public_gists': 0, 'followers': 128, 'following': 12,
    'bio': None, 'company': None, 'location': None, 'blog': None,
    'created_at': '2025-03-01T08:00:00Z',
}


def handle(route):
    path = re.sub(r'^https://api\.github\.com', '', route.request.url).split('?')[0]
    if path == '/user':
        body = USER
    elif path in ('/user/repos', '/user/starred'):
        body = REPOS
    elif path == '/notifications':
        body = []
    elif path == '/rate_limit':
        body = {'resources': {'core': {'limit': 5000, 'remaining': 4900, 'reset': 1793800000}}}
    elif path.startswith('/repos/'):
        body = REPOS[0] if '/contents' not in path else []
    elif path.startswith('/users/'):
        body = USER if len(path.strip('/').split('/')) == 2 else []
    else:
        body = {}
    route.fulfill(
        status=200,
        content_type='application/json',
        headers={
            'access-control-allow-origin': '*',
            'access-control-expose-headers': (
                'x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, x-oauth-scopes, link'
            ),
            'x-ratelimit-limit': '5000',
            'x-ratelimit-remaining': '4900',
            'x-ratelimit-reset': '1793800000',
            'x-oauth-scopes': 'repo, read:user, workflow, notifications',
        },
        body=json.dumps(body),
    )


def login(pg):
    pg.click('.who-btn')
    pg.wait_for_timeout(300)
    pg.click('text=添加账号')
    pg.wait_for_timeout(400)
    pg.fill('input[placeholder="例如 主力令牌"]', '主力令牌')
    pg.fill('input[placeholder="ghp_… 或 github_pat_…"]', 'ghp_' + 'x' * 36)
    pg.click('text=加密保存')
    pg.wait_for_timeout(3000)
    pg.wait_for_selector('.rows .row', timeout=25000)


def open_settings(pg):
    pg.click('.avatar-btn')
    pg.wait_for_timeout(600)
    pg.click('text=设置')
    pg.wait_for_timeout(900)


def savedir(store):
    return store.get('ghx.download.savedir')


def on_button(pg, text, scope='.seg'):
    return pg.locator(f'{scope} button.on', has_text=text).count() >= 1


def main():
    os.makedirs(OUT, exist_ok=True)
    with sync_playwright() as p:
        b = p.chromium.launch(
            headless=False,
            args=['--no-sandbox', '--force-color-profile=srgb', '--hide-scrollbars'],
        )
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
        # 预置成「应用内下载」：保存位置只在这种模式下出现
        ctx.add_init_script(
            "try { localStorage.setItem('ghx.download.mode', 'inner'); } catch (e) {}"
        )
        pg = ctx.new_page()
        pg.route('**/api.github.com/**', handle)
        pg.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())

        pg.goto(BASE)
        pg.wait_for_timeout(600)
        login(pg)
        open_settings(pg)

        seg = pg.locator('.dl-savedir-seg')
        assert seg.count() == 1, '设置里没找到「保存位置」'
        btns = seg.locator('button')
        assert btns.count() == 3, f'档位应有 3 个，实际 {btns.count()}'
        for label in ('应用内', '系统下载', '每次询问'):
            assert btns.locator(f'text="{label}"').count() == 1, f'缺档位 {label}'
        assert on_button(pg, '应用内', '.dl-savedir-seg'), '默认不是「应用内」'
        assert not on_button(pg, '系统下载', '.dl-savedir-seg'), '默认高亮了系统下载'
        assert savedir(pg.evaluate('() => Object.assign({}, localStorage)')) in (None, 'inner'), \
            '没点过就不该写存储'
        seg.first.scroll_into_view_if_needed()
        pg.wait_for_timeout(300)
        pg.screenshot(path=f'{OUT}/dlsavedir-154-setting.png')
        print('[1] 设置里出现 3 档保存位置，默认「应用内」，未点过不写存储')

        seg.locator('button', has_text='系统下载').click()
        pg.wait_for_timeout(500)
        store = pg.evaluate('() => Object.assign({}, localStorage)')
        assert savedir(store) == 'system', f'切系统下载后存储不对：{savedir(store)!r}'
        assert on_button(pg, '系统下载', '.dl-savedir-seg'), '切了系统下载但没高亮'
        # 网页端 native=false，说明只讲「这项在浏览器里不生效」——
        # 各档位的真实文案（下载/ghx、断点续传、云盘）由 download.test.ts 覆盖
        hint = pg.locator('.dl-savedir-seg + .hint').text_content() or ''
        assert '浏览器' in hint, f'网页端该说明「这项不生效」：{hint!r}'
        print('[2] 点「系统下载」→ 高亮切换、localStorage 写 system、网页端说明如实写「只在 App 里生效」')
        pg.screenshot(path=f'{OUT}/dlsavedir-154-system.png')

        # 刷新后应当记住
        pg.reload()
        pg.wait_for_timeout(1200)
        pg.wait_for_selector('.rows .row', timeout=25000)
        open_settings(pg)
        assert on_button(pg, '系统下载', '.dl-savedir-seg'), '刷新后没记住系统下载'
        print('[3] 刷新后仍是「系统下载」')

        pg.locator('.dl-savedir-seg').locator('button', has_text='每次询问').click()
        pg.wait_for_timeout(500)
        assert savedir(pg.evaluate('() => Object.assign({}, localStorage)')) == 'ask', '每次询问没落盘'
        hint = pg.locator('.dl-savedir-seg + .hint').text_content() or ''
        assert '浏览器' in hint, f'网页端说明不该变：{hint!r}'
        print('[4] 切「每次询问」→ localStorage 写 ask')

        # 交给浏览器时这块不该出现（保存位置只对应用内下载有意义）
        pg.locator('.seg', has_text='应用内下载').first.locator('button', has_text='交给浏览器').click()
        pg.wait_for_timeout(600)
        assert pg.locator('.dl-savedir-seg').count() == 0, '交给浏览器时还显示保存位置'
        print('[5] 改成「交给浏览器」后，保存位置整块消失')

        b.close()
        print('全部断言通过')


if __name__ == '__main__':
    main()

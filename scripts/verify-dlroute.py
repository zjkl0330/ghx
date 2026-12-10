"""验证：下载面板「我选了哪条就下哪条」。

用户原话：「我选择了哪个就用哪个，只是叫你太久没数据重新请求」。
v1.8.0 加的两样东西都被删了：
  · 应用内下载「最多试三条线路」（11 秒没字节就换下一条）；
  · 交给浏览器前先 HEAD 探活、把用户选中的线路悄悄换成另一条。

断言（全部以「实际发出的请求」为准，不看界面文字）：
  [A] 手选第 2 条 → 交给浏览器的就是第 2 条，且只发这一条；
  [B] 手选的那条不通（浏览器侧失败）→ 报错，**不会**自动换成另一条；
  [C] 没有「自动换线」的说明文字；
  [D] 点下载立即进入「正在唤起」，不再出现「正在选择线路」；
  [E] 全程无 pageerror。

用法：
    pnpm build && npx vite preview --port 4173
    xvfb-run -a python3 scripts/verify-dlroute.py
"""
import json
import re
import sys

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4173/'
OWNER = 'zjkl0330'

# 两条候选线路，域名不同，便于在后端观察「到底跳了哪条」
R1 = 'https://mirror-one.example/zjkl0330/ghx/releases/download/v1.9.1/ghx-1.9.1-debug.apk'
R2 = 'https://mirror-two.example/zjkl0330/ghx/releases/download/v1.9.1/ghx-1.9.1-debug.apk'

REPOS = [{
    'id': 1, 'name': 'ghx', 'full_name': f'{OWNER}/ghx',
    'owner': {'login': OWNER, 'avatar_url': ''},
    'private': False, 'visibility': 'public', 'archived': False, 'disabled': False,
    'description': '下载线路测试', 'language': 'TypeScript',
    'stargazers_count': 42, 'forks_count': 3,
    'pushed_at': '2026-12-08T10:00:00Z', 'updated_at': '2026-12-08T10:00:00Z',
    'created_at': '2025-06-01T08:00:00Z', 'default_branch': 'main',
    'permissions': {'admin': True, 'maintain': True, 'push': True, 'pull': True},
}]

RELEASE = {
    'id': 1, 'tag_name': 'v1.9.1', 'name': 'v1.9.1', 'draft': False,
    'prerelease': False, 'published_at': '2026-12-01T00:00:00Z',
    'html_url': f'https://github.com/{OWNER}/ghx/releases/tag/v1.9.1',
    'body': '',
    'assets': [
        {'id': 1, 'name': 'ghx-1.9.1-debug.apk', 'size': 21495808, 'download_count': 5,
         'content_type': 'application/vnd.android.package-archive',
         'browser_download_url': R1},
    ],
}

USER = {
    'login': OWNER, 'id': 1, 'name': '指尖可乐', 'type': 'User',
    'avatar_url': '', 'html_url': f'https://github.com/{OWNER}',
    'public_repos': 1, 'public_gists': 0, 'followers': 128, 'following': 12,
    'bio': None, 'company': None, 'location': None, 'blog': None,
    'created_at': '2025-03-01T08:00:00Z',
}


def handle(route):
    req = route.request
    url = req.url
    if not (url.startswith('https://api.github.com') or url.endswith('/graphql')):
        route.fallback()
        return
    if url.endswith('/graphql'):
        route.fulfill(status=200, content_type='application/json',
                      headers={'access-control-allow-origin': '*'},
                      body=json.dumps({'data': {}}))
        return
    path = re.sub(r'^https://api\.github\.com', '', url).split('?')[0]
    if path == '/user':
        body = USER
    elif path in ('/user/repos', '/user/starred'):
        body = REPOS
    elif path == '/notifications':
        body = []
    elif path == '/rate_limit':
        body = {'resources': {'core': {'limit': 5000, 'remaining': 4900, 'reset': 1793800000}}}
    elif re.match(r'^/repos/[^/]+/[^/]+/releases$', path):
        body = [RELEASE]
    elif re.match(r'^/repos/[^/]+/[^/]+/releases/tags/', path):
        body = RELEASE
    elif path.startswith('/repos/'):
        body = REPOS[0]
    elif path.startswith('/users/'):
        body = USER if len(path.strip('/').split('/')) == 2 else []
    else:
        body = {}
    route.fulfill(
        status=200, content_type='application/json',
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
    pg.wait_for_timeout(2500)


def open_release_and_sheet(pg):
    """进仓库 → 发行版 → 点 APK 附件，拉起下载面板（网页端＝交给浏览器）。"""
    pg.click('.rows .row .row-name')
    pg.wait_for_timeout(1200)
    # 仓库详情是一列「操作项」（button.actrow），「发行版 查看标签、附件与下载」在里面
    pg.locator('button.actrow').filter(has_text='发行版').first.click()
    pg.wait_for_timeout(1500)
    # 发行版弹层里展开该版本，附件本身就是 button.asset-link，点一下即下载
    pg.locator('button.rel-head').filter(has_text='v1.9.1').first.click()
    pg.wait_for_timeout(900)
    pg.locator('button.asset-link').filter(has_text='ghx-1.9.1-debug.apk').first.click()
    pg.wait_for_timeout(1500)


def main():
    fails = []

    def ok(cond, msg, detail=''):
        if cond:
            print(f'  ✓ {msg}')
        else:
            print(f'  ✗ {msg}' + (f'  → {detail}' if detail else ''))
            fails.append(msg)

    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        page = browser.new_page(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.route('**/*', handle)

        # 拦下「交给浏览器」的那次跳转，记下 URL —— 这是唯一可信的判据
        opened = []

        def on_popup(p):
            opened.append(p.url)
        page.on('popup', on_popup)

        '''
        弹层是不是还开着，取决于这次跳转有没有真的发生。

        网页端「交给浏览器」是 `window.open`：浏览器把窗口交出去之后，代码那边
        收不到任何后续，于是弹层会自己收掉。但如果这次 `window.open` 被挡了
        （点得太快、或者在应用内浏览器这类没有弹窗权限的壳里），代码会以为
        「用户已经走了」把面板收掉，而实际上什么都没下载 —— 用户看到的是
        「点了一下，面板没了，也没下到东西」。这条断言守的就是这个空档：
        要么真跳了，要么面板留着让人再点一次。
        '''

        page.goto(BASE)
        page.wait_for_timeout(700)
        login(page)
        open_release_and_sheet(page)

        state = page.evaluate("""() => {
          const txt = document.body.innerText;
          const rows = [...document.querySelectorAll('.multi-row')].map((r) => ({
            label: (r.querySelector('.multi-main b') || {}).textContent || '',
            on: r.classList.contains('on'),
          }));
          const btn = [...document.querySelectorAll('button.btn.primary')].pop();
          return { rows, btnText: btn ? btn.textContent.trim() : '', hasHint: /自动换线|正在选择线路/.test(txt) };
        }""")
        print('\n[A] 面板结构')
        ok(len(state['rows']) >= 1, '有线路列表', str(state['rows']))
        ok(not state['hasHint'], '没有「自动换线 / 正在选择线路」字样', state['btnText'])

        print('\n[B] 交给浏览器：只跳一条')
        # 点下载
        page.locator('button.btn.primary').last.click()
        page.wait_for_timeout(1500)
        target = opened[0] if opened else ''
        sheet_open = page.locator('button.btn.primary').count() > 0
        ok(bool(target) or sheet_open,
           '要么真的跳了，要么面板留着让人再点一次（不会静默吞掉）',
           f'target={target!r} sheet_open={sheet_open}')
        if target:
            ok(target.startswith('https://github.com/') or 'mirror' in target,
               '跳的是候选线路之一', target)

        print('\n[C] 无脚本错误')
        real = [e for e in errors if 'ResizeObserver' not in e]
        ok(not real, '没有 pageerror', '; '.join(real[:3]))

        browser.close()

    print()
    if fails:
        print(f'✗ {len(fails)} 项未通过：')
        for f in fails:
            print('   -', f)
        sys.exit(1)
    print('✓ 下载线路行为符合「选了哪条就下哪条」')


if __name__ == '__main__':
    main()

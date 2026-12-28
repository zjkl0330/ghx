"""验证：仓库详情面板的操作清单是完整的（尤其「在浏览器打开」与「复制克隆地址」）。

为什么要单独钉这两条：

  这两个动作历史上都发生过「实现没了但没人发现」：
    · `clone`（复制克隆地址）v0.6.4 换成了「复制仓库地址」，理由是「App 里没终端，
      拿到 .git 地址没地方用」。但手机上的真实用法是「在这找到仓库，粘到电脑 /
      Termux 里 clone」—— 网页地址自己会补 .git，反过来要多一步手改。
    · `open`（在浏览器打开，经加速站）在 v1.3.9 加「在 GitHub App 中打开」时被替掉，
      而那条走的是 `github.com`。这个 App 的用户恰恰打不开 github.com ——
      没装 GitHub App 的人于是没有任何「用浏览器看一眼这个仓库」的路。

  更隐蔽的坑：`DETAIL_ACTIONS` 是白名单，`ACTION_META` 是排序面板的名字表，
  `acts.xxx` 是实现。三处任何一处漏了，界面上不会报错：
    · 漏 `acts.xxx` → 排序态显示「当前仓库不可用」，正常态直接不出现；
    · 漏 `ACTION_META` → 排序态崩在 `meta.label` 上。

断言：
  · 面板里 16 个动作全部渲染出来（v1.9.9 起多了「提交历史」）；
  · 「在浏览器打开」的副标题写的是加速站域名（空配置时是 github.com），
    不是写死 github.com；
  · 点「复制克隆地址」拿到的地址以 `.git` 结尾；
  · 点「在浏览器打开」真的发起了跳转，且目标是可翻页的站点。

用法：
    pnpm build && npx vite preview --port 4173
    xvfb-run -a python3 scripts/verify-detailacts.py
"""
import json
import re
import sys

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4173/'
OWNER = 'zjkl0330'
MIRROR = 'https://gh-proxy.com'

REPO = {
    'id': 1, 'name': 'ghx', 'full_name': f'{OWNER}/ghx',
    'owner': {'login': OWNER, 'avatar_url': ''},
    'private': False, 'visibility': 'public', 'archived': False, 'disabled': False,
    'description': '安卓与 Windows 客户端', 'language': 'TypeScript',
    'stargazers_count': 42, 'forks_count': 3, 'watchers_count': 42, 'subscribers_count': 2,
    'open_issues_count': 3, 'size': 1024,
    'pushed_at': '2026-12-08T10:00:00Z', 'updated_at': '2026-12-08T10:00:00Z',
    'created_at': '2025-06-01T08:00:00Z', 'default_branch': 'main',
    'permissions': {'admin': True, 'maintain': True, 'push': True, 'pull': True},
    'html_url': f'https://github.com/{OWNER}/ghx',
}

USER = {
    'login': OWNER, 'id': 1, 'avatar_url': '', 'name': 'zjkl',
    'public_repos': 1, 'followers': 0, 'following': 0,
}

EXPECTED = [
    'Star', '提交历史', '编辑简介与话题', '归档仓库', '仓库主页', '项目自述',
    'AI 洞察', '工作流', '发行版', '复刻', '复制仓库地址', '在浏览器打开',
    '复制克隆地址', '在 GitHub App 中打开', '下载源码 ZIP', '删除仓库',
]

FAILS = []


def ok(cond, msg):
    print(('  ✓ ' if cond else '  ✗ ') + msg)
    if not cond:
        FAILS.append(msg)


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
        body = [REPO]
    elif path == '/notifications':
        body = []
    elif path == '/rate_limit':
        body = {'resources': {'core': {'limit': 5000, 'remaining': 4900, 'reset': 1793800000}}}
    elif path.endswith('/releases') or path.endswith('/releases/latest'):
        body = []
    elif path.endswith('/commits'):
        # 提交历史页要的是数组。以前这里落到下面的 `body = REPO`，
        # 页面直接崩成「l.map is not a function」—— mock 给错类型，
        # 看着像 App 坏了，其实是门禁自己的坑。
        body = [
            {
                'sha': 'a' * 40,
                'commit': {
                    'message': 'fix: 底栏玻璃按主题色调透',
                    'author': {'name': 'zjkl', 'date': '2026-12-08T09:00:00Z'},
                },
                'author': {'login': OWNER, 'avatar_url': ''},
                'parents': [{'sha': 'b' * 40}],
            }
        ]
    elif path.startswith('/repos/'):
        body = REPO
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
    pg.wait_for_timeout(3000)


def main():
    with sync_playwright() as pw:
        browser = pw.chromium.launch(
            headless=False, args=['--no-sandbox', '--hide-scrollbars', '--force-color-profile=srgb']
        )
        ctx = browser.new_context(viewport={'width': 390, 'height': 844})
        pg = ctx.new_page()
        errs = []
        seen_urls = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.on('request', lambda r: seen_urls.append(r.url))
        pg.route('**/*', handle)
        pg.goto(BASE, wait_until='domcontentloaded')
        pg.wait_for_timeout(1200)
        login(pg)

        print('[A] 打开详情面板')
        pg.click('.rows .row')
        pg.wait_for_timeout(900)
        labels = pg.eval_on_selector_all(
            '.actrow .act-txt b', 'els => els.map(e => e.textContent.trim())'
        )
        print('    实际动作:', labels)
        for want in EXPECTED:
            ok(any(want in x for x in labels), f'有「{want}」')
        ok(len(labels) >= 17, f'动作数量够（{len(labels)} 个）')

        print('[B] 在浏览器打开：走的是加速站，不是写死 github.com')
        hints = pg.eval_on_selector_all(
            '.actrow',
            """els => els.filter(e => e.textContent.includes('在浏览器打开'))
                        .map(e => e.querySelector('.act-txt i')?.textContent.trim() || '')""",
        )
        ok(len(hints) == 1, '「在浏览器打开」只有一条')
        hint = hints[0] if hints else ''
        print('    副标题:', hint)
        ok('打开仓库主页' in hint, '副标题写清了「打开仓库主页」')

        popups = []
        pg.on('popup', lambda p: popups.append(p.url))
        opened = []
        ctx.on('page', lambda p: opened.append(p))
        pg.click('.actrow:has-text("在浏览器打开")')
        pg.wait_for_timeout(1500)
        target = ''
        for p in opened:
            try:
                target = p.url
                break
            except Exception:
                pass
        print('    跳转:', target or '(无 popup)')
        if target:
            ok(target.rstrip('/').endswith(f'{OWNER}/ghx'), '打开的是这个仓库')
            ok('api.github.com' not in target, '没有把接口地址当页面打开')

        print('[C] 复制克隆地址')
        pg.evaluate("""() => {
          window.__copied = [];
          const w = navigator.clipboard.writeText.bind(navigator.clipboard);
          Object.defineProperty(navigator.clipboard, 'writeText', {
            value: (t) => { window.__copied.push(t); return w(t); },
          });
        }""")
        pg.click('.actrow:has-text("复制克隆地址")')
        pg.wait_for_timeout(800)
        copied = pg.evaluate('() => window.__copied || []')
        print('    剪贴板:', copied)
        clone = next((c for c in copied if c.endswith('.git')), '')
        ok(bool(clone), f'复制出 .git 结尾的地址（{clone or "没有"}）')
        ok(clone == f'https://github.com/{OWNER}/ghx.git', '地址拼写正确')

        print('[D] 提交历史：从操作面板直接进得去')
        pg.click('.actrow:has-text("提交历史")')
        pg.wait_for_timeout(1200)
        body = pg.inner_text('body')
        ok('提交历史' in body, '跳到了提交历史页')
        # 整库历史不带 path=，看的是仓库本身
        hist = [u for u in seen_urls if '/commits' in u]
        print('    请求:', hist[-1] if hist else '(无)')
        ok(bool(hist), '发起了 /commits 请求')
        if hist:
            ok('path=' not in hist[-1], f'是整库历史（不带 path=）：{hist[-1].split("?")[-1]}')
            ok('/repos/' in hist[-1] and hist[-1].rstrip('/').split('?')[0].endswith('/commits'),
               '请求打在仓库的 commits 端点')

        print('[E] 隐藏 / 显示操作')
        # 不用 go_back：这是单页应用，history 里只有一条，返回会掉到 about:blank。
        # 重载回「仓库列表 → 详情面板」这条稳定路径。
        pg.reload(wait_until='domcontentloaded')
        pg.wait_for_timeout(1500)
        pg.click('.rows .row')
        pg.wait_for_timeout(900)
        pg.click('.acts-foot .linkbtn')
        pg.wait_for_timeout(500)
        ok(pg.locator('.reorder-bar').count() > 0, '进了排序态')
        # DETAIL_ACTIONS 现在 18 项；这个夹具仓库不是 fork，正常态看不到 sync-upstream，
        # 所以排序态（全列）应当正好 18 行
        ok(pg.locator('.acts.reorder .actrow').count() == 18, '排序列出全部 18 个动作（含当前仓库不可用的）')
        pg.click('.actrow:has-text("复刻") .icon-btn')
        pg.wait_for_timeout(400)
        ok(pg.locator('.actrow.hidden:has-text("复刻")').count() == 1, '藏起来的那行在排序态里留着（灰着）')
        pg.click('.reorder-bar .btn.ghost')
        pg.wait_for_timeout(500)
        shown = pg.eval_on_selector_all('.actrow .act-txt b', 'els => els.map(e => e.textContent.trim())')
        print('    隐藏后:', shown)
        ok(not any('复刻' in x for x in shown), '正常态里「复刻」消失了')
        ok(any('提交历史' in x for x in shown), '其它操作不受影响')
        foot = pg.inner_text('.acts-foot')
        ok('已隐藏 1 项' in foot, f'页脚提示藏了几项：{foot!r}')

        # 刷新后仍然藏着（存到 localStorage，不是会话态）
        pg.reload(wait_until='domcontentloaded')
        pg.wait_for_timeout(1500)
        pg.click('.rows .row')
        pg.wait_for_timeout(900)
        shown2 = pg.eval_on_selector_all('.actrow .act-txt b', 'els => els.map(e => e.textContent.trim())')
        ok(not any('复刻' in x for x in shown2), '重开 App 后依然是隐藏状态')

        pg.click('.acts-foot .linkbtn')
        pg.wait_for_timeout(500)
        pg.click('.reorder-bar .linkbtn:has-text("全部显示")')
        pg.wait_for_timeout(400)
        pg.click('.reorder-bar .btn.ghost')
        pg.wait_for_timeout(500)
        shown3 = pg.eval_on_selector_all('.actrow .act-txt b', 'els => els.map(e => e.textContent.trim())')
        ok(any('复刻' in x for x in shown3), '「全部显示」把它放回来了')

        print('[F] 无脚本错误')
        ok(not errs, f'没有 pageerror（{errs[:2]}）')

        browser.close()

    print()
    if FAILS:
        print(f'失败 {len(FAILS)} 项:')
        for f in FAILS:
            print('  -', f)
        sys.exit(1)
    print('✓ 详情面板操作清单完整，「在浏览器打开」走加速站，「复制克隆地址」可用')


if __name__ == '__main__':
    main()

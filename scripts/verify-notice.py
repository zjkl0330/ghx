"""验证：公告（notice）—— 启动弹一次、点掉不再弹、critical 每启动都弹。

这一层能证的事很窄，但正好是作者最关心的那一半：
「我改完 JSON push 上去，装旧包的人到底看得到看不到」。

所以脚本做的是**真的把 JSON 拦下来换掉**（不走仓库里那份），
然后走三遍完整启动：

  [A] 有两条公告（一条 warn 命中版本、一条 info 命中版本、一条 warn 版本不命中）
      → 启动后弹层出现，只显示命中的那两条，版本不命中的不出现；
  [B] 点「知道了，下一条」→ 再点「知道了」→ 弹层关闭、ack 落盘；
      刷新（等同重启）→ 不再弹；
  [C] 换上一条 critical → 点「我知道了」→ 刷新 → 仍然弹出来。

不覆盖：拉取失败的表现（网络错误只记一笔、界面照常）由 notice.test.ts 的
解析/选择用例覆盖；真机上 raw.githubusercontent 的连通性测不了 ——
这一点在报告里如实写，不假装跑过。

用法：
    pnpm build && npx vite preview --port 4173
    xvfb-run -a python3 scripts/verify-notice.py
"""
import json
import os
import re

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4173/'
OUT = '/workspace/ghx/docs/screenshots'
OWNER = 'zjkl0330'
NOTICE_GLOB = '**/raw.githubusercontent.com/**'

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

CORS = {
    'access-control-allow-origin': '*',
    'access-control-expose-headers': (
        'x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, x-oauth-scopes, link'
    ),
    'x-ratelimit-limit': '5000',
    'x-ratelimit-remaining': '4900',
    'x-ratelimit-reset': '1793800000',
    'x-oauth-scopes': 'repo, read:user, workflow, notifications',
}

# 三条：一条 warn 命中、一条 info 命中、一条 warn 但版本上限卡死（0.0.1 以下）
NOTICES_V1 = {
    'notices': [
        {
            'id': 'n-warn',
            'title': '0.9 及更早的版本请升级',
            'body': '旧版的**数据迁移**有个坑，升级前先备份。',
            'level': 'warn',
            'maxVersion': '99.0.0',
        },
        {
            'id': 'n-info',
            'title': '服务器换过一次地址',
            'body': '如果加速站列表点不动，去设置里重新测速一次。',
            'level': 'info',
        },
        {
            'id': 'n-old',
            'title': '这条不该出现',
            'body': '版本上限卡在 0.0.1',
            'level': 'warn',
            'maxVersion': '0.0.1',
        },
    ]
}

NOTICES_CRITICAL = {
    'notices': [
        {
            'id': 'n-critical',
            'title': '请立刻升级到 1.8.3',
            'body': '此版本上传大文件时会卡住。',
            'level': 'critical',
        }
    ]
}


def make_api(notice_payload):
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
        route.fulfill(status=200, content_type='application/json', headers=CORS, body=json.dumps(body))

    return handle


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


def boot(p, notice_payload, store_seed=None):
    """起一个干净的浏览器上下文，装上公告桩，返回 (browser, page)。"""
    b = p.chromium.launch(
        headless=False,
        args=['--no-sandbox', '--force-color-profile=srgb', '--hide-scrollbars'],
    )
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
    ctx.route('**/api.github.com/**', make_api(notice_payload))
    ctx.route(
        NOTICE_GLOB,
        lambda r: r.fulfill(
            status=200,
            content_type='application/json',
            headers={'access-control-allow-origin': '*'},
            body=json.dumps(notice_payload),
        ),
    )
    ctx.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())
    if store_seed:
        ctx.add_init_script(
            'try { %s } catch (e) {}'
            % '; '.join(f"localStorage.setItem({json.dumps(k)}, {json.dumps(v)})" for k, v in store_seed.items())
        )
    pg = ctx.new_page()
    pg.goto(BASE)
    pg.wait_for_timeout(600)
    return b, pg


def notice_sheet(pg):
    return pg.locator('.sheet', has=pg.locator('.notice-badge'))


def main():
    os.makedirs(OUT, exist_ok=True)
    with sync_playwright() as p:
        # ── 0：还没导入账号时不弹 ────────────────────────────────
        # 这一条是回归护栏，不是锦上添花：空库同样是 unlocked，公告弹层
        # 盖在首屏上会把「左上角头像」唯一的入口吃掉（.mask 拦截点击），
        # 用户既不能导入令牌也找不到按钮。曾经真的这样过。
        b, pg = boot(p, NOTICES_V1)
        pg.wait_for_timeout(1500)
        assert pg.locator('.who-btn').count() == 1, '首屏没有头像入口'
        assert notice_sheet(pg).count() == 0, '没导入账号就弹了公告，会挡住首屏唯一的入口'
        pg.click('.who-btn')
        pg.wait_for_timeout(500)
        assert pg.locator('.sheet').count() >= 1, '点头像没反应'
        b.close()
        print('[0] 未导入账号时不弹公告，头像仍可点开（首屏不会被挡住）')

        # ── A：三条公告里只该显示两条 ────────────────────────────
        b, pg = boot(p, NOTICES_V1)
        login(pg)
        pg.wait_for_selector('.notice-badge', timeout=15000)
        sheet = notice_sheet(pg)
        assert sheet.count() == 1, '公告弹层没出现，或出现了不止一个'
        first = sheet.inner_text()
        assert '0.9 及更早的版本请升级' in first, f'第一条不是 warn 那条：{first[:80]!r}'
        assert '0.9 及更早' not in pg.locator('.rows').inner_text(), 'sanity'
        assert '还有 1 条' in first, f'两条命中时应提示还有 1 条：{first[:120]!r}'
        assert pg.locator('.notice-badge.warn').count() == 1, '级别徽标不是 warn'
        assert '数据迁移' in first, '正文没渲染出来'
        assert '**' not in first, 'Markdown 没被解析（还留着星号）'
        assert '这条不该出现' not in first, '版本不命中的公告也弹出来了'
        pg.screenshot(path=f'{OUT}/notice-warn.png')
        print('[1] 启动即弹；版本不命中的那条被过滤；正文按 Markdown 渲染')

        # ── B：连点两次，ack 落盘，重启不再弹 ───────────────────
        sheet.locator('button', has_text='知道了').click()
        pg.wait_for_timeout(500)
        second = notice_sheet(pg).inner_text()
        assert '服务器换过一次地址' in second, f'第二条没翻到：{second[:80]!r}'
        assert '来自应用的公告' in second, '最后一条的副标题不对'
        notice_sheet(pg).locator('button', has_text='知道了').click()
        pg.wait_for_timeout(600)
        assert notice_sheet(pg).count() == 0, '点完最后一条弹层没关'
        ack = pg.evaluate("() => localStorage.getItem('ghx.notice.ack')")
        assert ack == 'n-warn,n-info', f'ack 落盘不对：{ack!r}'
        assert pg.evaluate("() => localStorage.getItem('ghx.notice.at')"), '没记拉取时间（节流会失效）'
        print('[2] 两条都点掉 → 弹层关闭，ack 写成 n-warn,n-info，拉取时间已记')

        pg.reload()
        pg.wait_for_timeout(1500)
        pg.wait_for_selector('.rows .row', timeout=25000)
        pg.wait_for_timeout(800)
        assert notice_sheet(pg).count() == 0, '点掉的公告重启后又弹了'
        print('[3] 刷新后不再弹（ack 生效）')

        # 「我的」页入口：没有未读时如实写「没有新公告」，点进去不炸；设置页不再留第二条路
        pg.click('.avatar-btn')
        pg.wait_for_timeout(800)
        row = pg.locator('.linkrow', has_text='公告')
        assert row.count() >= 1, '「我的」页没有「公告」入口'
        assert '没有新公告' in row.first.inner_text(), f'未读文案不对：{row.first.inner_text()!r}'
        row.first.click()
        pg.wait_for_timeout(700)
        assert notice_sheet(pg).count() == 0, '没有未读时点进去弹了个空壳'
        pg.click('text=设置')
        pg.wait_for_timeout(900)
        assert pg.locator('.linkrow', has_text='公告').count() == 0, '设置页还留着公告入口（应只在「我的」）'
        print('[4] 我的 → 公告：未读为 0 时写「没有新公告」，点进去不出空壳；设置页不再留入口')
        b.close()

        # ── C：critical 点掉后重启仍然弹 ────────────────────────
        b, pg = boot(
            p,
            NOTICES_CRITICAL,
            {'ghx.notice.ack': 'n-critical', 'ghx.notice.at': '1'},
        )
        login(pg)
        pg.wait_for_selector('.notice-badge', timeout=15000)
        sheet = notice_sheet(pg)
        assert sheet.count() == 1, 'critical 公告被 ack 挡掉了 —— 这是错的'
        assert pg.locator('.notice-badge.critical').count() == 1, '徽标不是 critical'
        text = sheet.inner_text()
        assert '必须知道' in text, f'critical 徽标文案不对：{text[:60]!r}'
        assert '下次打开还会出现' in text, '没告诉用户这条不会被记住'
        sheet.locator('button', has_text='我知道了').click()
        pg.wait_for_timeout(600)
        assert notice_sheet(pg).count() == 0, '点了「我知道了」没关掉'
        assert pg.evaluate("() => localStorage.getItem('ghx.notice.ack')") == 'n-critical', \
            'critical 不该改 ack'
        pg.screenshot(path=f'{OUT}/notice-critical.png')
        print('[5] critical 无视已有 ack 照弹，徽标「必须知道」，且不写 ack')

        pg.reload()
        pg.wait_for_timeout(1500)
        pg.wait_for_selector('.rows .row', timeout=25000)
        pg.wait_for_timeout(800)
        assert notice_sheet(pg).count() == 1, 'critical 重启后没再弹'
        print('[6] critical 刷新后又弹出来了（与文案一致，没有骗人）')
        b.close()

        print('全部断言通过')


if __name__ == '__main__':
    main()

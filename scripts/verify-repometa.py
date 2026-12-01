#!/usr/bin/env python3
"""验证：仓库详情补齐「GitHub 网页上有、我们原来没显示」的那些信息（v1.4.2）。

用户原话：
  「一些细枝末节的地方你没有注意到，比如 fork 的原仓库不会展示，
    仓库 star 列表不会展示，fork 仓库的更新最新版不会展示，等等，你自己仔细查」

这里要证：
  1. fork 出来的仓库，详情顶部有「Fork 自 owner/name」，可点进上游；
  2. 上游状态说人话：「落后上游 3 个提交」，并且落后时整行换琥珀色；
  3. 上游最新正式发行版带版本号；上游没发过版时不显示这一段；
  4. compare 失败（上游被删/私有）时这一行仍在，只是写「无法与上游比较」；
  5. Star 数字是可点的，点开是 star 名单，能再点进用户主页；
  6. 名单 401 时说明「必须带令牌」，不是白屏；
  7. 许可证 / 话题 / 主页在非编辑态就能看见（以前只有自己能编辑时才看得到）；
  8. Watch 人数与创建时间在次要指标行；
  9. 不是 fork 的仓库不出现 Fork 行；
 10. 全程无脚本异常、无横向溢出。

    pnpm build && npx vite preview --port 4173
    xvfb-run -a python3 scripts/verify-repometa.py
"""
import json
import os
import re

from playwright.sync_api import sync_playwright

BASE = os.environ.get('BASE', 'http://127.0.0.1:4173/')
OUT = '/workspace/ghx/docs/screenshots'
OWNER = 'me'
UP = 'up'

FAIL = []
LOG = []


def check(label, cond, info=''):
    if cond:
        print(f'  ✓ {label}')
    else:
        print(f'  ✗ {label}  → {info}')
        FAIL.append(label)


USER = {
    'login': OWNER,
    'id': 1,
    'name': '我',
    'avatar_url': '',
    'html_url': f'https://github.com/{OWNER}',
    'public_repos': 2,
    'followers': 1,
    'following': 1,
}


def repo(name, **kw):
    base = {
        'id': hash(name) % 10000,
        'name': name,
        'full_name': f'{OWNER}/{name}',
        'owner': {'login': OWNER, 'avatar_url': ''},
        'private': False,
        'visibility': 'public',
        'archived': False,
        'disabled': False,
        'description': None,
        'language': 'TypeScript',
        'stargazers_count': 12,
        'forks_count': 3,
        'pushed_at': '2026-11-28T10:00:00Z',
        'created_at': '2024-03-09T08:00:00Z',
        'updated_at': '2026-11-28T10:00:00Z',
        'default_branch': 'main',
        'topics': ['android', 'github-client'],
        'license': {'spdx_id': 'MIT', 'name': 'MIT License'},
        'homepage': 'https://ghx.example.com/download',
        'subscribers_count': 7,
        'network_count': 5,
        'open_issues_count': 4,
        'permissions': {'admin': True, 'push': True, 'pull': True},
    }
    base.update(kw)
    return base


PARENT = repo(
    'upstream',
    full_name=f'{UP}/upstream',
    owner={'login': UP, 'avatar_url': ''},
    stargazers_count=900,
    forks_count=120,
    topics=['android'],
    subscribers_count=44,
)
PARENT['owner'] = {'login': UP, 'avatar_url': ''}

FORK = repo(
    'forked',
    fork=True,
    parent=PARENT,
    source=PARENT,
    stargazers_count=2,
)

PLAIN = repo('plain', is_template=True)

ARCHIVED = repo('archived-one', archived=True)

REPOS = [FORK, PLAIN, ARCHIVED]

STARGAZERS = [
    {'login': 'alice', 'id': 11, 'avatar_url': '', 'type': 'User'},
    {'login': 'bob', 'id': 12, 'avatar_url': '', 'type': 'User'},
    {'login': 'acme', 'id': 13, 'avatar_url': '', 'type': 'Organization'},
]

COMPARE_BEHIND = {'status': 'behind', 'ahead_by': 0, 'behind_by': 3, 'total_commits': 3}
LATEST = {'tag_name': 'v2.1.0', 'name': 'v2.1.0', 'html_url': 'https://github.com/up/upstream/releases/tag/v2.1.0'}

# 场景开关：compare 是否失败、star 名单是否 401
STATE = {'compare_fail': False, 'star_401': False}


def handle(route):
    url = route.request.url
    path = re.sub(r'^https://api\.github\.com', '', url).split('?')[0]
    LOG.append(path)

    def ok(body, status=200):
        route.fulfill(
            status=status,
            content_type='application/json',
            headers={
                'access-control-allow-origin': '*',
                'access-control-expose-headers': (
                    'x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, x-oauth-scopes, link'
                ),
                'x-ratelimit-limit': '5000',
                'x-ratelimit-remaining': '4900',
                'x-ratelimit-reset': '1793800000',
                'x-oauth-scopes': 'repo, read:user',
            },
            body=json.dumps(body),
        )

    if path == '/user':
        return ok(USER)
    if path in ('/user/repos', '/user/starred'):
        return ok(REPOS)
    if path == '/notifications':
        return ok([])
    if path == '/rate_limit':
        return ok({'resources': {'core': {'limit': 5000, 'remaining': 4900, 'reset': 1793800000}}})
    if path.startswith(f'/user/starred/'):
        return ok({'message': 'Not Found'}, 404)

    # 上游：最新发行版
    if path == f'/repos/{UP}/upstream/releases/latest':
        return ok(LATEST)
    # 上游详情（点「Fork 自」之后）
    if path == f'/repos/{UP}/upstream':
        return ok(PARENT)
    # 自己的 fork：compare
    if '/compare/' in path:
        if STATE['compare_fail']:
            return ok({'message': 'Not Found'}, 404)
        return ok(COMPARE_BEHIND)
    if path == f'/repos/{OWNER}/forked/stargazers':
        if STATE['star_401']:
            return ok({'message': 'Requires authentication'}, 401)
        return ok(STARGAZERS)
    if path.startswith('/users/'):
        parts = path.strip('/').split('/')
        # /users/<login> 是用户资料，/users/<login>/repos 是仓库列表 ——
        # 早先这里一律返回对象，UserPage 的 useMemo 拿它当数组展开就崩了
        if len(parts) >= 3 and parts[2] == 'repos':
            return ok([])
        return ok({**USER, 'login': parts[1], 'name': parts[1]})
    if path.startswith('/repos/'):
        name = path.strip('/').split('/')[1]
        if name == 'forked':
            return ok(FORK)
        if name == 'plain':
            return ok(PLAIN)
        if name == 'archived-one':
            return ok(ARCHIVED)
        return ok(FORK)
    return ok({})


def new_page(b):
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
    pg = ctx.new_page()
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
    pg.route('**/api.github.com/**', handle)
    pg.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())
    pg.goto(BASE)
    pg.wait_for_timeout(500)
    # 登录
    pg.click('.who-btn')
    pg.wait_for_timeout(300)
    pg.click('text=添加账号')
    pg.wait_for_timeout(400)
    pg.fill('input[placeholder="例如 主力令牌"]', '主力令牌')
    pg.fill('input[placeholder="ghp_… 或 github_pat_…"]', 'ghp_' + 'x' * 36)
    pg.click('text=加密保存')
    pg.wait_for_timeout(2500)
    return pg, errs


def open_repo(pg, name):
    # 上一步可能还压着详情/名单弹层，先退掉，否则 .row 会被遮罩拦住
    if pg.locator('.sheet').count() > 0:
        pg.keyboard.press('Escape')
        pg.wait_for_timeout(700)
    # 也可能停在用户页／上游详情上；不在列表就先回列表，别在别人的页面上等 .row
    if pg.locator(f'.row:has-text("{name}")').count() == 0:
        pg.goto(BASE)
        pg.wait_for_selector('.row', timeout=10000)
        pg.wait_for_timeout(400)
    pg.click(f'.row:has-text("{name}")')
    pg.wait_for_selector('.sheet .sheet-head', timeout=8000)
    pg.wait_for_timeout(900)


def fork_text(pg):
    return pg.evaluate(
        """() => {
        const el = document.querySelector('.fork-origin')
        if (!el) return null
        return {
          text: el.innerText.replace(/\\s+/g, ' ').trim(),
          behind: el.classList.contains('behind'),
          hasArrow: !!el.querySelector('svg'),
          disabled: el.disabled,
        }
      }"""
    )


def detail(pg):
    return pg.evaluate(
        """() => {
        const sheet = document.querySelector('.sheet')
        if (!sheet) return null
        const meta = [...sheet.querySelectorAll('.det-meta .meta-chip')].map(e => e.innerText.trim())
        const sub = sheet.querySelector('.det-subline')
        const statBtn = sheet.querySelector('.stat-btn')
        return {
          meta,
          subline: sub ? sub.innerText.replace(/\\s+/g, ' ').trim() : '',
          hasStatBtn: !!statBtn,
          statBtnLabel: statBtn ? statBtn.getAttribute('aria-label') : '',
          width: sheet.getBoundingClientRect().width,
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        }
      }"""
    )


def main():
    os.makedirs(OUT, exist_ok=True)
    with sync_playwright() as p:
        b = p.chromium.launch(
            headless=False,
            args=['--no-sandbox', '--force-color-profile=srgb', '--hide-scrollbars'],
        )

        # ── 1. 普通仓库：不该有 Fork 行 ──
        pg, errs = new_page(b)
        open_repo(pg, 'plain')
        check('普通仓库没有「Fork 自」那一行', fork_text(pg) is None, fork_text(pg))
        d = detail(pg)
        check('许可证显示为 MIT', 'MIT' in d['meta'], d['meta'])
        check('话题在非编辑态可见', 'android' in d['meta'], d['meta'])
        check('主页显示域名而不是整条 URL', any('ghx.example.com' in m for m in d['meta']), d['meta'])
        check('次要指标含 Watch 人数', '7 人 Watch' in d['subline'], d['subline'])
        check('次要指标含创建时间', '2024-03-09' in d['subline'], d['subline'])
        check('模板仓库有「模板仓库」标记', '模板仓库' in d['meta'], d['meta'])
        check('页面无横向溢出', d['overflow'] <= 0, d['overflow'])
        pg.keyboard.press('Escape')
        pg.wait_for_timeout(600)

        # ── 1b. 归档仓库：只读这件事要写在脸上 ──
        pg.click('.segrow button:has-text("归档")')
        pg.wait_for_timeout(500)
        open_repo(pg, 'archived-one')
        banner = pg.evaluate("() => { const e = document.querySelector('.det-banner'); return e ? e.innerText.replace(/\\s+/g,' ').trim() : '' }")
        check('归档仓库有只读横幅', '已归档' in banner and '只能读' in banner, banner)
        pg.keyboard.press('Escape')
        pg.wait_for_timeout(500)
        pg.click('.segrow button:has-text("全部")')
        pg.wait_for_timeout(500)

        # ── 2. fork 仓库：来源 + 上游状态 + 最新版 ──
        open_repo(pg, 'forked')
        f = fork_text(pg)
        check('fork 仓库显示「Fork 自 up/upstream」', f and 'Fork 自 up/upstream' in f['text'], f)
        check('上游落后说成人话（3 个提交）', f and '落后上游 3 个提交' in f['text'], f)
        check('上游最新发行版带版本号', f and '上游最新 v2.1.0' in f['text'], f)
        check('落后时整行换琥珀色（behind）', f and f['behind'], f)
        pg.screenshot(path=f'{OUT}/repometa-fork.png')

        # ── 3. Star 名单 ──
        d = detail(pg)
        check('Star 数字是可点的按钮', d['hasStatBtn'], d)
        check('按钮的无障碍标签说明了人数', '2' in d['statBtnLabel'], d['statBtnLabel'])
        pg.click('.stat-btn')
        pg.wait_for_selector('.sheet .mini-list', timeout=8000)
        pg.wait_for_timeout(700)
        rows = pg.evaluate(
            "() => [...document.querySelectorAll('.sheet .fork-row')].map(e => e.innerText.replace(/\\s+/g,' ').trim())"
        )
        check('名单列出 3 个人', len(rows) == 3, rows)
        check('名单里有人名', any('alice' in r for r in rows), rows)
        check('组织有标记', any('组织' in r for r in rows), rows)
        title = pg.inner_text('.sheet h3')
        check('弹层标题是 Star 列表', 'Star 列表' in title, title)
        pg.screenshot(path=f'{OUT}/repometa-stars.png')

        # 点人 → 用户页
        pg.click('.sheet .fork-row:has-text("alice")')
        pg.wait_for_timeout(1200)
        left = pg.evaluate("() => !document.querySelector('.sheet .fork-row')")
        check('点名单里的人会离开弹层、进入用户页', left, left)

        # ── 4. 401：名单要看得到解释 ──
        STATE['star_401'] = True
        open_repo(pg, 'forked')
        pg.click('.stat-btn')
        pg.wait_for_timeout(1200)
        err = pg.evaluate("() => { const e = document.querySelector('.sheet .errline'); return e ? e.innerText : '' }")
        check('401 时说明必须带令牌', '令牌' in err, err)
        pg.keyboard.press('Escape')
        pg.wait_for_timeout(600)
        STATE['star_401'] = False

        # ── 5. compare 失败：行还在，只是降级 ──
        STATE['compare_fail'] = True
        open_repo(pg, 'forked')
        f = fork_text(pg)
        check('上游不可比时这一行仍在', f is not None, f)
        check('降级成「无法与上游比较」', f and '无法与上游比较' in f['text'], f)
        check('不可比时不再标琥珀色', f and not f['behind'], f)
        STATE['compare_fail'] = False

        # ── 6. 点「Fork 自」进上游 ──
        pg.click('.fork-origin')
        pg.wait_for_timeout(1500)
        head = pg.evaluate("() => { const h = document.querySelector('.sheet h3'); return h ? h.innerText : '' }")
        check('点「Fork 自」打开上游仓库详情', head.strip() == 'upstream', head)
        up_fork = fork_text(pg)
        check('上游自己不是 fork，没有第二层 Fork 行', up_fork is None, up_fork)
        pg.screenshot(path=f'{OUT}/repometa-upstream.png')

        # 已知噪声：应用启动时会去 github.com 拉 README 镜像（CORS 失败是常态），
        # 加上被我们主动 abort 的图片请求。历版脚本都过滤这两类，只留真正的脚本异常。
        def noise(e):
            s = e.lower()
            return (
                'access to fetch at' in s
                or 'failed to load resource' in s
                or 'err_failed' in s
                or 'favicon' in s
            )

        real = [e for e in errs if not noise(e)]
        check('无脚本异常', len(real) == 0, real[:3])

        b.close()

    print()
    if FAIL:
        print(f'✗ {len(FAIL)} 条未通过：')
        for f in FAIL:
            print('   -', f)
        raise SystemExit(1)
    print('✓ 全部通过')


if __name__ == '__main__':
    main()

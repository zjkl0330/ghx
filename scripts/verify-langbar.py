#!/usr/bin/env python3
"""验证：仓库详情的语言占比条（v1.4.3）。

`/repos/{owner}/{repo}/languages` 这个端点一直存在，但界面上只显示「主语言」
一个词 —— 看不出 TypeScript 是占八成还是只占一点。这个脚本要证：

  1. 多语言仓库画出彩条，段数与图例一致；
  2. 各段宽度加起来等于轨道宽度（没有丢段、没有溢出）；
  3. 超过 4 门合并成「其它 N 种」，百分比仍然加起来 100；
  4. 只有一门语言时，一段占满、写 100%；
  5. 没有可识别语言的仓库不出现这一块（不是空条）；
  6. 表里没收录的语言用灰色，不猜色；
  7. 接口 500 时不显示，也不弹错误、不抛脚本异常；
  8. 同一仓库关掉再开，不重复打 /languages（命中 5 分钟缓存）；
  9. 无横向溢出。

    pnpm build && npx vite preview --port 4173
    xvfb-run -a python3 scripts/verify-langbar.py
"""
import json
import os
import re

from playwright.sync_api import sync_playwright

BASE = os.environ.get('BASE', 'http://127.0.0.1:4173/')
OUT = '/workspace/ghx/docs/screenshots'
OWNER = 'me'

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
    'public_repos': 5,
    'followers': 1,
    'following': 1,
}


def repo(name, **kw):
    base = {
        'id': abs(hash(name)) % 10000,
        'name': name,
        'full_name': f'{OWNER}/{name}',
        'owner': {'login': OWNER, 'avatar_url': ''},
        'private': False,
        'visibility': 'public',
        'archived': False,
        'disabled': False,
        'description': None,
        'language': 'TypeScript',
        'stargazers_count': 5,
        'forks_count': 1,
        'pushed_at': '2026-11-28T10:00:00Z',
        'created_at': '2024-03-09T08:00:00Z',
        'updated_at': '2026-11-28T10:00:00Z',
        'default_branch': 'main',
        'topics': [],
        'license': None,
        'homepage': '',
        'subscribers_count': 1,
        'permissions': {'admin': True, 'push': True, 'pull': True},
    }
    base.update(kw)
    return base


NAMES = ['rich', 'solo', 'none', 'weird', 'fail']
REPOS = [repo(n) for n in NAMES]

# 总量 100000，方便直接看百分比：60 / 24 / 9 / 5 / 1 / 1
LANGS = {
    'rich': {'TypeScript': 60000, 'CSS': 24000, 'Kotlin': 9000, 'Shell': 5000, 'HTML': 1000, 'Dockerfile': 1000},
    'solo': {'Go': 12345},
    'none': {},
    'weird': {'Brainfuck': 700, 'Rust': 300},
    'fail': None,
}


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
    if path.startswith('/user/starred/'):
        return ok({'message': 'Not Found'}, 404)

    m = re.match(r'^/repos/[^/]+/([^/]+)/languages$', path)
    if m:
        name = m.group(1)
        if name == 'fail':
            return ok({'message': 'boom'}, 500)
        return ok(LANGS.get(name, {}))

    if path.startswith('/users/'):
        parts = path.strip('/').split('/')
        if len(parts) >= 3 and parts[2] == 'repos':
            return ok([])
        return ok({**USER, 'login': parts[1], 'name': parts[1]})

    if '/compare/' in path:
        return ok({'message': 'Not Found'}, 404)

    if path.startswith('/repos/'):
        name = path.strip('/').split('/')[1]
        for r in REPOS:
            if r['name'] == name:
                return ok(r)
        return ok(repo(name))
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
    if pg.locator('.sheet').count() > 0:
        pg.keyboard.press('Escape')
        pg.wait_for_timeout(700)
    if pg.locator(f'.row:has-text("{name}")').count() == 0:
        pg.goto(BASE)
        pg.wait_for_selector('.row', timeout=10000)
        pg.wait_for_timeout(400)
    pg.click(f'.row:has-text("{name}")')
    pg.wait_for_selector('.sheet .sheet-head', timeout=8000)
    pg.wait_for_timeout(900)


def bar(pg):
    return pg.evaluate(
        """() => {
        const el = document.querySelector('.sheet .langbar')
        if (!el) return null
        const track = el.querySelector('.langbar-track')
        const segs = [...el.querySelectorAll('.langbar-track > span')]
        const items = [...el.querySelectorAll('.langbar-legend span')]
        const cs = getComputedStyle(track)
        return {
          segCount: segs.length,
          widths: segs.map(s => Math.round(s.getBoundingClientRect().width)),
          colors: segs.map(s => getComputedStyle(s).backgroundColor),
          trackWidth: Math.round(track.getBoundingClientRect().width),
          height: Math.round(track.getBoundingClientRect().height),
          radius: cs.borderRadius,
          legend: items.map(e => e.innerText.replace(/\\s+/g, ' ').trim()),
          label: track.getAttribute('aria-label'),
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
        pg, errs = new_page(b)

        # ── 1. 六门语言：前四门 + 「其它 2 种」 ──
        open_repo(pg, 'rich')
        d = bar(pg)
        check('多语言仓库画出占比条', d is not None, d)
        if d:
            check('5 段（4 门 + 其它）', d['segCount'] == 5, d['segCount'])
            check('图例 5 项', len(d['legend']) == 5, d['legend'])
            check('第一行是 TypeScript 60%', d['legend'][0] == 'TypeScript 60%', d['legend'][0])
            check('CSS 24%', d['legend'][1].endswith('24%'), d['legend'][1])
            check('尾巴合并成「其它 2 种」', '其它 2 种' in d['legend'][-1], d['legend'][-1])
            check('其它占 2%', d['legend'][-1].endswith('2%'), d['legend'][-1])
            total = sum(d['widths'])
            check('各段宽度之和等于轨道宽度', abs(total - d['trackWidth']) <= 2, f'{total} vs {d["trackWidth"]}')
            check('第一段最宽（60%）', d['widths'][0] == max(d['widths']), d['widths'])
            check('TypeScript 用 linguist 蓝', d['colors'][0] == 'rgb(49, 120, 198)', d['colors'][0])
            check('轨道高 7px', d['height'] == 7, d['height'])
            check('外层圆角 4px', d['radius'].startswith('4px'), d['radius'])
            check('读屏能听到完整占比', 'TypeScript 60%' in (d['label'] or ''), d['label'])
            check('无横向溢出', d['overflow'] <= 0, d['overflow'])
        pg.screenshot(path=f'{OUT}/langbar-multi.png')
        pg.keyboard.press('Escape')
        pg.wait_for_timeout(700)

        # ── 2. 单语言：一段占满 ──
        open_repo(pg, 'solo')
        d = bar(pg)
        check('单语言仍显示占比条', d is not None, d)
        if d:
            check('只有 1 段', d['segCount'] == 1, d['segCount'])
            check('图例写 Go 100%', d['legend'] == ['Go 100%'], d['legend'])
            check('这一段占满轨道', abs(d['widths'][0] - d['trackWidth']) <= 2, f'{d["widths"]} vs {d["trackWidth"]}')
        pg.keyboard.press('Escape')
        pg.wait_for_timeout(600)

        # ── 3. 没有语言：整块不出现，也不留一条空槽 ──
        open_repo(pg, 'none')
        check('无语言仓库不显示占比条', bar(pg) is None, bar(pg))
        pg.keyboard.press('Escape')
        pg.wait_for_timeout(600)

        # ── 4. 未收录语言：灰色，不猜色 ──
        open_repo(pg, 'weird')
        d = bar(pg)
        check('未收录语言仍在图例里', d is not None and len(d['legend']) == 2, d and d['legend'])
        if d:
            check('Brainfuck 占 70%', d['legend'][0].endswith('70%'), d['legend'][0])
            check('未知语言用灰', d['colors'][0] == 'rgb(139, 148, 158)', d['colors'][0])
            check('Rust 用 linguist 褐', d['colors'][1] == 'rgb(222, 165, 132)', d['colors'][1])
        pg.screenshot(path=f'{OUT}/langbar-unknown.png')
        pg.keyboard.press('Escape')
        pg.wait_for_timeout(600)

        # ── 5. 接口 500：不显示、不报错 ──
        open_repo(pg, 'fail')
        check('接口失败时整块不出现', bar(pg) is None, bar(pg))
        toast = pg.evaluate("() => document.querySelector('.toast')?.innerText ?? ''")
        check('接口失败不弹错误提示', '失败' not in toast and '错误' not in toast, toast)
        pg.keyboard.press('Escape')
        pg.wait_for_timeout(600)

        # ── 6. 缓存：同一仓库关掉再开，不重复请求 ──
        open_repo(pg, 'rich')
        pg.wait_for_timeout(600)
        n = sum(1 for x in LOG if x == f'/repos/{OWNER}/rich/languages')
        check('同一仓库只请求一次 /languages', n == 1, n)

        # 启动时会去 github.com 拉镜像 README，CORS 失败是常态；图片也被主动 abort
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

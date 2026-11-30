#!/usr/bin/env python3
"""验证：看板能下钻到「具体哪天」和「具体哪个仓库」（v1.4.1）。

用户报的两句：
  「贡献日历，具体哪天数据看不了？」—— 格子上只有 <title>，手机没有 hover，
  点上去什么都不发生，等于 91 个格子只能看颜色。
  「还有被 star 的具体仓库看不到」—— Star 排行写死前 5 个，第 6 个以后没有入口。

这里要证：
  1. 日历默认选中今天，明细显示当天次数、按类型拆分、动过的仓库（全名）；
  2. 点别的格子，明细跟着换；选中描边只有一个；
  3. 点到没活动的日子，明确写「没有记录」，不是空白；
  4. 键盘：焦点在格子上时方向键左右/上下换天，明细同步更新；
  5. roving tabindex：整张图只有一个 tabindex=0 的格子；
  6. 明细里的仓库可点，点开就是仓库详情；
  7. 点格子不发请求（纯前端算的，别把配额烧在翻日历上）；
  8. Star 排行默认 5 行，有「全部 N 个」入口，展开后是全量且按 star 降序；
  9. 没有 star 的账号显示「还没有被 star」，而不是整块消失；
 10. 全程无脚本异常。

    pnpm build && npx vite preview --port 4173
    xvfb-run -a python3 scripts/verify-dashdetail.py
"""
import importlib.util
import json
import os
import re
from datetime import datetime, timedelta, timezone

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4173/'
OUT = '/workspace/ghx/docs/screenshots'
OWNER = 'zjkl0330'

_here = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('va', os.path.join(_here, 'verify-apkstore.py'))
va = importlib.util.module_from_spec(spec)
spec.loader.exec_module(va)

FAIL = []
CST = timezone(timedelta(hours=8))
TODAY = datetime.now(CST).date()


def check(label, cond, info=''):
    if cond:
        print(f'  ✓ {label}')
    else:
        print(f'  ✗ {label}  → {info}')
        FAIL.append(label)


def day(offset):
    return (TODAY - timedelta(days=offset)).isoformat()


def ev(kind, offset, distinct=1, repo='ghx'):
    """北京时间 18:00 的事件 = 当天 10:00Z，不会掉进前一天"""
    return {
        'id': f'{kind}-{offset}-{repo}',
        'type': kind,
        'created_at': f'{day(offset)}T10:00:00Z',
        'repo': {'name': f'{OWNER}/{repo}'},
        'payload': {'distinct_size': distinct, 'size': distinct},
    }


# 今天 4 次（commit 3 + issue 1）、昨天 1 次（其它）、前天 7 次、更早若干
EVENTS = [
    ev('PushEvent', 0, 2, 'ghx'),
    ev('PushEvent', 0, 1, 'clist-cf'),
    ev('IssuesEvent', 0, 1, 'ghx'),
    ev('ReleaseEvent', 1, 1, 'ghx'),
    ev('PushEvent', 2, 5, 'ghx'),
    ev('PushEvent', 2, 2, 'rin'),
    ev('PushEvent', 10, 3, 'ghx'),
    ev('PushEvent', 40, 2, 'rin'),
    ev('IssuesEvent', 80, 1, 'ghx'),
    # 我 star 了别人，不该出现在我的活动里
    ev('WatchEvent', 0, 1, 'someone-else'),
]

STARS = [900, 500, 300, 200, 100, 50, 10, 3, 0, 0, 0, 0]


def repo(i, stars):
    name = f'repo-{i:02d}'
    return {
        'id': i,
        'name': name,
        'full_name': f'{OWNER}/{name}',
        'owner': {'login': OWNER, 'avatar_url': ''},
        'private': False,
        'visibility': 'public',
        'archived': False,
        'disabled': False,
        'description': f'第 {i} 个仓库',
        'language': 'TypeScript',
        'stargazers_count': stars,
        'forks_count': stars // 10,
        'fork': False,
        'pushed_at': '2026-11-18T10:00:00Z',
        'updated_at': '2026-11-18T10:00:00Z',
        'created_at': '2025-06-01T08:00:00Z',
        'default_branch': 'main',
        'topics': [],
    }


def make_repos(stars_list):
    return [repo(i, s) for i, s in enumerate(stars_list)]


ALL_ZERO = {'on': False}


def handle(route):
    url = route.request.url
    path = re.sub(r'^https://api\.github\.com', '', url).split('?')[0]
    stars = [0] * len(STARS) if ALL_ZERO['on'] else STARS
    repos = make_repos(stars)

    if path == '/user':
        body = dict(va.USER)
    elif path in ('/user/repos', '/user/starred'):
        body = repos
    elif path.endswith('/events'):
        body = EVENTS
    elif path == '/notifications':
        body = []
    elif path == '/rate_limit':
        body = {'resources': {'core': {'limit': 5000, 'remaining': 4900, 'reset': 1793800000}}}
    elif path.startswith('/repos/'):
        want = path[len('/repos/'):]
        hit = next((r for r in repos if r['full_name'] == want), None)
        body = hit or repos[0]
    elif path.startswith('/users/'):
        body = dict(va.USER) if len(path.strip('/').split('/')) == 2 else []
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


def boot(b):
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
    pg = ctx.new_page()
    errors = []
    pg.on('pageerror', lambda e: errors.append(f'[pageerror] {e}'))
    pg.on('console', lambda m: errors.append(f'[console] {m.text}') if m.type == 'error' else None)
    hits = []
    pg.on('request', lambda r: hits.append(r.url) if '/events' in r.url else None)
    pg.route('**/api.github.com/**', handle)
    pg.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())
    pg.goto(BASE)
    pg.wait_for_timeout(600)
    va.login(pg)
    return pg, errors, hits


def open_dash(pg):
    pg.click('.avatar-btn')
    pg.wait_for_selector('.linkrow', timeout=8000)
    pg.wait_for_timeout(400)
    pg.locator('.linkrow', has_text='数据看板').first.click()
    pg.wait_for_selector('.cgrid', timeout=15000)
    pg.wait_for_timeout(900)


def detail(pg):
    return pg.evaluate(
        """(() => {
          const head = document.querySelector('.cgrid-day-head b');
          const total = document.querySelector('.cgrid-day-total');
          const kinds = [...document.querySelectorAll('.cgrid-kinds span')].map((n) => n.innerText.trim());
          const repos = [...document.querySelectorAll('.cgrid-repo')].map((n) => n.innerText.trim());
          return {
            date: head ? head.textContent.trim() : null,
            total: total ? total.textContent.trim() : null,
            kinds,
            repos,
            sel: [...document.querySelectorAll('.cgrid-cell.on')].map((n) => n.getAttribute('aria-label')),
          };
        })()"""
    )


def label(offset):
    d = TODAY - timedelta(days=offset)
    # Python: 周一=0…周日=6 → JS getUTCDay: 周日=0…周六=6
    wd = '日一二三四五六'[(d.weekday() + 1) % 7]
    return f'{d.month:02d}-{d.day:02d} 周{wd}'


def main():
    os.makedirs(OUT, exist_ok=True)
    with sync_playwright() as p:
        b = p.chromium.launch(
            headless=False, args=['--no-sandbox', '--hide-scrollbars', '--force-color-profile=srgb']
        )
        pg, errors, hits = boot(b)
        open_dash(pg)

        # ── 1. 默认选中今天 ──
        d0 = detail(pg)
        check('默认选中今天，明细有内容', d0['date'] == label(0), d0)
        check('今天 4 次', d0['total'] == '4 次', d0['total'])
        check(
            '按类型拆分：提交 3 / Issue 1',
            any('提交 3' in k for k in d0['kinds']) and any('Issue 1' in k for k in d0['kinds']),
            d0['kinds'],
        )
        check('明细列仓库全名', any(f'{OWNER}/ghx' in r for r in d0['repos']), d0['repos'])
        check('选中描边只有一个', len(d0['sel']) == 1, d0['sel'])

        # ── 2. 点前天那一格 ──
        hits_before = len(hits)
        cell = pg.locator(f'.cgrid-cell[aria-label="{day(2)}，7 次活动"]')
        check('能定位到前天 7 次的格子', cell.count() == 1, cell.count())
        cell.click()
        pg.wait_for_timeout(400)
        d2 = detail(pg)
        check('点格子后明细换成前天', d2['date'] == label(2), d2['date'])
        check('前天 7 次', d2['total'] == '7 次', d2['total'])
        check(
            '前天两个仓库都在',
            any(f'{OWNER}/ghx' in r for r in d2['repos']) and any(f'{OWNER}/rin' in r for r in d2['repos']),
            d2['repos'],
        )
        check('选中描边仍只有一个', len(d2['sel']) == 1 and day(2) in (d2['sel'][0] or ''), d2['sel'])
        check('点格子不发请求', len(hits) == hits_before, f'{hits_before} → {len(hits)}')
        pg.screenshot(path=f'{OUT}/dash-day.png')

        # ── 3. 空日子 ──
        pg.locator(f'.cgrid-cell[aria-label="{day(3)}，0 次活动"]').click()
        pg.wait_for_timeout(350)
        d3 = detail(pg)
        check('空格子显示「无活动」', d3['total'] == '无活动', d3['total'])
        empty_note = pg.inner_text('.cgrid-day')
        check('并说明为什么没记录', '没有记录' in empty_note, empty_note[:60])

        # ── 4. 键盘 ──
        # ← 是「往前一天」（更早），→ 是「往后一天」，别按阅读方向猜
        pg.locator(f'.cgrid-cell[aria-label="{day(1)}，1 次活动"]').click()
        pg.wait_for_timeout(250)
        k0 = detail(pg)
        check('点昨天：1 次、其它', k0['date'] == label(1) and k0['total'] == '1 次', k0)
        check('昨天只有「其它」一类', any('其它 1' in k for k in k0['kinds']), k0['kinds'])

        pg.keyboard.press('ArrowLeft')
        pg.wait_for_timeout(300)
        k1 = detail(pg)
        check('← 退到前天', k1['date'] == label(2) and k1['total'] == '7 次', k1)

        pg.keyboard.press('ArrowRight')
        pg.wait_for_timeout(300)
        k2 = detail(pg)
        check('→ 回到昨天', k2['date'] == label(1), k2['date'])

        pg.keyboard.press('ArrowUp')
        pg.wait_for_timeout(300)
        k3 = detail(pg)
        check('↑ 跳到上周同一天', k3['date'] == label(8), k3['date'])

        pg.keyboard.press('ArrowDown')
        pg.wait_for_timeout(300)
        k4 = detail(pg)
        check('↓ 回到昨天', k4['date'] == label(1), k4['date'])

        tab_stops = pg.evaluate("document.querySelectorAll('.cgrid-cell[tabindex=\"0\"]').length")
        check('roving tabindex：整张图只有一个 Tab 位', tab_stops == 1, tab_stops)

        # ── 5. 明细里的仓库可点 ──
        pg.locator(f'.cgrid-cell[aria-label="{day(2)}，7 次活动"]').click()
        pg.wait_for_timeout(300)
        pg.locator('.cgrid-repo').first.click()
        pg.wait_for_timeout(1500)
        opened = pg.evaluate(
            """(() => ({
              title: document.querySelector('.page-title')?.textContent?.trim() || null,
              sheet: document.querySelectorAll('.sheet').length,
              dash: !!document.querySelector('.cgrid'),
            }))()"""
        )
        check(
            '点明细里的仓库打开详情',
            opened['sheet'] > 0 or (opened['title'] and ('ghx' in opened['title'] or 'repo-' in opened['title'])),
            opened,
        )
        pg.keyboard.press('Escape')
        pg.wait_for_timeout(1200)
        check('返回后还在看板', pg.locator('.cgrid').count() == 1, pg.inner_text('.page-title'))

        # ── 6. Star 排行 ──
        ranks = pg.locator('.dash-rank')
        check('默认只露 5 行', ranks.count() == 5, ranks.count())
        check('第一行是全名', f'{OWNER}/repo-00' in ranks.first.inner_text(), ranks.first.inner_text())
        more = pg.locator('.section-title .linkbtn', has_text='全部')
        check('有「全部 N 个」入口', more.count() == 1, more.count())
        more.click()
        pg.wait_for_timeout(400)
        check('展开后 8 行全是 star>0 的仓库', pg.locator('.dash-rank').count() == 8, pg.locator('.dash-rank').count())
        last = pg.locator('.dash-rank').last.inner_text()
        check('最后一行是 star 最少的那个', f'{OWNER}/repo-07' in last, last)
        check('展开后按钮变成收起', pg.locator('.section-title .linkbtn', has_text='收起').count() == 1)
        pg.screenshot(path=f'{OUT}/dash-star-all.png')
        pg.locator('.section-title .linkbtn', has_text='收起').click()
        pg.wait_for_timeout(300)
        check('收起回到 5 行', pg.locator('.dash-rank').count() == 5, pg.locator('.dash-rank').count())

        # ── 7. 一个 star 都没有的账号 ──
        ALL_ZERO['on'] = True
        pg.click('button[aria-label="刷新"]')
        pg.wait_for_timeout(1200)
        empty = pg.inner_text('.page')
        check('没有 star 时写明「还没有被 star」', '还没有被 star' in empty, empty[-160:])
        check('此时没有排行行', pg.locator('.dash-rank').count() == 0, pg.locator('.dash-rank').count())

        # README 镜像的 CORS / 资源加载失败是历版都有的噪声（zh 分支镜像返回空头），
        # 和看板无关；只留真正的脚本异常与其它 console error
        noise = ('CORS policy', 'ERR_FAILED', 'Failed to load resource')
        real = [e for e in errors if not any(n in e for n in noise)]
        check('无脚本异常', len(real) == 0, real[:3])
        check('页面无横向溢出', pg.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1'))

        b.close()

    print()
    if FAIL:
        print(f'✗ {len(FAIL)} 条未过：')
        for f in FAIL:
            print('  -', f)
        raise SystemExit(1)
    print('✓ 全部通过')


if __name__ == '__main__':
    main()

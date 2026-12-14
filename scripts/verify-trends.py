"""验证：热门页接入第三方榜单后，三个来源各自该是什么样。

背景：热门页原来是「GitHub search 近似 trending」，只有时间与语言两个维度。
新加了两个第三方来源（`src/lib/trends.ts`）：

  · GitStock —— 每小时存一份 github.com/trending 快照，带当日涨星；
  · HelloGitHub —— 中文人工精选，不给 star 数。

这两个来源与 GitHub 那份榜的能力并不一样（原站榜没有语言筛选、精选没有时间档、
精选没有星数），界面上如果照搬同一套控件，就会出现「切过去一排按钮全失效」
「列表里全是 ★ 0」这种假数据。本脚本在 mock 下逐条盯住这些差异：

  [A] 默认仍是 GitHub 榜：有语言筛选，行里是「+N/天」；
  [B] 切到 Trending：名次、涨星、出处署名都在，语言筛选消失；
  [C] 切到精选：没有时间档，也不出现「★ 0」这种谎报；
  [D] 第三方接口挂了：红条说实话，不是悄悄给一张空榜；
  [E] 切回 GitHub：语言筛选回来，列表换回 GitHub 那份；
  [F] 全程没有 pageerror。

用法：
    pnpm build && npx vite preview --port 4173
    xvfb-run -a python3 scripts/verify-trends.py
"""
import json
import re
import sys

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4173/'
OUT = 'docs/screenshots'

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

USER = {
    'login': 'alice', 'id': 11, 'name': 'Alice', 'type': 'User',
    'avatar_url': '', 'html_url': 'https://github.com/alice',
}

SEARCH_ITEM = {
    'id': 101, 'name': 'ghx', 'full_name': 'zjkl0330/ghx',
    'owner': {'login': 'zjkl0330', 'avatar_url': ''}, 'private': False,
    'visibility': 'public', 'archived': False, 'disabled': False,
    'description': 'a github client', 'language': 'TypeScript',
    'stargazers_count': 120, 'forks_count': 3, 'pushed_at': '2026-12-07T10:00:00Z',
    'updated_at': '2026-12-07T10:00:00Z', 'created_at': '2026-12-01T08:00:00Z',
    'default_branch': 'main',
}

# 原站榜：三条，第二条没有涨星（上游偶尔缺字段）
TRENDING = {
    'date': '2026-12-08',
    'period': 'daily',
    'timezone': 'UTC',
    'items': [
        {
            'rank': 1, 'owner': 'RinDig', 'repo': 'icm-architect',
            'description': '把任何流程设计成一个 ICM 工作区',
            'language': 'Python', 'stars': 9334, 'forks': 877,
            'stars_gained': 1293, 'captured_at': 1796716800,
        },
        {
            'rank': 2, 'owner': 'Niko1221', 'repo': 'Strata',
            'description': '在任意消费级硬件上运行大型 AI 模型',
            'language': 'C++', 'stars': 56876, 'forks': 100,
            'captured_at': 1796716800,
        },
        {
            'rank': 3, 'owner': 'bitcoin', 'repo': 'bitcoin',
            'description': 'Bitcoin Core 集成/暂存树',
            'language': 'C++', 'stars': 92147, 'forks': 12,
            'stars_gained': 573, 'captured_at': 1796716800,
        },
    ],
}

HELLO = {
    'success': True,
    'page': 1,
    'has_more': True,
    'data': [
        {
            'full_name': 'baidu-baige/LoongSage',
            'title': '轻量易用的大模型强化学习框架',
            'summary': '面向前沿大模型的工业级高效 Agentic RL 框架，提供开箱即用的配方。',
            'primary_lang': 'Python',
            'clicks_total': 1993,
            'updated_at': '2026-11-27T20:24:11',
        },
        {
            'full_name': 'someone/tiny',
            'title': '一个很小的小工具',
            'primary_lang': 'Go',
            'clicks_total': 3,
            'updated_at': '2026-11-02T00:00:00Z',
        },
    ],
}

STATE = {'trending_status': 200}
HITS = []


def api(route):
    path = re.sub(r'^https://api\.github\.com', '', route.request.url).split('?')[0]
    if path == '/user':
        body = USER
    elif path == '/user/repos':
        body = [dict(SEARCH_ITEM, id=1, name='home', full_name='alice/home')]
    elif path == '/notifications':
        body = []
    elif path == '/rate_limit':
        body = {'resources': {'core': {'limit': 5000, 'remaining': 4900, 'reset': 1793800000}}}
    elif path == '/search/repositories':
        body = {'total_count': 2, 'incomplete_results': False, 'items': [SEARCH_ITEM]}
    elif path.startswith('/repos'):
        body = []
    else:
        body = {}
    route.fulfill(status=200, content_type='application/json', headers=CORS, body=json.dumps(body))


def trending(route):
    HITS.append(route.request.url)
    if STATE['trending_status'] != 200:
        route.fulfill(
            status=STATE['trending_status'],
            content_type='text/plain',
            headers={'access-control-allow-origin': '*'},
            body='502 Bad Gateway',
        )
        return
    route.fulfill(
        status=200,
        content_type='application/json',
        headers={'access-control-allow-origin': '*'},
        body=json.dumps(TRENDING),
    )


def hello(route):
    HITS.append(route.request.url)
    # 真实服务只对 hellogithub.com 回 ACAO；这里补上，才能把「解析 + 渲染」跑通
    route.fulfill(
        status=200,
        content_type='application/json',
        headers={'access-control-allow-origin': '*'},
        body=json.dumps(HELLO),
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


def open_hot(pg):
    """底栏第三个页签是热门；登录后默认落在「仓库」页，得先点过去"""
    pg.wait_for_selector('.tabbar button', timeout=15000)
    pg.locator('.tabbar button', has_text='热门').first.click()
    pg.wait_for_selector('.page-title', timeout=15000)
    pg.wait_for_selector('.seg', timeout=10000)


def seg_button(pg, text):
    return pg.locator('.seg button', has_text=text).first


def main():
    with sync_playwright() as p:
        b = p.chromium.launch(headless=False, args=['--no-sandbox', '--hide-scrollbars'])
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
        ctx.route('**/api.github.com/**', api)
        ctx.route(re.compile(r'.*gitstock\.org.*'), trending)
        ctx.route(re.compile(r'.*api\.hellogithub\.com.*'), hello)
        ctx.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())
        pg = ctx.new_page()
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.goto(BASE)
        pg.wait_for_timeout(900)
        login(pg)
        open_hot(pg)

        print('[A] 默认是 GitHub 榜')
        check('来源第一段 GitHub 处于选中态', 'on' in (seg_button(pg, 'GitHub').get_attribute('class') or ''))
        check('有语言筛选', pg.locator('.chip', has_text='全部语言').count() == 1)
        check('有「今日/本周/本月」时间档', seg_button(pg, '本周').count() == 1)
        meta0 = pg.locator('.hot-row .row-meta').first.inner_text()
        print(f'    第一行 meta={meta0!r}')
        check('行里是「+N/天」', '/天' in meta0, meta0)

        print('[B] 切到 Trending：名次、涨星、署名都在，语言筛选消失')
        seg_button(pg, 'Trending').click()
        pg.wait_for_timeout(1200)
        rows = pg.locator('.hot-row')
        print(f'    行数={rows.count()}')
        check('渲染出三条', rows.count() == 3, rows.count())
        check('语言筛选消失', pg.locator('.chip', has_text='全部语言').count() == 0)
        check('时间档还在（这份榜按日/周/月给）', seg_button(pg, '本周').count() == 1)
        meta1 = rows.first.locator('.row-meta').inner_text()
        print(f'    第一行 meta={meta1!r}')
        check('第一行有涨星 +1293', '+1293' in meta1, meta1)
        check('第一行星数来自榜单', '9334' in meta1, meta1)
        meta2 = rows.nth(1).locator('.row-meta').inner_text()
        check('没给涨星的那条不摆「+0」', '+0' not in meta2 and '+None' not in meta2, meta2)
        sub = pg.locator('.page-sub').first.inner_text()
        print(f'    副标={sub!r}')
        check('副标题写明是哪一份榜', 'Trending' in sub, sub)
        credit = pg.locator('.trend-credit').first.inner_text()
        print(f'    署名={credit!r}')
        check('底部有出处署名', 'gitstock' in credit.lower(), credit)
        check('署名里说明不是官方', '非 GitHub 官方' in credit, credit)
        rank = rows.first.locator('.hot-rank').inner_text()
        check('名次从 1 开始', rank.strip() == '1', rank)
        pg.screenshot(path=f'{OUT}/trends-trending.png')

        print('[C] 切到精选：没有时间档，也不谎报星数')
        seg_button(pg, '精选').click()
        pg.wait_for_timeout(1200)
        rows = pg.locator('.hot-row')
        check('渲染出两条', rows.count() == 2, rows.count())
        check('时间档消失（月刊没有日/周/月）', seg_button(pg, '本周').count() == 0)
        meta3 = rows.first.locator('.row-meta').inner_text()
        print(f'    第一行 meta={meta3!r}')
        check('不出现「★ 0」', '★ 0' not in meta3, meta3)
        check('主指标换成热度', '热度' in meta3, meta3)
        check('简介用中文 summary', 'Agentic RL' in rows.first.inner_text())
        credit2 = pg.locator('.trend-credit').first.inner_text()
        check('署名换成 HelloGitHub', 'HelloGitHub' in credit2, credit2)
        pg.screenshot(path=f'{OUT}/trends-hellogithub.png')

        print('[D] 第三方接口挂了：红条说实话')
        seg_button(pg, 'Trending').click()
        pg.wait_for_timeout(900)
        STATE['trending_status'] = 502
        pg.locator('.topbar .icon-btn[aria-label="刷新"]').click()
        pg.wait_for_selector('.warnbox', timeout=8000)
        red = pg.locator('.warnbox').first.inner_text()
        print(f'    红条={red!r}')
        check('红条写明 HTTP 502', '502' in red, red)
        STATE['trending_status'] = 200

        print('[E] 切回 GitHub：语言筛选回来')
        seg_button(pg, 'GitHub').click()
        pg.wait_for_timeout(1200)
        check('语言筛选回来了', pg.locator('.chip', has_text='全部语言').count() == 1)
        check('时间档也在', seg_button(pg, '本周').count() == 1)
        check('署名消失（不是第三方数据了）', pg.locator('.trend-credit').count() == 0)
        meta4 = pg.locator('.hot-row .row-meta').first.inner_text()
        check('又回到「+N/天」', '/天' in meta4, meta4)

        print('[F] 页面级异常')
        check('没有 pageerror', not errors, errors[:2])

        print('[G] 手表小屏：筛选条收成一行横向滑动，别把首屏吃掉')
        pg.set_viewport_size({'width': 227, 'height': 320})
        pg.evaluate("document.documentElement.dataset.form='watch-square'")
        pg.wait_for_timeout(900)
        rects = pg.evaluate("""(() => {
          const box = (el) => { const b = el.getBoundingClientRect(); return {top: b.top, bottom: b.bottom, height: b.height, width: b.width}; };
          const bar = document.querySelector('.hot-filterbar');
          const segs = [...document.querySelectorAll('.hot-filterbar .seg')].map(box);
          const chips = document.querySelector('.hot-filterbar .chips');
          const row = document.querySelector('.hot-row');
          return {
            bar: bar ? {...box(bar), sw: bar.scrollWidth, cw: bar.clientWidth} : null,
            segs,
            chips: chips ? box(chips) : null,
            row: row ? box(row) : null,
            doc: {sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth},
            topbar: box(document.querySelector('.topbar')),
          };
        })()""")
        bar, segs, chips, row = rects['bar'], rects['segs'], rects['chips'], rects['row']
        print(f"    顶部条={bar} 行首={row}")
        check('筛选条包在一个容器里', bar is not None)
        check('两个分段 + 语言都收进这一条', len(segs) == 2 and chips is not None)
        check('两条分段在同一行', abs(segs[0]['top'] - segs[1]['top']) <= 1, segs)
        check('整条高度不超 32px（原来两行加起来 117px）', bar is not None and bar['height'] <= 32, bar)
        check('筛选条底边在 72px 内', bar is not None and bar['bottom'] <= 72, bar)
        check('首条内容顶到 115px 内', row is not None and row['top'] <= 115, row)
        check('页面没有横向溢出', rects['doc']['sw'] <= rects['doc']['cw'], rects['doc'])
        check('语言 chips 可在条内横向滑', bar is not None and bar['sw'] > bar['cw'], bar)
        check('手表下也没有 pageerror', not errors, errors[:2])
        pg.screenshot(path='/tmp/watch-hot-filterbar.png')
        b.close()

    print()
    if FAIL:
        print(f'FAILED {len(FAIL)}: ' + '; '.join(FAIL))
        sys.exit(1)
    print('ALL PASS')


if __name__ == '__main__':
    main()

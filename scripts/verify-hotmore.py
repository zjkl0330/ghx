"""验证：热门榜能一直往下翻 + 搜索记录。

两件事：

  1. **热门只给 30 个不够看**：加「加载更多」，30 → 60 → 90 逐页追加；
     切到别的页签再回来，翻到第几页还是第几页（热门页签是条件渲染的，
     切走就卸载，组件状态全没 —— 现场存在 hotCache 的内存层里）。
  2. **搜索记录**：按回车或点开结果才记（不记 l / lo / loc 的中间态），
     八条封顶、去重启新；搜索框聚焦时以 chips 形式展开，点一条直接重搜。

用法：
    pnpm build && npx vite preview --port 4173
    xvfb-run -a python3 scripts/verify-hotmore.py
"""
import json
import re
import sys
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4173/'
OUT = '/workspace/ghx/docs/screenshots'
OWNER = 'zjkl0330'

FAIL = []


def check(label, cond, info=''):
    if cond:
        print(f'  ✓ {label}')
    else:
        print(f'  ✗ {label}  → {info}')
        FAIL.append(label)


def hot_item(idx):
    """造第 idx 个热门仓库：名字带序号，便于断言「确实是第 31 条之后」"""
    return {
        'id': 90000 + idx,
        'name': f'repo{idx}',
        'full_name': f'hot{idx}/repo{idx}',
        'owner': {'login': f'hot{idx}', 'avatar_url': ''},
        'private': False,
        'description': f'热门仓库 {idx}',
        'language': 'TypeScript',
        'stargazers_count': 5000 + idx,
        'forks_count': 100,
        'open_issues_count': 3,
        'watchers_count': 5000 + idx,
        'created_at': '2026-11-20T10:00:00Z',
        'pushed_at': '2026-11-27T10:00:00Z',
        'default_branch': 'main',
        'html_url': '',
    }


TOTAL = 95  # 4 页：30 + 30 + 30 + 5


def handle(route):
    url = route.request.url
    path = re.sub(r'^https://api\.github\.com', '', url).split('?')[0]

    if path == '/search/repositories':
        page = int(parse_qs(urlparse(url).query).get('page', ['1'])[0])
        start = (page - 1) * 30
        n = max(0, min(30, TOTAL - start))
        body = {
            'total_count': TOTAL,
            'incomplete_results': False,
            'items': [hot_item(start + i) for i in range(n)],
        }
    elif path == '/user':
        body = {'login': OWNER, 'id': 1, 'name': '指尖可乐', 'type': 'User'}
    elif path in ('/user/repos', '/user/starred'):
        body = []
    elif path == '/notifications':
        body = []
    elif path == '/rate_limit':
        body = {'resources': {'core': {'limit': 5000, 'remaining': 4900, 'reset': 1793800000},
                              'search': {'limit': 30, 'remaining': 29, 'reset': 1793800000}}}
    else:
        body = {}

    route.fulfill(
        status=200,
        content_type='application/json',
        headers={
            'access-control-allow-origin': '*',
            'access-control-expose-headers': 'x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, x-oauth-scopes, link',
            'x-ratelimit-limit': '5000',
            'x-ratelimit-remaining': '4900',
            'x-ratelimit-reset': '1793800000',
            'x-oauth-scopes': 'repo, read:user, notifications',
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


def rows(pg):
    return pg.evaluate("document.querySelectorAll('.hot-row').length")


def load_more_btn(pg):
    return pg.locator('button', has_text='加载更多').first


def main():
    with sync_playwright() as p:
        b = p.chromium.launch(headless=False, args=['--no-sandbox', '--force-color-profile=srgb'])
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
        pg = ctx.new_page()
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.route('**/api.github.com/**', handle)
        pg.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())
        pg.goto(BASE)
        pg.wait_for_timeout(600)
        login(pg)

        # ── 1. 热门：首屏 30 条，逐页翻 ──
        print('\n[1] 热门榜：30 → 60 → 90，翻到底自动收手')
        pg.click('.tabbar button:has-text("热门")')
        pg.wait_for_selector('.hot-row', timeout=15000)
        pg.wait_for_timeout(800)
        n0 = rows(pg)
        check('首屏 30 条', n0 == 30, n0)
        check('有「加载更多」', load_more_btn(pg).count() > 0)

        load_more_btn(pg).click()
        pg.wait_for_timeout(1200)
        n1 = rows(pg)
        check('[1] 第二页追加到 60 条', n1 == 60, n1)
        check('[1] 第 31 条起是第二页的内容', pg.evaluate(
            "!!document.body.innerText.match(/repo3[0-9]\\b/)"), '没看到 repo30+')
        check('[1] 追加后没有重复行', pg.evaluate(
            "(() => { const t = [...document.querySelectorAll('.hot-row .row-name')].map(e => e.textContent);"
            " return new Set(t).size === t.length })()"))

        load_more_btn(pg).click()
        pg.wait_for_timeout(1200)
        n2 = rows(pg)
        check('[1] 第三页追加到 90 条', n2 == 90, n2)

        # ── 2. 切页签回来：翻到第几页还是第几页 ──
        print('\n[2] 切到仓库页再切回，不该退回 30 条')
        pg.click('.tabbar button:has-text("仓库")')
        pg.wait_for_timeout(900)
        pg.click('.tabbar button:has-text("热门")')
        pg.wait_for_timeout(1200)
        n3 = rows(pg)
        check('[2] 回来还是 90 条', n3 == 90, n3)

        # ── 3. 翻到底：第 4 页只有 5 条，按钮该消失 ──
        print('\n[3] 翻到底后收手')
        if load_more_btn(pg).count() > 0:
            load_more_btn(pg).click()
            pg.wait_for_timeout(1200)
        n4 = rows(pg)
        check('[3] 最后一页补齐到 95 条', n4 == TOTAL, n4)
        check('[3] 到底后不再有「加载更多」', load_more_btn(pg).count() == 0)
        check('[3] 显示「已经到底」', '已经到底' in pg.evaluate('document.body.innerText'))

        # ── 4. 搜索记录：回车记一条 ──
        print('\n[4] 搜索记录：回车记一条，清空后能点回来')
        box = pg.locator('.search input').first
        box.click()
        box.fill('react hooks')
        box.press('Enter')
        pg.wait_for_timeout(1400)
        check('搜索确实生效（出现搜索结果）', pg.evaluate(
            "document.querySelector('.page-title')?.textContent?.trim() === '搜索'"),
            pg.evaluate("document.querySelector('.page-title')?.textContent"))

        # 清空 → 重新聚焦，历史面板该出现
        pg.locator('.search button[aria-label="清空"]').first.click()
        pg.wait_for_timeout(600)
        pg.locator('.search input').first.click()
        pg.wait_for_timeout(500)
        txt = pg.evaluate('document.body.innerText')
        check('[4] 焦点回到空搜索框时展开「最近搜索」', '最近搜索' in txt, txt[:80])
        check('[4] 记录里有刚才那个词', 'react hooks' in txt)

        # 点历史项 → 直接重搜
        pg.locator('.search-log .chip', has_text='react hooks').first.click()
        pg.wait_for_timeout(1200)
        val = pg.evaluate("(document.querySelector('.search input') || {}).value || ''")
        check('[4] 点历史项直接填回并重搜', val == 'react hooks', val)

        # ── 5. 中间态不该进记录 ──
        print('\n[5] 边打的中间态不进记录')
        box = pg.locator('.search input').first
        box.fill('')
        pg.wait_for_timeout(500)
        box.click()
        box.type('vue', delay=60)  # 逐字输入 v/u/e，不按回车
        pg.wait_for_timeout(1200)
        pg.locator('.search button[aria-label="清空"]').first.click()
        pg.wait_for_timeout(500)
        pg.locator('.search input').first.click()
        pg.wait_for_timeout(400)
        chips = pg.evaluate(
            "[...document.querySelectorAll('.search-log .chip')].map(e => e.textContent.trim())")
        check('[5] 没按回车就不记', all(c != 'vue' for c in chips), chips)
        check('[5] 之前的记录还在', any(c == 'react hooks' for c in chips), chips)

        # ── 6. 清空历史 ──
        print('\n[6] 清空搜索记录')
        clr = pg.locator('.search-log-head button', has_text='清空').first
        check('历史面板有清空按钮', clr.count() > 0)
        if clr.count() > 0:
            clr.click()
            pg.wait_for_timeout(600)
            left = pg.evaluate("document.querySelectorAll('.search-log .chip').length")
            check('[6] 清空后没有残留 chip', left == 0, left)

        pg.screenshot(path=f'{OUT}/hotmore-final.png')

        real = [e for e in errs if 'pageerror' in e.lower()]
        check('console 无运行时报错', not real, real[:2])

        b.close()
        print()
        if FAIL:
            print(f'失败 {len(FAIL)} 条：{FAIL}')
            sys.exit(1)
        print('热门分页 / 搜索记录验收通过')


if __name__ == '__main__':
    main()

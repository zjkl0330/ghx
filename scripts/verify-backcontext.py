#!/usr/bin/env python3
"""验证：点进仓库再退回来，页面还是刚才那一屏（v1.3.8）。

用户报的是：「热门搜索点击进仓库后返回的是主页」—— 热门页搜索后点进某个仓库、
在详情里点「仓库主页」，按返回时整页是重新挂载的：搜索框空了、结果换回榜单，
看着就像被扔回了热门主页。

这里要证：
  1. 热门搜索 → 详情 → 仓库主页 → 返回：标题还是「搜索」、搜索词还在、结果还在；
  2. 退回来不复用旧数据、也不重复发搜索请求（5 分钟内的响应走 api 缓存）；
  3. 星标同理：搜索词在退回来之后还在；
  4. 全局搜索页同理：点结果回来，搜索词与结果都还在；
  5. 商店 → 应用详情 → 仓库主页 → 返回：回到商店（不是掉回热门）；
  6. 对照组一：切页签是「重新开始」，热门不把刚才的搜索词带回去；
  7. 对照组二：从仓库列表进的详情，退回来就是列表（不弹出详情弹层）；
  8. 全程无脚本异常。

    pnpm build && npx vite preview --port 4173
    xvfb-run -a python3 scripts/verify-backcontext.py
"""
import importlib.util
import os
import re

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4173/'
OUT = '/workspace/ghx/docs/screenshots'

_here = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('va', os.path.join(_here, 'verify-apkstore.py'))
va = importlib.util.module_from_spec(spec)
spec.loader.exec_module(va)
spec2 = importlib.util.spec_from_file_location('hm', os.path.join(_here, 'verify-hotmore.py'))
hm = importlib.util.module_from_spec(spec2)
spec2.loader.exec_module(hm)

FAIL = []


def check(label, cond, info=''):
    if cond:
        print(f'  ✓ {label}')
    else:
        print(f'  ✗ {label}  → {info}')
        FAIL.append(label)


def handle(route):
    if '/search/repositories' in route.request.url:
        return hm.handle(route)
    return va.handle(route)


def state(pg):
    return pg.evaluate(
        """(() => ({
          tab: document.querySelector('.tabbar button.on')?.innerText || null,
          title: document.querySelector('.page-title')?.textContent?.trim() || null,
          q: document.querySelector('.search input')?.value ?? null,
          rows: document.querySelectorAll('.hot-row').length,
          starRows: document.querySelectorAll('.rows .row').length,
        }))()"""
    )


def home(pg):
    """退回主界面：一直按返回，直到底栏重新出现"""
    for _ in range(8):
        if pg.locator('.tabbar button').count() > 0:
            return
        pg.keyboard.press('Escape')
        pg.wait_for_timeout(400)
    raise AssertionError('退不回主界面')


def boot(b):
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
    pg = ctx.new_page()
    errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    hits = []
    pg.on('request', lambda r: hits.append(r.url) if '/search/repositories' in r.url else None)
    pg.route('**/api.github.com/**', handle)
    # 商店目录走 raw.githubusercontent.com，不在 api.github.com 下；只拦 api 的话
    # store 为 null，热门页顶栏那个「APK 商店」按钮就压根不渲染（1.9.0 起入口收进了顶栏，
    # 不再像早先那样是榜单里的一块），第 2 段会在点按钮时直接超时
    pg.route(va.FEED_URL, handle)
    pg.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())
    pg.goto(BASE)
    pg.wait_for_timeout(600)
    va.login(pg)
    return pg, errors, hits


def main():
    os.makedirs(OUT, exist_ok=True)
    with sync_playwright() as p:
        b = p.chromium.launch(
            headless=False, args=['--no-sandbox', '--hide-scrollbars', '--force-color-profile=srgb']
        )
        pg, errors, hits = boot(b)

        # ── 0. 全局搜索页：点结果回来，搜索词与结果都还在 ──
        pg.click('.avatar-btn')
        pg.wait_for_selector('.linkrow', timeout=8000)
        pg.locator('.linkrow', has_text='全局搜索').first.click()
        pg.wait_for_timeout(700)
        pg.fill('.page input', 'ghx')
        pg.locator('.page button', has_text='搜索').first.click()
        pg.wait_for_timeout(1200)
        hit = pg.locator('.page .row').first
        check('搜索页出结果', hit.count() > 0, pg.inner_text('.page')[:80])
        hit.click()
        pg.wait_for_timeout(1000)
        pg.keyboard.press('Escape')
        pg.wait_for_timeout(1000)
        back_s = pg.evaluate(
            "(() => ({ q: document.querySelector('.page input')?.value || '', has: document.body.innerText.includes('个结果') }))()"
        )
        check('搜索页退回来搜索词还在', back_s['q'] == 'ghx', back_s)
        check('搜索页退回来结果还在', back_s['has'], back_s)
        home(pg)
        pg.wait_for_timeout(500)

        # ── 1. 热门搜索 ──
        pg.click('.tabbar button:has-text("热门")')
        pg.wait_for_selector('.hot-row', timeout=15000)
        pg.wait_for_timeout(600)
        pg.fill('.search input', 'godot')
        pg.keyboard.press('Enter')
        pg.wait_for_timeout(1500)
        before = state(pg)
        check('搜索态就位', before['title'] == '搜索' and before['q'] == 'godot', before)
        searched = len(hits)

        pg.locator('.hot-row .row-hit').first.click()
        pg.wait_for_selector('.sheet .acts', timeout=8000)
        pg.wait_for_timeout(300)
        pg.click('.actrow:has-text("仓库主页")')
        pg.wait_for_timeout(1200)
        mid = state(pg)
        check('进的是仓库页', mid['tab'] is None and mid['title'] == 'repo0', mid)

        pg.keyboard.press('Escape')
        pg.wait_for_timeout(1500)
        after = state(pg)
        check('返回后仍停在热门', after['tab'] == '热门', after['tab'])
        check('标题还是「搜索」，不是热门主页', after['title'] == '搜索', after['title'])
        check('搜索词还在', after['q'] == 'godot', after['q'])
        check('结果还在', after['rows'] == 30, after['rows'])
        check('没有重复发搜索请求（走 api 缓存）', len(hits) == searched, f'{searched} → {len(hits)}')
        pg.screenshot(path=f'{OUT}/hot-search-return.png')

        # ── 2. 商店 → 应用详情 → 仓库主页 → 返回 ──
        pg.click('button[aria-label="APK 商店"]')
        pg.wait_for_selector('.sheet .shop-card', timeout=15000)
        pg.wait_for_timeout(800)
        pg.locator('.sheet .shop-card').first.click()
        pg.wait_for_selector('.sheet .acts', timeout=8000)
        pg.wait_for_timeout(400)
        pg.click('.actrow:has-text("仓库主页")')
        pg.wait_for_timeout(1200)
        pg.keyboard.press('Escape')
        pg.wait_for_timeout(1000)
        store = pg.evaluate(
            "(() => ({ sheet: document.querySelectorAll('.sheet').length, cards: document.querySelectorAll('.shop-card').length }))()"
        )
        check('商店里进仓库页，退回来还在商店', store['sheet'] == 1 and store['cards'] > 0, store)
        pg.keyboard.press('Escape')
        pg.wait_for_timeout(800)
        # 商店是热门页上的浮层，退掉它就该直接回热门 —— 底下不该再垫一层仓库整页
        check('再退一层回到热门', state(pg)['tab'] == '热门', state(pg)['tab'])

        # ── 3. 对照组一：切页签是重新开始 ──
        pg.click('.tabbar button:has-text("仓库")')
        pg.wait_for_timeout(800)
        pg.click('.tabbar button:has-text("热门")')
        pg.wait_for_timeout(1200)
        reset = state(pg)
        check('切走再回来回到热门榜（不带走搜索词）', reset['title'] == '热门' and reset['q'] == '', reset)

        # ── 4. 星标 ──
        pg.click('.tabbar button:has-text("星标")')
        pg.wait_for_selector('.rows .row', timeout=12000)
        pg.wait_for_timeout(600)
        pg.fill('.search input', 'ghx')
        pg.wait_for_timeout(600)
        check('星标搜索输入就位', state(pg)['q'] == 'ghx', state(pg))
        pg.locator('.rows .row').first.click()
        pg.wait_for_selector('.sheet .acts', timeout=8000)
        pg.wait_for_timeout(300)
        pg.click('.actrow:has-text("仓库主页")')
        pg.wait_for_timeout(1200)
        pg.keyboard.press('Escape')
        pg.wait_for_timeout(1200)
        star = state(pg)
        check('星标退回来仍是星标页', star['tab'] == '星标', star['tab'])
        check('星标搜索词还在', star['q'] == 'ghx', star['q'])

        # ── 5. 对照组二：从仓库列表进的详情，退回来就是列表 ──
        pg.click('.tabbar button:has-text("仓库")')
        pg.wait_for_selector('.rows .row', timeout=12000)
        pg.wait_for_timeout(500)
        pg.locator('.rows .row').first.click()
        pg.wait_for_selector('.sheet .acts', timeout=8000)
        pg.wait_for_timeout(300)
        pg.click('.actrow:has-text("仓库主页")')
        pg.wait_for_timeout(1200)
        pg.keyboard.press('Escape')
        pg.wait_for_timeout(1000)
        plain = pg.evaluate(
            "(() => ({ sheet: document.querySelectorAll('.sheet').length, tab: document.querySelector('.tabbar button.on')?.innerText }))()"
        )
        check('列表进的详情，退回来不弹详情', plain['sheet'] == 0 and plain['tab'] == '仓库', plain)

        noise = ('CORS', 'ERR_FAILED', 'README', 'codeload', 'ERR_ABORTED')
        real = [e for e in errors if not any(k in e for k in noise)]
        check('无脚本异常', not real, real[:3])

    if FAIL:
        print(f'\n{len(FAIL)} 条未通过：' + '、'.join(FAIL))
        raise SystemExit(1)
    print('\n全部通过')


if __name__ == '__main__':
    main()

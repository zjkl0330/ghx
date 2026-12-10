#!/usr/bin/env python3
"""验证：仓库详情能把仓库交给 GitHub App（v1.3.8）。

要证：
  1. 详情里有「在 GitHub App 中打开」这一项，位置就在「复制仓库地址」下面；
  2. 点了之后新开的是 https://github.com/<owner>/<repo>，App 自己不被导航走
     （浏览器里就是新标签；原生端这一步由 Capacitor 转成 ACTION_VIEW 交给系统，
     装了 GitHub App 就直接进 App，没装就落回浏览器）；
  3. 桌面壳（`window.ghxDesktop.desktop`）文案如实说「没有 GitHub App」，
     点了仍用浏览器打开，不假装能唤起一个不存在的 App；
  4. 全程无脚本异常。

用法：
    pnpm build && npx vite preview --port 4173
    xvfb-run -a python3 scripts/verify-github-app.py
"""
import importlib.util
import os
import re

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4173/'
OUT = '/workspace/ghx/docs/screenshots'
REPO_URL = 'https://github.com/zjkl0330/ghx'

_here = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('va', os.path.join(_here, 'verify-apkstore.py'))
va = importlib.util.module_from_spec(spec)
spec.loader.exec_module(va)

FAIL = []


def check(label, cond, info=''):
    if cond:
        print(f'  ✓ {label}')
    else:
        print(f'  ✗ {label}  → {info}')
        FAIL.append(label)


def boot(b, desktop=False):
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
    if desktop:
        # 桌面壳的 preload 只暴露这一个对象；这里照它的形状打桩
        ctx.add_init_script(
            "window.ghxDesktop={desktop:true,platform:'win32',electron:'33.0.0',chrome:'130.0.0.0'}"
        )
    # 弹出的是真 github.com（沙箱里出不去），接住它，只核对地址
    ctx.route(
        re.compile(r'^https://github\.com/zjkl0330/ghx$'),
        lambda r: r.fulfill(status=200, content_type='text/html', body='<h1>github</h1>'),
    )
    pg = ctx.new_page()
    errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    pg.route('**/api.github.com/**', va.handle)
    va.feed_routes(pg, ok=True)
    pg.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())
    pg.goto(BASE)
    pg.wait_for_timeout(600)
    va.login(pg)
    return pg, errors


def open_detail(pg):
    pg.click('.tabbar button:has-text("仓库")')
    pg.wait_for_selector('.rows .row', timeout=15000)
    pg.wait_for_timeout(400)
    pg.locator('.rows .row').first.click()
    pg.wait_for_selector('.sheet .acts', timeout=10000)
    pg.wait_for_timeout(400)


def row(pg):
    return pg.locator('.acts .actrow', has_text='在 GitHub App 中打开')


def tap(pg):
    """点那一行，返回弹出来的新标签（没有就返回 None）"""
    with pg.context.expect_page(timeout=8000) as info:
        row(pg).click()
    pop = info.value
    try:
        pop.wait_for_load_state('domcontentloaded', timeout=8000)
    except Exception:
        pass
    return pop


def toast(pg):
    pg.wait_for_selector('.toast', timeout=4000)
    return pg.inner_text('.toast')


def main():
    os.makedirs(OUT, exist_ok=True)
    with sync_playwright() as p:
        b = p.chromium.launch(
            headless=False, args=['--no-sandbox', '--hide-scrollbars', '--force-color-profile=srgb']
        )

        # ── 手机 / 网页端 ──
        pg, errors = boot(b)
        open_detail(pg)
        labels = [t.strip() for t in pg.locator('.acts .actrow .act-txt b').all_inner_texts()]
        check('详情里有「在 GitHub App 中打开」', '在 GitHub App 中打开' in labels, labels)
        # 只要求「在复制仓库地址之后」：v1.9.4 把「复制克隆地址」插进了两者中间，
        # 再钉「紧邻」就是在断言一个已经不存在的排布。
        check(
            '排在「复制仓库地址」之后',
            labels.index('在 GitHub App 中打开') > labels.index('复制仓库地址'),
            labels,
        )
        hint = row(pg).inner_text()
        check('副标题说清没装 App 时的去向', '没装 GitHub App 就交给浏览器' in hint, hint)

        pop = tap(pg)
        check('新标签地址是仓库网页', pop.url == REPO_URL, pop.url)
        check('App 自己没有被导航走', pg.url.startswith(BASE), pg.url)
        t = toast(pg)
        check('回执不写死结果，只说已交给系统', '已交给系统' in t, t)
        pg.screenshot(path=f'{OUT}/detail-github-app.png')

        # ── 桌面壳 ──
        dpg, derrors = boot(b, desktop=True)
        open_detail(dpg)
        dhint = row(dpg).inner_text()
        check('桌面版如实说没有 GitHub App', '桌面版没有 GitHub App' in dhint, dhint)
        dpop = tap(dpg)
        check('桌面版仍然打开同一个地址', dpop.url == REPO_URL, dpop.url)
        dt = toast(dpg)
        check('桌面版回执是「已用浏览器打开」', '已用浏览器打开' in dt, dt)

        # 打开详情时后台会拉自述原文，mock 环境里被 CORS 挡是环境噪声
        noise = ('CORS', 'ERR_FAILED', 'README', 'codeload', 'ERR_ABORTED')
        for who, errs in (('网页端', errors), ('桌面端', derrors)):
            real = [e for e in errs if not any(k in e for k in noise)]
            check(f'{who}无脚本异常', not real, real[:3])

    if FAIL:
        print(f'\n{len(FAIL)} 条未通过：' + '、'.join(FAIL))
        raise SystemExit(1)
    print('\n全部通过')


if __name__ == '__main__':
    main()

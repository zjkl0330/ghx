#!/usr/bin/env python3
"""
手表布局（Wear OS / 安卓 11）在三种视口下的验收：

1. 227×227 —— 454px 圆表 @2.0 的 CSS 尺寸，验证圆屏内缩与底栏不被表盘弧线切掉
2. 320×320 —— 方表的典型尺寸，验证方屏不放多余内边距
3. 390×844 —— 手机对照，必须仍然是手机布局，不能被误判成手表

圆/方屏的精确形状由原生 WatchBridge 注入，浏览器里没有 Configuration，所以脚本
在登录完成后手动写 data-form —— 布局完全由这个属性驱动，写进去就等于原生推到了。
自动识别（index.html 内联脚本 + main.tsx）单独断言，不依赖注入。
"""
import json
import re
import sys
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4173/'
OUT = 'docs/screenshots'
OWNER, REPO = 'me', 'ghx'
RESULTS = []


def check(name, cond, detail=''):
    ok = bool(cond)
    RESULTS.append(ok)
    print(('  ✓ ' if ok else '  ✗ ') + name + ('' if ok else f'  → {detail}'))


USER = {
    'login': 'me', 'id': 1, 'name': '我', 'type': 'User', 'avatar_url': '',
    'html_url': 'https://github.com/me', 'public_repos': 2, 'followers': 1,
    'following': 0, 'created_at': '2020-01-01T00:00:00Z',
}


def repo_obj(i, name, lang='TypeScript', private=False):
    return {
        'id': i, 'name': name, 'full_name': f'{OWNER}/{name}',
        'owner': {'login': OWNER, 'avatar_url': ''}, 'private': private,
        'visibility': 'private' if private else 'public', 'archived': False,
        'disabled': False, 'description': f'{name} 的简介，用来验证手表上描述会不会挤爆一行',
        'language': lang, 'stargazers_count': i * 3, 'forks_count': i,
        'pushed_at': '2026-11-28T10:00:00Z', 'created_at': '2024-03-09T08:00:00Z',
        'updated_at': '2026-11-28T10:00:00Z', 'default_branch': 'main',
        'topics': [], 'license': None, 'homepage': '', 'subscribers_count': 1,
        'permissions': {'admin': True, 'push': True, 'pull': True},
    }


REPOS = [
    repo_obj(1, 'ghx'),
    repo_obj(2, 'clist-cf', 'Python'),
    repo_obj(3, 'rin', 'JavaScript', private=True),
]


def handle(route):
    url = route.request.url
    path = re.sub(r'^https://api\.github\.com', '', urlparse(url).path)

    def ok(body, status=200):
        route.fulfill(
            status=status, content_type='application/json',
            headers={
                'access-control-allow-origin': '*',
                'access-control-expose-headers': 'x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, x-oauth-scopes, link',
                'x-ratelimit-limit': '5000', 'x-ratelimit-remaining': '4900',
                'x-ratelimit-reset': '1793800000', 'x-oauth-scopes': 'repo',
            },
            body=json.dumps(body),
        )

    if path == '/user':
        return ok(USER)
    if path == '/user/repos':
        return ok(REPOS)
    if path == '/user/starred':
        return ok(REPOS[:2])
    if path == '/notifications':
        return ok([])
    if path == '/rate_limit':
        return ok({'resources': {'core': {'limit': 5000, 'remaining': 4900, 'reset': 1793800000}}})
    # 仓库详情必须给真实对象：返回 {} 时弹层能打开但全是空值，断言会假通过
    m = re.match(rf'^/repos/{OWNER}/([^/]+)$', path)
    if m:
        for r in REPOS:
            if r['name'] == m.group(1):
                return ok(r)
        return ok(REPOS[0])
    if path.startswith(f'/repos/{OWNER}/'):
        return ok({})
    if path.startswith('/users/'):
        return ok({**USER, 'login': path.split('/')[2]})
    return ok({})


def add_account(pg):
    pg.goto(BASE)
    pg.wait_for_timeout(700)
    pg.click('.who-btn')
    pg.wait_for_timeout(350)
    pg.click('text=添加账号')
    pg.wait_for_timeout(450)
    pg.fill('input[placeholder="例如 主力令牌"]', '主力令牌')
    pg.fill('input[placeholder="ghp_… 或 github_pat_…"]', 'ghp_' + 'x' * 36)
    pg.click('text=加密保存')
    pg.wait_for_selector('text=/已添加|令牌已加密保存/', timeout=20000)
    # 等「令牌已加密保存」的 toast 自己消失，否则截图中间总挂着一块黑条
    pg.wait_for_timeout(2600)


def metrics(pg):
    return pg.evaluate("""() => {
      const de = document.documentElement
      const bar = document.querySelector('.tabbar')
      const row = document.querySelector('.rows .row')
      const name = document.querySelector('.row-name')
      const desc = document.querySelector('.row-desc')
      const top = document.querySelector('.topbar')
      const page = document.querySelector('.page')
      const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect();
        return { top: b.top, bottom: b.bottom, left: b.left, right: b.right, w: b.width, h: b.height } }
      const bs = bar ? getComputedStyle(bar) : null
      const bg = bs ? bs.backgroundColor : ''
      const alpha = bg.startsWith('rgba(') ? parseFloat(bg.slice(5).split(',')[3]) : 1
      return {
        form: de.dataset.form,
        vw: de.clientWidth, vh: de.clientHeight,
        scrollW: de.scrollWidth,
        bar: r(bar), row: r(row), top: r(top), page: r(page),
        rowFont: name ? parseFloat(getComputedStyle(name).fontSize) : 0,
        rowPadLeft: row ? parseFloat(getComputedStyle(row).paddingLeft) : 0,
        descShown: desc ? getComputedStyle(desc).display !== 'none' : false,
        barHeightVar: getComputedStyle(de).getPropertyValue('--tabbar-h').trim(),
        sideVar: getComputedStyle(de).getPropertyValue('--watch-side').trim(),
        barAlpha: alpha,
        barFilter: bs ? (bs.backdropFilter || 'none') : 'none',
      }
    }""")


def run_round(pw, browser):
    print('— 227×227 圆屏 —')
    ctx = browser.new_context(viewport={'width': 227, 'height': 227}, device_scale_factor=2,
                              color_scheme='dark')
    pg = ctx.new_page()
    errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.route('**/api.github.com/**', handle)
    pg.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())

    add_account(pg)
    # 自动识别：视口像手表时必须自己切过来，不能等原生
    auto = pg.evaluate("() => document.documentElement.dataset.form")
    check('小屏自动切到手表布局', auto in ('watch', 'watch-square'), auto)

    # 原生注入精确形状
    pg.evaluate("() => { document.documentElement.dataset.form = 'watch-round' }")
    pg.wait_for_timeout(300)

    m = metrics(pg)
    check('形态标记是 watch-round', m['form'] == 'watch-round', m['form'])
    check('无横向溢出', m['scrollW'] - m['vw'] <= 0, f"{m['scrollW']} > {m['vw']}")
    check('底栏完整落在视口内', m['bar'] and m['bar']['top'] >= 0 and m['bar']['bottom'] <= m['vh'],
          m['bar'])
    check('底栏被抬离表盘下缘（bottom ≥ 18px）', m['bar'] and m['vh'] - m['bar']['bottom'] >= 18,
          m['bar'] and m['vh'] - m['bar']['bottom'])
    check('底栏左右让开圆弧（left ≥ 20px）', m['bar'] and m['bar']['left'] >= 20, m['bar'])
    check('列表行高度 ≥ 34px（手指能点）', m['row'] and m['row']['h'] >= 34, m['row'])
    check('列表行高度 ≤ 62px（一屏至少两条）', m['row'] and m['row']['h'] <= 62, m['row'])
    check('描述在手表上不占行高', m['descShown'] is False, m['descShown'])
    check('仓库名字号 ≥ 11.5px', m['rowFont'] >= 11.5, m['rowFont'])
    check('顶栏压缩到 42px 以内（227 屏一屏多放内容）', m['top'] and m['top']['h'] <= 42, m['top'])
    # 底栏是悬在列表上方的：实色等于把后面那半行字硬切一刀，看着像渲染坏了。
    # 半透明 + 模糊必须同时成立 —— 只半透明不模糊时正文笔画会和图标糊在一起。
    check('底栏半透明（背景 alpha ≤ 0.85）', m['barAlpha'] <= 0.85, m['barAlpha'])
    check('底栏有背景模糊（backdrop-filter 含 blur）', 'blur' in m['barFilter'], m['barFilter'])
    # 13vw 换算成像素后才能比，直接读 row 的实际左内边距最准
    check('圆屏内缩已生效（行左内边距 ≥ 24px）', m['rowPadLeft'] >= 24, m['rowPadLeft'])

    # 筛选三档：`.seg button` 是 flex:1，227px 下会被压到 28px，
    # 而「全部 3」要 44px —— 文字溢出按钮，压到隔壁那一档上。
    # 判据不能用 scrollWidth：button 的 overflow 是 visible，Chrome 里
    # scrollWidth 恒等于 clientWidth，量不出来。改成拿 Range 量文字墨迹，
    # 跟按钮盒子比，超出边框就算溢出。
    seg = pg.evaluate("""() => {
      const out = []
      for (const b of document.querySelectorAll('.segrow .seg button')) {
        const br = b.getBoundingClientRect()
        const range = document.createRange()
        range.selectNodeContents(b)
        const rs = [...range.getClientRects()].filter((r) => r.width > 0)
        if (!rs.length) continue
        const left = Math.min(...rs.map((r) => r.left))
        const right = Math.max(...rs.map((r) => r.right))
        out.push({
          t: (b.textContent || '').trim(),
          bw: Math.round(br.width),
          tw: Math.round(right - left),
          over: Math.round(Math.max(0, br.left - left, right - br.right)),
        })
      }
      return out
    }""")
    check('筛选行有三档以上', len(seg) >= 3, seg)
    overflow = [s for s in seg if s['over'] > 1]
    check('筛选按钮文字不溢出（不压到隔壁档）', not overflow, overflow)
    check('筛选按钮宽度够放两个字（≥ 36px）', all(s['bw'] >= 36 for s in seg), seg)

    pg.screenshot(path=f'{OUT}/watch-round-list.png')

    # 进详情：sheet 必须全屏，否则 227px 里只剩一条缝
    # 点名字而不是行的几何中心：行可能比可视区高，中心点会落在底栏上
    pg.click('.rows .row .row-name')
    pg.wait_for_timeout(1200)
    sheet = pg.evaluate("""() => {
      const s = document.querySelector('.sheet')
      if (!s) return null
      const b = s.getBoundingClientRect()
      return { top: b.top, height: b.height, w: b.width, radius: getComputedStyle(s).borderTopLeftRadius }
    }""")
    check('详情弹层全屏（顶部 ≤ 4px、高度 ≥ 视口 95%）',
          sheet and sheet['top'] <= 4 and sheet['height'] >= m['vh'] * 0.95, sheet)
    check('全屏弹层无圆角', sheet and sheet['radius'] in ('0px', '0'), sheet)
    pg.screenshot(path=f'{OUT}/watch-round-detail.png')
    check('圆屏下无未捕获异常', not errors, errors[:2])

    # ---- 系统字体放大到 2 倍 ----
    # 圆屏可用宽度 124px，装上「名字 + Public + APK」三样：
    # 修之前 1.8 倍要 132px、2 倍要 143px，超出部分被 overflow:hidden 切掉半个字。
    # 修法是徽章收一档字号（10.5→8.5）让 1 倍一行放得下，再允许 .row-l1 换行兜住大字。
    # 用改 computed font-size 模拟 Android WebView 的 textZoom：容器不变、字变大。
    pg.goto(BASE)
    pg.wait_for_timeout(2200)
    pg.wait_for_selector('.rows .row', timeout=20000)
    pg.evaluate("() => { document.documentElement.dataset.form = 'watch-round' }")
    pg.evaluate(
        """(k) => {
          for (const el of document.querySelectorAll('body *')) {
            const fs = parseFloat(getComputedStyle(el).fontSize)
            if (!fs || fs < 6) continue
            el.style.fontSize = (fs * k).toFixed(2) + 'px'
            el.style.lineHeight = 'normal'
          }
        }""",
        2.0,
    )
    pg.wait_for_timeout(500)
    # mock 数据未必带 APK 标，样本不足就测不出裁切 —— 补两个徽章凑成真实的三件套
    pg.evaluate(
        """() => {
          const l1 = document.querySelector('.row-l1')
          if (!l1) return
          // 最满的一行：私有 + 带安装包 + 已归档，三个标同时出现
          for (const t of ['Private', 'APK', 'Archived']) {
            if ([...l1.querySelectorAll('.badge')].some((b) => b.textContent.trim() === t)) continue
            const s = document.createElement('span')
            s.className = 'badge'
            s.textContent = t
            l1.appendChild(s)
          }
        }"""
    )
    pg.wait_for_timeout(200)
    l1 = pg.evaluate(
        """() => [...document.querySelectorAll('.row-l1')].map((el) => ({
          t: (el.textContent || '').trim().slice(0, 18),
          need: el.scrollWidth,
          has: el.clientWidth,
        }))"""
    )
    cut = [x for x in l1 if x['need'] > x['has'] + 2]
    check('2 倍字号下标题行不裁切（徽章完整）', bool(l1) and not cut, cut)
    pg.screenshot(path=f'{OUT}/watch-round-zoom2x.png')
    ctx.close()


def run_square(pw, browser):
    print('— 320×320 方屏 —')
    ctx = browser.new_context(viewport={'width': 320, 'height': 320}, device_scale_factor=2,
                              color_scheme='dark')
    pg = ctx.new_page()
    errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.route('**/api.github.com/**', handle)
    pg.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())

    add_account(pg)
    pg.evaluate("() => { document.documentElement.dataset.form = 'watch-square' }")
    pg.wait_for_timeout(300)

    m = metrics(pg)
    check('形态标记是 watch-square', m['form'] == 'watch-square', m['form'])
    check('方屏无横向溢出', m['scrollW'] - m['vw'] <= 0, f"{m['scrollW']} > {m['vw']}")
    check('方屏左右只留 10px', m['sideVar'] == '10px', m['sideVar'])
    check('方屏底栏仍在视口内', m['bar'] and m['bar']['bottom'] <= m['vh'], m['bar'])
    check('方屏列表行高度 ≥ 34px', m['row'] and m['row']['h'] >= 34, m['row'])
    check('方屏无未捕获异常', not errors, errors[:2])
    pg.screenshot(path=f'{OUT}/watch-square-list.png')
    ctx.close()


def run_phone(pw, browser):
    print('— 390×844 手机对照 —')
    ctx = browser.new_context(
        viewport={'width': 390, 'height': 844}, device_scale_factor=2,
        is_mobile=True, has_touch=True, color_scheme='dark',
    )
    pg = ctx.new_page()
    errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.route('**/api.github.com/**', handle)
    pg.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())

    add_account(pg)
    m = metrics(pg)
    check('手机不被误判成手表', m['form'] == 'phone', m['form'])
    # 断的是「手机没被当成手表收窄」，不是某个具体像素：手表那档是 46px，
    # 手机正常档只要明显高于它就算过（底栏高度会随设计调整，见 theme.css 的 --tabbar-h）
    check('手机底栏保持正常高度（≥56px，没被手表规则收窄）',
          float(m['barHeightVar'].replace('px', '')) >= 56, m['barHeightVar'])
    check('手机列表行高度 ≥ 50px', m['row'] and m['row']['h'] >= 50, m['row'])
    check('手机无未捕获异常', not errors, errors[:2])
    pg.screenshot(path=f'{OUT}/watch-phone-control.png')
    ctx.close()


def main():
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=False, args=['--no-sandbox'])
        run_round(pw, browser)
        run_square(pw, browser)
        run_phone(pw, browser)
        browser.close()

    total, passed = len(RESULTS), sum(RESULTS)
    print(f'\n{passed}/{total} 通过')
    sys.exit(0 if passed == total else 1)


if __name__ == '__main__':
    main()

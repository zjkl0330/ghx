#!/usr/bin/env python3
"""
手表头部验收：搜索折叠 + 切页滑动动效。

两件事都要能反证：
1. 折叠后的首屏只留顶栏 + 一行筛选（搜索由顶栏放大镜唤出，展开时顶掉筛选行）；
   三档筛选必须都在视口内 —— 曾经因为一条 `!important` 的 margin 规则，
   「公开 / 私有」被裁得一个都看不见。
2. 切页签要有横向入场动画，方向跟操作一致；calm 模式与手机不能播。
"""
import importlib.util
import re

from playwright.sync_api import sync_playwright

spec = importlib.util.spec_from_file_location('vs', 'scripts/verify-swipe.py')
vs = importlib.util.module_from_spec(spec)
spec.loader.exec_module(vs)

RESULTS = []


def check(name, cond, detail=''):
    ok = bool(cond)
    RESULTS.append(ok)
    print(('  ✓ ' if ok else '  ✗ ') + name + ('' if ok else f'  → {detail}'))


def head_state(pg):
    return pg.evaluate("""() => {
      const q = (s) => document.querySelector(s)
      const box = (el) => {
        if (!el) return null
        const r = el.getBoundingClientRect()
        return { top: +r.top.toFixed(1), bottom: +r.bottom.toFixed(1), w: +r.width.toFixed(0), right: +r.right.toFixed(0) }
      }
      const segs = [...document.querySelectorAll('.segrow .seg button')].map((b) => ({
        text: (b.textContent || '').trim(), ...box(b),
      }))
      return {
        head: box(q('.listhead')),
        search: q('.listhead .search') ? getComputedStyle(q('.listhead .search')).display : 'none',
        segrow: q('.segrow') ? getComputedStyle(q('.segrow')).display : 'none',
        seg: box(q('.segrow .seg')),
        segs,
        firstRow: box(q('.rows .row')),
        focused: document.activeElement === q('.search input'),
        slide: q('.topbar .searchbtn') ? getComputedStyle(q('.topbar .searchbtn')).display : 'none',
        vw: document.documentElement.clientWidth,
      }
    }""")


def page_anim(pg):
    """只挑横向动画：应用原本就有一条 translateY 的页面入场，别把它算进来"""
    return pg.evaluate("""() => {
      const p = document.querySelector('.app > .page')
      const as = p ? p.getAnimations() : []
      const xs = as.filter((a) => {
        const kf = a.effect.getKeyframes()
        return kf[0] && String(kf[0].transform || '').includes('translateX')
      })
      const first = xs[0]
      const kf = first ? first.effect.getKeyframes() : []
      return {
        n: xs.length,
        all: as.length,
        from: kf[0] ? kf[0].transform : '',
        duration: first ? first.effect.getTiming().duration : 0,
      }
    }""")


def tap_tab(pg, idx):
    pg.evaluate(f"""() => {{
      const b = document.querySelectorAll('.tabbar button')[{idx}]
      if (b) b.click()
    }}""")


def run_watch(pw, browser):
    print('— 227×227 圆屏 —')
    ctx = browser.new_context(viewport={'width': 227, 'height': 227}, device_scale_factor=2,
                              has_touch=True, is_mobile=True, color_scheme='dark')
    pg = ctx.new_page()
    errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.route('**/api.github.com/**', vs.handle)
    pg.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())
    vs.add_account(pg)
    pg.evaluate("() => { document.documentElement.dataset.form = 'watch-round' }")
    pg.wait_for_selector('.rows .row')
    pg.wait_for_timeout(500)

    a = head_state(pg)
    check('搜索默认折叠', a['search'] == 'none', a['search'])
    check('筛选行在', a['segrow'] != 'none', a['segrow'])
    check('头部只占一行（≤30px）', a['head']['bottom'] - a['head']['top'] <= 30, a['head'])
    check('首行紧接头部（<80px）', a['firstRow']['top'] < 80, a['firstRow']['top'])
    # 只判 right 不够：段被压窄时按钮会溢出段外，仍落在视口内，只是压住排序按钮
    check('三档筛选都完整落在段内',
          len(a['segs']) == 3
          and all(s['right'] <= a['seg']['right'] + 0.5 and s['w'] >= 36 for s in a['segs']),
          {'seg': a['seg'], 'segs': a['segs']})
    check('顶栏有搜索入口', a['slide'] != 'none', a['slide'])
    pg.screenshot(path='docs/screenshots/watch-head-folded.png')

    # —— 展开搜索 ——
    pg.click('.topbar .searchbtn')
    pg.wait_for_timeout(300)
    b = head_state(pg)
    check('点放大镜展开搜索', b['search'] != 'none', b['search'])
    check('展开时让位给搜索（筛选行隐藏）', b['segrow'] == 'none', b['segrow'])
    check('输入框自动聚焦', b['focused'], b['focused'])
    pg.screenshot(path='docs/screenshots/watch-head-search.png')

    # —— 有内容不收起，空着失焦才收 ——
    pg.fill('.search input', 'rin')
    pg.wait_for_timeout(250)
    pg.evaluate("() => document.querySelector('.search input').blur()")
    pg.wait_for_timeout(250)
    check('有搜索词时失焦不收起', head_state(pg)['search'] != 'none', head_state(pg)['search'])

    pg.fill('.search input', '')
    pg.wait_for_timeout(200)
    pg.evaluate("() => document.querySelector('.search input').blur()")
    pg.wait_for_timeout(300)
    c = head_state(pg)
    check('清空后失焦自动收起', c['search'] == 'none' and c['segrow'] != 'none', c)

    # —— 切页滑动动效 ——
    tap_tab(pg, 1)
    pg.wait_for_timeout(60)
    n1 = page_anim(pg)
    check('切到下一页有入场动画', n1['n'] > 0, n1)
    '''
    幅度与时长都跟动效档走，不能写死 38px / 200ms。

    `slidePage.ts` 里：跟手档 130ms 配 30px（同样的距离在更短时间里会像「甩」），
    标准档 200ms 配 38px。默认档是 snappy，于是实测是 30px + 130ms —— 这不是退化，
    是设计。判据改成「方向对 + 幅度/时长是这两档之一」，既能抓住方向反了、
    也能抓住时长跑飞，又不会因为改了默认档就假红。
    '''
    sign = 1 if (n1['from'] or '').startswith('translateX(') and 'translateX(-' not in n1['from'] else -1
    check('方向正确：从右侧进入', sign == 1, n1['from'])
    check('幅度是设计的两档之一（30 / 38）',
          n1['from'] in ('translateX(30px)', 'translateX(38px)'), n1['from'])
    check('时长与档位表一致（跟手 130 / 标准 200）',
          n1['duration'] in (130, 200), n1['duration'])
    pg.wait_for_timeout(400)

    tap_tab(pg, 0)
    pg.wait_for_timeout(60)
    n2 = page_anim(pg)
    check('切回上一页方向相反', (n2['from'] or '').startswith('translateX(-'), n2['from'])
    pg.wait_for_timeout(400)

    # —— calm 模式不播 ——
    pg.evaluate("() => { document.documentElement.dataset.motion = 'calm' }")
    tap_tab(pg, 1)
    pg.wait_for_timeout(60)
    n3 = page_anim(pg)
    check('calm 模式下不播动画', n3['n'] == 0, n3)
    pg.evaluate("() => { delete document.documentElement.dataset.motion }")

    check('无未捕获异常', not errors, errors[:2])
    ctx.close()


def run_phone(pw, browser):
    print('— 390×844 手机对照 —')
    ctx = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                              has_touch=True, is_mobile=True, color_scheme='dark')
    pg = ctx.new_page()
    pg.route('**/api.github.com/**', vs.handle)
    pg.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())
    vs.add_account(pg)
    pg.wait_for_selector('.rows .row')
    pg.wait_for_timeout(400)
    a = head_state(pg)
    check('手机搜索常显', a['search'] != 'none', a['search'])
    check('手机不显示折叠入口', a['slide'] == 'none', a['slide'])
    tap_tab(pg, 1)
    pg.wait_for_timeout(60)
    n = page_anim(pg)
    check('手机切页不播滑动动画', n['n'] == 0, n)
    ctx.close()


def main():
    vs.REPOS[:] = [vs.repo_obj(i, f'repo{i}') for i in range(1, 13)]
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        try:
            run_watch(pw, browser)
            run_phone(pw, browser)
        finally:
            browser.close()
    passed = sum(1 for r in RESULTS if r)
    print(f'\n{passed}/{len(RESULTS)} 通过')
    return 0 if passed == len(RESULTS) else 1


if __name__ == '__main__':
    raise SystemExit(main())

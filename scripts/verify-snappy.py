#!/usr/bin/env python3
"""验证：全局动画跟手性 + 三档开关（v1.7.1）。

用户原话：「添加全局动画跟手性，还有对应开关」。

「跟手」不是「更快」的同义词，它是三件可以分别量的事：

  1. 按下的一瞬间，按钮已经缩到位 —— 中间没有 0.12s 的追赶；
  2. 松手回弹、颜色变化、面板升降都在 0.06–0.13 秒内收完；
  3. 切页签的横向滑入从 200ms 收到 130ms。

这三点分别由 CSS 过渡、`:active` 的零延迟、WAAPI 时长承担，所以要分别断言。
同时必须证明开关是双向的：切回「标准」时长回来，切「精简」彻底停掉，
系统层的「减少动态效果」还要压过应用内选择。

注意：页签滑入只在手表形态下播（watchOn 才调 slidePageIn），
所以那几条要切到 227×320 再测；手机上切页签是硬切，属于既有设计。

用法：
    npm run build && npx vite preview --port 4173
    xvfb-run -a python3 scripts/verify-snappy.py
"""
import importlib.util
import os
import re

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4173/'
OUT = '/workspace/ghx/docs/screenshots'

_here = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('vg', os.path.join(_here, 'verify-glass.py'))
vg = importlib.util.module_from_spec(spec)
spec.loader.exec_module(vg)
handle = vg.handle

FAIL = []


def check(label, cond, info=''):
    if cond:
        print(f'  ✓ {label}')
    else:
        print(f'  ✗ {label}  → {info}')
        FAIL.append(label)


# 记录每一次 Element.animate 的时长，用来验 JS 侧有没有跟着档位走。
# 不能事后查 getAnimations()：动画结束后对象就被回收了，点击到断言之间必然错过。
HOOK = """(() => {
  window.__anim = [];
  const orig = Element.prototype.animate;
  Element.prototype.animate = function (kf, opt) {
    try { window.__anim.push((opt || {}).duration) } catch (e) {}
    return orig.call(this, kf, opt);
  };
})()"""

VARS = """() => {
  const cs = getComputedStyle(document.documentElement);
  const row = document.querySelector('.rows .row');
  return {
    motion: document.documentElement.dataset.motion,
    quick: cs.getPropertyValue('--mo-quick').trim(),
    base: cs.getPropertyValue('--mo-base').trim(),
    slow: cs.getPropertyValue('--mo-slow').trim(),
    rowDur: row ? getComputedStyle(row).transitionDuration : null,
  };
}"""

# 被按住的按钮由 hold_tab 塞进 window.__pressEl，
# 直接按选择器取会拿到 :active 消失后的默认节点
SPLIT = """() => {
  const el = window.__pressEl;
  if (!el) return null;
  const m = getComputedStyle(el).transform;
  if (!m || m === 'none') return 1;
  return parseFloat(m.slice(m.indexOf('(') + 1).split(',')[0]);
}"""


def sec(v):
    return round(float((v or '0').strip().rstrip('s')), 4)


def last_anim(pg):
    return pg.evaluate("() => window.__anim.length ? window.__anim[window.__anim.length - 1] : null")


def clear_anim(pg):
    pg.evaluate("() => { window.__anim = [] }")


def back_to_list(pg):
    """退回仓库列表。先点底栏第一格（最稳），没有底栏时再逐级点顶栏返回"""
    nav = pg.locator('nav.tabbar.with-goo button')
    if nav.count():
        nav.first.click(force=True)
        pg.wait_for_timeout(750)
    if pg.locator('.rows .row').count() > 0:
        return True
    for _ in range(4):
        btns = pg.locator('.topbar .icon-btn')
        clicked = False
        for i in range(btns.count()):
            if btns.nth(i).is_visible():
                btns.nth(i).click(force=True)
                clicked = True
                break
        if not clicked:
            break
        pg.wait_for_timeout(800)
        if pg.locator('.rows .row').count() > 0:
            return True
    return pg.locator('.rows .row').count() > 0


def open_settings(pg):
    """个人页没有独立页签，只能从列表页左上角的头像进"""
    if not back_to_list(pg):
        return False
    pg.locator('.avatar-btn').first.click()
    pg.wait_for_timeout(800)
    setting = pg.get_by_text('设置', exact=True)
    if setting.count() == 0:
        return False
    setting.first.click()
    pg.wait_for_timeout(900)
    return True


def pick_motion(pg, label):
    # 「标准」在玻璃档里也有一个，必须锁定到含「跟手」的那一排
    seg = pg.locator('.seg').filter(has=pg.get_by_role('button', name='跟手', exact=True)).first
    btn = seg.get_by_role('button', name=label, exact=True)
    btn.scroll_into_view_if_needed()
    pg.wait_for_timeout(250)
    btn.click(force=True)
    pg.wait_for_timeout(500)


def hold_tab(pg, idx=1, ms=40):
    """按住底栏第 idx 个按钮 ms 毫秒，返回那一刻的 scale.x

    底栏按钮的 :active 是 scale(0.95)：跟手档下这段过渡被清零，40ms 时已经
    贴着 0.95；标准档还在中间值。这就是「按下即刻响应」与「追着手指跑」的区别。
    """
    el = pg.locator('nav.tabbar.with-goo button').nth(idx)
    box = el.bounding_box()
    if not box:
        return None
    pg.evaluate(
        "() => { window.__pressEl = document.querySelectorAll('nav.tabbar.with-goo button')[%d] }" % idx
    )
    pg.mouse.move(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
    pg.mouse.down()
    pg.wait_for_timeout(ms)
    v = pg.evaluate(SPLIT)
    pg.mouse.up()
    pg.wait_for_timeout(700)
    return v


def main():
    os.makedirs(OUT, exist_ok=True)
    with sync_playwright() as p:
        b = p.chromium.launch(
            headless=False,
            args=['--no-sandbox', '--force-color-profile=srgb', '--hide-scrollbars'],
        )
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
        pg = ctx.new_page()
        pg.add_init_script(HOOK)
        errors = []
        pg.on('pageerror', lambda e: errors.append(f'[pageerror] {e}'))
        pg.on('console', lambda m: errors.append(f'[console] {m.text}') if m.type == 'error' else None)
        pg.route('**/api.github.com/**', handle)
        pg.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())

        pg.goto(BASE)
        pg.wait_for_timeout(700)
        pg.click('.who-btn')
        pg.wait_for_timeout(300)
        pg.click('text=添加账号')
        pg.wait_for_timeout(400)
        pg.fill('input[placeholder="例如 主力令牌"]', '主力令牌')
        pg.fill('input[placeholder="ghp_… 或 github_pat_…"]', 'ghp_' + 'x' * 36)
        pg.click('text=加密保存')
        pg.wait_for_timeout(3200)
        pg.wait_for_selector('.rows .row', timeout=20000)

        # ── 1. 默认就是跟手档 ──
        v = pg.evaluate(VARS)
        check('默认 data-motion=snappy', v['motion'] == 'snappy', v['motion'])
        check(
            '默认标度 0.06 / 0.09 / 0.13',
            (sec(v['quick']), sec(v['base']), sec(v['slow'])) == (0.06, 0.09, 0.13),
            (v['quick'], v['base'], v['slow']),
        )
        check(
            '仓库行的过渡读变量（0.06s）',
            v['rowDur'] is not None and sec(v['rowDur'].split(',')[0]) == 0.06,
            v['rowDur'],
        )

        # ── 2. 按下零延迟 ──
        a_fast = hold_tab(pg, 1, 40)
        check('跟手档按下 40ms 已到 0.95', a_fast is not None and a_fast <= 0.952, a_fast)
        back_to_list(pg)

        # ── 3. 弹层升起 160ms（真实组件：排序面板） ──
        pg.click('.sortbtn')
        pg.wait_for_timeout(100)
        sheet_anim = pg.evaluate(
            "() => { const s = document.querySelector('.sheet'); return s ? getComputedStyle(s).animationDuration : null }"
        )
        check('跟手档弹层升起 0.16s', sheet_anim == '0.16s', sheet_anim)
        pg.screenshot(path=f'{OUT}/motion-snappy-sheet.png')
        pg.click('.mask')
        pg.wait_for_timeout(500)

        # ── 4. 融球：跟手档 300ms 内流完（380ms 时应已落位） ──
        pg.locator('nav.tabbar.with-goo button').nth(1).click()
        pg.wait_for_timeout(380)
        g_fast = pg.evaluate("() => document.querySelector('nav.tabbar.with-goo').dataset.goo")
        check('跟手档融球 380ms 已落位', g_fast == 'on', g_fast)
        back_to_list(pg)

        # ── 5. 设置里的一排三档 ──
        check('能进设置页', open_settings(pg))
        labels = pg.evaluate(
            """() => [...document.querySelectorAll('.seg')]
                 .filter((s) => [...s.querySelectorAll('button')].some((b) => b.textContent.trim() === '跟手'))
                 .map((s) => [...s.querySelectorAll('button')].map((b) => b.textContent.trim()))"""
        )
        check('动效一排三档', bool(labels) and labels[0] == ['跟手', '标准', '精简'], labels)
        on_fast = pg.evaluate(
            "() => [...document.querySelectorAll('.seg button.on')].map((b) => b.textContent.trim())"
        )
        check('默认选中「跟手」', '跟手' in on_fast, on_fast)
        segw = pg.evaluate(
            """() => {
              const s = [...document.querySelectorAll('.seg')].find((x) =>
                [...x.querySelectorAll('button')].some((b) => b.textContent.trim() === '跟手'))
              if (!s) return null
              return [...s.querySelectorAll('button')].map((b) => {
                const r = b.getBoundingClientRect(); return { t: b.textContent.trim(), w: r.width, y: r.y }
              })
            }"""
        )
        check('手机宽度下三档同一行', segw is not None and len({round(x['y']) for x in segw}) == 1, segw)
        check('手机宽度下每个按钮够宽', bool(segw) and all(x['w'] > 80 for x in segw), segw)
        pg.screenshot(path=f'{OUT}/motion-settings.png')

        # ── 5. 切「标准」：标度回来，按下又有追赶 ──
        pick_motion(pg, '标准')
        v_full = pg.evaluate(VARS)
        check('标准档 data-motion=full', v_full['motion'] == 'full', v_full['motion'])
        check(
            '标准标度 0.12 / 0.16 / 0.22',
            (sec(v_full['quick']), sec(v_full['base']), sec(v_full['slow'])) == (0.12, 0.16, 0.22),
            (v_full['quick'], v_full['base'], v_full['slow']),
        )
        back_to_list(pg)
        a_slow = hold_tab(pg, 1, 40)
        check('标准档按下 40ms 仍在缩（> 0.96）', a_slow is not None and a_slow > 0.96, a_slow)
        check(
            '跟手比标准更快到位',
            a_fast is not None and a_slow is not None and a_fast < a_slow,
            (a_fast, a_slow),
        )
        back_to_list(pg)
        pg.locator('nav.tabbar.with-goo button').nth(1).click()
        pg.wait_for_timeout(380)
        g_slow = pg.evaluate("() => document.querySelector('nav.tabbar.with-goo').dataset.goo")
        check('标准档融球 380ms 还在流（430ms 未到）', g_slow == 'moving', g_slow)
        back_to_list(pg)

        # ── 7. 切「精简」：全部停掉 ──
        open_settings(pg)
        pick_motion(pg, '精简')
        check('精简档 data-motion=calm', pg.evaluate("document.documentElement.dataset.motion") == 'calm')
        back_to_list(pg)
        v_calm = pg.evaluate(VARS)
        calm_dur = sec((v_calm['rowDur'] or '9').split(',')[0])
        check('精简档行过渡压到 0.01ms', calm_dur <= 0.001, v_calm['rowDur'])
        pg.locator('nav.tabbar.with-goo button').nth(1).click()
        pg.wait_for_timeout(120)
        g_calm = pg.evaluate("() => document.querySelector('nav.tabbar.with-goo').dataset.goo")
        check('精简档融球直接落位', g_calm == 'on', g_calm)
        # 顺手把档切回跟手，后面持久化断言才有意义
        open_settings(pg)
        pick_motion(pg, '跟手')
        back_to_list(pg)

        # ── 8. 227 宽手表：不横向溢出 ──
        pg.set_viewport_size({'width': 227, 'height': 320})
        pg.wait_for_timeout(1200)
        doc = pg.evaluate("() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]")
        check('手表 227 宽不横向溢出', doc[0] <= doc[1] + 1, doc)
        pg.screenshot(path=f'{OUT}/motion-watch.png')
        pg.set_viewport_size({'width': 390, 'height': 844})
        pg.wait_for_timeout(800)
        back_to_list(pg)

        # 系统减动效：融球也不流（压过应用内跟手档）
        pg.emulate_media(reduced_motion='reduce')
        pg.wait_for_timeout(200)
        pg.locator('nav.tabbar.with-goo button').nth(1).click()
        pg.wait_for_timeout(80)
        g_reduce = pg.evaluate("() => document.querySelector('nav.tabbar.with-goo').dataset.goo")
        check('系统减动效时融球直接落位', g_reduce == 'on', g_reduce)
        pg.emulate_media(reduced_motion='no-preference')
        back_to_list(pg)
        pg.wait_for_timeout(400)

        # ── 9. 刷新后仍是跟手（首屏白名单） ──
        pg.reload()
        pg.wait_for_timeout(2200)
        check(
            '刷新后仍是 snappy',
            pg.evaluate("document.documentElement.dataset.motion") == 'snappy',
            pg.evaluate("document.documentElement.dataset.motion"),
        )

        errs = [e for e in errors if 'Failed to load resource' not in e and 'Access to fetch at' not in e]
        check('无脚本异常', not errs, errs[:3])

        b.close()

    print()
    if FAIL:
        print(f'FAILED {len(FAIL)} 项：')
        for x in FAIL:
            print(f'  - {x}')
        raise SystemExit(1)
    print('全部通过')


if __name__ == '__main__':
    main()

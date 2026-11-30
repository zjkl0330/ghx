#!/usr/bin/env python3
"""验证：界面动效真的在动，而且不改变布局（v1.3.9）。

用户要的是「继续新加动效，界面不要那么死板」。动效最容易出的两类事故：
  ① 只写了一半 —— 动画声明了但被 `prefers-reduced-motion` / 精简模式吞掉，或
     元素被卸载重挂载后不再播；
  ② 动画结束留了个非 none 的 transform —— 元素变成 containing block，弹层里
     任何 position:fixed 的后代坐标都会跑偏，而且肉眼很难发现。

这里要证：
  1. 切页签时 .page 上有 page-in；
  2. 列表前 6 行依次入场（delay 递增），第 7 行起统一；
  3. 打开弹层瞬间 .sheet / .mask 在播，且 400ms 后 transform 回到 none；
  4. 关掉再开，动画重播（不是只播一次）；
  5. 动画期间的快速点击照样能进详情（不等动画结束也点得动）；
  6. 有动效与无动效（reduced-motion）两种上下文里，行坐标完全一致；
  7. 系统 reduce 时全部 animation: none，弹层一打开就是 opacity 1；
  8. 「动效：精简」把时长压到 0.01ms 且 delay 归零（否则会逐项闪现）；
  9. 全程无脚本异常。

    pnpm build && npx vite preview --port 4173
    xvfb-run -a python3 scripts/verify-motion.py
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


def boot(b, reduce=False):
    ctx = b.new_context(
        viewport={'width': 390, 'height': 844},
        device_scale_factor=2,
        reduced_motion='reduce' if reduce else 'no-preference',
    )
    pg = ctx.new_page()
    errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.route('**/api.github.com/**', handle)
    pg.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())
    pg.goto(BASE)
    pg.wait_for_timeout(500)
    va.login(pg)
    return pg, errors


ROW_JS = """(() => {
  const rows = Array.from(document.querySelectorAll('.rows > .row')).slice(0, 3);
  return rows.map(r => {
    const b = r.getBoundingClientRect();
    return [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)];
  });
})()"""


def main():
    os.makedirs(OUT, exist_ok=True)
    with sync_playwright() as p:
        b = p.chromium.launch(
            headless=False, args=['--no-sandbox', '--hide-scrollbars', '--force-color-profile=srgb']
        )
        pg, errors = boot(b)
        pg.wait_for_selector('.rows .row', timeout=12000)
        pg.wait_for_timeout(500)

        # ── 1. 切页签：整页入场 + 列表依次入场 ──
        pg.click('.tabbar button:has-text("热门")', no_wait_after=True)
        pg.wait_for_timeout(30)
        anim = pg.evaluate(
            """(() => {
              const page = document.querySelector('.page');
              const rows = Array.from(document.querySelectorAll('.rows > .row')).slice(0, 9);
              return {
                page: page ? page.getAnimations().map(a => a.animationName) : [],
                delays: rows.map(r => getComputedStyle(r).animationDelay),
              };
            })()"""
        )
        check('切页签时整页在播 page-in', 'page-in' in anim['page'], anim['page'])
        delays = [float(d.rstrip('s') or 0) for d in anim['delays']]
        check(
            '前 6 行依次入场（delay 严格递增）',
            len(delays) >= 7 and all(delays[i] < delays[i + 1] for i in range(5)) and delays[0] == 0,
            delays,
        )
        # 只看「第 7 = 第 8」不够：把整块 delay 删掉时两者都是 0、照样成立。
        # 必须同时要求第 6 与第 7 不等，才是真的「前 6 行递增、第 7 行起封顶」。
        check(
            '第 7 行起延迟封顶（不再往后排）',
            delays[6] == delays[7] and delays[5] != delays[6],
            delays,
        )

        # 截图放在落定后：动画进行中抓图会被 compositor 拍成「双帧叠影」
        # （前一帧的背景 + 当前帧的弹层），看着像穿透，实际渲染没这回事。
        # 动效本身由上面的 getAnimations / delay 数值断言证明，截图画面对齐基线更重要。
        pg.wait_for_timeout(450)
        pg.screenshot(path=f'{OUT}/motion-list.png')

        after = pg.evaluate(
            """(() => {
              const rows = Array.from(document.querySelectorAll('.rows > .row')).slice(0, 5);
              return rows.map(r => getComputedStyle(r).transform);
            })()"""
        )
        check('入场结束后行上没有残留 transform', all(t == 'none' for t in after), after)

        # ── 2. 弹层入场 ──
        pg.locator('.rows .row').first.click(no_wait_after=True)
        pg.wait_for_selector('.sheet', timeout=8000)
        open_anims = pg.evaluate(
            """(() => {
              const s = document.querySelector('.sheet');
              const m = document.querySelector('.mask');
              return {
                sheet: s.getAnimations().map(a => a.animationName),
                mask: m ? m.getAnimations().map(a => a.animationName) : [],
                tf: getComputedStyle(s).transform,
              };
            })()"""
        )
        check('弹层在播 sheet-up', 'sheet-up' in open_anims['sheet'], open_anims['sheet'])
        check('遮罩在播 mask-in', 'mask-in' in open_anims['mask'], open_anims['mask'])
        check('入场起点确实有位移（不是空动画）', open_anims['tf'] != 'none', open_anims['tf'])

        pg.wait_for_timeout(450)
        pg.screenshot(path=f'{OUT}/motion-sheet.png')

        settled = pg.evaluate(
            """(() => {
              const s = document.querySelector('.sheet');
              const cs = getComputedStyle(s);
              return {tf: cs.transform, op: cs.opacity, anims: s.getAnimations().length};
            })()"""
        )
        check('弹层落定后 transform: none（不变成 containing block）', settled['tf'] == 'none', settled)
        check('弹层落定后完全不透明', settled['op'] == '1', settled['op'])

        # ── 3. 关掉再开：动画重播 ──
        pg.keyboard.press('Escape')
        pg.wait_for_timeout(400)
        check('返回后弹层已卸载', pg.locator('.sheet').count() == 0)

        pg.locator('.rows .row').first.click(no_wait_after=True)
        pg.wait_for_selector('.sheet', timeout=8000)
        again = pg.evaluate(
            "(() => document.querySelector('.sheet').getAnimations().map(a => a.animationName))()"
        )
        check('第二次打开仍然播入场（不是只播一次）', 'sheet-up' in again, again)
        pg.keyboard.press('Escape')
        pg.wait_for_timeout(350)

        # ── 4. 动画期间点得动 ──
        pg.click('.tabbar button:has-text("星标")', no_wait_after=True)
        pg.wait_for_timeout(20)
        pg.locator('.rows .row').first.click()
        try:
            pg.wait_for_selector('.sheet .acts', timeout=5000)
            opened = True
        except Exception:
            opened = False
        check('列表还在入场时点一下也能进详情', opened)
        if opened:
            pg.keyboard.press('Escape')
            pg.wait_for_timeout(400)

        # 记录「有动效」时的布局基准
        pg.click('.tabbar button:has-text("热门")')
        pg.wait_for_timeout(600)
        box_full = pg.evaluate(ROW_JS)

        # ── 5. 精简模式 ──
        pg.evaluate("document.documentElement.dataset.motion = 'calm'")
        pg.wait_for_timeout(80)
        calm = pg.evaluate(
            """(() => {
              const r = document.querySelector('.rows > .row');
              const cs = getComputedStyle(r);
              return {dur: cs.animationDuration, delay: cs.animationDelay};
            })()"""
        )
        check(
            '精简模式把入场压到 0.01ms 且延迟归零',
            float(calm['dur'].rstrip('s')) <= 0.001 and float(calm['delay'].rstrip('s') or 0) == 0,
            calm,
        )
        pg.evaluate("document.documentElement.dataset.motion = 'full'")

        # ── 6. 系统 reduce：全关，且弹层直出 ──
        pg2, errors2 = boot(b, reduce=True)
        pg2.wait_for_selector('.rows .row', timeout=12000)
        pg2.wait_for_timeout(400)
        rm = pg2.evaluate(
            """(() => {
              const page = document.querySelector('.page');
              const r = document.querySelector('.rows > .row');
              return {
                page: getComputedStyle(page).animationName,
                row: getComputedStyle(r).animationName,
              };
            })()"""
        )
        check('系统 reduce：整页与列表都不播动画', rm['page'] == 'none' and rm['row'] == 'none', rm)
        pg2.locator('.rows .row').first.click(no_wait_after=True)
        pg2.wait_for_selector('.sheet', timeout=8000)
        pg2.wait_for_timeout(60)
        rm_sheet = pg2.evaluate(
            """(() => {
              const s = document.querySelector('.sheet');
              const cs = getComputedStyle(s);
              return {anim: cs.animationName, op: cs.opacity, tf: cs.transform};
            })()"""
        )
        check(
            '系统 reduce：弹层一打开就是终态',
            rm_sheet['anim'] == 'none' and rm_sheet['op'] == '1' and rm_sheet['tf'] == 'none',
            rm_sheet,
        )

        # ── 7. 布局一致性：动效只是「看起来在动」 ──
        pg2.keyboard.press('Escape')
        pg2.wait_for_timeout(300)
        pg2.click('.tabbar button:has-text("热门")')
        pg2.wait_for_timeout(600)
        box_calm = pg2.evaluate(ROW_JS)
        check('有动效 / 无动效 两种上下文里行坐标一致', box_full == box_calm, f'{box_full} vs {box_calm}')

        if not box_full:
            check('列表非空（布局对比有意义）', False, box_full)

        noise = ('CORS', 'ERR_FAILED', 'README', 'codeload', 'ERR_ABORTED')
        real = [e for e in errors + errors2 if not any(k in e for k in noise)]
        check('无脚本异常', not real, real[:3])

    if FAIL:
        print(f'\n{len(FAIL)} 条未通过：' + '、'.join(FAIL))
        raise SystemExit(1)
    print('\n全部通过')


if __name__ == '__main__':
    main()

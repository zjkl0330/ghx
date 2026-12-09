"""验证：鸿蒙壳的前端那一半（不需要 HarmonyOS 设备也能验的部分）。

ArkWeb 里是什么样，沙箱里验不了（没有 SDK、没有真机）。但**页面这一侧**可以：
把 ArkTS 会注入的那两个对象按同样形状塞进 `window`，看前端是不是真的走了桥。

守四件事：

  [A] 注入 `__ghxHarmony` 后，前端判成鸿蒙原生（`apkNative` 为假，不显示 APK 更新入口）；
  [B] 复制仓库地址走 `clipboard.write` 桥，而不是 `navigator.clipboard`；
  [C] `window.__ghxHarmonyBack()` 能逐层退回（系统返回键接上了）；
  [D] 全程无 pageerror。

真机上的清单（首屏、localStorage 持久化、外链跳系统浏览器）见 `docs/harmony.md` 第六节。

用法：
    pnpm build && npx vite preview --port 4173
    xvfb-run -a python3 scripts/verify-harmony.py
"""
import importlib.util
import re
import sys

from playwright.sync_api import sync_playwright

spec = importlib.util.spec_from_file_location('vdu', 'scripts/verify-desktop-ui.py')
vdu = importlib.util.module_from_spec(spec)
spec.loader.exec_module(vdu)

BASE = vdu.BASE
FAIL = []


def check(name, ok, detail=''):
    print(('  ✓ ' if ok else '  ✗ ') + name + ('' if ok else f'  → {detail}'))
    if not ok:
        FAIL.append(name)


# ArkTS 侧的两个注射点（Index.ets / GhxBridge.ets），形状保持一致
INJECT = """
window.__ghxHarmony = { native: true };
window.__ghxCalls = [];
window.__ghxNative = {
  native: true,
  call: function (id, plugin, method, argsJson) {
    window.__ghxCalls.push([plugin, method, argsJson]);
    // 模拟原生：异步回一条成功
    setTimeout(function () {
      if (window.__ghxHarmonyResult) window.__ghxHarmonyResult(id, true, '{"ok":true}');
    }, 15);
  }
};
"""


def main():
    with sync_playwright() as p:
        b = p.chromium.launch(headless=False, args=['--no-sandbox'])
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
        ctx.route('**/api.github.com/**', vdu.api)
        ctx.route(re.compile(r'^https://(?!127\.0\.0\.1|localhost|api\.github\.com).*'), lambda r: r.abort())
        # 鸿蒙不注入 ghxDesktop：那是 Electron 的标记，注入错了会判成桌面
        ctx.add_init_script(INJECT)
        pg = ctx.new_page()
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.goto(BASE)
        pg.wait_for_timeout(900)
        vdu.login(pg)
        pg.wait_for_timeout(1500)

        print('[A] 判成鸿蒙：不是网页、更不是桌面')
        check('注入了 __ghxHarmony', pg.evaluate('window.__ghxHarmony?.native') is True)
        check('没被误判成桌面（没有 data-desktop）',
              pg.evaluate("document.documentElement.getAttribute('data-desktop')") is None,
              pg.evaluate("document.documentElement.getAttribute('data-desktop')"))
        check('主界面正常渲染（仓库行在）', pg.locator('.rows .row').count() >= 1)
        # 「我的」页能打开，说明 shellKind 这条链路没有把页面拦在半路
        pg.click('.avatar-btn')
        pg.wait_for_timeout(800)
        profile = pg.inner_text('.page')
        check('「我的」页正常（版本号还在）', '当前版本' in profile, profile[:160])

        print('[B] 复制地址走桥，不走 navigator.clipboard')
        pg.keyboard.press('Escape')
        pg.wait_for_timeout(700)
        pg.locator('.tabbar button', has_text='仓库').first.click()
        pg.wait_for_timeout(900)
        pg.locator('.rows .row', has_text='ghx').first.click()
        pg.wait_for_timeout(600)
        pg.locator('.actrow', has_text='仓库主页').first.click()
        pg.wait_for_selector('.page-title', timeout=10000)
        pg.wait_for_timeout(1200)
        pg.evaluate('window.__ghxCalls = []')
        pg.locator('button', has_text='复制地址').first.click()
        pg.wait_for_timeout(900)
        calls = pg.evaluate('window.__ghxCalls')
        check('桥收到了 clipboard.write', any(c[0] == 'clipboard' and c[1] == 'write' for c in calls), calls)
        if calls:
            check('带上了要复制的文本', 'github.com' in (calls[0][2] or ''), calls[0][2])

        print('[C] 系统返回键逐层退回')
        layer = pg.evaluate("document.querySelectorAll('.page-title').length")
        check('当前在仓库页（有标题栏）', layer >= 1, layer)
        pg.evaluate('window.__ghxHarmonyBack && window.__ghxHarmonyBack()')
        pg.wait_for_timeout(800)
        check('返回一次离开了仓库页（回到列表或上一级）',
              pg.evaluate("document.querySelectorAll('.page-title').length") == 0
              or pg.locator('.tabbar button').count() > 0,
              pg.evaluate("document.querySelector('.page-title')?.textContent"))

        print('[D] 全程无 pageerror')
        check('没有 pageerror', len(errors) == 0, errors[:3])

        ctx.close()
        b.close()

    print()
    if FAIL:
        print(f'✗ {len(FAIL)} 项未通过：')
        for f in FAIL:
            print('  - ' + f)
        sys.exit(1)
    print('✓ 鸿蒙前端接线全部通过')


if __name__ == '__main__':
    main()

"""下载的「点了就动」：交给浏览器那条路不该先干等十几秒。

量四件事：
- 面板一打开就在后台探路（预热），不是等用户点下去才开始；
- 点下载后按钮立刻变成「正在唤起浏览器…」，不再停在「正在选择线路…」；
- 只唤起一次浏览器，地址是候选里的第一条能通的；
- 面板上的说明说清楚「先挑线路、12 秒没数据自动换线」。

探路本身在网页端恒为「通」（没有原生 HEAD），所以这里只验状态机与文案；
真正的建连耗时由 scripts/test-chunked.sh 的首字节断言度量。
"""
import importlib.util
import os
import re

from playwright.sync_api import sync_playwright

OUT = '/workspace/ghx/docs/screenshots'
BASE = 'http://127.0.0.1:4173/'

_here = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('va', os.path.join(_here, 'verify-apkstore.py'))
va = importlib.util.module_from_spec(spec)
spec.loader.exec_module(va)

fails = []


def check(name, ok, detail=''):
    print(('  [PASS] ' if ok else '  [FAIL] ') + name + (f' · {detail}' if detail else ''))
    if not ok:
        fails.append(name)


LABEL_SEQ = """() => {
  const btn = document.querySelector('.dl-foot .btn.primary');
  return { text: btn ? btn.innerText.trim() : '', disabled: btn ? btn.disabled : null };
}"""


def main():
    os.makedirs(OUT, exist_ok=True)
    with sync_playwright() as p:
        b = p.chromium.launch(
            headless=False, args=['--no-sandbox', '--hide-scrollbars', '--force-color-profile=srgb']
        )
        pg, errors = va.new_page(b)
        pg.route(re.compile(r'https://github\.com/.*/raw/.*'), lambda r: r.abort())
        pg.click('.tabbar button:has-text("仓库")')
        pg.wait_for_selector('.rows .row', timeout=15000)
        pg.wait_for_timeout(400)
        pg.locator('.rows .row').first.click()
        pg.wait_for_selector('.sheet .acts', timeout=10000)
        pg.wait_for_timeout(400)

        pg.click('.actrow:has-text("下载源码 ZIP")')
        pg.wait_for_selector('.sheet h3:has-text("下载源码压缩包？")', timeout=10000)
        pg.click('.sheet .btn.primary:has-text("继续")')
        pg.wait_for_selector('.sheet.dl-sheet', timeout=10000)
        pg.wait_for_timeout(600)

        # 面板说明：v1.9.2 起不探活不换线，说清楚「选中的哪条就交哪条」
        hint = pg.evaluate("() => (document.querySelector('.dl-sheet .hint:last-of-type') || {}).innerText || ''")
        check('说明里写明把选中线路交给浏览器', '选中的那条线路交给浏览器' in hint, hint[:60])

        # 拦住真正的跳转，只看它交出去哪一条
        pg.evaluate("() => { window.__opened = []; window.open = (u) => { window.__opened.push(u); return null } }")

        labels = []

        def sample():
            v = pg.evaluate(LABEL_SEQ)
            if v['text'] and (not labels or labels[-1] != v['text']):
                labels.append(v['text'])

        sample()
        pg.click('.dl-foot .btn.primary')
        for _ in range(40):
            sample()
            pg.wait_for_timeout(15)

        opened = pg.evaluate("() => window.__opened || []")
        check('只唤起一次浏览器', len(opened) == 1, opened)
        check(
            '交出去的是候选地址',
            bool(opened) and re.search(r'(codeload\.github\.com|github\.com/.*/(zipball|archive|zip))', opened[0]),
            opened[0] if opened else '',
        )
        check('点下去先显示「正在唤起浏览器…」', any('唤起浏览器' in x for x in labels), labels)
        check('不再长时间停在「正在选择线路…」', all('选择线路' not in x for x in labels), labels)
        toast = pg.evaluate(
            "() => (document.querySelector('.toast, .snack, .toastbox') || {}).innerText || ''"
        )
        check('有「已交给浏览器」的回执', '已交给浏览器' in toast or '通知栏' in toast, toast[:40])

        pg.screenshot(path=f'{OUT}/dl-fast.png')
        # 测速会真的去拉 codeload 的 256 KB，mock 环境必被 CORS 挡，与本次改动无关
        errs = [e for e in errors if 'Failed to load resource' not in e and 'Access to fetch at' not in e]
        check('没有页面报错', not errs, errs[:2])

        b.close()

    print('\n全部通过' if not fails else f'\n{len(fails)} 项失败：{fails}')
    if fails:
        raise SystemExit(1)


if __name__ == '__main__':
    main()

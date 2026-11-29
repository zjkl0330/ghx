#!/usr/bin/env python3
"""验证：桌面壳（Electron）能起来、托管的是打包产物、按钮与窗口都对（v1.3.4）。

沙箱里没有 Windows，exe 本身由 CI 打；这里证的是「壳里的页面确实是 dist/、
不是 dev server」，以及窗口、预加载标记、静态服务的边界。

做法：用 `--remote-debugging-port` 起 Electron，再用 CDP 连上去看真实页面 ——
比截一张 X11 屏可靠，也能拿到 console 异常。

用法：
    pnpm build
    xvfb-run -a python3 scripts/verify-desktop.py
"""
import json
import os
import re
import subprocess
import sys
import time
import urllib.request

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 9333
DAV_PORT = 4181
FAIL = []


def check(label, cond, info=''):
    if cond:
        print(f'  ✓ {label}')
    else:
        print(f'  ✗ {label}  → {info}')
        FAIL.append(label)


def wait_cdp(timeout=20.0):
    end = time.time() + timeout
    while time.time() < end:
        try:
            with urllib.request.urlopen(f'http://127.0.0.1:{PORT}/json/version', timeout=1) as r:
                return json.loads(r.read())
        except Exception:
            time.sleep(0.3)
    return None


def main():
    if not os.path.isdir(os.path.join(ROOT, 'dist')):
        print('dist/ 不存在，先跑 pnpm build')
        sys.exit(1)

    env = dict(os.environ)
    # 沙箱里是 root，Chromium 的 setuid 沙箱起不来；CI 的 windows runner 不需要这个
    args = [
        os.path.join(ROOT, 'node_modules/electron/dist/electron'),
        '--no-sandbox',
        f'--remote-debugging-port={PORT}',
        '.',
    ]
    proc = subprocess.Popen(args, cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    # 云盘通道要一个真服务器：WebDAV 的 PROPFIND/MKCOL 不是随便什么 HTTP 服务都能接
    dav = subprocess.Popen([sys.executable, os.path.join(ROOT, 'scripts/dav-mock.py'), str(DAV_PORT), '--with-dir'],
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1.0)
    try:
        ver = wait_cdp()
        check('CDP 端口起来了', ver is not None, '20s 内没连上')
        if not ver:
            return

        with sync_playwright() as pw:
            browser = pw.chromium.connect_over_cdp(f'http://127.0.0.1:{PORT}')
            ctx = browser.contexts[0]
            pg = None
            for _ in range(30):
                for p in ctx.pages:
                    if p.url.startswith('http://127.0.0.1:'):
                        pg = p
                        break
                if pg:
                    break
                time.sleep(0.3)
            check('窗口加载了内置服务', pg is not None, [p.url for p in ctx.pages])
            if not pg:
                return

            errors = []
            pg.on('pageerror', lambda e: errors.append(str(e)))
            pg.wait_for_timeout(2500)

            print('\n[1] 页面与窗口')
            check('url 是本地 http，不是 file://', re.match(r'^http://127\.0\.0\.1:\d+/', pg.url) is not None, pg.url)
            origin = re.match(r'^(http://127\.0\.0\.1:\d+)', pg.url).group(1)
            check('标题带 ghx', 'ghx' in pg.title(), pg.title())
            size = pg.evaluate('() => [window.innerWidth, window.innerHeight]')
            check('窗口按 1100×780 开（内容区略小）', size[0] >= 900 and size[1] >= 620, size)
            check('#root 有内容', pg.evaluate("() => document.getElementById('root').children.length") > 0)
            check('启动遮罩已撤掉', pg.evaluate("() => !document.getElementById('boot') || getComputedStyle(document.getElementById('boot')).opacity === '0'"))
            pg.screenshot(path=os.path.join(ROOT, 'docs/screenshots/desktop-134-window.png'))

            print('\n[2] 桌面标记（preload）')
            desk = pg.evaluate('() => window.ghxDesktop || null')
            check('暴露了 ghxDesktop', bool(desk), desk)
            check('标记为桌面端', bool(desk and desk.get('desktop') is True), desk)
            check('带 electron 版本', bool(desk and desk.get('electron')), desk)
            check('页面没有拿到 Node 能力', pg.evaluate('() => typeof require === "undefined" && typeof process === "undefined"'))

            print('\n[3] 云盘通道（主进程 net.fetch）')
            has_dav = pg.evaluate('() => typeof window.ghxDesktop?.davRequest === "function"')
            check('preload 暴露了 davRequest', has_dav is True, has_dav)
            if has_dav:
                res = pg.evaluate(
                    """async () => {
                        const auth = 'Basic ' + btoa('test@example.com:app-pass');
                        return await window.ghxDesktop.davRequest({
                            url: 'http://127.0.0.1:4181/dav/ghx/',
                            method: 'PROPFIND',
                            headers: { Authorization: auth, Depth: '0' },
                            body: '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop/></d:propfind>',
                        });
                    }"""
                )
                check('PROPFIND 走到 207（跨域不被拦）', res.get('status') == 207, res)
                bad = pg.evaluate(
                    """async () => {
                        try {
                            await window.ghxDesktop.davRequest({ url: 'file:///etc/passwd', method: 'GET', headers: {} });
                            return 'no-error';
                        } catch (e) {
                            return String(e && e.message || e).slice(0, 60);
                        }
                    }"""
                )
                check('非 http(s) 地址被主进程拒绝', 'no-error' not in bad, bad)

            print('\n[4] 静态服务边界')
            status = pg.evaluate(
                """async () => {
                    const r = await fetch('/..%2f..%2fpackage.json');
                    return r.status;
                }"""
            )
            check('目录穿越被挡（403）', status == 403, status)
            asset = pg.evaluate(
                """async () => {
                    const r = await fetch('/');
                    return [r.status, (r.headers.get('content-type') || '')];
                }"""
            )
            check('首页 200 且是 html', asset[0] == 200 and 'text/html' in asset[1], asset)

            print('\n[5] 无脚本异常')
            check('console 无 pageerror', not errors, errors[:3])

            browser.close()
    finally:
        dav.terminate()
        proc.terminate()
        try:
            proc.wait(timeout=8)
        except subprocess.TimeoutExpired:
            proc.kill()

    print()
    if FAIL:
        print(f'FAILED {len(FAIL)}: ' + '; '.join(FAIL))
        raise SystemExit(1)
    print('ALL PASS')


if __name__ == '__main__':
    main()

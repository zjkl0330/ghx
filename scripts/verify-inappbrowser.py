#!/usr/bin/env python3
"""验证：手表上没有浏览器时，外链退回内置 WebView 内核。

用户原话：「给手表版添加一个浏览器内核，他无法跳转其他浏览器APP，用作备用」。

这件事的根因不在前端：Capacitor 的 `Bridge.launchIntent` 在 startActivity
抛 ActivityNotFoundException 时是**吞掉异常并返回 true** 的（源码里留着 TODO）。
Wear OS 没有预装浏览器，于是每个外链都变成「点了没反应」。

原生页面没法在 Playwright 里跑（没有模拟器），所以这里换一种验法：
把「什么情况下必须用内置内核」「内置内核必须关掉哪些能力」逐条钉在源码与
构建产物上，再配一份能在 JVM 上跑的 LinkTarget 单测。真正的手指点击与
WebView 渲染必须在手表上确认 —— 这一层只保证逻辑与打包没有走偏。

用法：
    bash scripts/test-link.sh                     # 纯函数先过
    npm run build:mini && npx cap copy android
    cd android && ./gradlew :app:assembleDebug     # 产物存在时多验 dex/清单
    python3 scripts/verify-inappbrowser.py
"""
import os
import re
import subprocess
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

FAIL = []


def check(label, cond, info=''):
    if cond:
        print(f'  ✓ {label}')
    else:
        print(f'  ✗ {label}  → {info}')
        FAIL.append(label)


def read(rel):
    p = os.path.join(ROOT, rel)
    try:
        with open(p, encoding='utf-8') as f:
            return f.read()
    except OSError:
        return ''


def main():
    manifest = read('android/app/src/main/AndroidManifest.xml')
    main_activity = read('android/app/src/main/java/dev/zjkl/ghx/MainActivity.java')
    client = read('android/app/src/main/java/dev/zjkl/ghx/GhxWebViewClient.java')
    activity = read('android/app/src/main/java/dev/zjkl/ghx/InAppBrowserActivity.java')
    plugin = read('android/app/src/main/java/dev/zjkl/ghx/InAppBrowserPlugin.java')
    linkt = read('android/app/src/main/java/dev/zjkl/ghx/LinkTarget.java')
    update = read('src/lib/update.ts')
    bridge = read('src/lib/inapp-browser.ts')

    print('一、清单与注册')
    check('内置浏览器 Activity 已登记', '.InAppBrowserActivity' in manifest)
    check(
        'Activity 不导出（外部应用拉不起来）',
        re.search(r'android:name="\.InAppBrowserActivity"[\s\S]{0,400}?android:exported="false"', manifest)
        is not None,
    )
    check('声明了 http/https 的包可见性查询', manifest.count('<queries>') == 1 and 'android:scheme="https"' in manifest)
    check('插件在 MainActivity 里注册', 'registerPlugin(InAppBrowserPlugin.class)' in main_activity)

    print()
    print('二、只接管「系统打不开的网页」')
    check('外链判定只认 http/https', 'scheme.equals("http")' in linkt and 'scheme.equals("https")' in linkt)
    check('应用自己的 localhost 不被当外链', 'host.equals("localhost")' in linkt)
    check('只监听系统解析不到的情况', 'BrowserIntent.canOpen' in client and 'LinkTarget.useInApp' in client)
    check('覆盖了两个 shouldOverrideUrlLoading 重载', client.count('public boolean shouldOverrideUrlLoading') == 2)
    check('兜底失败不拖垮主界面（整段吞异常）', 'return false;' in client and 'catch (Throwable t)' in client)

    print()
    print('三、内置内核的能力边界')
    check('关掉文件访问', 's.setAllowFileAccess(false)' in activity)
    check('关掉 content:// 访问', 's.setAllowContentAccess(false)' in activity)
    check('不允许混合内容', 'MIXED_CONTENT_NEVER_ALLOW' in activity)
    check('不接管文件下载（明确提示）', 'setDownloadListener' in activity and '不下载文件' in activity)
    check('返回键先退网页再退页面', 'canGoBack()' in activity and 'goBack()' in activity)
    check('只接受 http(s) 才启动', 'LinkTarget.isWeb(url)' in activity and 'LinkTarget.isWeb(url)' in plugin)
    check('圆屏按 13% 收边', 'ROUND_INSET = 0.13f' in activity and 'WatchBridge.isRound' in activity)
    check('加载失败有中文错误页与重试', '打不开这个页面' in activity and '重试' in activity)

    print()
    print('四、前端的分流')
    check('先问系统能不能开', 'systemCanOpen' in update and 'routeFor' in update)
    check('默认退回内置内核', "opts.fallback ?? 'inApp'" in update)
    check('下载类不许进内置内核', "openExternal(url, { fallback: 'none' })" in update)
    check('ZIP 也走「只交系统」', 'openArchive' in update and 'fallback: \'none\'' in update.split('openArchive')[1][:400])
    check('插件缺失时按「能开」处理（保持旧行为）', 'return true' in bridge.split('export async function systemCanOpen')[1][:220])

    print()
    print('五、JVM 单测')
    r = subprocess.run(
        ['bash', os.path.join(ROOT, 'scripts/test-link.sh')],
        capture_output=True, text=True, encoding='utf-8',
    )
    check('外链判定全过（含兜底闸门）', r.returncode == 0 and '全部通过' in r.stdout, (r.stdout + r.stderr).strip()[-200:])

    print()
    print('六、产物')
    apk = os.path.join(ROOT, 'android/app/build/outputs/apk/debug/app-debug.apk')
    if os.path.exists(apk):
        with zipfile.ZipFile(apk) as z:
            dex = b''.join(z.read(n) for n in z.namelist() if n.endswith('.dex'))
            assets = b''.join(z.read(n) for n in z.namelist() if n.startswith('assets/public/assets/'))
        check('APK 里打进了 InAppBrowserActivity', b'InAppBrowserActivity' in dex)
        check('APK 里打进了 LinkTarget', b'LinkTarget' in dex)
        check('前端产物里有 InAppBrowser 插件调用', b'InAppBrowser' in assets)
    else:
        print('  · 跳过（没有 debug APK，先 assembleDebug）')

    print()
    if FAIL:
        print(f'FAILED {len(FAIL)} 项：')
        for x in FAIL:
            print(f'  - {x}')
        raise SystemExit(1)
    print('全部通过')


if __name__ == '__main__':
    main()

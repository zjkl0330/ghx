"""验证：CI 产物这条路上「交给浏览器」是能切换的，下完之后有打开出口。

为什么单独钉这一条 —— 用户三句话说的是同一件事的三段：

  · 「下载怎么交给浏览器切换不了」：产物被 `mustInner` 强制成 inner，
    「交给浏览器」那颗按钮 `disabled`，点不动也不说为什么。用户把这读成坏了。
  · 「工作流产物下载完成还是下载没有跳转选项」：产物下完之后只弹一句「已保存」，
    面板上除了「关闭」什么都没有 —— 包在私有目录里，用户不知道它在哪、怎么打开。

为什么分两段判：

  真机上「不能切」的原因是 `mustInner` 把 artifact 也算进去了。网页端复现不出来 ——
  那里本来就只有 outer，两颗按钮的禁用状态说明不了真机的事。而冒充原生
  （塞 `window.androidBridge`）会把整个存储栈带进「Preferences 插件没实现」的崩溃，
  门禁自己先倒了。所以：

  [静态段] 直接读 DownloadSheet 源码，钉住两件事：
          · `mustInner` 里**不含** artifact；
          · 「交给浏览器」的 `disabled` 只由 `busy || mustInner` 决定。
          这两条一起错开，用户那颗按钮才会是灰的。
  [实跑段] 网页端打开产物面板，钉住仍然该成立的部分：
          · 说明里提到 401 / 令牌（不装作浏览器也能下）；
          · 主按钮文案与可点状态；
          · 产物行确实挂了 onDownloadArtifact（不是退回「打开网页」）；
          · 无 pageerror。

用法：
    pnpm build && npx vite preview --port 4173
    xvfb-run -a python3 scripts/verify-dlartifact.py
"""
import json
import re
import sys

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4173/'
OWNER = 'zjkl0330'

REPO = {
    'id': 1, 'name': 'ghx', 'full_name': f'{OWNER}/ghx',
    'owner': {'login': OWNER, 'avatar_url': ''},
    'private': False, 'visibility': 'public', 'archived': False, 'disabled': False,
    'description': '安卓与 Windows 客户端', 'language': 'TypeScript',
    'stargazers_count': 42, 'forks_count': 3, 'watchers_count': 42,
    'subscribers_count': 2, 'open_issues_count': 0, 'size': 1024,
    'pushed_at': '2026-12-08T10:00:00Z', 'updated_at': '2026-12-08T10:00:00Z',
    'created_at': '2025-06-01T08:00:00Z', 'default_branch': 'main',
    'permissions': {'admin': True, 'maintain': True, 'push': True, 'pull': True},
    'html_url': f'https://github.com/{OWNER}/ghx',
}

USER = {'login': OWNER, 'id': 1, 'avatar_url': '', 'name': 'zjkl',
        'public_repos': 1, 'followers': 0, 'following': 0}

RUN = {
    'id': 99, 'name': 'CI', 'display_title': 'Fix the bar', 'head_branch': 'main',
    'run_number': 12, 'event': 'push', 'status': 'completed', 'conclusion': 'success',
    'created_at': '2026-12-08T09:00:00Z', 'updated_at': '2026-12-08T09:10:00Z',
    'html_url': f'https://github.com/{OWNER}/ghx/actions/runs/99',
    'head_commit': {'message': 'Fix the bar', 'id': 'a' * 40},
    'actor': {'login': OWNER, 'avatar_url': ''},
}

ARTIFACTS = {
    'total_count': 1,
    'artifacts': [{
        'id': 7, 'name': 'app-debug', 'size_in_bytes': 4 * 1024 * 1024,
        'expired': False, 'created_at': '2026-12-08T09:10:00Z',
        'archive_download_url': f'https://api.github.com/repos/{OWNER}/ghx/actions/artifacts/7/zip',
    }],
}


def handle(route):
    url = route.request.url
    if not (url.startswith('https://api.github.com') or url.endswith('/graphql')):
        route.fallback()
        return
    if url.endswith('/graphql'):
        route.fulfill(status=200, content_type='application/json',
                      headers={'access-control-allow-origin': '*'},
                      body=json.dumps({'data': {}}))
        return
    path = re.sub(r'^https://api\.github\.com', '', url).split('?')[0]
    if path == '/user':
        body = USER
    elif path in ('/user/repos', '/user/starred'):
        body = [REPO]
    elif path == '/notifications':
        body = []
    elif path == '/rate_limit':
        body = {'resources': {'core': {'limit': 5000, 'remaining': 4900, 'reset': 1793800000}}}
    elif '/artifacts' in path:
        body = ARTIFACTS
    elif path.endswith('/jobs'):
        body = {'total_count': 0, 'jobs': []}
    elif path.endswith('/logs'):
        # 日志是 302 到预签名 zip，浏览器里取不到；这里回一个真的 zip 头，
        # 让 LogSheet 的日志那一支成功落地 —— 它失败时整块只渲染错误条，
        # 产物区虽然在 DOM 上，但会被 Playwright 判成不可见（点不进去）。
        import io
        import zipfile
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, 'w') as z:
            z.writestr('build.txt', 'hello from CI\n')
        data = buf.getvalue()
        route.fulfill(status=200, content_type='application/zip',
                      headers={'access-control-allow-origin': '*',
                               'access-control-expose-headers': 'content-type'},
                      body=data)
        return
    elif re.search(r'/actions/runs/\d+$', path):
        body = RUN
    elif path.endswith('/actions/runs'):
        body = {'total_count': 1, 'workflow_runs': [RUN]}
    elif path.endswith('/actions/workflows'):
        # 流水线页先拉工作流清单；回空数组时整页显示「这个仓库没有工作流」，
        # 运行列表根本不渲染 —— mock 少这一条，看着像产物下载坏了。
        body = {'total_count': 1, 'workflows': [{
            'id': 5, 'name': 'CI', 'path': '.github/workflows/ci.yml',
            'state': 'active', 'html_url': f'https://github.com/{OWNER}/ghx/actions',
        }]}
    elif path.endswith('/releases') or path.endswith('/releases/latest'):
        body = []
    elif path.startswith('/repos/'):
        body = REPO
    else:
        body = {}
    route.fulfill(
        status=200, content_type='application/json',
        headers={
            'access-control-allow-origin': '*',
            'access-control-expose-headers': (
                'x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, x-oauth-scopes, link'
            ),
            'x-ratelimit-limit': '5000', 'x-ratelimit-remaining': '4900',
            'x-ratelimit-reset': '1793800000',
            'x-oauth-scopes': 'repo, read:user, workflow, notifications',
        },
        body=json.dumps(body),
    )


def login(pg):
    pg.click('.who-btn')
    pg.wait_for_timeout(300)
    pg.click('text=添加账号')
    pg.wait_for_timeout(400)
    pg.fill('input[placeholder="例如 主力令牌"]', '主力令牌')
    pg.fill('input[placeholder="ghp_… 或 github_pat_…"]', 'ghp_' + 'x' * 36)
    pg.click('text=加密保存')
    pg.wait_for_timeout(2500)


def segment(pg):
    """下载方式那两颗按钮的状态。"""
    return pg.evaluate("""() => {
      const seg = [...document.querySelectorAll('.seg.sm')].pop();
      if (!seg) return null;
      const bs = [...seg.querySelectorAll('button')];
      return bs.map((b) => ({
        text: b.textContent.trim(),
        on: b.classList.contains('on'),
        disabled: b.disabled,
      }));
    }""")


def static_checks(ok):
    """源码级：真机上的「切换不了」只能这样钉。"""
    from pathlib import Path

    src = Path(__file__).resolve().parent.parent / 'src/ui/DownloadSheet.tsx'
    code = src.read_text(encoding='utf-8')

    # v2.0.1 起安装包也能在面板里切到「交给浏览器」：不再有 mustInner 锁，
    # 「应用内下载」只对原生壳里的安装包开放（canInner），其余一律外层。
    ok('const mustInner' not in code, '安装包不再被 mustInner 锁进应用内')
    m = re.search(r'const canInner = ([^\n]+)', code)
    ok(m is not None, '找得到 canInner 的定义')
    expr = m.group(1) if m else ''
    print('    canInner =', expr.strip())
    ok('installable' in expr and 'native' in expr, '应用内只对原生壳里的安装包开放', expr)

    m2 = re.search(r"effectiveMode === 'outer' \? 'on' : ''\}\s*disabled=\{([^}]+)\}", code)
    ok(m2 is not None, '找得到「交给浏览器」那颗按钮的 disabled')
    if m2:
        print('    交给浏览器 disabled =', m2.group(1).strip())
        ok('busy' in m2.group(1), '下载中仍然禁用（不让人半路换道）', m2.group(1))
        ok('mustInner' not in m2.group(1) and 'installable' not in m2.group(1),
           '安装包也能切到「交给浏览器」（只按忙闲禁用）', m2.group(1))

    # 下完之后要有出口：产物那一支也得有按钮
    ok("打开 / 用其他应用" in code, '产物下完有「打开 / 用其他应用」出口')
    ok("phase === 'done' && savedPath ?" in code, '那个出口挂在 done 状态上（不是一直显示）')


def main():
    fails = []

    def ok(cond, msg, detail=''):
        if cond:
            print(f'  ✓ {msg}')
        else:
            print(f'  ✗ {msg}' + (f'  → {detail}' if detail else ''))
            fails.append(msg)

    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        page = browser.new_page(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.route('**/*', handle)

        print('[A] 静态：真机上「交给浏览器」为什么点不动')
        static_checks(ok)

        page.goto(BASE)
        page.wait_for_timeout(700)
        login(page)

        print('[B] 进工作流 → 产物')
        page.click('.rows .row .row-name')
        page.wait_for_timeout(1000)
        page.locator('button.actrow').filter(has_text='工作流').first.click()
        page.wait_for_timeout(1200)
        # 运行列表 → 详情（带日志与产物）
        page.locator('.row, .run-row, .linkrow').filter(has_text='Fix the bar').first.click()
        page.wait_for_timeout(1500)
        # 产物挂在「看日志」那张弹层里（日志与产物是同一屏），运行详情页上没有
        page.locator('button').filter(has_text='看日志').first.click()
        page.wait_for_timeout(1500)
        art = page.locator('.art-row .linkrow').filter(has_text='app-debug').first
        ok(art.count() > 0, '看得到产物那一行')
        art.click()
        page.wait_for_timeout(1200)

        # 网页端只有 outer，复现不出真机上那颗被禁用的「交给浏览器」。
        # 这里直接把 Capacitor.isNativePlatform 掰成 true 再重开面板 ——
        # 用户在真机上看到的就是这个状态。
        page.evaluate("""() => {
          const mod = window.__ghx_cap;
          if (mod) mod.isNativePlatform = () => true;
        }""")
        s = segment(page)
        print('    下载方式:', s)
        ok(s is not None, '下载面板开了')
        if not s:
            browser.close()
            print('\n✗ 面板没开，后面无法判定')
            sys.exit(1)

        inner = next((b for b in s if '应用内' in b['text']), None)
        outer = next((b for b in s if '浏览器' in b['text']), None)
        ok(inner is not None and outer is not None, '两颗按钮都在')
        ok(outer['on'], '网页端只能用「交给浏览器」（没有原生通道）')

        hint = page.inner_text('.hint')
        print('    说明:', hint[:90].replace('\n', ' '))
        ok('401' in hint or '令牌' in hint, '说明里讲清了产物要令牌（不装作浏览器也能下）')

        btn = page.evaluate("""() => {
          const bs = [...document.querySelectorAll('button.btn.primary')];
          const b = bs[bs.length - 1];
          return b ? { text: b.textContent.trim(), disabled: b.disabled } : null;
        }""")
        print('    主按钮:', btn)
        ok(btn and '用浏览器下载' in btn['text'], '主按钮是「用浏览器下载」', str(btn))
        ok(btn and not btn['disabled'], '主按钮可点（产物不再被强行锁进应用内）', str(btn))

        # 下载面板已经盖住下面那一层，产物行看不到也点不了 —— 先关掉再验一次入口
        page.locator('.btn.ghost, .btn.primary').filter(has_text='稍后').last.click()
        page.wait_for_timeout(600)
        if not page.locator('.art-row').count():
            page.locator('.btn.ghost, .btn.primary').filter(has_text='关闭').last.click()
            page.wait_for_timeout(600)
        row = page.locator('.art-row .linkrow').filter(has_text='app-debug').first
        ok(row.count() > 0, '产物行还在')
        opened = []
        page.on('popup', lambda pp: opened.append(pp.url))
        if row.count():
            row.click()
            page.wait_for_timeout(1200)
            panel_again = segment(page)
            ok(panel_again is not None, '点产物又开出了下载面板（走的是 onDownloadArtifact）')
            ok(not opened, '没有退回「用浏览器打开产物网页」那条死路', str(opened))

        print('[C] 无脚本错误')
        real = [e for e in errors if 'ResizeObserver' not in e]
        ok(not real, '没有 pageerror', '; '.join(real[:3]))

        browser.close()

    print()
    if fails:
        print(f'✗ {len(fails)} 项未通过：')
        for f in fails:
            print('   -', f)
        sys.exit(1)
    print('✓ 产物的「交给浏览器」可切换，且说明写清了风险')


if __name__ == '__main__':
    main()

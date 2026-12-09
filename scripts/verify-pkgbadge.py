"""验证：仓库列表行尾的 APK / EXE 徽标（v0.8.3 起的功能）。

用户反馈「主页显示 exe 和 apk 的功能没了」。这条链路是：
`/user/repos` 只有元数据 → 另查发行版资产 → 有 `.apk` / `.exe` 就在仓库名后面挂徽标。

它有三处可以静默坏掉，而且**一条测试都没有**，所以专门写这个：
  1. GraphQL 批量这条路（`queryRepoPkgs`）拿到数据但没解析出包名；
  2. 批量失败回落到逐条 REST 时，`listReleases` 的参数拼错；
  3. 数据拿到了，但没写进 `pkgBadges`，或者 `RepoList` 没渲染。

断言：
  · 有 apk + exe 的仓库 → 两个徽标都在，且顺序是 APK 在前；
  · 只有 apk 的仓库 → 只有 APK；
  · 只有 exe 的仓库 → 只有 EXE；
  · 没有发行版的仓库 → 一个徽标都不出现（不能凭空挂）；
  · 草稿发行版里的包不算（草稿别人装不到）；
  · 徽标没有把行撑出横向溢出（390 宽）。

用法：
    pnpm build && npx vite preview --port 4173
    xvfb-run -a python3 scripts/verify-pkgbadge.py
"""
import json
import re
import sys

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4173/'
OWNER = 'zjkl0330'

REPOS = [
    {
        'id': 1, 'name': 'ghx', 'full_name': f'{OWNER}/ghx',
        'owner': {'login': OWNER, 'avatar_url': ''},
        'private': False, 'visibility': 'public', 'archived': False, 'disabled': False,
        'description': '安卓与 Windows 客户端', 'language': 'TypeScript',
        'stargazers_count': 42, 'forks_count': 3,
        'pushed_at': '2026-12-08T10:00:00Z', 'updated_at': '2026-12-08T10:00:00Z',
        'created_at': '2025-06-01T08:00:00Z', 'default_branch': 'main',
        'permissions': {'admin': True, 'maintain': True, 'push': True, 'pull': True},
    },
    {
        'id': 2, 'name': 'both', 'full_name': f'{OWNER}/both',
        'owner': {'login': OWNER, 'avatar_url': ''},
        'private': False, 'visibility': 'public', 'archived': False, 'disabled': False,
        'description': '两个平台都有包', 'language': 'Kotlin',
        'stargazers_count': 10, 'forks_count': 1,
        'pushed_at': '2026-12-07T10:00:00Z', 'updated_at': '2026-12-07T10:00:00Z',
        'created_at': '2025-06-01T08:00:00Z', 'default_branch': 'main',
        'permissions': {'admin': True, 'maintain': True, 'push': True, 'pull': True},
    },
    {
        'id': 3, 'name': 'apkonly', 'full_name': f'{OWNER}/apkonly',
        'owner': {'login': OWNER, 'avatar_url': ''},
        'private': False, 'visibility': 'public', 'archived': False, 'disabled': False,
        'description': '只有安卓包', 'language': 'Dart',
        'stargazers_count': 8, 'forks_count': 0,
        'pushed_at': '2026-12-06T10:00:00Z', 'updated_at': '2026-12-06T10:00:00Z',
        'created_at': '2025-06-01T08:00:00Z', 'default_branch': 'main',
        'permissions': {'admin': True, 'maintain': True, 'push': True, 'pull': True},
    },
    {
        'id': 4, 'name': 'plain', 'full_name': f'{OWNER}/plain',
        'owner': {'login': OWNER, 'avatar_url': ''},
        'private': False, 'visibility': 'public', 'archived': False, 'disabled': False,
        'description': '没有发行版的普通仓库', 'language': 'Go',
        'stargazers_count': 5, 'forks_count': 0,
        'pushed_at': '2026-12-05T10:00:00Z', 'updated_at': '2026-12-05T10:00:00Z',
        'created_at': '2025-06-01T08:00:00Z', 'default_branch': 'main',
        'permissions': {'admin': True, 'maintain': True, 'push': True, 'pull': True},
    },
    {
        'id': 5, 'name': 'draftonly', 'full_name': f'{OWNER}/draftonly',
        'owner': {'login': OWNER, 'avatar_url': ''},
        'private': False, 'visibility': 'public', 'archived': False, 'disabled': False,
        'description': '包只在草稿里', 'language': 'Rust',
        'stargazers_count': 3, 'forks_count': 0,
        'pushed_at': '2026-12-04T10:00:00Z', 'updated_at': '2026-12-04T10:00:00Z',
        'created_at': '2025-06-01T08:00:00Z', 'default_branch': 'main',
        'permissions': {'admin': True, 'maintain': True, 'push': True, 'pull': True},
    },
]

# 每个仓库的发行版资产。键是 full_name。
ASSETS = {
    f'{OWNER}/ghx':      [('v1.9.1', False, ['ghx-1.9.1-debug.apk', 'ghx-1.9.1-win-x64.exe', 'source.tar.gz'])],
    f'{OWNER}/both':     [('v2.0.0', False, ['both.apk', 'both.exe'])],
    f'{OWNER}/apkonly':  [('v1.0.0', False, ['only.apk'])],
    f'{OWNER}/plain':    [('v0.1.0', False, ['readme.md'])],
    f'{OWNER}/draftonly': [('v0.0.1', True, ['hidden.apk', 'hidden.exe'])],
}

USER = {
    'login': OWNER, 'id': 1, 'name': '指尖可乐', 'type': 'User',
    'avatar_url': '', 'html_url': f'https://github.com/{OWNER}',
    'public_repos': 5, 'public_gists': 0, 'followers': 128, 'following': 12,
    'bio': None, 'company': None, 'location': None, 'blog': None,
    'created_at': '2025-03-01T08:00:00Z',
}


def rest_releases(full):
    out = []
    for i, (tag, draft, names) in enumerate(ASSETS.get(full, [])):
        out.append({
            'id': 1000 + i, 'tag_name': tag, 'name': tag, 'draft': draft,
            'prerelease': False, 'published_at': '2026-12-01T00:00:00Z',
            'html_url': f'https://github.com/{full}/releases/tag/{tag}',
            'assets': [
                {'id': 9000 + i * 10 + j, 'name': n, 'size': 1024, 'download_count': 0,
                 'content_type': 'application/octet-stream',
                 'browser_download_url': f'https://github.com/{full}/releases/download/{tag}/{n}'}
                for j, n in enumerate(names)
            ],
        })
    return out


def gql_payload(req_body):
    """按别名回答 GraphQL：别名 r0..rN 的顺序与请求里出现的顺序一致。"""
    q = req_body.get('query', '')
    aliases = re.findall(r'(r\d+):\s*repository\(owner:\s*"([^"]+)",\s*name:\s*"([^"]+)"\)', q)
    data = {}
    for alias, owner, name in aliases:
        full = f'{owner}/{name}'
        nodes = []
        for tag, draft, names in ASSETS.get(full, []):
            nodes.append({
                'isDraft': draft,
                'releaseAssets': {'nodes': [{'name': n} for n in names]},
            })
        data[alias] = {'releases': {'nodes': nodes}}
    return {'data': data}


def handle(route):
    req = route.request
    url = req.url
    # 只接管接口请求；页面本身、JS/CSS/字体一律放行。
    # 不加这一条，`**/*` 会把 index.html 也喂成 JSON，页面直接是 `{}`。
    if not (url.startswith('https://api.github.com') or url.endswith('/graphql')):
        route.fallback()
        return
    if url.endswith('/graphql'):
        body = gql_payload(req.post_data_json or {})
        route.fulfill(status=200, content_type='application/json',
                      headers={'access-control-allow-origin': '*'},
                      body=json.dumps(body))
        return
    path = re.sub(r'^https://api\.github\.com', '', url).split('?')[0]
    if path == '/user':
        body = USER
    elif path in ('/user/repos', '/user/starred'):
        body = REPOS
    elif path == '/notifications':
        body = []
    elif path == '/rate_limit':
        body = {'resources': {'core': {'limit': 5000, 'remaining': 4900, 'reset': 1793800000}}}
    elif re.match(r'^/repos/[^/]+/[^/]+/releases$', path):
        full = '/'.join(path.strip('/').split('/')[1:3])
        body = rest_releases(full)
    elif path.startswith('/repos/'):
        full = '/'.join(path.strip('/').split('/')[1:3])
        body = next((r for r in REPOS if r['full_name'] == full), REPOS[0])
    elif path.startswith('/users/'):
        body = USER if len(path.strip('/').split('/')) == 2 else []
    else:
        body = {}
    route.fulfill(
        status=200, content_type='application/json',
        headers={
            'access-control-allow-origin': '*',
            'access-control-expose-headers': (
                'x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, x-oauth-scopes, link'
            ),
            'x-ratelimit-limit': '5000',
            'x-ratelimit-remaining': '4900',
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
    pg.wait_for_timeout(3000)


def read_badges(pg):
    """读出每个仓库行上的徽标文本与 title。"""
    return pg.evaluate("""() => {
      const out = {};
      for (const row of document.querySelectorAll('.rows .row')) {
        const nameEl = row.querySelector('.row-name');
        if (!nameEl) continue;
        const badges = [...row.querySelectorAll('.badge.pkg')].map((b) => ({
          text: (b.textContent || '').trim(),
          title: b.getAttribute('title') || '',
        }));
        out[nameEl.textContent.trim()] = badges;
      }
      return out;
    }""")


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
        page.on('pageerror', lambda e: errors.append(f'pageerror: {e}'))
        page.route('**/*', handle)
        page.goto(BASE)
        page.wait_for_timeout(800)
        login(page)
        # 徽标是异步补的：等它落地，别用固定短等待判定「没有」
        page.wait_for_timeout(3500)

        badges = read_badges(page)
        print('\n[A] 徽标内容')
        ok(badges.get('ghx') is not None, 'ghx 行存在')
        ghx = [b['text'] for b in badges.get('ghx', [])]
        ok(ghx == ['APK', 'EXE'], 'ghx：APK + EXE，且 APK 在前', str(ghx))
        ok([b['text'] for b in badges.get('both', [])] == ['APK', 'EXE'],
           'both：APK + EXE', str(badges.get('both')))
        ok([b['text'] for b in badges.get('apkonly', [])] == ['APK'],
           'apkonly：只有 APK', str(badges.get('apkonly')))
        ok(badges.get('plain') == [], 'plain：没有发行版 → 一个徽标都不挂', str(badges.get('plain')))
        ok(badges.get('draftonly') == [], 'draftonly：包只在草稿里 → 不算', str(badges.get('draftonly')))

        print('\n[B] 徽标说明文字')
        titles = {b['text']: b['title'] for b in badges.get('ghx', [])}
        ok('APK' in titles.get('APK', ''), 'APK 徽标的 title 有说明', str(titles))
        ok('EXE' in titles.get('EXE', ''), 'EXE 徽标的 title 有说明', str(titles))

        print('\n[C] 版面')
        m = page.evaluate("""() => {
          const de = document.documentElement;
          return {
            scrollW: de.scrollWidth, clientW: de.clientWidth,
            ghxHasName: !!document.querySelector('.row-name'),
          };
        }""")
        ok(m['scrollW'] <= m['clientW'] + 1, '390 宽不横向溢出', f"{m['scrollW']} vs {m['clientW']}")
        ok(m['ghxHasName'], '仓库行正常渲染')

        print('\n[D] 无脚本错误')
        real = [e for e in errors if 'ResizeObserver' not in e]
        ok(not real, '没有 pageerror', '; '.join(real[:3]))

        page.screenshot(path='/workspace/ghx/docs/screenshots/pkgbadge-390.png', full_page=True)
        browser.close()

    print()
    if fails:
        print(f'✗ {len(fails)} 项未通过：')
        for f in fails:
            print('   -', f)
        sys.exit(1)
    print('✓ 仓库行的 APK / EXE 徽标全部通过')


if __name__ == '__main__':
    main()

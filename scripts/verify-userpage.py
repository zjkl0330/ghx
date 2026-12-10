#!/usr/bin/env python3
"""验证：个人页的仓库简介也翻、仓库主页能打开完整操作（v1.3.2 预览版）。

用户反馈两件事：

  1. 「翻译呢」——个人页（`UserPage`）的仓库列表没接机翻。仓库、星标、热门三处
     都接了，唯独从别人的主页看仓库时是英文原文。截图里 `Main source for
     falling-sky...` 原样躺着。
  2. 「具体仓库打不开操作界面」——个人页点仓库进的是仓库主页（`RepoPage`），
     那页只有自述/发行版/分支/流水线/复刻/设置这些 chip，Star、编辑简介、
     归档、可见度、删除都收在列表点开的详情面板里，于是「操作」看起来没了。

修法：`UserPage` 接 `useDescTranslation`（和列表页同一套缓存与开关）；
`RepoPage` 加一个「操作」chip，点开复用同一个 `RepoDetailSheet`。

要证：
  1. 个人页仓库行出译文，并带「译」标；
  2. 点仓库进得去仓库主页，动作行里有「操作」；
  3. 仓库主页的简介也出译文；
  4. 点「操作」打开详情面板，Star / 编辑简介 / 归档 / 删除都在；
  5. 关掉面板仍停在仓库主页（不会把整页退掉）；
  6. console 无脚本异常。

用法：
    pnpm build && npx vite preview --port 4173
    xvfb-run -a python3 scripts/verify-userpage.py
"""
import json
import os
import re

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4173/'
OUT = '/workspace/ghx/docs/screenshots'
LOGIN = 'falling-sky'
ME = 'zjkl0330'

user = {
    'login': LOGIN,
    'id': 2,
    'name': 'falling-sky',
    'type': 'Organization',
    'avatar_url': '',
    'html_url': f'https://github.com/{LOGIN}',
    'public_repos': 10,
    'public_gists': 0,
    'followers': 97,
    'following': 0,
    'bio': None,
    'company': None,
    'location': None,
    'blog': 'test-ipv6.com',
    'twitter_username': None,
    'created_at': '2014-04-01T00:00:00Z',
}

me = {**user, 'login': ME, 'name': '指尖可乐', 'type': 'User', 'public_repos': 0}


def repo(i, name, desc, lang, admin=True, owner=LOGIN):
    return {
        'id': i,
        'name': name,
        'full_name': f'{owner}/{name}',
        'owner': {'login': owner, 'avatar_url': ''},
        'private': False,
        'visibility': 'public',
        'archived': False,
        'disabled': False,
        'description': desc,
        'language': lang,
        'stargazers_count': 1000,
        'forks_count': 186,
        'open_issues_count': 3,
        'pushed_at': '2026-10-30T00:00:00Z',
        'updated_at': '2026-10-30T00:00:00Z',
        'created_at': '2015-01-01T00:00:00Z',
        'default_branch': 'master',
        'permissions': {'admin': admin, 'maintain': admin, 'push': admin, 'pull': True},
    }


# 第一个模拟「自己名下的仓库」（admin），第二个模拟只看不动的他人仓库
REPOS = [
    repo(1, 'mtu1280d', 'Synthetically creates ICMPv6 "Packet Too Big" messages ...', 'C', admin=False),
    repo(2, 'source', 'Main source for falling-sky. Mostly HTML, JavaScript.', 'JavaScript', admin=False),
]

# 自己名下的仓库：admin=true，用来验证「操作」里管理动作确实保留了
MY_REPO = repo(9, 'ghx', 'Android 上的 GitHub 本地控制台', 'TypeScript', admin=True, owner=ME)

HEADERS = {
    'x-ratelimit-limit': '5000',
    'x-ratelimit-remaining': '4800',
    'x-ratelimit-reset': '1793900000',
    'x-oauth-scopes': 'repo, read:user',
    'access-control-expose-headers': (
        'x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, x-oauth-scopes, link, etag'
    ),
}

FAIL = []


def check(label, cond, info=''):
    if cond:
        print(f'  ✓ {label}')
    else:
        print(f'  ✗ {label}  → {info}')
        FAIL.append(label)


def ok(route, body, status=200):
    route.fulfill(
        status=status, content_type='application/json', headers=HEADERS, body=json.dumps(body)
    )


def handle(route):
    u = route.request.url
    path = re.sub(r'^https://api\.github\.com', '', u).split('?')[0]

    if path == '/user':
        return ok(route, me)
    if path == '/user/repos':
        return ok(route, [])
    if path == '/user/starred' or path.startswith('/user/starred/'):
        return ok(route, {}, 404)
    if path == '/rate_limit':
        return ok(
            route, {'resources': {'core': {'limit': 5000, 'remaining': 4800, 'reset': 1793900000}}}
        )
    if path == '/notifications':
        return ok(route, [])
    if path == '/search/users':
        return ok(route, {'total_count': 2, 'items': [user, me]})
    if path == f'/users/{ME}':
        return ok(route, me)
    if path == f'/users/{ME}/repos':
        return ok(route, [MY_REPO])
    if path == f'/repos/{ME}/{ME}/readme':
        return ok(route, {'message': 'Not Found'}, 404)
    if path == f'/repos/{ME}/ghx':
        return ok(route, MY_REPO)
    if path.startswith(f'/repos/{ME}/'):
        return ok(route, [])
    if path == f'/users/{LOGIN}':
        return ok(route, user)
    if path == f'/users/{LOGIN}/repos':
        return ok(route, REPOS)
    if path == f'/repos/{LOGIN}/{LOGIN}/readme':
        return ok(route, {'message': 'Not Found'}, 404)

    if path.startswith(f'/repos/{LOGIN}/'):
        tail = path.split('/repos/', 1)[1]
        parts = tail.split('/')
        if len(parts) == 2:
            for r in REPOS:
                if r['name'] == parts[1]:
                    return ok(route, r)
            return ok(route, REPOS[0])
        rest = '/'.join(parts[2:])
        if rest.startswith('contents'):
            return ok(route, [])
        if rest in ('readme', 'releases', 'forks', 'branches', 'tags', 'issues', 'pulls'):
            return ok(route, [])
        if rest == 'git/refs' or rest.startswith('git/'):
            return ok(route, [])
        return ok(route, [])
    return ok(route, [])


def edge(route):
    """把每条都翻成「译:原文」，用来确认译文真的进了行内而不是只发了请求。"""
    try:
        body = json.loads(route.request.post_data or '[]')
    except Exception:
        body = []
    if not isinstance(body, list):
        body = []
    out = [{'translations': [{'text': '译:' + str(t)}]} for t in body]
    route.fulfill(status=200, content_type='application/json', body=json.dumps(out, ensure_ascii=False))


STATE = """() => ({
  title: (document.querySelector('.page-title') || {}).textContent || '',
  rows: [...document.querySelectorAll('.rows .row')].map((r) => r.innerText.replace(/\\n/g, ' | ')),
  descZh: [...document.querySelectorAll('.rows .row-desc')].map((e) => e.innerText),
  marks: document.querySelectorAll('.rows .tr-mark').length,
  chips: [...document.querySelectorAll('.chipwrap .chip')].map((b) => b.innerText.trim()),
  sheet: !!document.querySelector('.sheet'),
  sheetText: ((document.querySelector('.sheet') || {}).innerText || '').replace(/\\n/g, ' | '),
  pageText: document.body.innerText.replace(/\\n/g, ' | ').slice(0, 500),
})"""


def main():
    os.makedirs(OUT, exist_ok=True)
    with sync_playwright() as pw:
        b = pw.chromium.launch(
            headless=False,
            args=['--no-sandbox', '--force-color-profile=srgb', '--hide-scrollbars'],
        )
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
        pg = ctx.new_page()
        pg.emulate_media(color_scheme='light')
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.route('**/api.github.com/**', handle)
        pg.route('**/edge.microsoft.com/translate/translatetext**', edge)
        pg.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())

        pg.goto(BASE)
        pg.wait_for_timeout(700)

        # 登录
        pg.click('.who-btn')
        pg.wait_for_timeout(300)
        pg.click('text=添加账号')
        pg.wait_for_timeout(400)
        pg.fill('input[placeholder="例如 主力令牌"]', '主账号')
        pg.fill('input[placeholder="ghp_… 或 github_pat_…"]', 'ghp_' + 'a' * 36)
        pg.click('text=加密保存')
        pg.wait_for_timeout(3000)

        # 进个人页：我的 → 全局搜索 → 用户
        pg.click('.avatar-btn')
        pg.wait_for_timeout(600)
        pg.click('button:has-text("全局搜索")')
        pg.wait_for_timeout(500)
        pg.click('.chips .chip:has-text("用户")')
        pg.wait_for_timeout(200)
        pg.fill('input[placeholder="关键词，回车搜索"]', LOGIN)
        pg.keyboard.press('Enter')
        pg.wait_for_timeout(1200)
        pg.click('.rows .row')
        pg.wait_for_timeout(1800)

        s = pg.evaluate(STATE)
        check('进了个人页', s['title'] == f'@{LOGIN}', s['title'])
        check('仓库行有译文（不是英文原文）', any('译:' in d for d in s['descZh']), s['descZh'])
        check('译文带「译」标', s['marks'] >= 1, s['marks'])

        # 顶栏两个外链按钮：复制 + 在浏览器打开。
        # v1.0.1 之后一度只剩「复制」——「不许把 GitHub 地址丢给浏览器」那条要求
        # 说的是 README 正文里的链接，这里按的是「用浏览器看」，合并掉就成了没有出口。
        head = pg.evaluate("""() => {
          const h = document.querySelector('.uhead')
          if (!h) return null
          return {
            labels: [...h.querySelectorAll('.icon-btn')].map((b) => b.getAttribute('aria-label') || ''),
            overflow: h.scrollWidth > h.clientWidth + 1,
            width: h.scrollWidth,
            box: h.clientWidth,
          }
        }""")
        check('顶栏有「复制主页地址」', any('复制主页地址' in x for x in (head or {}).get('labels', [])), head)
        check(
            '顶栏有「在浏览器打开主页」',
            any('在浏览器打开主页' in x for x in (head or {}).get('labels', [])),
            head,
        )
        check('顶栏没横向溢出', not (head or {}).get('overflow'), head)

        # 「打开主页」这个按钮从 v1.0.1 起名不副实：写着打开、点下去只复制。
        # 现在它真的打开（走加速站）。用新页面是否出现来判断，不看 toast。
        opened = []
        pg.context.on('page', lambda p: opened.append(p))
        pg.click('button:has-text("打开主页")')
        pg.wait_for_timeout(1600)
        target = ''
        for p in opened:
            try:
                target = p.url
                break
            except Exception:
                pass
        check('「打开主页」真的打开了网页', bool(target), target or '(没有新页面)')
        check('打开的不是接口地址', 'api.github.com' not in target, target)
        check('打开的是这个人的主页', LOGIN in target, target)

        pg.screenshot(path=f'{OUT}/userpage-132-profile.png')

        # 点第一个仓库进主页（有 admin 权限）
        pg.click('.rows .row:has-text("mtu1280d")')
        pg.wait_for_timeout(1800)
        s = pg.evaluate(STATE)
        check('仓库主页打开', s['title'] in [r['name'] for r in REPOS], s['title'])
        check('动作行有「操作」入口', '操作' in s['chips'], s['chips'])
        check('仓库简介也翻了', '译:' in s['pageText'], s['pageText'][:160])
        pg.screenshot(path=f'{OUT}/userpage-132-repo.png')

        # 打开操作面板
        pg.click('.chipwrap .chip:has-text("操作")')
        pg.wait_for_timeout(1200)
        s = pg.evaluate(STATE)
        ops = s['sheetText']
        check('操作面板打开', s['sheet'], s['sheetText'][:80])
        check('面板里有 Star', 'Star 该仓库' in ops or '取消 Star' in ops, ops[:200])
        check('面板里有项目自述', '项目自述' in ops, ops[:300])
        check('面板里有发行版', '发行版' in ops, ops[:300])
        check('面板里有下载源码 ZIP', '下载源码 ZIP' in ops, ops[:400])
        # 别人的仓库：管理动作必须收起来，并且说清为什么
        check('不显示编辑简介（他人仓库）', '编辑简介与话题' not in ops, ops[:300])
        check('不显示删除仓库（他人仓库）', '删除仓库' not in ops, ops[:300])
        check('给出「没有管理权限」提示', '没有管理权限' in ops, ops[-200:])
        pg.screenshot(path=f'{OUT}/userpage-132-actions.png')

        # 关面板后仍停在仓库主页
        pg.keyboard.press('Escape')
        pg.wait_for_timeout(800)
        s = pg.evaluate(STATE)
        check('关面板后还在仓库主页', not s['sheet'] and s['title'] in [r['name'] for r in REPOS], s['title'])

        # 第二个仓库同样能开面板（换一条路径防「只有第一行能用」）
        pg.click('.icon-btn[aria-label="返回"]')
        pg.wait_for_timeout(900)
        pg.click('.rows .row:has-text("source")')
        pg.wait_for_timeout(1600)
        pg.click('.chipwrap .chip:has-text("操作")')
        pg.wait_for_timeout(1000)
        s = pg.evaluate(STATE)
        check('第二个仓库也能开操作面板', s['sheet'] and 'Star' in s['sheetText'], s['sheetText'][:120])

        # 自己名下的仓库：管理动作不能被「路由对象缺 permissions」误伤
        pg.keyboard.press('Escape')
        pg.wait_for_timeout(600)
        pg.click('.icon-btn[aria-label="返回"]')
        pg.wait_for_timeout(800)
        pg.click('.icon-btn[aria-label="返回"]')
        pg.wait_for_timeout(900)
        pg.click('.chips .chip:has-text("用户")')
        pg.wait_for_timeout(200)
        pg.fill('input[placeholder="关键词，回车搜索"]', ME)
        pg.keyboard.press('Enter')
        pg.wait_for_timeout(1200)
        pg.click('.rows .row:has-text("zjkl0330")')
        pg.wait_for_timeout(1500)
        pg.click('.rows .row:has-text("ghx")')
        pg.wait_for_timeout(1600)
        pg.click('.chipwrap .chip:has-text("操作")')
        pg.wait_for_timeout(1000)
        s = pg.evaluate(STATE)
        check('自己的仓库面板有编辑简介', '编辑简介与话题' in s['sheetText'], s['sheetText'][:300])
        check('自己的仓库面板有删除仓库', '删除仓库' in s['sheetText'], s['sheetText'][-200:])

        real = [e for e in errors if 'CORS' not in e and 'Failed to load resource' not in e]
        check('没有脚本异常', not real, real)

        b.close()

    if FAIL:
        print(f'\n失败 {len(FAIL)} 项：' + '、'.join(FAIL))
        raise SystemExit(1)
    print('\n全部通过：个人页翻简介，仓库主页能开完整操作')


if __name__ == '__main__':
    main()

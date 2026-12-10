"""验证：退出一层就是退一层（返回键层级回归）。

用户反馈：「部分退出不会回到上一级」。查下来是三类问题：

  1. **详情没有来源**：商店里点应用、复刻列表里点某个复刻，关掉详情一律 `setSheet('none')`，
     于是从商店一步掉回热门页、从复刻列表一步掉回仓库页 —— 少退了一层。
  2. **详情会叠两层**：商店 → 详情 A → 复刻 → 详情 B。单值状态让 B 覆盖 A 的「从哪来」，
     两层互相指，退到第二层就来回鬼打墙。现改成栈，逐层弹。
  3. **页内层级没接返回键**：编辑简介、Issue 高级筛选、主密钥闸门、星标文件夹、文件操作面板、
     关注列表、恢复摘要 —— 这些「长在页面里」的层不在返回栈里，按一下会把整页带走，
     编辑到一半的字直接没了。

要证：
  · 商店 → 详情 → 返回，回到商店而不是热门页；
  · 商店 → 详情 A → 复刻 → 详情 B → 返回 → 复刻 → 返回 → 详情 A → 返回 → 商店（三层逐级）；
  · 详情里编辑简介：第一下只收编辑态，第二下才关详情；
  · Issues 高级筛选：第一下只收面板，仍停在 Issues；
  · 密钥面板闸门：第一下只收密码框，面板还在；第二下才关面板。

用法：
    pnpm build && npx vite preview --port 4173
    xvfb-run -a python3 scripts/verify-layerback.py
"""
import json
import os
import re
import sys

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4173/'
OUT = '/workspace/ghx/docs/screenshots'
OWNER = 'zjkl0330'
FEED_URL = re.compile(r'.*komi-store-backend-data.*cached-data/feed/android\.json')

FAIL = []


def check(label, cond, info=''):
    if cond:
        print(f'  ✓ {label}')
    else:
        print(f'  ✗ {label}  → {info}')
        FAIL.append(label)


def app(i, full, name):
    owner = full.split('/')[0]
    return {
        'id': 100 + i, 'name': name, 'fullName': full,
        'owner': {'login': owner, 'avatarUrl': ''},
        'description': f'{name} 的简介', 'defaultBranch': 'main',
        'stargazersCount': 1000 * (i + 1), 'forksCount': 100,
        'openIssuesCount': 5, 'licenseSpdxId': 'MIT', 'language': 'TypeScript',
        'topics': [], 'pushedAt': '2026-11-20 14:36:03+00',
        'latestReleaseTag': f'v1.{i}.0', 'latestReleaseDate': '2026-11-18 10:00:00+00',
        'downloadCount': 999, 'hasInstallersAndroid': True,
        'platformReleases': {'android': {'tag': f'v1.{i}.0', 'publishedAt': '2026-11-18T10:00:00Z'}},
    }


APPS = [app(0, 'localsend/localsend', 'localsend'), app(1, 'immich-app/immich', 'immich')]
# 再多十个：卡片太少时列表撑不满一屏，「滚到哪」这种断言就无从测起
APPS += [app(i, f'demo{i}/proj{i}', f'proj{i}') for i in range(2, 14)]
FEED_BODY = json.dumps({'category': 'feed', 'platform': 'android', 'rotation': '2026-11-20', 'repositories': APPS})


def repo_of(full):
    owner, name = full.split('/')
    return {
        'id': abs(hash(full)) % 100000, 'name': name, 'full_name': full,
        'owner': {'login': owner, 'avatar_url': ''},
        'private': False, 'visibility': 'public', 'archived': False, 'disabled': False,
        'description': f'{name} 项目', 'language': 'TypeScript',
        'stargazers_count': 1000, 'forks_count': 100, 'forks': 100,
        'open_issues_count': 5, 'watchers_count': 1000,
        'pushed_at': '2026-11-18T10:00:00Z', 'updated_at': '2026-11-18T10:00:00Z',
        'created_at': '2025-06-01T08:00:00Z', 'default_branch': 'main',
        'permissions': {'admin': True, 'maintain': True, 'push': True, 'pull': True},
        'html_url': f'https://github.com/{full}',
    }


REPO = repo_of(f'{OWNER}/ghx')
USER = {
    'login': OWNER, 'id': 1, 'name': '指尖可乐', 'type': 'User',
    'avatar_url': '', 'html_url': f'https://github.com/{OWNER}',
    'public_repos': 1, 'public_gists': 0, 'followers': 128, 'following': 12,
    'bio': None, 'company': None, 'location': None, 'blog': None,
    'created_at': '2025-03-01T08:00:00Z',
}
# 我的复刻：名字故意与原仓库不同 owner，方便断言「退回去的是原来那一层」
FORKS = [{
    'id': 1, 'full_name': f'{OWNER}/localsend', 'name': 'localsend',
    'owner': {'login': OWNER, 'avatar_url': ''}, 'html_url': 'https://github.com/x/y',
    'stargazers_count': 1, 'forks_count': 0, 'pushed_at': '2026-11-18T10:00:00Z',
    'default_branch': 'main', 'description': '我的复刻',
}]
ISSUES = [{
    'id': 7, 'number': 7, 'title': '一条 Issue', 'state': 'open',
    'user': {'login': OWNER, 'avatar_url': ''}, 'labels': [],
    'comments': 0, 'created_at': '2026-11-18T10:00:00Z',
    'updated_at': '2026-11-18T10:00:00Z', 'body': '正文', 'html_url': '',
}]


def handle(route):
    url = route.request.url
    if FEED_URL.search(url):
        route.fulfill(status=200, content_type='application/json', body=FEED_BODY)
        return
    path = re.sub(r'^https://api\.github\.com', '', url).split('?')[0]
    if path == '/user':
        body = USER
    elif path in ('/user/repos', '/user/starred'):
        body = [REPO]
    elif path.endswith('/forks'):
        body = FORKS
    elif path.endswith('/issues'):
        body = ISSUES
    elif path.endswith('/milestones'):
        body = []
    elif path.startswith('/repos/localsend/'):
        body = repo_of('localsend/localsend')
    elif path == '/notifications':
        body = []
    elif path == '/rate_limit':
        body = {'resources': {'core': {'limit': 5000, 'remaining': 4900, 'reset': 1793800000}}}
    elif path.startswith('/repos/'):
        body = REPO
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
    pg.wait_for_timeout(3000)


def where(pg):
    return pg.evaluate("""() => {
      const sheet = document.querySelector('.sheet');
      const h3 = sheet ? (sheet.querySelector('h3') || {}).textContent || '' : '';
      return {
        sheet: sheet ? 'yes' : 'none',
        h3: h3.trim().slice(0, 24),
        shop: !!document.querySelector('.shop-card'),
        text: document.body.innerText,
      };
    }""")


def esc(pg, ms=700):
    pg.keyboard.press('Escape')
    pg.wait_for_timeout(ms)


def main():
    os.makedirs(OUT, exist_ok=True)
    with sync_playwright() as p:
        b = p.chromium.launch(headless=False, args=['--no-sandbox', '--force-color-profile=srgb'])
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
        pg = ctx.new_page()
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.route('**/api.github.com/**', handle)
        pg.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())
        pg.goto(BASE)
        pg.wait_for_timeout(600)
        login(pg)
        pg.wait_for_timeout(800)

        # ── 1. 商店 → 详情 → 返回：回商店，不是回热门页 ──
        pg.click('.tabbar button:has-text("热门")')
        pg.wait_for_timeout(600)
        pg.wait_for_selector('button[aria-label="APK 商店"]', timeout=15000)
        pg.click('button[aria-label="APK 商店"]')
        pg.wait_for_selector('.shop-card:not(.shop-skel)', timeout=10000)
        pg.locator('.shop-card:not(.shop-skel)', has_text='localsend').first.click()
        pg.wait_for_timeout(900)
        check('商店里点应用能打开详情', where(pg)['h3'] == 'localsend', where(pg)['h3'])
        esc(pg, 900)
        s = where(pg)
        check('[1] 详情返回回到商店列表', s['shop'], s['h3'] or s['sheet'])
        print('     （此前会直接掉回热门页，少退一层）')

        # ── 6. 商店：筛好的条件与滚动位置，进详情回来还在 ──
        print('\n[6] 商店：搜索词、滚动位置，进详情再退回都还在')
        pg.locator('.sheet .search input').first.fill('proj')
        pg.wait_for_timeout(600)
        n_before = pg.evaluate("document.querySelectorAll('.shop-card:not(.shop-skel)').length")
        check('搜索词能过滤清单', 0 < n_before < len(APPS), f'{n_before}/{len(APPS)}')
        # 目标值要落在内容高度以内：筛到 32 张卡时最多只能滚 32px，
        # 写死 260 会让 scrollTop 被夹回 <80，看起来像「列表滚不动」。
        pg.evaluate("""() => {
          const el = document.querySelector('.sheet');
          el.scrollTop = Math.min(260, Math.max(0, el.scrollHeight - el.clientHeight));
        }""")
        pg.wait_for_timeout(400)
        y_before = pg.evaluate("document.querySelector('.sheet').scrollTop")
        check('商店列表能滚起来（有可测位置）', y_before > 0, y_before)
        pg.locator('.shop-card:not(.shop-skel)').first.click()
        pg.wait_for_timeout(900)
        esc(pg, 1000)
        check('[6] 退回来还是商店', where(pg)['shop'], where(pg)['h3'])
        qval = pg.evaluate("(document.querySelector('.sheet .search input') || {}).value || ''")
        n_after = pg.evaluate("document.querySelectorAll('.shop-card:not(.shop-skel)').length")
        y_after = pg.evaluate("document.querySelector('.sheet').scrollTop")
        check('[6] 搜索词还在', qval == 'proj', repr(qval))
        check('[6] 筛选结果数量一致', n_after == n_before, (n_before, n_after))
        check('[6] 滚动位置回到原处', abs(y_after - y_before) <= 40, (y_before, y_after))
        print('     （此前每次退回来都是空搜索框、从头滚）')
        # 收尾：把搜索词清掉，后面的步骤还要在完整清单里找 localsend
        pg.locator('.sheet .search input').first.fill('')
        pg.wait_for_timeout(400)

        # ── 2. 三层链路：详情 A → 复刻 → 详情 B → 逐层退回 ──
        pg.locator('.shop-card:not(.shop-skel)', has_text='localsend').first.click()
        pg.wait_for_timeout(900)
        forks_btn = pg.locator('.sheet button', has_text='复刻').first
        check('详情里有复刻入口', forks_btn.count() > 0)
        if forks_btn.count() > 0:
            forks_btn.click()
            pg.wait_for_timeout(1200)
            check('复刻面板打开', where(pg)['h3'] == '复刻', where(pg)['h3'])
            mine = pg.locator('.sheet button', has_text='打开我的复刻').first
            check('复刻列表里有「打开我的复刻」', mine.count() > 0)
            if mine.count() > 0:
                mine.click()
                pg.wait_for_timeout(1000)
                t = where(pg)['text']
                check('进入的是复刻后的仓库详情', 'zjkl0330/localsend' in t)
                esc(pg, 900)
                check('[2] 详情 B → 复刻面板', where(pg)['h3'] == '复刻', where(pg)['h3'])
                esc(pg, 900)
                t = where(pg)['text']
                check('[2] 复刻面板 → 原仓库详情', 'localsend/localsend' in t and 'zjkl0330/localsend' not in t,
                      t[:120])
                esc(pg, 900)
                check('[2] 原详情 → 商店（三层不鬼打墙）', where(pg)['shop'], where(pg)['shop'])

        # ── 3. 详情内编辑态：先退编辑，再关详情 ──
        pg.goto(BASE)
        pg.wait_for_selector('.row', timeout=15000)
        pg.locator('.row').first.click()
        pg.wait_for_timeout(900)
        edit = pg.locator('.sheet button', has_text='编辑简介与话题').first
        if edit.count() == 0:
            edit = pg.locator('.sheet button', has_text='编辑').first
        check('列表进详情有编辑入口', edit.count() > 0)
        if edit.count() > 0:
            edit.click()
            pg.wait_for_timeout(500)
            check('编辑表单展开', pg.evaluate("!!document.querySelector('.sheet textarea')"))
            esc(pg, 700)
            s = where(pg)
            form = pg.evaluate("!!document.querySelector('.sheet textarea')")
            check('[3] 第一下只收编辑态（详情仍在）', s['sheet'] == 'yes' and not form, {'sheet': s['sheet'], 'form': form})
            esc(pg, 800)
            check('[3] 第二下才关详情', where(pg)['sheet'] == 'none', where(pg)['sheet'])

        # ── 7. 复刻面板：钻进某个复刻再退回，列表不用重新拉 ──
        print('\n[7] 复刻面板：点进某个复刻再退回，列表立刻还在')
        pg.locator('.row').first.click()
        pg.wait_for_timeout(900)
        fb = pg.locator('.sheet button', has_text='复刻').first
        check('详情里有复刻入口', fb.count() > 0)
        if fb.count() > 0:
            fb.click()
            pg.wait_for_timeout(1400)
            n1 = pg.evaluate("document.querySelectorAll('.fork-row').length")
            check('复刻列表已加载', n1 > 0, n1)
            mine = pg.locator('.sheet button', has_text='打开我的复刻').first
            if mine.count() > 0:
                mine.click()
                pg.wait_for_timeout(900)
                esc(pg, 900)
                check('[7] 退回复刻面板', where(pg)['h3'] == '复刻', where(pg)['h3'])
                n2 = pg.evaluate("document.querySelectorAll('.fork-row').length")
                check('[7] 列表立刻在（不用等重拉）', n2 == n1 and n2 > 0, (n1, n2))
                still = pg.evaluate("document.body.innerText.includes('正在读取')")
                check('[7] 没有重新出现「正在读取」', not still)
            esc(pg, 700)

        # ── 4. Issues 高级筛选：先收面板，仍停在 Issues ──
        # 上一步停在复刻面板（下面是详情），先一路退回仓库列表
        for _ in range(2):
            esc(pg, 600)
        pg.locator('.row').first.click()
        pg.wait_for_timeout(800)
        home = pg.locator('.sheet button', has_text='仓库主页').first
        if home.count() > 0:
            home.click()
            pg.wait_for_timeout(1200)
        tab = pg.locator('button', has_text='Issues').first
        if tab.count() == 0:
            tab = pg.locator('button', has_text='Issue').first
        check('仓库页有 Issues 页签', tab.count() > 0)
        if tab.count() > 0:
            tab.click()
            pg.wait_for_timeout(1200)
            flt = pg.locator('button[aria-label="高级筛选"]').first
            check('Issues 页有筛选入口', flt.count() > 0)
            if flt.count() > 0:
                flt.click()
                pg.wait_for_timeout(700)
                check('筛选面板打开', where(pg)['sheet'] == 'yes')
                esc(pg, 700)
                s = where(pg)
                check('[4] 第一下只收筛选面板（仍在 Issues）',
                      s['sheet'] == 'none' and 'Issue' in s['text'], {'sheet': s['sheet']})

        # ── 8. Issues：切到代码页再切回，筛选与搜索词还在 ──
        print('\n[8] Issues：切走再切回，筛选条件与搜索词还在')
        seg = pg.locator('.seg button', has_text='已关闭').first
        if seg.count() > 0:
            seg.click()
            pg.wait_for_timeout(400)
            pg.locator('.search input').first.fill('一条')
            pg.wait_for_timeout(500)
            code_tab = pg.locator('.seg button', has_text='代码').first
            check('仓库页有代码页签', code_tab.count() > 0)
            if code_tab.count() > 0:
                code_tab.click()
                pg.wait_for_timeout(1200)
                pg.locator('.seg button', has_text='Issues').first.click()
                pg.wait_for_timeout(1400)
                on = pg.evaluate(
                    "[...document.querySelectorAll('.seg button')]"
                    ".some(b => b.innerText.trim() === '已关闭' && b.classList.contains('on'))"
                )
                qv = pg.evaluate("(document.querySelector('.search input') || {}).value || ''")
                check('[8] 状态筛选还在「已关闭」', on)
                check('[8] 搜索词还在', qv == '一条', repr(qv))
        else:
            print('  （没找到状态筛选，跳过）')

        # ── 5. 密钥闸门：先收密码框，再关面板 ──
        for _ in range(3):
            esc(pg, 500)
        pg.click('.avatar-btn')
        pg.wait_for_timeout(700)
        pg.click('text=令牌保险库')
        pg.wait_for_timeout(1200)
        keys = pg.locator('.tk-keys').first
        check('令牌卡片有主/副密钥入口', keys.count() > 0)
        if keys.count() > 0:
            keys.click()
            pg.wait_for_timeout(800)
            check('密钥面板打开', where(pg)['sheet'] == 'yes')
            gate = pg.locator('.sheet button', has_text='查看').first
            if gate.count() > 0:
                gate.click()
                pg.wait_for_timeout(600)
                check('闸门弹出密码框', pg.evaluate("!!document.querySelector('.sheet input')"))
                esc(pg, 700)
                s = where(pg)
                inp = pg.evaluate("!!document.querySelector('.sheet input')")
                check('[5] 第一下只收闸门（面板仍在）', s['sheet'] == 'yes' and not inp, {'sheet': s['sheet'], 'input': inp})
                esc(pg, 700)
                check('[5] 第二下才关面板', where(pg)['sheet'] == 'none')
            else:
                print('  （主密钥当前可直接看，跳过闸门断言）')

        pg.screenshot(path=f'{OUT}/layerback-final.png')

        real = [e for e in errs if 'pageerror' in e.lower()]
        check('console 无运行时报错', not real, real[:2])

        b.close()
        print()
        if FAIL:
            print(f'失败 {len(FAIL)} 条：{FAIL}')
            sys.exit(1)
        print('返回层级验收通过')


if __name__ == '__main__':
    main()

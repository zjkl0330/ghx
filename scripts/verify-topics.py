#!/usr/bin/env python3
"""验证：看板「有话题」不再是一个查不到人的数字（v1.7.1）。

用户原话：「我找不到数据看板中两个有话题的仓库」。

看板的「仓库构成」里有三格：已归档 / 有话题 / 90 天没动。归档那格能点进
归档档，有话题那格只是个数字 —— 知道有两个仓库收拾过，却翻不出来是哪两个。
这一层要证：

  1. 「有话题 N」的 N 与真实条数一致，且带可点的箭头；
  2. 默认收起，点一下才摊开（不占版面）；
  3. 展开后逐条列出仓库全名，按最近推送排序；
  4. 每行露前 3 个话题，其余折成 +N —— 十个话题不能把行撑成三行；
  5. 再点一次收起，列表消失；
  6. 点某一行能进仓库详情，返回后还在看板；
  7. 手表 227 宽下不横向溢出；
  8. 一个话题都没有时，格子不可点、点了也不展开；
  9. 回到仓库列表，搜话题名能命中该仓库（看板给的线索要走得通）；
 10. 全程无脚本异常。

用法：
    pnpm build && npx vite preview --port 4173
    xvfb-run -a python3 scripts/verify-topics.py
"""
import importlib.util
import json
import os
import re

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4173/'
OUT = '/workspace/ghx/docs/screenshots'
OWNER = 'zjkl0330'

_here = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('va', os.path.join(_here, 'verify-apkstore.py'))
va = importlib.util.module_from_spec(spec)
spec.loader.exec_module(va)

FAIL = []


def check(label, cond, info=''):
    if cond:
        print(f'  ✓ {label}')
    else:
        print(f'  ✗ {label}  → {info}')
        FAIL.append(label)


def mk(repo_id, name, pushed, topics=None, archived=False, private=False, desc='示例仓库'):
    return {
        'id': repo_id,
        'name': name,
        'full_name': f'{OWNER}/{name}',
        'owner': {'login': OWNER, 'avatar_url': ''},
        'private': private,
        'visibility': 'private' if private else 'public',
        'archived': archived,
        'disabled': False,
        'description': desc,
        'language': 'TypeScript',
        'stargazers_count': repo_id,
        'forks_count': 0,
        'open_issues_count': 0,
        'pushed_at': pushed,
        'updated_at': pushed,
        'created_at': '2025-06-01T08:00:00Z',
        'default_branch': 'main',
        'permissions': {'admin': True, 'maintain': True, 'push': True, 'pull': True},
        **({'topics': topics} if topics is not None else {}),
    }


CASE_STUDY = [
    'android-security', 'bootloader', 'case-study', 'firmware-analysis',
    'mediatek', 'mt6893', 'mtk', 'oppo', 'reverse-engineering', 'secure-boot',
]
ABB = ['abb', 'graduation-project', 'industrial-robot', 'palletizing', 'rapid', 'robotstudio']

# 两个有话题（推送时间一前一后）、一个归档、三个普通
REPOS = [
    mk(1, 'mtk-secureboot-case-study', '2026-12-01T10:00:00Z', CASE_STUDY),
    mk(2, 'abb-spray-pallet-station', '2026-11-20T10:00:00Z', ABB),
    mk(3, 'ghx', '2026-11-28T10:00:00Z'),
    mk(4, 'old-blog', '2025-01-01T10:00:00Z', archived=True),
    mk(5, 'vault', '2026-11-10T10:00:00Z', private=True),
    mk(6, 'niuma', '2026-11-05T10:00:00Z'),
]
NO_TOPICS = [r for r in REPOS if not r.get('topics')]

USER = {
    'login': OWNER, 'id': 1, 'name': '指尖可乐', 'type': 'User',
    'avatar_url': '', 'html_url': f'https://github.com/{OWNER}',
    'public_repos': 5, 'public_gists': 0, 'followers': 128, 'following': 12,
    'bio': None, 'company': None, 'location': None, 'blog': None,
    'created_at': '2025-03-01T08:00:00Z',
}

STATE = {'repos': REPOS}


def handle(route):
    path = re.sub(r'^https://api\.github\.com', '', route.request.url).split('?')[0]
    if path == '/user':
        body = USER
    elif path == '/user/repos':
        body = STATE['repos']
    elif path == '/notifications':
        body = []
    elif path == '/rate_limit':
        body = {'resources': {'core': {'limit': 5000, 'remaining': 4900, 'reset': 1793800000}}}
    elif path.startswith('/users/') and path.endswith('/events'):
        body = []
    elif path.startswith('/users/'):
        body = USER if len(path.strip('/').split('/')) == 2 else []
    elif path.startswith('/repos/'):
        body = STATE['repos'][0] if '/contents' not in path else []
    else:
        body = {}
    route.fulfill(
        status=200,
        content_type='application/json',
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


def open_dash(pg):
    pg.click('.avatar-btn')
    pg.wait_for_selector('.linkrow', timeout=8000)
    pg.wait_for_timeout(400)
    pg.locator('.linkrow', has_text='数据看板').first.click()
    pg.wait_for_selector('.dash-facts', timeout=15000)
    pg.wait_for_timeout(600)


SNAP = """() => {
  const fact = document.querySelector('.dash-facts button.dash-fact');
  const rows = [...document.querySelectorAll('.dash-topic')].map((n) => ({
    name: (n.querySelector('.dash-topic-main b') || {}).textContent || '',
    tags: [...n.querySelectorAll('.dash-topic-tags em')].map((e) => e.textContent.trim()),
  }));
  return {
    fact: fact ? fact.innerText.trim() : null,
    count: fact ? (fact.querySelector('b') || {}).textContent : null,
    label: fact ? (fact.querySelector('span') || {}).textContent : null,
    disabled: fact ? fact.disabled : null,
    expanded: fact ? fact.getAttribute('aria-expanded') : null,
    rows,
    width: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  };
}"""


def boot(b, width=390):
    ctx = b.new_context(viewport={'width': width, 'height': 844}, device_scale_factor=2)
    pg = ctx.new_page()
    errors = []
    pg.on('pageerror', lambda e: errors.append(f'[pageerror] {e}'))
    pg.on('console', lambda m: errors.append(f'[console] {m.text}') if m.type == 'error' else None)
    pg.route('**/api.github.com/**', handle)
    pg.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())
    pg.goto(BASE)
    pg.wait_for_timeout(600)
    va.login(pg)
    return ctx, pg, errors


def main():
    os.makedirs(OUT, exist_ok=True)
    with sync_playwright() as p:
        b = p.chromium.launch(
            headless=False,
            args=['--no-sandbox', '--force-color-profile=srgb', '--hide-scrollbars'],
        )

        # ── 1～6. 有话题的账号 ──
        STATE['repos'] = list(REPOS)
        ctx, pg, errors = boot(b)
        open_dash(pg)

        s0 = pg.evaluate(SNAP)
        check('页面不横向溢出', s0['width'] <= s0['client'] + 1, f'{s0["width"]} > {s0["client"]}')
        check('「有话题 2」与真实条数一致', s0['count'] == '2' and '有话题' in (s0['label'] or ''), s0)
        check('格子带可点的箭头', '›' in (s0['label'] or ''), s0['label'])
        check('默认收起：一行都不渲染', len(s0['rows']) == 0, s0['rows'])
        check('aria-expanded=false', s0['expanded'] == 'false', s0['expanded'])

        pg.locator('.dash-facts button.dash-fact').click()
        pg.wait_for_timeout(400)
        s1 = pg.evaluate(SNAP)
        names = [r['name'] for r in s1['rows']]
        check('点开后 2 行', len(s1['rows']) == 2, names)
        check('按最近推送排序：case-study 在前', names[:1] and 'mtk-secureboot-case-study' in names[0], names)
        check('第二行是 abb', names[1:] == [f'{OWNER}/abb-spray-pallet-station'], names)
        check('aria-expanded=true', s1['expanded'] == 'true', s1['expanded'])
        check('箭头变成展开态', '▾' in (s1['label'] or ''), s1['label'])
        first_tags = s1['rows'][0]['tags']
        check('首行露 3 个话题', len(first_tags) == 4 and first_tags[:3] == ['#android-security', '#bootloader', '#case-study'], first_tags)
        check('其余折成 +7（十个话题不铺满一行）', first_tags[-1] == '+7', first_tags)
        pg.screenshot(path=f'{OUT}/topics-093-open.png')

        # 收起 / 再展开，状态不能粘住
        pg.locator('.dash-facts button.dash-fact').click()
        pg.wait_for_timeout(300)
        s2 = pg.evaluate(SNAP)
        check('再点收起，列表消失', len(s2['rows']) == 0, s2['rows'])
        pg.locator('.dash-facts button.dash-fact').click()
        pg.wait_for_timeout(300)
        check('第三次点又是 2 行', len(pg.evaluate(SNAP)['rows']) == 2)

        # 点行 → 详情
        pg.locator('.dash-topic').first.click()
        pg.wait_for_timeout(1500)
        opened = pg.evaluate(
            """(() => ({
              title: document.querySelector('.page-title')?.textContent?.trim() || null,
              sheet: document.querySelectorAll('.sheet').length,
            }))()"""
        )
        check(
            '点话题行打开仓库详情',
            opened['sheet'] > 0 or (opened['title'] and 'mtk-secureboot-case-study' in opened['title']),
            opened,
        )
        pg.keyboard.press('Escape')
        pg.wait_for_timeout(1400)
        check('返回后还在看板', pg.locator('.cgrid').count() == 1, pg.inner_text('.page-title'))

        # ── 7. 手表 227 宽 ──
        pg.set_viewport_size({'width': 227, 'height': 320})
        pg.wait_for_timeout(700)
        # 切到手表的宽度会换一套壳，页面状态跟着重置 —— 重新点开再量
        if len(pg.evaluate(SNAP)['rows']) == 0:
            pg.locator('.dash-facts button.dash-fact').click()
            pg.wait_for_timeout(400)
        w = pg.evaluate(SNAP)
        check('手表 227 宽不溢出', w['width'] <= w['client'] + 1, f'{w["width"]} > {w["client"]}')
        check('手表上也能点开看 2 行', len(w['rows']) == 2, w['rows'])
        check('手表上话题 chip 没有满溢出行宽', all(len(r['tags']) <= 4 for r in w['rows']), w['rows'])
        pg.screenshot(path=f'{OUT}/topics-094-watch.png')
        pg.set_viewport_size({'width': 390, 'height': 844})

        # ── 8. 回仓库列表搜话题 ──
        pg.locator('.tabbar button', has_text='仓库').first.click()
        pg.wait_for_timeout(700)
        pg.fill('input[placeholder^="搜索仓库"]', 'mediatek')
        pg.wait_for_timeout(500)
        hits = pg.evaluate(
            "() => [...document.querySelectorAll('.rows .row')].map((n) => (n.querySelector('.row-name') || {}).textContent || '')"
        )
        check('搜话题名能命中仓库', len(hits) == 1 and 'mtk-secureboot-case-study' in hits[0], hits)
        pg.fill('input[placeholder^="搜索仓库"]', 'robotstudio')
        pg.wait_for_timeout(500)
        hits2 = pg.evaluate(
            "() => [...document.querySelectorAll('.rows .row')].map((n) => (n.querySelector('.row-name') || {}).textContent || '')"
        )
        check('第二个仓库也能靠话题搜到', len(hits2) == 1 and 'abb-spray-pallet-station' in hits2[0], hits2)
        pg.screenshot(path=f'{OUT}/topics-095-search.png')

        # README 走 github.com 原始地址，mock 只挡了 api.github.com，CORS 报错与本次无关
        errs = [
            e for e in errors
            if 'Failed to load resource' not in e and 'Access to fetch at' not in e
        ]
        check('全程无脚本异常', not errs, errs[:3])
        ctx.close()

        # ── 9. 没有话题的账号：不可点、点了也不展开 ──
        STATE['repos'] = list(NO_TOPICS)
        ctx2, pg2, _ = boot(b)
        open_dash(pg2)
        n0 = pg2.evaluate(SNAP)
        check('无话题时显示 0', n0['count'] == '0' and '有话题' in (n0['label'] or ''), n0)
        check('无话题时没有箭头', '›' not in (n0['label'] or ''), n0['label'])
        check('无话题时按钮禁用', n0['disabled'] is True, n0['disabled'])
        pg2.locator('.dash-facts button.dash-fact').click(force=True)
        pg2.wait_for_timeout(350)
        check('硬点也不展开', len(pg2.evaluate(SNAP)['rows']) == 0)
        ctx2.close()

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

#!/usr/bin/env python3
"""验证：底栏选中块的融球（metaball）实现（v1.3.3 预览版）。

用户贴了一套 metaball 原理，要求底栏「改成类苹果这种」。落地方式：

  - 选中块不再由 `.tabbar button.on::before` 的渐变背景绘制，改由一层 SVG 画；
  - 每个形状先 Gaussian 模糊成「亮度场」，再用 feColorMatrix 把 alpha 拉开对比
    （等价于阈值判定），超过阈值才留下 —— 融合是阈值线在场上重新划，不是两个
    形状贴一起；
  - 移动时主块被「捏」成球再涨开，位置按 easeInOutCubic 走。

要证：
  1. SVG 层真的在，且 filter 引用了定义好的场；
  2. 静止时选中块与按钮严丝合缝（宽高各内缩 2px，中心对齐）；
  3. 点另一个 tab：中途出现明显窄于药丸的中间态（真的被捏了，不是整块平移）；
  4. 动画期间描边让位（`data-goo='moving'` + `::before` 透明），结束后复原；
  5. 落位精确回到目标按钮中心；
  6. 动效设为「精简」时不做动画，直接落位；
  7. 通栏（dock）模式下同样对齐；
  8. 深色/浅色两套配色都能看出选中块；
  9. console 无脚本异常。

用法：
    pnpm build && npx vite preview --port 4173
    xvfb-run -a python3 scripts/verify-metaball.py
"""
import json
import os
import re

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4173/'
OUT = '/workspace/ghx/docs/screenshots'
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

ME = {
    'login': 'zjkl0330',
    'id': 1,
    'name': '指尖可乐',
    'type': 'User',
    'avatar_url': '',
    'html_url': 'https://github.com/zjkl0330',
    'public_repos': 3,
    'public_gists': 0,
    'followers': 1,
    'following': 0,
    'bio': None,
    'company': None,
    'location': None,
    'blog': None,
    'twitter_username': None,
    'created_at': '2020-01-01T00:00:00Z',
}


def repo(i, name):
    return {
        'id': i,
        'name': name,
        'full_name': f'zjkl0330/{name}',
        'owner': {'login': 'zjkl0330', 'avatar_url': ''},
        'private': False,
        'visibility': 'public',
        'archived': False,
        'disabled': False,
        'description': 'Android 上的 GitHub 本地控制台',
        'language': 'TypeScript',
        'stargazers_count': 12,
        'forks_count': 2,
        'open_issues_count': 1,
        'pushed_at': '2026-10-30T00:00:00Z',
        'updated_at': '2026-10-30T00:00:00Z',
        'created_at': '2025-01-01T00:00:00Z',
        'default_branch': 'main',
        'permissions': {'admin': True, 'maintain': True, 'push': True, 'pull': True},
    }


REPOS = [repo(i + 1, n) for i, n in enumerate(['ghx', 'rin', 'clist-cf'])]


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
    path = re.sub(r'^https://api\.github\.com', '', route.request.url).split('?')[0]
    if path == '/user':
        return ok(route, ME)
    if path == '/user/repos':
        return ok(route, REPOS)
    if path == '/user/starred':
        return ok(route, [])
    if path == '/rate_limit':
        return ok(route, {'resources': {'core': {'limit': 5000, 'remaining': 4800, 'reset': 1793900000}}})
    if path == '/notifications':
        return ok(route, [])
    if path.startswith('/repos/'):
        return ok(route, [])
    return ok(route, [])


GEOM = """() => {
  const nav = document.querySelector('.tabbar');
  if (!nav) return null;
  const r = document.querySelector('.tab-goo rect');
  const btns = [...nav.querySelectorAll('button')];
  const g = document.querySelector('.tab-goo g');
  return {
    goo: nav.dataset.goo || '',
    rect: r ? ['x', 'y', 'width', 'height'].map((k) => +r.getAttribute(k)) : null,
    filter: g ? getComputedStyle(g).filter : '',
    svgOpacity: getComputedStyle(document.querySelector('.tab-goo')).opacity,
    btns: btns.map((b) => ({
      cx: b.offsetLeft + b.offsetWidth / 2,
      cy: b.offsetTop + b.offsetHeight / 2,
      w: b.offsetWidth,
      h: b.offsetHeight,
      on: b.classList.contains('on'),
      beforeOp: getComputedStyle(b, '::before').opacity,
    })),
  };
}"""

# 在页面里按帧记录：比「截一张中间图」可靠，不受截图本身耗时影响
TRACE_START = """() => {
  window.__trace = [];
  const t0 = performance.now();
  const tick = (now) => {
    const r = document.querySelector('.tab-goo rect');
    window.__trace.push({
      t: now - t0,
      x: +r.getAttribute('x'),
      w: +r.getAttribute('width'),
      h: +r.getAttribute('height'),
      goo: document.querySelector('.tabbar').dataset.goo,
    });
    if (now - t0 < 900) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}"""


def login(pg):
    """已经有底栏就跳过；网页面板里 KV 存在 localStorage，重载后通常还在。"""
    if pg.locator('.tabbar').count() > 0:
        return
    pg.click('.who-btn')
    pg.wait_for_timeout(300)
    pg.click('text=添加账号')
    pg.wait_for_timeout(400)
    pg.fill('input[placeholder="例如 主力令牌"]', '主账号')
    pg.fill('input[placeholder="ghp_… 或 github_pat_…"]', 'ghp_' + 'a' * 36)
    pg.click('text=加密保存')
    pg.wait_for_timeout(3200)


def set_pref(pg, key, value):
    pg.evaluate("([k, v]) => localStorage.setItem(k, v)", [key, value])
    pg.reload()
    pg.wait_for_timeout(900)


def near(a, b, tol=1.0):
    return abs(a - b) <= tol


def shot(pg, name, clip):
    pg.screenshot(path=f'{OUT}/{name}', clip=clip)


def main():
    os.makedirs(OUT, exist_ok=True)
    with sync_playwright() as pw:
        b = pw.chromium.launch(
            headless=False, args=['--no-sandbox', '--force-color-profile=srgb', '--hide-scrollbars']
        )
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=3)
        pg = ctx.new_page()
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.route('**/api.github.com/**', handle)
        pg.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())

        pg.goto(BASE)
        pg.wait_for_timeout(700)
        set_pref(pg, 'ghx.theme', 'dark')
        login(pg)

        box = pg.locator('.tabbar').bounding_box()
        clip = {
            'x': max(0, box['x'] - 10),
            'y': box['y'] - 10,
            'width': box['width'] + 20,
            'height': box['height'] + 20,
        }

        print('\n[1] 静止态：场接上了吗，块与按钮对齐吗')
        s = pg.evaluate(GEOM)
        check('有融球层', s is not None, s)
        check('filter 引用了定义的场', 'tab-goo-f' in s['filter'], s['filter'])
        check('整层有统一的透明度（阈值判定后才压透明）', 0 < float(s['svgOpacity']) < 1, s['svgOpacity'])
        on = [x for x in s['btns'] if x['on']]
        check('恰好一个选中项', len(on) == 1, on)
        r = s['rect']
        check('块宽 = 按钮宽 - 2', near(r[2], on[0]['w'] - 2, 1.2), (r[2], on[0]['w']))
        check('块高 = 按钮高 - 2', near(r[3], on[0]['h'] - 2, 1.2), (r[3], on[0]['h']))
        check('块中心对齐按钮中心', near(r[0] + r[2] / 2, on[0]['cx'], 1.2), (r[0] + r[2] / 2, on[0]['cx']))
        check('静止时不是 moving', s['goo'] == 'on', s['goo'])
        shot(pg, 'metaball-133-idle.png', clip)

        print('\n[2] 切换：中途有没有「捏细」的中间态')
        pg.evaluate(TRACE_START)
        pg.locator('.tabbar button').nth(2).click()
        pg.wait_for_timeout(1000)
        trace = pg.evaluate('() => window.__trace')
        check('抓到足够帧', len(trace) >= 10, len(trace))
        widths = [f['w'] for f in trace]
        base_w = on[0]['w'] - 2
        check('中途明显收窄（被捏成球）', min(widths) < base_w * 0.75, (min(widths), base_w))
        check('收窄后还会涨回去', max(widths) > base_w * 0.95, max(widths))
        check('动画期间标记为 moving', any(f['goo'] == 'moving' for f in trace), set(f['goo'] for f in trace))
        moves = [f for f in trace if f['goo'] == 'moving']
        check('动画确实有中间帧', len(moves) >= 5, len(moves))
        if len(moves) >= 2:
            span = moves[-1]['t'] - moves[0]['t']
            # 跟手档是 300ms、标准档 430ms。首帧要等一次 rAF，量出来会比设定值
            # 少 10~30ms，所以下界放到 260 —— 断的是「档位没串」，不是秒表精度
            check('动效时长在 260~600ms', 260 <= span <= 600, span)
            gaps = [b2['t'] - a2['t'] for a2, b2 in zip(moves, moves[1:])]
            check('帧间隔正常（没有卡顿）', max(gaps) < 60, max(gaps))

        print('\n[3] 落位与描边交接')
        pg.wait_for_timeout(300)
        s = pg.evaluate(GEOM)
        on2 = [x for x in s['btns'] if x['on']]
        check('选中项已切到第三个', len(on2) == 1 and on2[0]['cx'] > on[0]['cx'], on2)
        check('落位回到目标中心', near(s['rect'][0] + s['rect'][2] / 2, on2[0]['cx'], 1.2),
              (s['rect'][0] + s['rect'][2] / 2, on2[0]['cx']))
        check('落位后宽度复原', near(s['rect'][2], on2[0]['w'] - 2, 1.2), (s['rect'][2], on2[0]['w']))
        check('落位后不再 moving', s['goo'] == 'on', s['goo'])
        check('描边回到不透明', near(float(on2[0]['beforeOp']), 1, 0.05), on2[0]['beforeOp'])
        shot(pg, 'metaball-133-done.png', clip)

        print('\n[4] 动画期间描边让位')
        pg.evaluate(TRACE_START)
        # 记录中途一帧的 ::before 透明度
        pg.locator('.tabbar button').nth(0).click()
        pg.wait_for_timeout(60)
        shot(pg, 'metaball-133-mid.png', clip)
        pg.wait_for_timeout(80)
        mid = pg.evaluate("""() => {
          const nav = document.querySelector('.tabbar');
          const on = nav.querySelector('button.on');
          return { goo: nav.dataset.goo, op: on ? getComputedStyle(on, '::before').opacity : 'n/a' };
        }""")
        check('动画中标记 moving', mid['goo'] == 'moving', mid)
        check('动画中描边透明（不留在原地当残影）', float(mid['op']) < 0.5, mid)
        pg.wait_for_timeout(700)

        print('\n[5] 动效「精简」：不做动画，直接落位')
        set_pref(
            pg,
            'ghx.appearance',
            json.dumps({'accent': 'blue', 'tabbar': 'float', 'tabLabel': 'both', 'bg': 'plain',
                        'glass': 'normal', 'motion': 'calm'}),
        )
        login(pg)
        pg.wait_for_timeout(300)
        pg.evaluate(TRACE_START)
        pg.locator('.tabbar button').nth(2).click()
        pg.wait_for_timeout(600)
        trace = pg.evaluate('() => window.__trace')
        widths = [f['w'] for f in trace]
        base_w = pg.evaluate(GEOM)['btns'][0]['w'] - 2
        check('精简模式下没有被捏的中间态', min(widths) > base_w * 0.95, (min(widths), base_w))

        print('\n[6] 通栏（dock）模式仍对齐')
        set_pref(
            pg,
            'ghx.appearance',
            json.dumps({'accent': 'blue', 'tabbar': 'dock', 'tabLabel': 'both', 'bg': 'plain',
                        'glass': 'normal', 'motion': 'full'}),
        )
        login(pg)
        pg.wait_for_timeout(500)
        s = pg.evaluate(GEOM)
        on3 = [x for x in s['btns'] if x['on']]
        cur = s['rect']
        check('dock 下块高跟着按钮',
              near(cur[3], on3[0]['h'] - 2, 1.2), (cur[3], on3[0]['h']))
        check('dock 下中心对齐',
              near(cur[0] + cur[2] / 2, on3[0]['cx'], 1.2), (cur[0] + cur[2] / 2, on3[0]['cx']))
        dbox = pg.locator('.tabbar').bounding_box()
        shot(pg, 'metaball-133-dock.png', {
            'x': 0, 'y': max(0, dbox['y'] - 10), 'width': 390, 'height': min(844 - dbox['y'] + 10, dbox['height'] + 20)
        })

        print('\n[7] 浅色主题：选中块仍然可辨')
        set_pref(
            pg,
            'ghx.appearance',
            json.dumps({'accent': 'blue', 'tabbar': 'float', 'tabLabel': 'both', 'bg': 'plain',
                        'glass': 'normal', 'motion': 'full'}),
        )
        set_pref(pg, 'ghx.theme', 'light')
        login(pg)
        pg.wait_for_timeout(400)
        s = pg.evaluate(GEOM)
        check('浅色下融球层仍在', s and len(s['rect']) == 4, s and s['rect'])
        check('浅色下块仍贴合按钮',
              near(s['rect'][2], [x for x in s['btns'] if x['on']][0]['w'] - 2, 1.2), s['rect'])
        lb = pg.locator('.tabbar').bounding_box()
        shot(pg, 'metaball-133-light.png', {
            'x': max(0, lb['x'] - 10), 'y': lb['y'] - 10, 'width': lb['width'] + 20, 'height': lb['height'] + 20
        })

        check('全程无脚本异常', not errors, errors[:3])
        b.close()

    print()
    if FAIL:
        print(f'FAILED {len(FAIL)}: ' + '; '.join(FAIL))
        raise SystemExit(1)
    print('ALL PASS')


if __name__ == '__main__':
    main()

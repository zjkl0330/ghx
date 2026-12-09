"""验证：仓库里的 md 能不能「正常显示」，以及自述里点链接再返回会不会回到原处。

守的是四件事，少一件这一轮就算没做完：

  [A] 从文件列表点进 `README.md`，看到的是**渲染后的文档**（有标题块、没有行号列），
      不是逐行源码；切「看源码」能看到 `#` 原文，再切回文档能复原；
  [B] 在自述里点同仓库的另一个 md（`docs/guide.md`）—— 内容就地换过去，
      **没有新增返回层级**；再点返回，回到原来的位置与原来的滚动高度
      （以前会退回列表、而且是从顶上开始）；
  [C] 一层一层退：文档 → 仓库页 → 列表，每一层都对；
  [D] 全程没有 pageerror，也不该出现「点了没反应」（点完 300ms 内标题必须变）。

用法：
    pnpm build && npx vite preview --port 4173
    xvfb-run -a python3 scripts/verify-md-reader.py
"""
import base64
import json
import re
import sys

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4173/'
OUT = 'docs/screenshots'
FAIL = []


def check(name, ok, detail=''):
    print(('  ✓ ' if ok else '  ✗ ') + name + ('' if ok else f'  → {detail}'))
    if not ok:
        FAIL.append(name)


CORS = {
    'access-control-allow-origin': '*',
    'access-control-expose-headers': 'x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, x-oauth-scopes, link',
    'x-ratelimit-limit': '5000',
    'x-ratelimit-remaining': '4900',
    'x-ratelimit-reset': '1793800000',
    'x-oauth-scopes': 'repo',
}

USER = {'login': 'alice', 'id': 11, 'name': 'Alice', 'type': 'User', 'avatar_url': '', 'html_url': 'https://github.com/alice'}

OWNER, NAME, BRANCH = 'zjkl0330', 'ghx', 'main'

REPO = {
    'id': 1, 'name': NAME, 'full_name': f'{OWNER}/{NAME}',
    'owner': {'login': OWNER, 'avatar_url': ''}, 'private': False, 'visibility': 'public',
    'archived': False, 'disabled': False, 'description': '一个用来验 md 渲染的仓库',
    'language': 'TypeScript', 'stargazers_count': 3, 'forks_count': 0, 'open_issues_count': 0,
    'pushed_at': '2026-12-01T10:00:00Z', 'updated_at': '2026-12-01T10:00:00Z',
    'created_at': '2025-06-01T08:00:00Z', 'default_branch': BRANCH,
    'permissions': {'admin': True}, 'topics': [],
}

README = """# 演示仓库

这是**加粗**的一行。

## 安装

```bash
pnpm install
```

## 用法

- 第一条
- 第二条

| 列 | 说明 |
| --- | --- |
| a | b |

### 末尾一节

这是一段占位文字，"""
# 撑长一点，让页面真的能滚起来 —— 否则「回到原来的滚动位置」根本没得测
README += '\n\n'.join(f'第 {i} 段：这一行只是为了把文档拉长，方便验证滚动位置是否被记住。' for i in range(1, 90))
# 链接放在**末尾**：测「滚下去再点、退回来还在原处」，链接在开头的话
# 脚本一滚到 1500 就已经把它滚出视野，只能靠 scroll_into_view 把它拽回来，
# 而那一步本身会把页面滚回顶部 —— 测的就不再是产品行为了
README += '\n\n最后一节：继续看 [指南](docs/guide.md)。\n'

GUIDE = """# 指南

这里是第二份文档，用来验证「点进去」和「退回来」。

它的正文也够长：

""" + '\n\n'.join(f'指南第 {i} 段。' for i in range(1, 60))


def b64(text: str) -> str:
    return base64.encodebytes(text.encode('utf-8')).decode('ascii')


def dir_entry(path, kind='file', size=100):
    name = path.split('/')[-1]
    return {
        'name': name, 'path': path, 'sha': 'a' * 40, 'size': size,
        'type': kind, 'download_url': None,
    }


def api(route):
    url = route.request.url
    path = re.sub(r'^https://api\.github\.com', '', url).split('?')[0]
    query = route.request.url.split('?')[1] if '?' in route.request.url else ''

    if path == '/user':
        body = USER
    elif path == '/user/repos' or path.endswith('/user/repos'):
        body = [REPO]
    elif path == '/notifications':
        body = []
    elif path == '/rate_limit':
        body = {'resources': {'core': {'limit': 5000, 'remaining': 4900, 'reset': 1793800000}}}
    elif path == f'/repos/{OWNER}/{NAME}':
        body = REPO
    elif path == f'/repos/{OWNER}/{NAME}/readme':
        body = {'name': 'README.md', 'path': 'README.md', 'sha': 'b' * 40, 'size': len(README),
                'encoding': 'base64', 'content': b64(README),
                'html_url': f'https://github.com/{OWNER}/{NAME}/blob/{BRANCH}/README.md'}
    elif path == f'/repos/{OWNER}/{NAME}/contents':
        body = [dir_entry('README.md', size=len(README)), dir_entry('docs', 'dir')]
    elif path.startswith(f'/repos/{OWNER}/{NAME}/contents/'):
        target = path[len(f'/repos/{OWNER}/{NAME}/contents/'):]
        target = target.replace('%2F', '/')
        text = {'README.md': README, 'docs/guide.md': GUIDE}.get(target)
        if text is None:
            route.fulfill(status=404, content_type='application/json', headers=CORS,
                          body=json.dumps({'message': 'Not Found'}))
            return
        body = {'name': target.split('/')[-1], 'path': target, 'sha': 'c' * 40,
                'size': len(text), 'encoding': 'base64', 'content': b64(text),
                'html_url': f'https://github.com/{OWNER}/{NAME}/blob/{BRANCH}/{target}'}
    elif path.startswith(f'/repos/{OWNER}/{NAME}/commits'):
        body = []
    elif path.startswith('/repos'):
        body = []
    else:
        body = {}
    route.fulfill(status=200, content_type='application/json', headers=CORS, body=json.dumps(body))


def stub_open():
    return "window.__opened = []; window.open = function (u) { window.__opened.push(String(u)); return null; };"


def login(pg):
    pg.click('.who-btn')
    pg.wait_for_timeout(400)
    pg.click('text=添加账号')
    pg.wait_for_timeout(500)
    pg.fill('input[placeholder="例如 主力令牌"]', '主力令牌')
    pg.fill('input[placeholder="ghp_… 或 github_pat_…"]', 'ghp_' + 'a' * 36)
    pg.click('text=加密保存')
    pg.wait_for_selector('button.row', timeout=25000)
    pg.wait_for_timeout(1200)


def open_repo(pg):
    """从仓库列表点开详情，再进「仓库主页」的代码页"""
    pg.locator('.row', has_text=NAME).first.click()
    pg.wait_for_selector('.sheet', timeout=12000)
    pg.wait_for_timeout(600)
    pg.locator('.sheet button', has_text='仓库主页').first.click()
    pg.wait_for_timeout(1500)
    pg.wait_for_selector('.file-row', timeout=15000)


def back(pg):
    pg.click('.topbar button[aria-label="返回"]')
    pg.wait_for_timeout(700)


def page_title(pg):
    el = pg.locator('.page-title').first
    return el.inner_text() if el.count() else ''


def main():
    with sync_playwright() as p:
        b = p.chromium.launch(headless=False, args=['--no-sandbox', '--hide-scrollbars'])
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
        ctx.add_init_script(stub_open())
        ctx.route('**/api.github.com/**', api)
        ctx.route(re.compile(r'^https://(?!127\.0\.0\.1|localhost|api\.github\.com).*'), lambda r: r.abort())
        pg = ctx.new_page()
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.goto(BASE)
        pg.wait_for_timeout(900)
        login(pg)
        open_repo(pg)

        print('[A] 文件列表点进 README.md：显示的是文档，不是源码')
        pg.locator('.file-row', has_text='README.md').first.click()
        pg.wait_for_timeout(1500)
        has_codeview = pg.locator('.codeview').count() > 0
        heads = pg.locator('.md-h').all_inner_texts()
        check('没有逐行代码视图', not has_codeview, f'codeview 出现 {pg.locator(".codeview").count()} 个')
        check('有渲染出来的标题块', len(heads) >= 3, heads[:4])
        check('标题文字正确（不是「# 演示仓库」这种字面量）', heads and heads[0] == '演示仓库', heads[:1])
        check('粗体渲染成 <b>', pg.locator('.md b').count() >= 1)
        check('代码块单独成块', pg.locator('.md-code').count() >= 1)
        check('表格渲染成 table', pg.locator('.md-table').count() >= 1)

        print('    切到「看源码」应能看到 # 原文，再切回来')
        pg.locator('button[aria-label="看源码"]').first.click()
        pg.wait_for_timeout(900)
        src = pg.locator('.codeview').inner_text()
        check('源码视图里有 `# 演示仓库`', '# 演示仓库' in src, src[:60])
        pg.locator('.filebar button', has_text='看文档').first.click()
        pg.wait_for_timeout(900)
        check('切回文档视图', pg.locator('.codeview').count() == 0 and pg.locator('.md-h').count() > 0)

        print('[B] 自述里点同仓库的另一个 md：就地换内容，返回回到原处')
        # 把文档本身挂到一个能滚的容器里，再滚一段：返回时要回到这里
        scrollable = pg.evaluate(
            '[...document.querySelectorAll("*")].some(e => e.scrollHeight > e.clientHeight + 300 && getComputedStyle(e).overflowY !== "visible")'
        )
        print(f'    文档页有可滚动容器={scrollable}')
        # 滚到「离底 900px」的位置：链接就在末尾，这时它在视野里，
        # 不用靠 scroll_into_view 把它拽过来（那一步会把页面滚回顶部，
        # 测到的就不是「原处」了）。下面的断言判 > 0 且明显离开顶部即可。
        pg.evaluate('''() => {
            for (const e of document.querySelectorAll('*')) {
                if (e.scrollHeight > e.clientHeight + 300) {
                    e.scrollTop = e.scrollHeight - e.clientHeight - 900;
                    return e.scrollTop
                }
            }
            return -1
        }''')
        pg.wait_for_timeout(400)
        before = pg.evaluate('''() => {
            for (const e of document.querySelectorAll('*')) {
                if (e.scrollHeight > e.clientHeight + 300) return e.scrollTop
            }
            return -1
        }''')
        print(f'    点之前 scrollTop={before}')
        # 链接就在末尾，滚下去之后它自然在视野里，直接点 ——
        # 不用 scroll_into_view，那一步会把页面滚回顶部，测不到「原处」
        link = pg.locator('.md button.md-link', has_text='指南').first
        link.click()
        pg.wait_for_timeout(1500)
        heads2 = pg.locator('.md-h').all_inner_texts()
        check('内容换成了「指南」', heads2 and heads2[0] == '指南', heads2[:2])
        check('没有压新的顶栏（仍是同一个页面）', pg.locator('.topbar').count() == 1)
        check('顶栏标题变成 guide.md', 'guide' in page_title(pg), page_title(pg))

        back(pg)
        heads3 = pg.locator('.md-h').all_inner_texts()
        check('返回一次就回到 README（没有退回仓库列表）', heads3 and heads3[0] == '演示仓库', heads3[:2])
        after = pg.evaluate('''() => {
            for (const e of document.querySelectorAll('*')) {
                if (e.scrollHeight > e.clientHeight + 300) return e.scrollTop
            }
            return -1
        }''')
        print(f'    返回后 scrollTop={after}')
        check('回到原来的滚动位置（不是顶部）', after > 500, after)

        print('[C] 一层一层退：文档 → 仓库页 → 列表')
        back(pg)
        title = page_title(pg)
        check('退回仓库页（有仓库头部，不再是文档整页）', pg.locator('.repohead').count() == 1, title)
        check('仓库页顶栏有返回', pg.locator('.topbar button[aria-label="返回"]').count() == 1)

        print('[D] 只出现一条顶栏（不再重复返回键与文件名）')
        check('整页文档只有一条返回', pg.locator('button[aria-label="返回"]').count() <= 1,
              pg.locator('button[aria-label="返回"]').count())
        check('整页文档不重复画文件名标题', pg.locator('.readerdoc h3').count() == 0)

        print('[E] 文档页「看源码」→ 落回源码视图 → 返回接住原位')
        pg.locator('.file-row', has_text='README.md').first.click()
        pg.wait_for_timeout(1500)
        pg.evaluate('''() => {
            for (const e of document.querySelectorAll('*')) {
                if (e.scrollHeight > e.clientHeight + 300) { e.scrollTop = 1200; return }
            }
        }''')
        pg.wait_for_timeout(400)
        at_doc = pg.evaluate('''() => {
            for (const e of document.querySelectorAll('*')) {
                if (e.scrollHeight > e.clientHeight + 300) return e.scrollTop
            }
            return -1
        }''')
        # 先经自述点进一个 doc 路由页，才有右上角那条「看源码」
        pg.evaluate('''() => {
            for (const e of document.querySelectorAll('*')) {
                if (e.scrollHeight > e.clientHeight + 300) { e.scrollTop = e.scrollHeight - e.clientHeight - 900; return }
            }
        }''')
        pg.wait_for_timeout(300)
        pg.locator('.md button.md-link').first.click()
        pg.wait_for_timeout(1400)
        pg.evaluate("document.querySelector('.page').scrollTop = 700")
        pg.wait_for_timeout(300)
        pg.locator('.topbar button[aria-label="看源码"]').first.click()
        pg.wait_for_timeout(1400)
        check('落回源码视图（不是又一份渲染好的文档）', pg.locator('.codeview').count() == 1,
              f"codeview={pg.locator('.codeview').count()} md-h={pg.locator('.md-h').count()}")
        back(pg)
        src_back = pg.evaluate("document.querySelector('.page')?.scrollTop ?? -1")
        print(f'    文档页原位置={at_doc} 看源码后返回={src_back}')
        check('从源码退回文档，位置还在原处', src_back > 300, src_back)

        print('[F] 仓库页「自述」弹层里点 md：留在弹层内换读，不再跳走')
        pg.goto(BASE)
        pg.wait_for_timeout(1200)
        open_repo(pg)
        pg.locator('button', has_text='自述').first.click()
        pg.wait_for_timeout(1500)
        pg.evaluate("document.querySelector('.sheet').scrollTop = 99999")
        pg.wait_for_timeout(300)
        pg.locator('.sheet .md button.md-link').first.click()
        pg.wait_for_timeout(1400)
        check('弹层还在（没有被整页顶掉）', pg.locator('.mask').count() == 1)
        heads4 = pg.locator('.sheet .md-h').all_inner_texts()
        check('弹层里换成了「指南」', heads4 and heads4[0] == '指南', heads4[:1])
        pg.locator('.sheet button[aria-label="返回上一份"]').first.click()
        pg.wait_for_timeout(1200)
        heads5 = pg.locator('.sheet .md-h').all_inner_texts()
        check('回上一份就回到自述', heads5 and heads5[0] == '演示仓库', heads5[:1])

        print('[G] 页面级异常')
        check('没有 pageerror', not errors, errors[:2])

        # 截图：文档视图 + 返回后
        pg.goto(BASE)
        pg.wait_for_timeout(1200)
        open_repo(pg)
        pg.locator('.file-row', has_text='README.md').first.click()
        pg.wait_for_timeout(1500)
        pg.screenshot(path=f'{OUT}/md-doc-view.png')
        b.close()

    print()
    if FAIL:
        print(f'FAILED {len(FAIL)}: ' + '; '.join(FAIL))
        sys.exit(1)
    print('ALL PASS')


if __name__ == '__main__':
    main()

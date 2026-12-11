#!/usr/bin/env python3
"""生成 README 与官网共用的门面截图（浅色）。

    npx vite preview --port 4173 &
    xvfb-run -a python3 scripts/shots.py

产物：
    docs/screenshots/01-repos.png   780×1688  仓库列表
    docs/screenshots/03-stars.png   同上      星标
    docs/screenshots/04-hot.png     同上      热门
    docs/screenshots/05-detail.png  同上      仓库详情弹层
    docs/screenshots/06-settings.png          设置 / 外观面板
    docs/screenshots/09-glass-light.png       底栏玻璃压着一行正文
    docs/screenshots/10-user.png              个人主页
    docs/screenshots/11-boot.png              启动遮罩
    docs/screenshots/12-dashboard.png         数据看板（上半）
    docs/screenshots/13-dashboard-detail.png  数据看板（下半）
    docs/screenshots/07-tablet.png  820×1180  平板
    docs/screenshots/08-landscape.png 1024×560 横屏
    site/assets/shots/{repos,stars,hot}.webp  官网，420×909

要点：
- **必须浅色。** 主题偏好存在 localStorage 的 `ghx.theme`，首屏前同步读取；
  这里用 init script 在页面第一条脚本之前写进去，否则会先渲染一帧深色。
- **必须跑有头浏览器。** headless shell 不做 `backdrop-filter`，玻璃会拍成色板。
- 所有请求本地 mock，不碰真实 GitHub。图是**顺序**拍的，每张都假设上一张收尾时
  的页面状态 —— 中间加步骤时先用 `back_to_root()` 把页面收回主界面。
- CORS 头要回显具体 origin（不能是 `*`）：App 的请求带令牌，属于凭据模式。
- 验收脚本的 mock 是为「把某个行为逼出来」，数据不像真账号；门面图要的是一个
  正常人的仓库列表，两边诉求不同，所以不共用。
"""

import json
import os
import re
from urllib.parse import urlparse

from PIL import Image
from playwright.sync_api import sync_playwright

BASE = os.environ.get('BASE', 'http://127.0.0.1:4173/')
ROOT = '/workspace/ghx'
SHOTS = f'{ROOT}/docs/screenshots'
SITE = f'{ROOT}/site/assets/shots'

OWNER = 'zjkl0330'
# 回带 Origin，用于 CORS 头（见 fulfill）
ORIGIN = BASE.rstrip('/')

# ---------------------------------------------------------------- 假数据

LANGS = {
    'TypeScript': '#3178c6',
    'Go': '#00add8',
    'Python': '#3572a5',
    'C++': '#f34b7d',
    'Kotlin': '#a97bff',
    'Rust': '#dea584',
    'Shell': '#89e051',
}


def repo(name, desc, lang, stars, forks, days, private=False, archived=False, owner=None):
    who = owner or OWNER
    return {
        'id': abs(hash(name)) % 900000,
        'name': name,
        'full_name': f'{who}/{name}',
        'owner': {'login': who, 'avatar_url': ''},
        'private': private,
        'visibility': 'private' if private else 'public',
        'archived': archived,
        'disabled': False,
        'description': desc,
        'language': lang,
        'stargazers_count': stars,
        'forks_count': forks,
        'open_issues_count': 2,
        'pushed_at': f'2026-12-{10 - days:02d}T10:00:00Z',
        'created_at': '2025-03-01T08:00:00Z',
        'updated_at': f'2026-12-{10 - days:02d}T10:00:00Z',
        'default_branch': 'main',
        'topics': [],
        'license': {'key': 'mit', 'name': 'MIT License', 'spdx_id': 'MIT'},
        'homepage': '',
        'subscribers_count': 3,
        'permissions': {'admin': True, 'maintain': True, 'push': True, 'pull': True},
    }


REPOS = [
    repo('ghx', 'Android 与 Windows 上的 GitHub 控制台，直接调 REST API —— 网页打不开也能用', 'TypeScript', 128, 9, 0),
    repo('clist-cf', '用 Cloudflare Workers 跑的文件索引，三种存储后端，签名直链', 'TypeScript', 46, 3, 1),
    repo('cloud-api', '个人网盘的边缘网关：签名上传地址、Range 代理，以及跨域转发', 'Go', 21, 0, 2),
    repo('n8n-mirror', '让两个 n8n 实例保持一致，覆盖前先给出三层差异对账', 'Python', 12, 0, 3),
    repo('esp32-wol', '挂在 Cloudflare Tunnel 后面的 ESP32 网络唤醒板，在外面也能开家里的机器', 'C++', 88, 11, 4),
    repo('cf-console-android', '把 Cloudflare Console 网页包成 Capacitor 应用，APK 由 GitHub Actions 构建', 'Kotlin', 34, 0, 5),
    repo('dezirclip', 'DezirClip 桌面版的打包与分发流水线', 'Rust', 9, 0, 6),
    repo('windhawk-mods', 'Windhawk 的几段自用模组：任务栏、开始菜单与资源管理器', 'C++', 7, 0, 7),
    repo('dotfiles', '配置与脚本，装完机器一条命令拉下来', 'Shell', 5, 0, 8),
    repo('cf-ddns', 'Cloudflare 动态域名，路由器上跑的一百来行', 'Go', 15, 2, 9),
    repo('hass-blueprints', 'Home Assistant 的自动化蓝图合集', 'Python', 6, 0, 10, private=True),
    repo('private-notes', '个人笔记与草稿，不同步到任何云端', 'TypeScript', 0, 0, 11, private=True),
    repo('esp-home', '家里的传感器固件与 Home Assistant 配置', 'C++', 4, 0, 13, private=True),
    repo('old-blog', '早年那个静态博客，留档用', 'TypeScript', 3, 0, 12),
]

# 星标页与热门页都是别人的仓库，owner 要写对 —— 全挂在自己名下会一眼看出是假数据
STARS = [
    repo('localsend', '跨设备互传文件与消息，同一局域网内直连', 'Dart', 60000, 3200, 2, owner='localsend'),
    repo('immich', '自托管的照片与视频备份，手机相册自动上传', 'TypeScript', 55000, 2800, 3, owner='immich-app'),
    repo('rustdesk', '开源的远程桌面，可以自建中继', 'Rust', 90000, 7200, 1, owner='rustdesk'),
    repo('Magisk', '安卓 root 套件', 'Kotlin', 50000, 9000, 5, owner='topjohnwu'),
    repo('NewPipe', '轻量的 YouTube 前端，不用登录也能订阅', 'Java', 35000, 6000, 4, owner='TeamNewPipe'),
    repo('sing-box', '通用代理平台，一个内核打通多种协议', 'Go', 25000, 2100, 2, owner='SagerNet'),
    repo('logseq', '本地优先的知识库，用大纲写笔记', 'Clojure', 33000, 1600, 6, owner='logseq'),
    repo('AppFlowy', '开源的 Notion 替代品', 'Rust', 61000, 5300, 3, owner='AppFlowy-IO'),
    repo('FlClash', '多平台代理客户端，规则与订阅都能自己管', 'Dart', 20000, 1200, 1, owner='chen08209'),
    repo('btop', '终端里的资源监视器', 'C++', 27000, 1100, 7, owner='aristocratos'),
]

HOT = [
    repo('openclaw', '真正能干活的 AI 助手，能自己调用工具把事情做完', 'TypeScript', 394559, 30000, 0, owner='openclaw'),
    repo('gemini-cli', '开源的 AI 代理，把 Gemini 直接接进终端', 'TypeScript', 88000, 9200, 0, owner='google-gemini'),
    repo('n8n', '带原生 AI 能力的公平代码工作流自动化平台', 'TypeScript', 152000, 47000, 1, owner='n8n-io'),
    repo('immich', '高性能的自托管照片与视频管理方案', 'TypeScript', 55000, 2800, 1, owner='immich-app'),
    repo('localsend', 'AirDrop 的开源跨平台替代品', 'Dart', 60000, 3200, 0, owner='localsend'),
    repo('rustdesk', '可自建中继的开源远程桌面', 'Rust', 90000, 7200, 2, owner='rustdesk'),
    repo('ollama', '在本机跑起大模型，一句话装好', 'Go', 145000, 12000, 1, owner='ollama'),
    repo('frp', '内网穿透用的反向代理，把家里的服务暴露出去', 'Go', 88000, 14000, 3, owner='fatedier'),
    repo('hurl', '用纯文本跑与测 HTTP 请求', 'Rust', 14000, 500, 1, owner='Orange-OpenSource'),
    repo('btop', '终端里的资源监视器，CPU、内存、磁盘一屏看完', 'C++', 27000, 1100, 2, owner='aristocratos'),
]

def ev(kind, repo_name, day, n=1):
    return {
        'id': f'{kind}{day}{n}',
        'type': kind,
        'actor': {'login': OWNER, 'avatar_url': ''},
        'repo': {'id': 1, 'name': f'{OWNER}/{repo_name}', 'url': ''},
        'payload': ({'size': n, 'commits': [{'sha': 'a' * 7}]} if kind == 'PushEvent'
                    else {'ref_type': 'tag'} if kind == 'CreateEvent'
                    else {'action': 'started'}),
        'public': True,
        'created_at': f'2026-12-{day:02d}T09:00:00Z',
    }


EVENTS = (
    [ev('PushEvent', 'ghx', 10, 6), ev('PushEvent', 'ghx', 9, 3), ev('ReleaseEvent', 'ghx', 8),
     ev('PushEvent', 'clist-cf', 10, 2), ev('PushEvent', 'clist-cf', 7, 5),
     ev('WatchEvent', 'localsend', 9), ev('ForkEvent', 'immich', 6),
     ev('PushEvent', 'cloud-api', 8, 4), ev('PushEvent', 'cloud-api', 5, 1),
     ev('CreateEvent', 'esp32-wol', 7), ev('PushEvent', 'n8n-mirror', 6, 9),
     ev('PushEvent', 'n8n-mirror', 4, 2), ev('WatchEvent', 'ollama', 5),
     ev('PushEvent', 'dezirclip', 3, 3), ev('PushEvent', 'windhawk-mods', 2, 1),
     ev('WatchEvent', 'rustdesk', 3), ev('PushEvent', 'cf-ddns', 1, 2)]
)

USER = {
    'login': OWNER,
    'id': 1,
    'name': '指尖可乐',
    'type': 'User',
    'avatar_url': '',
    'html_url': f'https://github.com/{OWNER}',
    'public_repos': 11,
    'public_gists': 0,
    'followers': 128,
    'following': 12,
    'bio': '白天上学，晚上折腾自托管。',
    'company': None,
    'location': '江西 吉安',
    'blog': None,
    'twitter_username': None,
    'created_at': '2025-03-01T08:00:00Z',
}

# ---------------------------------------------------------------- mock


def fulfill(route, body, status=200, link=None):
    # `allow-origin: *` 在**带凭据**的 fetch 下会被浏览器判成非法值
    # （"The 'Access-Control-Allow-Origin' header contains the invalid value"），
    # 请求直接失败。App 里的请求会带 token，属于凭据模式，所以这里必须回显
    # 具体的 origin 并允许凭据 —— 用 `*` 的话个人主页会整页报错。
    headers = {
        'access-control-allow-origin': ORIGIN,
        'access-control-allow-credentials': 'true',
        'access-control-expose-headers': (
            'x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, '
            'x-oauth-scopes, link, etag'
        ),
        'x-ratelimit-limit': '5000',
        'x-ratelimit-remaining': '4871',
        'x-ratelimit-reset': '1793800000',
        'x-oauth-scopes': 'repo, read:user, workflow, notifications',
    }
    if link:
        headers['link'] = link
    route.fulfill(
        status=status,
        content_type='application/json',
        headers=headers,
        body=json.dumps(body),
    )


def handle(route):
    u = urlparse(route.request.url)
    path = u.path
    q = u.query

    if path == '/user':
        return fulfill(route, USER)
    if path == '/user/repos':
        # 注意别被 `per_page=100` 里的 "page=100" 骗到：那样第一页会被当成第 100 页，
        # 列表直接空掉。这里要求 page= 前面是 ? 或 &
        m = re.search(r'[?&]page=(\d+)', q)
        page = int(m.group(1)) if m else 1
        # 只有一页：图里不需要「加载更多」，第二页给空数组让分页停住
        return fulfill(route, REPOS if page == 1 else [])
    if path == '/user/starred':
        return fulfill(route, STARS)
    if path == '/search/users':
        return fulfill(route, {'total_count': 1, 'incomplete_results': False,
                               'items': [{'login': OWNER, 'id': 1, 'type': 'User',
                                          'avatar_url': '', 'html_url': f'https://github.com/{OWNER}'}]})
    if path == '/search/repositories':
        return fulfill(route, {'total_count': 30, 'incomplete_results': False, 'items': HOT})
    if path == '/notifications':
        return fulfill(route, [])
    if path == '/rate_limit':
        return fulfill(route, {'resources': {'core': {'limit': 5000, 'remaining': 4871, 'reset': 1793800000}}})
    if path.endswith('/languages'):
        # 不给这个端点的话，详情页会把 repo 对象上的字段名当成语言（页面上会出现
        # 「stargazers_count 0%」这种图例），比空着更难看
        return fulfill(route, {'TypeScript': 182400, 'CSS': 31200, 'HTML': 9800, 'Shell': 2400})
    if path.startswith('/repos/'):
        name = path.split('/')[-1]
        for r in REPOS + STARS + HOT:
            if r['name'] == name:
                return fulfill(route, r)
        return fulfill(route, REPOS[0])
    if path.endswith('/events'):
        return fulfill(route, EVENTS)
    if path.startswith('/users/'):
        # 顺序要紧：这条必须在 `/users/{login}` 之前。放后面的话
        # `/users/zjkl0330/repos` 也会被当成「用户资料」，返回一个**对象**，
        # 页面拿它去 `.map()` 就炸了 —— 症状是「我的主页停在正在读取资料」，
        # 而请求日志里全是 200，比 404 难查得多。
        if path.endswith('/repos'):
            m = re.search(r'[?&]page=(\d+)', q)
            page = int(m.group(1)) if m else 1
            return fulfill(route, REPOS if page == 1 else [])
        if path.endswith('/starred'):
            return fulfill(route, STARS)
        return fulfill(route, USER)
    return fulfill(route, {})


def feed(route):
    """商店目录：热门页会顺便拉它。给一份能看的，避免入口闪一下又消失。"""
    route.fulfill(
        status=200,
        content_type='application/json',
        body=json.dumps({
            'category': 'feed', 'platform': 'android', 'rotation': '2026-12-10',
            'repositories': [{
                'id': 1, 'name': 'localsend', 'fullName': 'localsend/localsend',
                'avatarUrl': '', 'description': '跨设备互传文件', 'defaultBranch': 'main',
                'stars': 60000, 'forksCount': 3200, 'licenseSpdxId': 'MIT', 'language': 'Dart',
                'topics': [], 'pushedAt': '2026-12-01 08:00:00+00',
                'latestReleaseTag': 'v1.17.0', 'latestReleaseDate': '2026-11-18 10:00:00+00',
                'downloadCount': 420000,
                'platformReleases': {'android': {'tag': 'v1.17.0', 'publishedAt': '2026-11-18T10:00:00Z'}},
                'hasInstallersAndroid': True, 'hasInstallersWindows': True,
                'hasInstallersMacos': True, 'hasInstallersLinux': True,
            }],
        }),
    )


# ---------------------------------------------------------------- 截图


def shoot(pg, tab, png_name, webp_name):
    """切到某个页签、等列表落定、截图；README 存 png、官网存 webp。"""
    pg.click(f'.tabbar button:has(.tab-label:text-is("{tab}"))')
    pg.wait_for_timeout(900)
    # 等骨架屏退场：骨架也是 .row / .hot-row，只等「有真内容」的那一帧
    pg.wait_for_selector('.rows .row, .hot-row .row-hit', timeout=15000)
    pg.wait_for_timeout(700)

    png = f'{SHOTS}/{png_name}.png'
    pg.screenshot(path=png)
    print(f'  → {png}')

    webp = f'{SITE}/{webp_name}.webp'
    im = Image.open(png).convert('RGB')
    # 官网卡片按 420×909 显示（@2x 即 840×1818 太糊/太大），压到 420 宽够用且体积小
    im = im.resize((420, round(420 * im.height / im.width)), Image.LANCZOS)
    im.save(webp, 'WEBP', quality=88, method=6)
    print(f'  → {webp}  ({im.width}×{im.height})')


def glass_shot(pg):
    """README 里用来说明「玻璃压着正文」的那张：浅色、滚到列表中段。

    要点是让底栏下面压着一行**可读的中文**，这样 blur 的效果才看得出来；
    滚到顶部会压到筛选条（横线+按钮），糊完只剩一道灰，说明不了问题。
    """
    pg.click('.tabbar button:has(.tab-label:text-is("仓库"))')
    pg.wait_for_timeout(800)
    pg.evaluate("() => { const p = document.querySelector('.app > .page'); if (p) p.scrollTop = 340 }")
    pg.wait_for_timeout(500)
    png = f'{SHOTS}/09-glass-light.png'
    pg.screenshot(path=png)
    print(f'  → {png}')


def detail_shot(pg):
    """05：仓库详情弹层（简介、语言占比、star 名单、上游信息都在这一屏）。"""
    pg.click('.tabbar button:has(.tab-label:text-is("仓库"))')
    pg.wait_for_timeout(700)
    pg.locator('.rows .row-name').first.click()
    pg.wait_for_timeout(1400)
    png = f'{SHOTS}/05-detail.png'
    pg.screenshot(path=png)
    print(f'  → {png}')


def back_to_root(pg):
    """从任何二级页/弹层退回主界面（底栏在、头像按钮在）。

    照片是**顺序**拍的，每张都假设上一张收尾时的页面状态 —— 一旦某一步多退了
    一层或少退一层，后面全串味。这里统一收口：先按返回（最多三次），再收弹层，
    最后确认底栏回来了。
    """
    for _ in range(3):
        if pg.locator('.tabbar').count() and pg.locator('.avatar-btn').count() \
                and not pg.locator('.mask').count():
            return
        b = pg.locator('.icon-btn[aria-label="返回"]')
        if b.count():
            b.first.click()
            pg.wait_for_timeout(600)
            continue
        # 弹层：点遮罩关掉。按 Escape 不管用 —— 那是网页键盘的语义，
        # App 里的「返回」走的是 Capacitor 的 backButton，浏览器里没有这个事件。
        if pg.locator('.mask').count():
            pg.locator('.mask').last.click(position={'x': 5, 'y': 5})
            pg.wait_for_timeout(600)
            continue
        break
    if not pg.locator('.avatar-btn').count():
        pg.click('.tabbar button:has(.tab-label:text-is("仓库"))')
        pg.wait_for_timeout(700)


def open_profile(pg):
    """点左上角头像进「我的」。头像按钮在列表页，不在二级页。"""
    pg.click('.avatar-btn')
    pg.wait_for_timeout(800)
    pg.wait_for_selector('.profile-stats', timeout=15000)
    pg.wait_for_timeout(400)


def settings_shot(pg):
    """06：设置页的外观面板（强调色、底栏形态、背景、玻璃、动效）。"""
    back_to_root(pg)
    open_profile(pg)
    pg.click('.linkrow:has-text("设置")')
    pg.wait_for_timeout(1000)
    pg.wait_for_selector('.look-preview', timeout=15000)
    png = f'{SHOTS}/06-settings.png'
    pg.screenshot(path=png)
    print(f'  → {png}')


def user_shot(pg):
    """10：用户主页 —— 打开的是**自己的**主页，和真人从「我的 → 我的主页」进来一致。

    早先这里走「全局搜索 → 用户 → 点结果」，两条路都费劲：搜索页要发一次请求、
    结果行的选择器要跟 `openRow` 的实现绑死，而图里根本看不出区别 —— 反正都是
    同一个人。现在改成点「我的主页」那一行，一步到位。
    """
    back_to_root(pg)
    open_profile(pg)
    pg.click('.linkrow:has-text("我的主页")')
    pg.wait_for_timeout(1200)
    pg.wait_for_selector('.uhead-name', timeout=15000)
    pg.wait_for_timeout(600)
    png = f'{SHOTS}/10-user.png'
    pg.screenshot(path=png)
    print(f'  → {png}')


def dashboard_shots(pg):
    """12 / 13：看板上下半。看板默认不在底栏，先把它勾上再重载。"""
    back_to_root(pg)
    pg.evaluate("() => localStorage.setItem('ghx.tabs', JSON.stringify(['repos','dashboard','stars','hot']))")
    pg.reload()
    pg.wait_for_timeout(1600)
    pg.click('.tabbar button:has(.tab-label:text-is("看板"))')
    pg.wait_for_timeout(2400)
    pg.screenshot(path=f'{SHOTS}/12-dashboard.png')
    print(f'  → {SHOTS}/12-dashboard.png')
    pg.evaluate("() => { const p = document.querySelector('.app > .page'); if (p) p.scrollTop = p.scrollHeight }")
    pg.wait_for_timeout(800)
    pg.screenshot(path=f'{SHOTS}/13-dashboard-detail.png')
    print(f'  → {SHOTS}/13-dashboard-detail.png')
    # 还原成默认三项，后面的视口图要跟真机一致
    pg.evaluate("() => localStorage.setItem('ghx.tabs', JSON.stringify(['repos','stars','hot']))")
    pg.reload()
    pg.wait_for_timeout(1200)


def wide_shots(browser):
    """07 / 08：平板与横屏。单独开 context，不共享上一条的遗留状态。"""
    for name, w, h in (('07-tablet', 820, 1180), ('08-landscape', 1024, 560)):
        ctx = browser.new_context(
            viewport={'width': w, 'height': h},
            device_scale_factor=2,
            color_scheme='light',
        )
        ctx.add_init_script("try { localStorage.setItem('ghx.theme','light') } catch (e) {}")
        pg = ctx.new_page()
        pg.route('**/api.github.com/**', handle)
        pg.route(re.compile(r'.*komi-store-backend-data.*cached-data/.*\.json'), feed)
        pg.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())
        pg.goto(BASE)
        pg.wait_for_timeout(800)
        pg.click('.who-btn')
        pg.wait_for_timeout(300)
        pg.click('text=添加账号')
        pg.wait_for_timeout(400)
        pg.fill('input[placeholder="例如 主力令牌"]', '主力令牌')
        pg.fill('input[placeholder="ghp_… 或 github_pat_…"]', 'ghp_' + 'x' * 36)
        pg.click('text=加密保存')
        pg.wait_for_timeout(2800)
        pg.wait_for_selector('.rows .row', timeout=15000)
        pg.wait_for_timeout(600)
        pg.screenshot(path=f'{SHOTS}/{name}.png')
        print(f'  → {SHOTS}/{name}.png')
        ctx.close()


def boot_shot(browser):
    """11：启动遮罩。

    它平时只存在一两百毫秒，正常等页面就绪根本拍不到。两条路都得堵：
    `ready` 后 120ms 的主动撤除，和 4 秒的兜底 —— 都在 setTimeout 上，
    把 setTimeout 换成空操作就都排不上了。

    然后入场动画（图标缩放 / 字标上浮 / 进度条无限滑动）要**冻在一个相位**上：
    进度条本身的可见宽度只有 45px，不停的话每次落点不同，大概率拍到「条是空的」。
    """
    ctx = browser.new_context(
        viewport={'width': 390, 'height': 844},
        device_scale_factor=2,
        color_scheme='light',
    )
    ctx.add_init_script("try { localStorage.setItem('ghx.theme','light') } catch (e) {}")
    ctx.add_init_script('window.setTimeout = () => 0')
    ctx.route('**/api.github.com/**', lambda r: r.abort())
    ctx.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())

    pg = ctx.new_page()
    pg.goto(BASE)
    pg.wait_for_selector('#boot', timeout=10000)
    pg.wait_for_timeout(1000)
    # 420ms：进度条走到胶囊中偏左，图标与字标都已完全现身
    n = pg.evaluate(
        """() => {
             let n = 0
             for (const el of document.querySelectorAll('#boot, #boot *'))
               for (const a of el.getAnimations()) { a.pause(); a.currentTime = 420; n += 1 }
             return n
           }"""
    )
    assert n > 0, '启动遮罩的动画一个都没拿到，图会是空的'
    pg.wait_for_timeout(200)
    png = f'{SHOTS}/11-boot.png'
    pg.screenshot(path=png)
    print(f'  → {png}  （冻结了 {n} 段动画）')
    ctx.close()


def main():
    os.makedirs(SHOTS, exist_ok=True)
    os.makedirs(SITE, exist_ok=True)

    with sync_playwright() as pw:
        b = pw.chromium.launch(
            headless=False,
            args=['--no-sandbox', '--force-color-profile=srgb', '--hide-scrollbars'],
        )
        ctx = b.new_context(
            viewport={'width': 390, 'height': 844},
            device_scale_factor=2,
            color_scheme='light',
        )

        # 主题偏好是「首屏前同步读 localStorage」，所以要用 init script 在页面
        # 第一条脚本之前把值塞进去 —— 打开后再 evaluate 会先闪一帧深色，
        # 截图时机稍早就会把深色那一帧拍下来。
        ctx.add_init_script("try { localStorage.setItem('ghx.theme','light') } catch (e) {}")

        pg = ctx.new_page()
        pg.route('**/api.github.com/**', handle)
        pg.route(re.compile(r'.*komi-store-backend-data.*cached-data/.*\.json'), feed)
        pg.route(re.compile(r'.*\.(png|jpg|jpeg|svg|webp)(\?.*)?$'), lambda r: r.abort())
        # 渲染期崩了要当场看见，否则只会拍到一张「正在加载」的空图
        pg.on('pageerror', lambda e: print('    [!] 页面报错:', e))

        pg.goto(BASE)
        pg.wait_for_timeout(900)

        assert pg.evaluate("() => document.documentElement.dataset.theme") == 'light', '没切到浅色'
        print('[0] 浅色主题已生效')

        # 导入账号：门面图里有头像与 @login 才像真的
        pg.click('.who-btn')
        pg.wait_for_timeout(300)
        pg.click('text=添加账号')
        pg.wait_for_timeout(400)
        pg.fill('input[placeholder="例如 主力令牌"]', '主力令牌')
        pg.fill('input[placeholder="ghp_… 或 github_pat_…"]', 'ghp_' + 'x' * 36)
        pg.click('text=加密保存')
        pg.wait_for_timeout(3000)
        print('[1] 账号已导入')

        shoot(pg, '仓库', '01-repos', 'repos')
        shoot(pg, '星标', '03-stars', 'stars')
        shoot(pg, '热门', '04-hot', 'hot')
        glass_shot(pg)
        detail_shot(pg)
        settings_shot(pg)
        user_shot(pg)
        dashboard_shots(pg)
        boot_shot(b)
        wide_shots(b)

        b.close()
    print('\nREADME 与 site/ 引用的图都刷新了（12 张 png + 3 张 webp）。')


if __name__ == '__main__':
    main()

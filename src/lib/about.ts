/**
 * 关于页与官网共用的文本。
 *
 * 放在 lib 里而不是写死在组件里，有两个原因：
 * 1. 链接只有一个来源 —— 官网地址改了，设置页、关于页、官网互链不会各说各的；
 * 2. 单测能直接对着数据断言（作者是不是两个、链接是不是 https、免责有没有
 *    写到「非官方」），不用去解析 JSX。
 *
 * 这里只放「事实」，不放版式。图标、分组、排版都在 `ui/AboutPage.tsx`。
 */

/**
 * 官网。GitHub Pages 的项目站点，和源码在同一个仓库，发布子目录 `site/`。
 *
 * 早先挂在独立的 `<用户名>.github.io` 仓库上，好处只是路径不带前缀；为这点
 * 便利多养一个仓库、官网改动还要记得去另一处提交，不划算。搬回来以后所有
 * 资源引用都写成相对路径（`assets/…`），换子路径、换域名都不用动页面。
 */
export const SITE_URL = 'https://zjkl0330.github.io/ghx/'
export const SITE_LABEL = 'zjkl0330.github.io/ghx'

export const REPO_URL = 'https://github.com/zjkl0330/ghx'
export const RELEASES_URL = 'https://github.com/zjkl0330/ghx/releases'
export const ISSUES_URL = 'https://github.com/zjkl0330/ghx/issues'

export const LICENSE = 'Apache-2.0'

export interface Author {
  /** 界面上的主标题 */
  name: string
  /** 一行身份：GitHub 账号 */
  handle: string
  role: string
  /** 做了什么。只写能确认的，不替人补故事 */
  note: string
  /** 点开去哪；没有公开主页就是 null，界面上只展示不变成链接 */
  href: string | null
  /** 头像文件名，对应 `src/assets/avatars/<id>.webp` */
  avatar: 'zjkl0330' | '827802685'
}

export const AUTHORS: Author[] = [
  {
    name: '827802685',
    handle: '@827802685',
    role: '原作者',
    note: 'ghx 最初由他写出来：仓库管理、令牌保险库、代码浏览这套骨架。',
    href: 'https://github.com/827802685',
    avatar: '827802685',
  },
  {
    name: 'zjkl0330',
    handle: '@zjkl0330',
    role: '现在的维护者',
    note: '接手后继续维护：下载加速、热门榜单、手表版与 Windows 桌面版。',
    href: 'https://github.com/zjkl0330',
    avatar: 'zjkl0330',
  },
]

/**
 * 免责声明的条目。
 *
 * 每一条都是「用户可能真的会踩」的事，不是免责模板：
 * 令牌在谁手里、哪一下不可撤销、哪些东西随时会坏。
 */
export const DISCLAIMER: string[] = [
  '这不是 GitHub 官方产品。本项目与 GitHub, Inc. 没有隶属、合作或背书关系；GitHub 名称、Octocat 图形与相关徽标归 GitHub, Inc. 所有。',
  '令牌由你自己保管。客户端没有后端，PAT 以 AES-256-GCM 密文存在本机；设备丢失、被别人解锁、贴进聊天窗口或截图，都可能泄露，异常请立刻到 GitHub 撤销该令牌。',
  '写操作不可撤销。删除仓库、公开转私有（会永久失去 star 与 watcher）、归档、覆盖远端文件、发布或删除发行版，按下去就是真的改了你自己的账号。',
  '第三方依赖随时会变。GitHub API、免费翻译通道、应用目录、各路加速站都不由本项目控制，改接口、限流、关停都会让对应功能失效，不承诺可用性。',
  '请合规使用。遵守 GitHub 服务条款、API 使用条款与所在地法律，不要拿它做刷量、批量注册、抓取他人数据这类事情。',
]

/** 功能分组。分组名与条目都在官网上复用，改一边记得改另一边。 */
export interface FeatureGroup {
  title: string
  items: { title: string; text: string }[]
}

export const FEATURE_GROUPS: FeatureGroup[] = [
  {
    title: '账号与安全',
    items: [
      { title: '令牌保险库', text: '多把 PAT 加密落盘，明文只在请求瞬间出现在内存；主 / 副密钥分开存。' },
      { title: '多账号工作区', text: '每个账号一套独立的页面栈、筛选与缓存，切走再切回接着看。' },
      { title: '备份与恢复', text: '整份设置导出成 JSON，可选连密钥一起走，也能直传 WebDAV 云盘。' },
    ],
  },
  {
    title: '仓库与代码',
    items: [
      { title: '仓库管理', text: '新建、改简介与话题、转可见度、归档、删除，批量动作逐条回执。' },
      { title: '代码浏览与编辑', text: '逐级进目录、带行号看文件、图片直接预览，改文件用 sha 防覆盖。' },
      { title: '提交与分支', text: '文件级历史、逐文件 diff、分支标签的增删改，任意两个分支可对比。' },
    ],
  },
  {
    title: '阅读与协作',
    items: [
      { title: '自述与机翻', text: 'Markdown 表格、代码块、徽章都能显示；英文简介自动翻中文并标「译」。' },
      { title: 'Issue 与 PR', text: '筛选、评论、改状态、看 diff、审阅，不用回浏览器。' },
      { title: '通知', text: '未读列表与线程详情，标记已读后就地消失。' },
    ],
  },
  {
    title: '发现与数据',
    items: [
      { title: '热门榜单', text: 'GitHub 新仓库、原站 Trending 快照、HelloGitHub 中文精选三个来源。' },
      { title: '数据看板', text: '仓库 / Star / 提交 / 连续活跃四项指标，贡献日历点开看当天明细。' },
      { title: '下载加速', text: '安装包、发行版附件与源码 ZIP 走同一条候选线路，可自动测速选最快。' },
    ],
  },
]

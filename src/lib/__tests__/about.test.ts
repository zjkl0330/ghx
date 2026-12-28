import { readFileSync, existsSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  AUTHORS,
  DISCLAIMER,
  FEATURE_GROUPS,
  LICENSE,
  SITE_URL,
  REPO_URL,
  RELEASES_URL,
  ISSUES_URL,
  TOKEN_SCOPES,
} from '../about'

/**
 * 关于页 / 官网的内容守则。
 *
 * 这两处写的是同一批事实（谁做的、官网在哪、出事了谁负责），但它们一个是
 * TSX、一个是手写 HTML，没有任何机制保证同步。这里把「必须同时对」的部分
 * 钉住：作者名、作者的一句话、官网地址。
 *
 * 头像用文件系统检查，不是检查字符串 —— 之前踩过「改了文件名，构建照过，
 * 上线后头像 404」的坑（Vite 对缺失的 import 会直接报错，但对 `<img src>`
 * 拼接的路径不会）。
 */

const SITE = readFileSync(new URL('../../../site/index.html', import.meta.url), 'utf-8')
// 官网拆成多页后，作者与免责搬到了 about.html；事实校验跟着页面走
const ABOUT = readFileSync(new URL('../../../site/about.html', import.meta.url), 'utf-8')

describe('作者', () => {
  it('就是两个人，角色分别是原作者与维护者', () => {
    expect(AUTHORS).toHaveLength(2)
    expect(AUTHORS.map((a) => a.role)).toEqual(['原作者', '现在的维护者'])
  })

  it('每个人的头像文件都在 src/assets/avatars 下', () => {
    for (const a of AUTHORS) {
      const file = new URL(`../../assets/avatars/${a.avatar}.webp`, import.meta.url)
      expect(existsSync(file), `${a.avatar}.webp 不存在`).toBe(true)
    }
  })

  it('有公开主页的人才给链接，且必须是 https', () => {
    for (const a of AUTHORS) {
      if (a.href === null) continue
      expect(a.href.startsWith('https://')).toBe(true)
    }
    // 827802685 是 GitHub 账号，不是 QQ 号；链接指向 GitHub 主页
    expect(AUTHORS[0].handle).toBe('@827802685')
    expect(AUTHORS[0].href).toBe('https://github.com/827802685')
  })

  it('官网页面把两位作者都写上了，连那句介绍也一致', () => {
    for (const a of AUTHORS) {
      expect(ABOUT).toContain(a.name)
      expect(ABOUT).toContain(a.note)
    }
  })
})

describe('链接', () => {
  it('官网是 https 且以 / 结尾（拼相对路径不会吃掉最后一段）', () => {
    expect(SITE_URL).toBe('https://zjkl0330.github.io/ghx/')
    expect(SITE).toContain(SITE_URL)
  })

  it('仓库 / 发行版 / 反馈都在同一个仓库下', () => {
    for (const url of [REPO_URL, RELEASES_URL, ISSUES_URL]) {
      expect(url.startsWith('https://github.com/zjkl0330/ghx')).toBe(true)
    }
  })

  it('许可证是 Apache-2.0', () => {
    expect(LICENSE).toBe('Apache-2.0')
    expect(ABOUT).toContain('Apache License 2.0')
  })
})

describe('免责声明', () => {
  it('七个必须说到的点都在：非官方、账号风险、后果自负、令牌、不可撤销、第三方、合规', () => {
    const all = DISCLAIMER.join('\n')
    expect(DISCLAIMER).toHaveLength(7)
    expect(all).toContain('GitHub, Inc.')
    // N6 追加的两条：这是第三方客户端，用户得知道可能被限制，也得知道责任在自己
    expect(all).toContain('封禁')
    expect(all).toContain('后果自负')
    expect(all).toContain('令牌由你自己保管')
    expect(all).toContain('不可撤销')
    expect(all).toContain('第三方依赖')
    expect(all).toContain('合规')
  })

  it('官网上一条不少（两边文案允许不同，但要点不能丢）', () => {
    for (const key of ['GitHub, Inc.', '令牌由你自己保管', '不可撤销', '第三方依赖', '合规']) {
      expect(ABOUT).toContain(key)
    }
  })

  it('令牌权限逐项写清用途与代价，不是只列一串 scope 名', () => {
    expect(TOKEN_SCOPES.length).toBeGreaterThanOrEqual(5)
    for (const s of TOKEN_SCOPES) {
      expect(s.scope.trim()).not.toBe('')
      expect(s.why.trim().length).toBeGreaterThan(8)
      expect(s.without.trim().length).toBeGreaterThan(4)
    }
    // 最小权限要可执行：删仓库必须是「可以不给」的那一类
    const del = TOKEN_SCOPES.find((s) => s.scope === 'delete_repo')
    expect(del?.without).toContain('可以不给')
  })
})

describe('功能介绍', () => {
  it('四组，每组三条，标题与说明都不空', () => {
    expect(FEATURE_GROUPS).toHaveLength(4)
    for (const g of FEATURE_GROUPS) {
      expect(g.items).toHaveLength(3)
      for (const it of g.items) {
        expect(it.title.trim().length).toBeGreaterThan(1)
        expect(it.text.trim().length).toBeGreaterThan(8)
      }
    }
  })

  it('官网上至少列出每个分组里的第一条（不要求一字不差，但不能整组缺席）', () => {
    for (const g of FEATURE_GROUPS) {
      // 分组里的条目在官网上不一定全有（官网只挑了八张卡），
      // 但每个分组至少要有一条落地，否则就是漏了一整块能力
      const hit = g.items.some((it) => SITE.includes(it.title))
      expect(hit, `官网没提到「${g.title}」里的任何一条`).toBe(true)
    }
  })
})

describe('品牌图标', () => {
  it('关于页用的是「底板 + 标记」的合成图，两层都在', () => {
    const svg = readFileSync(new URL('../../assets/brand/ghx-logo.svg', import.meta.url), 'utf-8')
    expect(svg).toContain('id="bg"')
    expect(svg).toContain('id="disk"')
    // 猫的路径首尾片段：被截断的话整块标记就空了
    expect(svg).toContain('M8 0C3.58 0 0 3.58 0 8c0 3.54')
  })
})

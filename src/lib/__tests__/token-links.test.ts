import { describe, expect, it } from 'vitest'
import {
  FINE_TOKEN_URL,
  TOKEN_DESC,
  TOKEN_SCOPES,
  classicTokenUrl,
} from '../token-links'

describe('令牌创建页地址', () => {
  it('默认预填应用真正用到的 scopes', () => {
    const url = classicTokenUrl()
    expect(url).toContain('scopes=repo,read:user,workflow,notifications,gist')
  })

  it('scopes 的逗号不转义成 %2C', () => {
    expect(classicTokenUrl()).not.toContain('%2C')
  })

  it('描述按 query 规则编码，不把空格原样塞进 URL', () => {
    expect(classicTokenUrl('我的 主力令牌')).toContain('description=%E6%88%91%E7%9A%84%20%E4%B8%BB%E5%8A%9B%E4%BB%A4%E7%89%8C')
  })

  it('空描述不留下一个空的 description=', () => {
    expect(classicTokenUrl('')).toBe(`https://github.com/settings/tokens/new?scopes=${TOKEN_SCOPES.join(',')}`)
  })

  it('空 scopes 只剩描述', () => {
    expect(classicTokenUrl(TOKEN_DESC, [])).toBe(
      `https://github.com/settings/tokens/new?description=${TOKEN_DESC}`,
    )
  })

  it('两者都空时回到不带 query 的页面', () => {
    expect(classicTokenUrl('', [])).toBe('https://github.com/settings/tokens/new')
  })

  it('细粒度令牌页是固定的新地址', () => {
    expect(FINE_TOKEN_URL).toBe('https://github.com/settings/personal-access-tokens/new')
  })
})

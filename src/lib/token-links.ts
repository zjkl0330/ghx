/**
 * 「去 GitHub 建一枚令牌」的地址。
 *
 * GitHub 没有创建 PAT 的 API（只有列出/撤销），所以只能在网页上建完再粘回来。
 * 能省的手工步骤只有两处：预填描述和预勾 scopes —— 网页端认 `description` 与
 * `scopes` 两个 query 参数，勾错一项就少一个功能，预填比写一段说明更实在。
 *
 * 不预填 `delete_repo`：它只影响「删除仓库」，默认给出去太危险，
 * 真要删的时候 GitHub 会报 403，那时的提示已经能说清缺什么。
 */

/** 应用实际会打交道的权限：仓库读写、登录名、Actions、通知、代码片段 */
export const TOKEN_SCOPES = ['repo', 'read:user', 'workflow', 'notifications', 'gist'] as const

/** 预填的描述，同时也是令牌列表里一眼能认出来的名字 */
export const TOKEN_DESC = 'ghx'

/**
 * 经典 PAT 创建页。
 *
 * scopes 用逗号连接且不转义：GitHub 文档里的示例就是 `?scopes=repo,gist`，
 * 转成 %2C 虽然大概率也能识别，但没必要赌。
 */
export function classicTokenUrl(
  description: string = TOKEN_DESC,
  scopes: readonly string[] = TOKEN_SCOPES,
): string {
  const parts: string[] = []
  if (scopes.length > 0) parts.push(`scopes=${scopes.join(',')}`)
  if (description) parts.push(`description=${encodeURIComponent(description)}`)
  return parts.length === 0
    ? 'https://github.com/settings/tokens/new'
    : `https://github.com/settings/tokens/new?${parts.join('&')}`
}

/**
 * 细粒度 PAT 创建页。
 *
 * 网页端能预填 name / description / expires_in，但真正决定权限的矩阵
 * （先选资源所有者，再逐个仓库勾 Contents / Issues / Actions）跟着前端会话走，
 * URL 带不过去；硬填一个名字还可能撞上同名令牌，所以只把人送到这一页。
 */
export const FINE_TOKEN_URL = 'https://github.com/settings/personal-access-tokens/new'

/** 已有令牌的管理页，给「去网页撤销」这类文案用 */
export const TOKEN_LIST_URL = 'https://github.com/settings/tokens'

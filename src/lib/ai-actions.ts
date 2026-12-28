/**
 * AI 动作框架（R12）：封闭枚举 → schema 校验 → 确认面板 → 审计落盘。
 *
 * 现在**没有接任何模型**。这一层的意义是把将来接模型要守的三条先钉住：
 *
 *   1. **动作类型封闭**。能做的事只有 `AI_ACTION_IDS` 里列出的这些，
 *      而且只读 —— 模型回什么都不会直接写 GitHub。新增一个动作必须同时
 *      写清楚 input / output 的字段表，否则 `runAiAction` 直接拒绝。
 *   2. **进出都校验**。input 来自界面，output 来自（将来的）模型，
 *      两边都可能是脏的。校验器故意不做类型转换、不做自动截断：
 *      把 `'3'` 当 `3`、把超长文本悄悄切掉，都会让「用户确认过的内容」
 *      和「实际发出去的内容」不一致，那是最难查的一类问题。
 *   3. **审计留痕**。每次执行都产出一条审计（`ai-action`），
 *      写明动作、目标与「本地草案」这个事实，方便事后对账。
 *
 * 当前的草案由 `digestRepo` 按仓库公开字段拼出来，纯本地、确定性
 * （时间通过参数注入，便于单测）。接模型时替换的只是「产出草案」这一步，
 * 校验、确认、审计都不用动。
 */

/** 封闭枚举：能登记的 AI 动作只有这些 */
export const AI_ACTION_IDS = ['repo-digest'] as const

export type AiActionId = (typeof AI_ACTION_IDS)[number]

/** 校验器认的字段类型。故意只留这几种，够表达只读洞察，又不用引一个 schema 库 */
type FieldType = 'string' | 'number' | 'boolean' | 'string[]' | 'langs'

export interface FieldSpec {
  type: FieldType
  required?: boolean
  /** 字符串的最大长度（按字符数，不按字节） */
  maxLength?: number
  /** 数组最多几项 */
  maxItems?: number
  /** 数字下限 */
  min?: number
}

export interface AiActionSpec {
  id: AiActionId
  label: string
  /**
   * 只读标记。
   *
   * 不是装饰：这张表里出现写操作就意味着模型能改用户仓库，
   * 和「AI 只做封闭枚举的只读洞察」这条红线冲突。留着字段是为了让下一个人
   * 一眼看见这条约束。
   */
  readOnly: true
  /** 送进模型的字段，同时也是确认面板要逐项列给用户看的东西 */
  input: Record<string, FieldSpec>
  /** 模型必须按这个结构回；本地草案走同一套校验 */
  output: Record<string, FieldSpec>
}

export const AI_ACTIONS: Record<AiActionId, AiActionSpec> = {
  'repo-digest': {
    id: 'repo-digest',
    label: '仓库速览',
    readOnly: true,
    input: {
      fullName: { type: 'string', required: true, maxLength: 140 },
      description: { type: 'string', maxLength: 500 },
      topics: { type: 'string[]', maxItems: 20 },
      language: { type: 'string', maxLength: 40 },
      languages: { type: 'langs', maxItems: 4 },
      stars: { type: 'number', min: 0 },
      forks: { type: 'number', min: 0 },
      archived: { type: 'boolean' },
      fork: { type: 'boolean' },
      pushedAt: { type: 'string', maxLength: 40 },
    },
    output: {
      title: { type: 'string', required: true, maxLength: 80 },
      facts: { type: 'string[]', required: true, maxItems: 6 },
      gaps: { type: 'string[]', maxItems: 4 },
      note: { type: 'string', required: true, maxLength: 200 },
    },
  },
}

export interface AiFieldIssue {
  field: string
  message: string
}

export type AiValidation =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; issues: AiFieldIssue[] }

const LANG_NAME_MAX = 40

/**
 * 按字段表校验一份数据。
 *
 * 缺可选字段不算错（界面拿不到的语言占比、没人写简介都是正常情况）；
 * 缺必填、类型不对、超长、超项数各记一条 issue，全部收集完再返回 ——
 * 只报第一条会让用户改一次报一次。
 */
export function validateFields(
  schema: Record<string, FieldSpec>,
  raw: unknown,
): AiValidation {
  const issues: AiFieldIssue[] = []
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const out: Record<string, unknown> = {}

  for (const [field, spec] of Object.entries(schema)) {
    const value = src[field]
    if (value === undefined || value === null) {
      if (spec.required) issues.push({ field, message: '缺少必填字段' })
      continue
    }

    switch (spec.type) {
      case 'string': {
        if (typeof value !== 'string') {
          issues.push({ field, message: '应为文本' })
          break
        }
        if (spec.maxLength !== undefined && value.length > spec.maxLength) {
          issues.push({ field, message: `超过 ${spec.maxLength} 字上限` })
          break
        }
        out[field] = value
        break
      }
      case 'number': {
        if (typeof value !== 'number' || !Number.isFinite(value)) {
          issues.push({ field, message: '应为数字' })
          break
        }
        if (spec.min !== undefined && value < spec.min) {
          issues.push({ field, message: `不能小于 ${spec.min}` })
          break
        }
        out[field] = value
        break
      }
      case 'boolean': {
        if (typeof value !== 'boolean') {
          issues.push({ field, message: '应为布尔值' })
          break
        }
        out[field] = value
        break
      }
      case 'string[]': {
        if (!Array.isArray(value)) {
          issues.push({ field, message: '应为文本数组' })
          break
        }
        if (!value.every((v) => typeof v === 'string')) {
          issues.push({ field, message: '数组里混了非文本项' })
          break
        }
        if (spec.maxItems !== undefined && value.length > spec.maxItems) {
          issues.push({ field, message: `最多 ${spec.maxItems} 项` })
          break
        }
        out[field] = value
        break
      }
      case 'langs': {
        if (!Array.isArray(value)) {
          issues.push({ field, message: '应为语言占比数组' })
          break
        }
        if (spec.maxItems !== undefined && value.length > spec.maxItems) {
          issues.push({ field, message: `最多 ${spec.maxItems} 项` })
          break
        }
        const bad = value.find((v) => {
          if (!v || typeof v !== 'object') return true
          const item = v as { name?: unknown; pct?: unknown }
          return (
            typeof item.name !== 'string' ||
            item.name.length === 0 ||
            item.name.length > LANG_NAME_MAX ||
            typeof item.pct !== 'number' ||
            !Number.isFinite(item.pct) ||
            item.pct < 0 ||
            item.pct > 100
          )
        })
        if (bad) {
          issues.push({ field, message: '语言项应为 { name, pct }，且占比在 0–100' })
          break
        }
        out[field] = value
        break
      }
    }
  }

  return issues.length ? { ok: false, issues } : { ok: true, value: out }
}

/* ---------------- 草案（本地产出，不接模型） ---------------- */

export interface RepoDigestInput {
  fullName: string
  description?: string
  topics?: string[]
  language?: string
  languages?: Array<{ name: string; pct: number }>
  stars?: number
  forks?: number
  archived?: boolean
  fork?: boolean
  pushedAt?: string
}

export interface RepoDigest {
  title: string
  facts: string[]
  gaps: string[]
  note: string
}

const DAY = 86_400_000

/**
 * 仓库速览草案。
 *
 * 只写「从字段里能直接读出来的事实」，不做质量评判：stars 高不等于好，
 * issue 多也不等于没人管。给的是让人自己判断的材料，不是评级。
 */
export function digestRepo(input: RepoDigestInput, now: number = Date.now()): RepoDigest {
  const facts: string[] = []
  const gaps: string[] = []

  facts.push(input.description?.trim() ? input.description.trim() : '仓库没有写简介')

  const top = input.languages?.[0]
  if (top) {
    const rest = (input.languages ?? []).slice(1, 3).map((l) => `${l.name} ${l.pct}%`)
    facts.push(`${top.name} 占 ${top.pct}%${rest.length ? `，其次 ${rest.join('、')}` : ''}`)
  } else if (input.language) {
    facts.push(`主语言 ${input.language}`)
  }

  const stars = input.stars ?? 0
  const forks = input.forks ?? 0
  facts.push(`${stars} star · ${forks} fork`)

  const pushed = describePushed(input.pushedAt, now)
  if (pushed) facts.push(pushed)

  if (input.archived) facts.push('已归档：只读，不接收提交与新 issue')
  if (input.fork) facts.push('这是复刻仓库，看活跃度以上游为准')

  const topics = (input.topics ?? []).filter((t) => t.trim().length > 0)
  if (topics.length) facts.push(`话题：${topics.slice(0, 5).join(' · ')}`)
  else gaps.push('没有话题，搜索与推荐里不容易被找到')

  if (!input.description?.trim()) gaps.push('缺简介，外部用户判断用途的成本很高')
  if (input.archived) gaps.push('归档仓库不接收改动，只适合参考实现')

  return {
    title: `${input.fullName} 速览`,
    facts: facts.slice(0, 6),
    gaps: gaps.slice(0, 4),
    note: '本地草案：不联网、不调用模型，仅按仓库公开字段拼出。',
  }
}

/** 把 pushed_at 说成「今天 / N 天前 / N 个月前」；解析不了就返回空串（不硬编一句话） */
function describePushed(iso: string | undefined, now: number): string {
  if (!iso) return ''
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return ''
  const days = Math.max(0, Math.floor((now - t) / DAY))
  if (days === 0) return '今天有推送'
  if (days < 30) return `最近一次推送在 ${days} 天前`
  if (days < 365) return `最近一次推送在 ${Math.floor(days / 30)} 个月前`
  return `最近一次推送在 ${Math.floor(days / 365)} 年前`
}

/* ---------------- 执行闭环 ---------------- */

export class AiActionError extends Error {
  readonly issues: AiFieldIssue[]

  constructor(message: string, issues: AiFieldIssue[] = []) {
    super(message)
    this.name = 'AiActionError'
    this.issues = issues
  }
}

export interface AiAuditLine {
  target: string
  text: string
}

export interface AiRunResult {
  actionId: AiActionId
  input: Record<string, unknown>
  output: RepoDigest
  audit: AiAuditLine
}

/** 认一下 id 是不是枚举里的；不是就当调用方写错了，直接拒绝 */
export function aiActionSpec(id: string): AiActionSpec {
  const spec = (AI_ACTIONS as Record<string, AiActionSpec | undefined>)[id]
  if (!spec) throw new AiActionError(`未登记的 AI 动作：${id}`)
  return spec
}

/**
 * 走完一次闭环：校验 input → 产出草案 → 校验 output → 给出审计行。
 *
 * 草案也要过 output 校验：将来换成模型时这一层不用改；现在则是自检 ——
 * 模板拼出来的结构对不上字段表，说明代码和约定脱节了，应当立刻炸在测试里。
 */
export function runAiAction(
  id: AiActionId,
  raw: unknown,
  now: number = Date.now(),
): AiRunResult {
  const spec = aiActionSpec(id)

  const input = validateFields(spec.input, raw)
  if (!input.ok) {
    throw new AiActionError(
      `「${spec.label}」的输入不合规：${input.issues.map((i) => `${i.field} ${i.message}`).join('；')}`,
      input.issues,
    )
  }

  // 校验器只放行字段表里的字段，形状一定对得上；这里只是让 TS 知道结论
  const draft = digestRepo(input.value as unknown as RepoDigestInput, now)
  const output = validateFields(spec.output, draft)
  if (!output.ok) {
    throw new AiActionError(
      `「${spec.label}」的草案结构不合规：${output.issues.map((i) => `${i.field} ${i.message}`).join('；')}`,
      output.issues,
    )
  }

  return {
    actionId: id,
    input: input.value,
    output: draft,
    audit: {
      target: String(input.value.fullName ?? ''),
      text: `${spec.label} · 本地草案（未接模型）`,
    },
  }
}

/* ---------------- 确认面板要展示的字段 ---------------- */

const FIELD_LABEL: Record<string, string> = {
  fullName: '仓库',
  description: '简介',
  topics: '话题',
  language: '主语言',
  languages: '语言占比',
  stars: 'Star',
  forks: 'Fork',
  archived: '归档',
  fork: '复刻',
  pushedAt: '最近推送',
}

const PREVIEW_MAX = 46

/**
 * 确认面板逐行展示「这次要读什么」。
 *
 * 现在不外发，但这张表将来就是「要发给模型的原文」—— 先让用户看得见，
 * 等接模型那天不用再补一个「你发了什么」的界面。
 */
export function inputPreview(id: AiActionId, raw: unknown): Array<{ label: string; value: string }> {
  const spec = aiActionSpec(id)
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const rows: Array<{ label: string; value: string }> = []

  for (const field of Object.keys(spec.input)) {
    const value = src[field]
    if (value === undefined || value === null) continue
    const label = FIELD_LABEL[field] ?? field
    rows.push({ label, value: previewText(value) })
  }
  return rows
}

function previewText(value: unknown): string {
  if (Array.isArray(value)) {
    const parts = value.map((v) => {
      if (v && typeof v === 'object') {
        const item = v as { name?: unknown; pct?: unknown }
        return typeof item.name === 'string' ? `${item.name} ${item.pct}%` : ''
      }
      return String(v)
    })
    const text = parts.filter(Boolean).join(' · ')
    return text.length > PREVIEW_MAX ? `${text.slice(0, PREVIEW_MAX)}…` : text
  }
  if (typeof value === 'boolean') return value ? '是' : '否'
  const text = String(value)
  return text.length > PREVIEW_MAX ? `${text.slice(0, PREVIEW_MAX)}…` : text
}

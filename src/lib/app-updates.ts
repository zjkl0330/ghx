/**
 * 预置的 GitHub 应用更新目录。
 *
 * 预置条目固定维护；用户也可以在自己的设备上添加自定义条目（存本地 KV），
 * 自定义条目同样只查询用户填写的包名，不会在后台扫描其它应用。
 */
import type { ReleaseAsset } from './types'

export interface AppCatalogEntry {
  id: string
  name: string
  packageName: string
  /** GitHub 仓库 full_name */
  repo: string
  note: string
  /** APK 文件名需要包含的片段（忽略大小写，按顺序优先） */
  assetIncludes: string[]
  /** 不选的资产片段 */
  assetExcludes?: string[]
  /** 用户自己添加的条目 */
  custom?: boolean
}

export const APP_CATALOG: AppCatalogEntry[] = [
  {
    id: 'dsh-go',
    name: 'DSH Go',
    packageName: 'io.github.ccch1mneyyy.dsh_app',
    repo: 'ccch1mneyyy/dsh-go',
    note: 'DeepSeek Harness 手机客户端',
    assetIncludes: ['-arm64.apk'],
    assetExcludes: ['.dshdelta', '.sig'],
  },
  {
    id: 'march7th',
    name: '三月七小助手',
    packageName: 'top.m7a',
    repo: 'moesnow/March7thAssistant',
    note: '崩坏：星穹铁道自动化助手',
    assetIncludes: ['_android.apk'],
    assetExcludes: ['.7z', '.zip', '.dmg'],
  },
  {
    id: 'v2rayng',
    name: 'v2rayNG',
    packageName: 'com.v2ray.ang',
    repo: '2dust/v2rayNG',
    note: 'V2Ray / Xray Android 客户端',
    assetIncludes: ['_arm64-v8a.apk'],
    assetExcludes: ['fdroid', '.sig'],
  },
  {
    id: 'clash-meta',
    name: 'Clash Meta',
    packageName: 'com.github.metacubex.clash.meta',
    repo: 'MetaCubeX/ClashMetaForAndroid',
    note: 'Mihomo / Clash Meta Android 客户端',
    assetIncludes: ['-meta-arm64-v8a-release.apk'],
    assetExcludes: ['fdroid', '.sig'],
  },
  {
    id: 'termux',
    name: 'Termux',
    packageName: 'com.termux',
    repo: 'termux/termux-app',
    note: 'Android 终端环境',
    assetIncludes: ['_arm64-v8a.apk'],
    assetExcludes: ['.sig', 'sha256sums'],
  },
  {
    id: 'shizuku',
    name: 'Shizuku',
    packageName: 'moe.shizuku.privileged.api',
    repo: 'RikkaApps/Shizuku',
    note: 'Android 高级权限桥接',
    assetIncludes: ['.apk'],
    assetExcludes: ['.sig'],
  },
]

/** 自定义应用在本地 KV 里的存储键 */
export const CUSTOM_APP_STORAGE_KEY = 'ghx.appupdates.custom.v1'

/** 自定义条目默认排除的签名 / 校验文件 */
export const CUSTOM_APP_EXCLUDES = ['.sig', '.sha', 'sha256sum']

export interface CustomAppInput {
  repo: string
  packageName: string
  name?: string
  /** 逗号 / 空格分隔的 APK 文件名关键字，可留空 */
  assetKeywords?: string
}

function parseAssetKeywords(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(/[\s,;，；]+/)
    .map((s) => s.trim())
    .filter(Boolean)
}

/**
 * 校验并构造一个自定义应用条目。
 *
 * 包名必须像 Android 包名；仓库必须是 owner/name。校验失败返回 error，
 * 调用方直接显示在添加表单下面。
 */
export function buildCustomApp(input: CustomAppInput): { entry?: AppCatalogEntry; error?: string } {
  const repo = (input.repo ?? '').trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '')
  const parts = repo.split('/')
  if (parts.length !== 2 || !/^[A-Za-z0-9_.-]+$/.test(parts[0]) || !/^[A-Za-z0-9_.-]+$/.test(parts[1])) {
    return { error: '仓库格式应为 owner/name，例如 v2fly/v2ray-core' }
  }
  const packageName = (input.packageName ?? '').trim()
  if (!/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/.test(packageName)) {
    return { error: '请填写正确的 Android 包名，例如 com.example.app' }
  }
  const owner = parts[0]
  const repoName = parts[1]
  const name = (input.name ?? '').trim() || repoName
  return {
    entry: {
      id: `custom:${owner.toLowerCase()}/${repoName.toLowerCase()}:${packageName.toLowerCase()}`,
      name,
      packageName,
      repo: `${owner}/${repoName}`,
      note: '自定义 GitHub 应用',
      assetIncludes: parseAssetKeywords(input.assetKeywords),
      assetExcludes: CUSTOM_APP_EXCLUDES,
      custom: true,
    },
  }
}

/** 读取本地保存的自定义条目；损坏或不合法的条目直接跳过 */
export function parseCustomApps(raw: string | null | undefined): AppCatalogEntry[] {
  if (!raw) return []
  let list: unknown
  try {
    list = JSON.parse(raw)
  } catch {
    return []
  }
  if (!Array.isArray(list)) return []
  const out: AppCatalogEntry[] = []
  const seen = new Set<string>()
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const d = item as Record<string, unknown>
    const built = buildCustomApp({
      repo: typeof d.repo === 'string' ? d.repo : '',
      packageName: typeof d.packageName === 'string' ? d.packageName : '',
      name: typeof d.name === 'string' ? d.name : '',
      assetKeywords: Array.isArray(d.assetIncludes)
        ? d.assetIncludes.filter((k): k is string => typeof k === 'string').join(',')
        : '',
    })
    if (!built.entry || seen.has(built.entry.id)) continue
    seen.add(built.entry.id)
    out.push(built.entry)
  }
  return out
}

export function serializeCustomApps(list: AppCatalogEntry[]): string {
  return JSON.stringify(list)
}

export function splitRepo(full: string): { owner: string; name: string } | null {
  const [owner, name] = (full ?? '').split('/')
  if (!owner || !name) return null
  return { owner, name }
}

/** 从发行版资产里挑最合适的 APK：先满足包含片段，再退到任意 APK */
export function pickApkAsset(entry: AppCatalogEntry, assets: ReleaseAsset[] | undefined): ReleaseAsset | null {
  const list = (assets ?? []).filter((a) => /\.apk$/i.test(a.name))
  const excluded = (a: ReleaseAsset) =>
    (entry.assetExcludes ?? []).some((x) => a.name.toLowerCase().includes(x.toLowerCase()))
  const usable = list.filter((a) => !excluded(a))
  const includes = entry.assetIncludes ?? []
  const preferred =
    includes.length > 0
      ? usable.filter((a) => includes.every((inc) => a.name.toLowerCase().includes(inc.toLowerCase())))
      : // 自定义条目没填关键字时，优先 arm64 / universal，避免挑到最小的 x86 包
        usable.filter((a) => /arm64|universal/i.test(a.name))
  return (
    [...preferred].sort((a, b) => a.name.length - b.name.length)[0] ??
    [...usable].sort((a, b) => a.name.length - b.name.length)[0] ??
    null
  )
}

export function normalizeVersionTag(raw: string | null | undefined): string {
  return (raw ?? '').trim().replace(/^v/i, '')
}

function versionParts(raw: string): number[] {
  const m = normalizeVersionTag(raw).match(/\d+(?:\.\d+)*/)
  if (!m) return []
  return m[0].split('.').map((n) => Number(n))
}

/** 数值版本比较；解析不出数字时返回 null，交给调用方按字符串处理 */
export function compareVersions(a: string, b: string): number | null {
  const pa = versionParts(a)
  const pb = versionParts(b)
  if (pa.length === 0 || pb.length === 0) return null
  const len = Math.max(pa.length, pb.length)
  for (let i = 0; i < len; i += 1) {
    const x = pa[i] ?? 0
    const y = pb[i] ?? 0
    if (x !== y) return x < y ? -1 : 1
  }
  return 0
}

export type AppUpdateState = 'update' | 'current' | 'not-installed' | 'unknown' | 'no-release'

export function appUpdateState(
  installedVersion: string | null | undefined,
  latestTag: string | null | undefined,
): AppUpdateState {
  if (!installedVersion) return 'not-installed'
  if (!latestTag) return 'no-release'
  const cmp = compareVersions(installedVersion, latestTag)
  if (cmp === null) {
    return normalizeVersionTag(installedVersion).toLowerCase() ===
      normalizeVersionTag(latestTag).toLowerCase()
      ? 'current'
      : 'unknown'
  }
  return cmp < 0 ? 'update' : 'current'
}

export const APP_UPDATE_LABEL: Record<AppUpdateState, string> = {
  update: '可更新',
  current: '已是最新',
  'not-installed': '未安装',
  unknown: '版本未知',
  'no-release': '没有发行版',
}

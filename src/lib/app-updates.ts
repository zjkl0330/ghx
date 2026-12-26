/**
 * 预置的 GitHub 应用更新目录。
 *
 * 只维护这一份固定清单，不提供用户提交/任意包名探测入口：
 * 读取本机应用时也只向系统查询这里列出的包名，不读取其它应用信息。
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
  const preferred = usable.filter((a) =>
    entry.assetIncludes.every((inc) => a.name.toLowerCase().includes(inc.toLowerCase())),
  )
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

/**
 * 本机应用读取桥（Android 原生插件 InstalledApps）。
 *
 * 只查询传入的预置包名列表；网页/桌面环境没有该插件，调用方应捕获异常。
 */
import { can, shellKind, unsupportedText } from './platform'
import { capPlugin } from './platform/capacitor'

export interface InstalledAppInfo {
  packageName: string
  label: string
  versionName: string
  versionCode?: number
}

interface InstalledAppsBridge {
  list(o: { packages: string[] }): Promise<{ apps: InstalledAppInfo[] }>
  launcherApps(): Promise<{ apps: InstalledAppInfo[] }>
}

const InstalledApps = capPlugin<InstalledAppsBridge>('InstalledApps')

export function canReadInstalledApps(): boolean {
  return can('installedApps')
}

export async function readInstalledApps(packages: string[]): Promise<InstalledAppInfo[]> {
  if (!canReadInstalledApps()) throw new Error(unsupportedText(shellKind(), 'installedApps'))
  const res = await InstalledApps.list({ packages })
  return Array.isArray(res?.apps) ? res.apps : []
}

/** 列出本机有启动图标的应用（用户添加自定义更新条目时选择用） */
export async function readLauncherApps(): Promise<InstalledAppInfo[]> {
  if (!canReadInstalledApps()) throw new Error(unsupportedText(shellKind(), 'installedApps'))
  const res = await InstalledApps.launcherApps()
  const list = Array.isArray(res?.apps) ? res.apps : []
  return [...list].sort((a, b) => (a.label || '').localeCompare(b.label || ''))
}

/**
 * 本机应用读取桥（Android 原生插件 InstalledApps）。
 *
 * 只查询传入的预置包名列表；网页/桌面环境没有该插件，调用方应捕获异常。
 */
import { Capacitor, registerPlugin } from '@capacitor/core'

export interface InstalledAppInfo {
  packageName: string
  label: string
  versionName: string
  versionCode?: number
}

interface InstalledAppsBridge {
  list(o: { packages: string[] }): Promise<{ apps: InstalledAppInfo[] }>
}

const InstalledApps = registerPlugin<InstalledAppsBridge>('InstalledApps')

export function canReadInstalledApps(): boolean {
  return Capacitor.isNativePlatform()
}

export async function readInstalledApps(packages: string[]): Promise<InstalledAppInfo[]> {
  if (!canReadInstalledApps()) throw new Error('当前环境不支持读取本机应用')
  const res = await InstalledApps.list({ packages })
  return Array.isArray(res?.apps) ? res.apps : []
}

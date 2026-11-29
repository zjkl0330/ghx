/**
 * 云盘（WebDAV）配置的落盘方式。
 *
 * 拆成两条键：
 *   `ghx.dav.v1`      地址 / 账号 / 目录 —— 明文，随备份走（换机后不用重填）；
 *   `ghx.dav.pass.v1` 应用密码 —— 用保险库那把钥匙 AES-GCM 封过，**不**随备份走。
 *
 * 密码不能跟着备份出门：备份可能被转发、被丢在公共云盘，密文虽解不开，
 * 但它和本机设备密钥绑定，带到新机器上本来也解不了 —— 与其留一条解不开的
 * 密文让人困惑，不如干脆不带，换机后重输一次。
 */
import type { KV } from './storage'
import { VaultLockedError, type Vault } from './vault'
import { normalizeDavConfig, type DavConfig } from './webdav'

export const DAV_CONF_KEY = 'ghx.dav.v1'
export const DAV_PASS_KEY = 'ghx.dav.pass.v1'

export interface DavStored {
  url: string
  user: string
  dir: string
}

export interface DavLoaded {
  cfg: DavConfig
  /** 密文解不开（换了设备 / 保险库重建过），UI 要提示重填密码 */
  passBroken: boolean
}

/** 坏数据当没配过，不让一条脏 JSON 把设置页炸掉 */
export function parseDavStored(raw: string | null): DavStored | null {
  if (!raw) return null
  try {
    const o = JSON.parse(raw) as Partial<DavStored>
    if (typeof o.url !== 'string' || typeof o.user !== 'string') return null
    return { url: o.url, user: o.user, dir: typeof o.dir === 'string' ? o.dir : '' }
  } catch {
    return null
  }
}

export async function loadDavConfig(kv: KV, vault: Vault): Promise<DavLoaded | null> {
  const stored = parseDavStored(await kv.get(DAV_CONF_KEY))
  if (!stored) return null
  let pass = ''
  let passBroken = false
  const sealed = await kv.get(DAV_PASS_KEY)
  if (sealed) {
    try {
      pass = await vault.openText(sealed)
    } catch (err) {
      // 锁着的时候不算坏，只是这次读不到；别的错就是真解不开
      passBroken = !(err instanceof VaultLockedError)
    }
  }
  return { cfg: normalizeDavConfig({ ...stored, pass }), passBroken }
}

/**
 * 保存。
 *
 * `pass` 为空表示「这次没改密码」：沿用已存的密文。
 * 用户改地址/账号时不用把密码再打一遍。
 */
export async function saveDavConfig(kv: KV, vault: Vault, cfg: DavConfig): Promise<DavConfig> {
  const c = normalizeDavConfig(cfg)
  await kv.set(DAV_CONF_KEY, JSON.stringify({ url: c.url, user: c.user, dir: c.dir }))
  if (c.pass) await kv.set(DAV_PASS_KEY, await vault.sealText(c.pass))
  return c
}

export async function clearDavConfig(kv: KV): Promise<void> {
  await kv.remove(DAV_CONF_KEY)
  await kv.remove(DAV_PASS_KEY)
}

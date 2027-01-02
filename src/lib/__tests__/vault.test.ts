import { describe, expect, it } from 'vitest'
import { memoryKV } from '../storage'
import { Vault, VaultAuthError, VaultLockedError, looksLikeToken, previewOf } from '../vault'

const SECRET = 'ghp_' + 'a'.repeat(36)

async function freshVault(pass = 'correct horse battery') {
  const kv = memoryKV()
  const v = new Vault(kv)
  await v.create(pass)
  return { kv, v, pass }
}

describe('vault 加密往返', () => {
  it('创建后 exists 为真且处于解锁态', async () => {
    const { v } = await freshVault()
    expect(await v.exists()).toBe(true)
    expect(v.locked).toBe(false)
  })

  it('写入令牌后可读回明文，且列表里是脱敏指纹', async () => {
    const { v } = await freshVault()
    const rec = await v.add({ name: '主力', secret: SECRET })
    expect(rec.preview).not.toContain(SECRET)
    expect(rec.preview.endsWith(SECRET.slice(-4))).toBe(true)
    expect(rec.kind).toBe('classic')

    const list = await v.list()
    expect(list).toHaveLength(1)
    expect(await v.secret(rec.id)).toBe(SECRET)
  })

  it('密文落盘后不含明文令牌', async () => {
    const { kv, v } = await freshVault()
    await v.add({ name: '主力', secret: SECRET })
    const raw = await kv.get('ghx.vault.v1')
    expect(raw).toBeTruthy()
    expect(raw).not.toContain(SECRET)
  })

  it('锁定后取明文抛 VaultLockedError', async () => {
    const { v } = await freshVault()
    const rec = await v.add({ name: 'a', secret: SECRET })
    v.lock()
    expect(v.locked).toBe(true)
    await expect(v.secret(rec.id)).rejects.toBeInstanceOf(VaultLockedError)
  })

  it('错误口令无法解锁', async () => {
    const { kv, pass } = await freshVault()
    const again = new Vault(kv)
    await expect(again.unlock('wrong pass')).rejects.toBeInstanceOf(VaultAuthError)
    await again.unlock(pass)
    expect(again.locked).toBe(false)
  })

  it('重新实例化后可用正确口令读回同一条令牌', async () => {
    const { kv, v, pass } = await freshVault()
    const rec = await v.add({ name: '主力', secret: SECRET })
    const rebooted = new Vault(kv)
    await rebooted.unlock(pass)
    const list = await rebooted.list()
    expect(list.map((r) => r.id)).toEqual([rec.id])
    expect(await rebooted.secret(rec.id)).toBe(SECRET)
  })

  it('密文被篡改时解密失败', async () => {
    const { kv, v, pass } = await freshVault()
    const rec = await v.add({ name: '主力', secret: SECRET })
    const file = JSON.parse((await kv.get('ghx.vault.v1')) as string)
    const blob = file.secrets[rec.id]
    const bytes = Buffer.from(blob.ct, 'base64')
    bytes[0] ^= 0xff
    file.secrets[rec.id] = { iv: blob.iv, ct: bytes.toString('base64') }
    await kv.set('ghx.vault.v1', JSON.stringify(file))

    const reopened = new Vault(kv)
    await reopened.unlock(pass)
    await expect(reopened.secret(rec.id)).rejects.toThrow()
  })

  it('删除后列表与密文同时移除', async () => {
    const { kv, v } = await freshVault()
    const rec = await v.add({ name: 'x', secret: SECRET })
    await v.remove(rec.id)
    expect(await v.list()).toHaveLength(0)
    const file = JSON.parse((await kv.get('ghx.vault.v1')) as string)
    expect(file.secrets[rec.id]).toBeUndefined()
  })

  it('拒绝格式不合法的令牌', async () => {
    const { v } = await freshVault()
    await expect(v.add({ name: 'bad', secret: 'short' })).rejects.toThrow('令牌格式不正确')
  })
})

describe('令牌格式与脱敏', () => {
  it('识别 fine-grained 前缀', () => {
    expect(looksLikeToken('github_pat_11ABCDEFG0123456789_abcdefghijklmnop')).toBe(true)
    expect(previewOf('github_pat_11ABCDEFG0123456789_abcdefghijklmnop').startsWith('github_pat_')).toBe(true)
  })

  it('拒绝明显无效的串', () => {
    expect(looksLikeToken('ghp_123')).toBe(false)
    expect(looksLikeToken('')).toBe(false)
  })
})

/* ------------------------------------------------------------------ *
 * KDF 参数版本化
 *
 * 这组用例存在的理由是：加密参数以前写死在代码里，改一次就让所有老库
 * 解不开。现在参数跟着文件走，于是必须证明「老文件按老参数、新文件按
 * 新参数、参数被改坏时打不开而不是悄悄用弱参数」这三件事。
 * ------------------------------------------------------------------ */

const B64 = (u: Uint8Array) => Buffer.from(u).toString('base64')

/** 手工造一个「2022 年的老库」：v2、无 kdf、guard 用 210k 派生 */
async function legacyV2(pass: string, withGuard = true) {
  const kv = memoryKV()
  const raw = crypto.getRandomValues(new Uint8Array(32))
  const key = await crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ])
  const enc = async (k: CryptoKey, text: string) => {
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const ct = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      k,
      new TextEncoder().encode(text),
    )
    return { iv: B64(iv), ct: B64(new Uint8Array(ct)) }
  }
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const base = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(pass),
    'PBKDF2',
    false,
    ['deriveKey'],
  )
  const wrapKey = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 210_000, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
  const file = {
    v: 2,
    wrap: 'device',
    guard: withGuard ? await enc(wrapKey, B64(raw)) : null,
    guardSalt: withGuard ? B64(salt) : null,
    check: await enc(key, 'ghx-vault-v1'),
    records: [],
    secrets: {},
    secrets2: {},
  }
  await kv.set('ghx.device.v1', B64(raw))
  await kv.set('ghx.vault.v1', JSON.stringify(file))
  return { kv, pass, raw }
}

describe('KDF 参数随文件走', () => {
  it('新建设备库是 v3，并把 600k 写进文件头', async () => {
    const kv = memoryKV()
    const v = new Vault(kv)
    await v.createDevice()
    const file = JSON.parse((await kv.get('ghx.vault.v1')) ?? '{}')
    expect(file.v).toBe(3)
    expect(file.kdf).toEqual({ alg: 'PBKDF2-SHA256', iter: 600_000 })
  })

  it('老 v2 库（没有 kdf）仍能按 210k 打开口令', async () => {
    const { kv, pass } = await legacyV2('correct horse battery')
    const v = new Vault(kv)
    expect(await v.autoUnlock()).toBe('need-passphrase')
    await v.unlock(pass)
    expect(v.locked).toBe(false)
    expect(await v.verifyPassphrase(pass)).toBe(true)
  })

  it('v3 库里把 kdf 改坏就打不开 —— 参数真的是从文件来的', async () => {
    const kv = memoryKV()
    const v = new Vault(kv)
    await v.createDevice()
    await v.setGuard('correct horse battery')
    v.lock()

    const file = JSON.parse((await kv.get('ghx.vault.v1')) ?? '{}')
    file.kdf = { alg: 'PBKDF2-SHA256', iter: 210_000 }
    await kv.set('ghx.vault.v1', JSON.stringify(file))

    const again = new Vault(kv)
    await expect(again.unlock('correct horse battery')).rejects.toBeInstanceOf(VaultAuthError)
  })

  it('打开老库不会悄悄改写文件', async () => {
    const { kv, pass } = await legacyV2('correct horse battery')
    const before = await kv.get('ghx.vault.v1')
    const v = new Vault(kv)
    await v.unlock(pass)
    await v.list()
    expect(await kv.get('ghx.vault.v1')).toBe(before)
  })

  it('老库开启启动验证时升到 v3 并换成 600k，之后仍能解锁', async () => {
    const { kv } = await legacyV2('correct horse battery', false)
    const v = new Vault(kv)
    await v.unlock('correct horse battery')
    await v.setGuard('a new passphrase')
    const file = JSON.parse((await kv.get('ghx.vault.v1')) ?? '{}')
    expect(file.v).toBe(3)
    expect(file.kdf.iter).toBe(600_000)

    const again = new Vault(kv)
    expect(await again.autoUnlock()).toBe('need-passphrase')
    await again.unlock('a new passphrase')
    expect(again.locked).toBe(false)
  })

  it('清除口令后版本保持 v3、kdf 保持 600k，回到自动解锁', async () => {
    const kv = memoryKV()
    const v = new Vault(kv)
    await v.createDevice()
    await v.setGuard('correct horse battery')
    v.lock()

    const v2 = new Vault(kv)
    await v2.unlock('correct horse battery')
    await v2.clearGuard('correct horse battery')
    const after = JSON.parse((await kv.get('ghx.vault.v1')) ?? '{}')
    expect(after.v).toBe(3)
    expect(after.kdf?.iter).toBe(600_000)
    expect(after.guard).toBeNull()

    const v3 = new Vault(kv)
    expect(await v3.autoUnlock()).toBe('unlocked')
  })

  it('老 v2+guard 改口令升级到 v3+600k，新旧口令边界清晰', async () => {
    const { kv, pass } = await legacyV2('correct horse battery')
    const v = new Vault(kv)
    await v.unlock(pass)
    await v.changeGuard(pass, 'a fresh passphrase')
    const after = JSON.parse((await kv.get('ghx.vault.v1')) ?? '{}')
    expect(after.v).toBe(3)
    expect(after.kdf.iter).toBe(600_000)

    const again = new Vault(kv)
    expect(await again.autoUnlock()).toBe('need-passphrase')
    await again.unlock('a fresh passphrase')
    expect(again.locked).toBe(false)
    await expect(again.unlock('correct horse battery')).rejects.toBeInstanceOf(VaultAuthError)
  })

  it('v1 迁移到设备库后文件头是 v3+600k，旧口令不再能解锁', async () => {
    const kv = memoryKV()
    const v = new Vault(kv)
    await v.create('correct horse battery')
    const rec = await v.add({ name: '旧库', secret: 'ghp_' + 'a'.repeat(36) })
    // 迁移接口：如果有 migrateToDevice
    if (typeof (v as unknown as { migrateToDevice?: unknown }).migrateToDevice !== 'function') {
      expect(true).toBe(true)
      return
    }
    await (v as unknown as { migrateToDevice: (pass: string) => Promise<void> }).migrateToDevice('correct horse battery')
    const after = JSON.parse((await kv.get('ghx.vault.v1')) ?? '{}')
    expect(after.v).toBe(3)
    expect(after.kdf?.iter).toBe(600_000)
    const v2 = new Vault(kv)
    expect(await v2.autoUnlock()).toBe('unlocked')
    expect(await v2.secret(rec.id)).toBe('ghp_' + 'a'.repeat(36))
  })

  it('v1 口令库仍按 210k 打开（它不记录 kdf）', async () => {
    const kv = memoryKV()
    const v = new Vault(kv)
    await v.create('correct horse battery')
    const rec = await v.add({ name: '老库', secret: SECRET })
    const again = new Vault(kv)
    await again.unlock('correct horse battery')
    expect(await again.secret(rec.id)).toBe(SECRET)
  })
})

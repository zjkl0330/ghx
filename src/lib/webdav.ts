/**
 * WebDAV 云盘同步（坚果云 / Nextcloud / InfiniCLOUD / 群晖 / 任意标准 WebDAV）。
 *
 * 为什么是 WebDAV 而不是 Google Drive / 坚果云私有 API：
 * 那几个都要 OAuth，取 token 得带 `client_secret` —— 纯前端拿它等于公开，
 * 项目从第一天就不做需要后端的功能。WebDAV 只用「地址 + 账号 + 应用密码」，
 * 一次配置到处能用，和篡改猴的云备份是同一套路子。
 *
 * 这一层只管「拼路径 / 解析 207 / 映射错误」，不做网络。
 * 真正发请求的是调用方注入的 transport —— 三个壳的跨域处境不一样：
 *   · Android（Capacitor）：CapacitorHttp 走原生请求，不受 CORS 限制；
 *   · Windows（Electron）：主进程 net.fetch，同上；
 *   · 浏览器：fetch 直连，服务器没给 CORS 头就会被拦（界面会提示改用 App）。
 */

export interface DavConfig {
  /** 服务器根地址，例如 https://dav.jianguoyun.com/dav/ */
  url: string
  user: string
  /** 应用密码，不是登录密码（坚果云叫「应用密码」） */
  pass: string
  /** 远端目录，相对根地址，可留空 */
  dir: string
}

export interface DavFile {
  /** 服务器给的 href，删除时原样用 */
  href: string
  name: string
  /** 字节数；服务器没报就是 0 */
  size: number
  /** 服务器给的最后修改时间（原样字符串，展示时再格式化） */
  modified: string
}

export interface DavRequest {
  url: string
  method: string
  headers: Record<string, string>
  body?: string
}

export interface DavResponse {
  status: number
  text: string
}

export type DavTransport = (req: DavRequest) => Promise<DavResponse>

export class DavError extends Error {
  status: number
  constructor(message: string, status = 0) {
    super(message)
    this.name = 'DavError'
    this.status = status
  }
}

/** 只认 ghx 自己的备份文件，云盘里别的 json 不列出来 */
const BACKUP_RE = /^ghx-backup-.*\.json$/i

/**
 * 地址规范化。
 *
 * 用户从坚果云设置页复制过来常常是 `dav.jianguoyun.com/dav`（没有协议、没有尾斜杠），
 * 直接拿去 fetch 会当相对路径。这里补 https 并去尾斜杠，其余一律不动 ——
 * 有些服务把 WebDAV 挂在子路径下（`/remote.php/dav/files/me`），不能自作聪明裁剪。
 */
export function normalizeDavConfig(cfg: DavConfig): DavConfig {
  let url = (cfg.url || '').trim()
  if (url && !/^https?:\/\//i.test(url)) url = `https://${url}`
  url = url.replace(/\/+$/, '')
  const dir = (cfg.dir || '')
    .trim()
    .replace(/^\/+/, '')
    .replace(/\/+$/, '')
  return { url, user: (cfg.user || '').trim(), pass: cfg.pass || '', dir }
}

/** 配置是否够用来发请求 */
export function davReady(cfg: DavConfig): boolean {
  const c = normalizeDavConfig(cfg)
  return /^https?:\/\/[^/]+/i.test(c.url) && c.user.length > 0 && c.pass.length > 0
}

/** 目录 URL（不带尾斜杠），dir 为空时就是服务器根 */
export function davDirUrl(cfg: DavConfig): string {
  const c = normalizeDavConfig(cfg)
  return c.dir ? `${c.url}/${c.dir}` : c.url
}

/** 单个文件的 URL；文件名里的中文空格都要编码 */
export function davFileUrl(cfg: DavConfig, name: string): string {
  return `${davDirUrl(cfg)}/${encodeURIComponent(name)}`
}

/** 服务器绝对地址 → 文件名；href 可能是绝对 URL，也可能是 `/dav/ghx/x.json` */
export function nameFromHref(href: string): string {
  let path = href.trim()
  try {
    if (/^https?:\/\//i.test(path)) path = new URL(path).pathname
  } catch {
    /* 解析失败就按原串处理 */
  }
  const tail = path.split('/').filter(Boolean).pop() ?? ''
  try {
    return decodeURIComponent(tail)
  } catch {
    return tail
  }
}

/** Basic 认证头。非 ASCII 账号密码 btoa 会抛，这里翻译成人能看懂的话 */
export function basicAuth(user: string, pass: string): string {
  try {
    const raw = `${user}:${pass}`
    let bin = ''
    for (const b of new TextEncoder().encode(raw)) bin += String.fromCharCode(b)
    return `Basic ${btoa(bin)}`
  } catch {
    throw new DavError('账号或应用密码里有无法编码的字符，请改用纯 ASCII 的应用密码')
  }
}

/**
 * 解析 207 Multi-Status。
 *
 * 不用 DOMParser：单测跑在 node 环境里没有 DOM，而且 WebDAV 的响应结构是固定的
 * 一层 response/prop，正则足够稳。命名空间前缀各家不同（`d:`、`D:`、无前缀），
 * 一律用 `(?:\w+:)?` 兼容。
 */
export function parseMultistatus(xml: string): DavFile[] {
  const out: DavFile[] = []
  const blocks = xml.match(/<(?:\w+:)?response\b[^>]*>[\s\S]*?<\/(?:\w+:)?response>/gi) ?? []
  for (const block of blocks) {
    const href = pickTag(block, 'href')
    if (!href) continue
    const name = nameFromHref(href)
    if (!name) continue
    // 集合（目录）本身也会出现在列表里，resourcetype 里带 collection
    const isDir = /<(?:\w+:)?collection\b/i.test(pickTag(block, 'resourcetype', true) ?? '')
    if (isDir) continue
    const size = Number.parseInt(pickTag(block, 'getcontentlength') ?? '', 10)
    out.push({
      href: href.trim(),
      name,
      size: Number.isFinite(size) && size > 0 ? size : 0,
      modified: (pickTag(block, 'getlastmodified') ?? '').trim(),
    })
  }
  return out
}

/** 取一个标签的文本；whole=true 时返回标签自身（用于 resourcetype 判 collection） */
function pickTag(xml: string, tag: string, whole = false): string | null {
  const re = whole
    ? new RegExp(`<(?:(?:\\w+):)?${tag}\\b[^>]*>[\\s\\S]*?<\\/(?:(?:\\w+):)?${tag}>`, 'i')
    : new RegExp(`<(?:(?:\\w+):)?${tag}\\b[^>]*>([\\s\\S]*?)<\\/(?:(?:\\w+):)?${tag}>`, 'i')
  const m = re.exec(xml)
  if (!m) return null
  const raw = whole ? m[0] : (m[1] ?? '')
  return decodeEntities(raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1'))
}

function decodeEntities(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
}

/** 只留 ghx 备份，按时间倒序（服务器时间解析不了的排后面） */
export function pickBackups(files: DavFile[]): DavFile[] {
  return files
    .filter((f) => BACKUP_RE.test(f.name))
    .sort((a, b) => {
      const ta = Date.parse(a.modified)
      const tb = Date.parse(b.modified)
      const va = Number.isFinite(ta)
      const vb = Number.isFinite(tb)
      /*
       * 三种情况要分开写：直接拿 NaN 去比较会让排序失去传递性，
       * 结果随引擎而定（vitest 里那个「时间未知」的文件就飘到了第一）。
       */
      if (va && vb) return tb - ta
      if (va) return -1
      if (vb) return 1
      return b.name.localeCompare(a.name)
    })
}

/** HTTP 状态 → 人话。status 0 表示请求根本没发出去 */
export function davErrorText(status: number, detail = ''): string {
  if (status === 0) return '连不上服务器：检查地址、网络，以及服务器是否支持 HTTPS'
  if (status === 401) return '账号或应用密码不对（坚果云要填「应用密码」，不是登录密码）'
  if (status === 403) return '这个账号没有写入权限，或目录不允许 PUT'
  if (status === 404) return '目录不存在：先在云盘里手动建好，或把目录改成已存在的路径'
  if (status === 405) return '服务器不允许这个方法（部分网盘的 WebDAV 只读）'
  if (status === 409) return '父目录不存在，先把目录建好'
  if (status === 412) return '服务器要求先建目录再上传'
  if (status === 423) return '文件被锁住了，稍后再试'
  if (status === 507) return '云盘空间不足'
  if (status >= 500) return `服务器出错（${status}），稍后再试`
  return detail || `请求失败（${status}）`
}

/* ────────────────────────── 具体动作 ────────────────────────── */

const PROPFIND_BODY = `<?xml version="1.0" encoding="utf-8"?>
<d:propfind xmlns:d="DAV:"><d:prop><d:displayname/><d:getcontentlength/><d:getlastmodified/><d:resourcetype/></d:prop></d:propfind>`

function headersFor(cfg: DavConfig, extra: Record<string, string> = {}): Record<string, string> {
  return { Authorization: basicAuth(cfg.user, cfg.pass), ...extra }
}

/**
 * 测试连接：对目录本身做 Depth: 0 的 PROPFIND。
 *
 * 目录不存在时顺手 MKCOL 建一个 —— 用户第一次填 `ghx` 时云盘里当然还没有这个
 * 目录，要求他先去网盘网页版手动新建，是把系统实现细节推给了他。
 * 建目录失败才算配置失败（比如根路径写错、账号只读）。
 */
export async function davTest(cfg: DavConfig, send: DavTransport): Promise<void> {
  const c = normalizeDavConfig(cfg)
  if (!davReady(c)) throw new DavError('先把地址、账号、应用密码填完')
  const res = await send({
    url: davDirUrl(c),
    method: 'PROPFIND',
    headers: headersFor(c, { Depth: '0', 'Content-Type': 'application/xml; charset=utf-8' }),
    body: PROPFIND_BODY,
  })
  if (res.status === 207 || res.status === 200) return
  if ((res.status === 404 || res.status === 409) && c.dir) {
    const mk = await send({ url: davDirUrl(c), method: 'MKCOL', headers: headersFor(c) })
    // 201 新建成功，405 表示目录已经在了（不同服务器口径不一样）
    if (mk.status === 201 || mk.status === 405) return
    throw new DavError(davErrorText(mk.status, mk.text.slice(0, 120)), mk.status)
  }
  throw new DavError(davErrorText(res.status, res.text.slice(0, 120)), res.status)
}

/** 列目录，只返回 ghx 备份 */
export async function davList(cfg: DavConfig, send: DavTransport): Promise<DavFile[]> {
  const c = normalizeDavConfig(cfg)
  if (!davReady(c)) throw new DavError('先把地址、账号、应用密码填完')
  const res = await send({
    url: davDirUrl(c),
    method: 'PROPFIND',
    headers: headersFor(c, { Depth: '1', 'Content-Type': 'application/xml; charset=utf-8' }),
    body: PROPFIND_BODY,
  })
  if (res.status !== 207 && res.status !== 200) {
    throw new DavError(davErrorText(res.status, res.text.slice(0, 120)), res.status)
  }
  return pickBackups(parseMultistatus(res.text))
}

/** 上传（覆盖同名）。目录不存在时先 MKCOL 一次再重试 */
export async function davUpload(
  cfg: DavConfig,
  name: string,
  text: string,
  send: DavTransport,
): Promise<void> {
  const c = normalizeDavConfig(cfg)
  if (!davReady(c)) throw new DavError('先把地址、账号、应用密码填完')
  const put = () =>
    send({
      url: davFileUrl(c, name),
      method: 'PUT',
      headers: headersFor(c, { 'Content-Type': 'application/json; charset=utf-8' }),
      body: text,
    })
  let res = await put()
  if (res.status === 409 || res.status === 404) {
    // 目录还没建：MKCOL 一次，成不成再看 PUT
    if (c.dir) {
      const mk = await send({
        url: davDirUrl(c),
        method: 'MKCOL',
        headers: headersFor(c),
      })
      if (mk.status === 201 || mk.status === 405 || mk.status === 301) {
        res = await put()
      }
    }
  }
  if (res.status >= 200 && res.status < 300) return
  throw new DavError(davErrorText(res.status, res.text.slice(0, 120)), res.status)
}

/** 下载备份文本；调用方自己负责 parseBackup */
export async function davDownload(cfg: DavConfig, file: DavFile, send: DavTransport): Promise<string> {
  const c = normalizeDavConfig(cfg)
  if (!davReady(c)) throw new DavError('先把地址、账号、应用密码填完')
  const url = /^https?:\/\//i.test(file.href) ? file.href : davFileUrl(c, file.name)
  const res = await send({ url, method: 'GET', headers: headersFor(c) })
  if (res.status >= 200 && res.status < 300) return res.text
  throw new DavError(davErrorText(res.status, res.text.slice(0, 120)), res.status)
}

export async function davDelete(cfg: DavConfig, file: DavFile, send: DavTransport): Promise<void> {
  const c = normalizeDavConfig(cfg)
  if (!davReady(c)) throw new DavError('先把地址、账号、应用密码填完')
  const url = /^https?:\/\//i.test(file.href) ? file.href : davFileUrl(c, file.name)
  const res = await send({ url, method: 'DELETE', headers: headersFor(c) })
  if (res.status >= 200 && res.status < 300) return
  throw new DavError(davErrorText(res.status, res.text.slice(0, 120)), res.status)
}

/** 字节数格式化；云盘列表里用 */
export function sizeLabel(bytes: number): string {
  if (!bytes) return '大小未知'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}

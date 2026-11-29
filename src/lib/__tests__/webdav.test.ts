import { describe, expect, it } from 'vitest'
import {
  DavError,
  basicAuth,
  davDelete,
  davDirUrl,
  davDownload,
  davErrorText,
  davFileUrl,
  davList,
  davTest,
  davUpload,
  nameFromHref,
  normalizeDavConfig,
  parseMultistatus,
  pickBackups,
  sizeLabel,
  type DavRequest,
  type DavResponse,
} from '../webdav'

const CFG = { url: 'dav.jianguoyun.com/dav/', user: 'me@example.com', pass: 'app-pass', dir: '/ghx/' }

/** 记录请求、按顺序返回预设响应的假 transport */
function fake(responses: DavResponse[]) {
  const seen: DavRequest[] = []
  const send = async (req: DavRequest) => {
    seen.push(req)
    return responses[Math.min(seen.length - 1, responses.length - 1)]
  }
  return { send, seen }
}

describe('normalizeDavConfig', () => {
  it('补 https、去尾斜杠、目录去两侧斜杠', () => {
    expect(normalizeDavConfig(CFG)).toEqual({
      url: 'https://dav.jianguoyun.com/dav',
      user: 'me@example.com',
      pass: 'app-pass',
      dir: 'ghx',
    })
  })

  it('已经是 https 的不重复加协议', () => {
    expect(normalizeDavConfig({ ...CFG, url: 'https://dav.jianguoyun.com/dav' }).url).toBe(
      'https://dav.jianguoyun.com/dav',
    )
  })

  it('http 保留（自建服务器常见）', () => {
    expect(normalizeDavConfig({ ...CFG, url: 'http://192.168.1.2:5005' }).url).toBe('http://192.168.1.2:5005')
  })

  it('空目录保持空', () => {
    expect(normalizeDavConfig({ ...CFG, dir: ' / ' }).dir).toBe('')
  })
})

describe('路径拼接', () => {
  it('目录为空时落在根', () => {
    expect(davDirUrl({ ...CFG, dir: '' })).toBe('https://dav.jianguoyun.com/dav')
  })

  it('目录拼在地址后面', () => {
    expect(davDirUrl(CFG)).toBe('https://dav.jianguoyun.com/dav/ghx')
  })

  it('文件名里的中文与空格都编码', () => {
    expect(davFileUrl(CFG, 'ghx 备份.json')).toBe(
      'https://dav.jianguoyun.com/dav/ghx/ghx%20%E5%A4%87%E4%BB%BD.json',
    )
  })
})

describe('nameFromHref', () => {
  it('绝对地址', () => {
    expect(nameFromHref('https://dav.jianguoyun.com/dav/ghx/ghx-backup-a-1.json')).toBe(
      'ghx-backup-a-1.json',
    )
  })

  it('相对路径 + 百分号编码', () => {
    expect(nameFromHref('/dav/ghx/ghx%20backup.json')).toBe('ghx backup.json')
  })

  it('目录 href 以斜杠结尾', () => {
    expect(nameFromHref('/dav/ghx/')).toBe('ghx')
  })

  it('坏编码不抛', () => {
    expect(nameFromHref('/dav/%E0%A4%A')).toBe('%E0%A4%A')
  })
})

describe('basicAuth', () => {
  it('ASCII 直出', () => {
    expect(basicAuth('u', 'p')).toBe(`Basic ${btoa('u:p')}`)
  })

  it('中文账号按 UTF-8 编码而不是抛 InvalidCharacterError', () => {
    const head = basicAuth('指尖', 'pw')
    const b64 = head.slice(6)
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
    expect(new TextDecoder().decode(bytes)).toBe('指尖:pw')
  })
})

const XML = `<?xml version="1.0" encoding="utf-8"?>
<d:multistatus xmlns:d="DAV:">
  <d:response>
    <d:href>/dav/ghx/</d:href>
    <d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat>
  </d:response>
  <d:response>
    <d:href>/dav/ghx/ghx-backup-zjkl0330-20261128-1830.json</d:href>
    <d:propstat><d:prop>
      <d:getcontentlength>20480</d:getcontentlength>
      <d:getlastmodified>Sat, 28 Nov 2026 10:30:00 GMT</d:getlastmodified>
      <d:resourcetype/>
    </d:prop></d:propstat>
  </d:response>
  <d:response>
    <D:href>/dav/ghx/notes.txt</D:href>
    <D:propstat><D:prop><D:getcontentlength>12</D:getcontentlength></D:prop></D:propstat>
  </d:response>
</d:multistatus>`

describe('parseMultistatus', () => {
  it('跳过目录，保留文件与大小时间', () => {
    const files = parseMultistatus(XML)
    expect(files.map((f) => f.name)).toEqual(['ghx-backup-zjkl0330-20261128-1830.json', 'notes.txt'])
    expect(files[0]).toMatchObject({ size: 20480, modified: 'Sat, 28 Nov 2026 10:30:00 GMT' })
  })

  it('无前缀的 DAV 也能解析', () => {
    const raw = `<multistatus xmlns="DAV:"><response><href>/x/ghx-backup-a-20260101-0101.json</href>
      <propstat><prop><getcontentlength>9</getcontentlength></prop></propstat></response></multistatus>`
    expect(parseMultistatus(raw)).toEqual([
      {
        href: '/x/ghx-backup-a-20260101-0101.json',
        name: 'ghx-backup-a-20260101-0101.json',
        size: 9,
        modified: '',
      },
    ])
  })

  it('CDATA 与实体', () => {
    const raw = `<d:multistatus xmlns:d="DAV:"><d:response>
      <d:href><![CDATA[/d/a&b.json]]></d:href>
      <d:propstat><d:prop><d:getlastmodified>Sun, 01 Jan 2026 00:00:00 GMT</d:getlastmodified></d:prop></d:propstat>
      </d:response></d:multistatus>`
    expect(parseMultistatus(raw)[0].name).toBe('a&b.json')
  })

  it('没有 response 就是空数组', () => {
    expect(parseMultistatus('<html>Not Found</html>')).toEqual([])
  })
})

describe('pickBackups', () => {
  it('只留 ghx 备份并按修改时间倒序', () => {
    const got = pickBackups([
      { href: '/a.json', name: 'a.json', size: 1, modified: 'Sat, 28 Nov 2026 10:00:00 GMT' },
      { href: '/ghx-backup-b.json', name: 'ghx-backup-b.json', size: 1, modified: 'Sat, 28 Nov 2026 12:00:00 GMT' },
      { href: '/ghx-backup-a.json', name: 'ghx-backup-a.json', size: 1, modified: 'Sat, 28 Nov 2026 09:00:00 GMT' },
      { href: '/ghx-backup-c.JSON', name: 'ghx-backup-c.JSON', size: 1, modified: 'bad date' },
    ])
    expect(got.map((f) => f.name)).toEqual(['ghx-backup-b.json', 'ghx-backup-a.json', 'ghx-backup-c.JSON'])
  })
})

describe('davErrorText', () => {
  it('关键状态码都有人话', () => {
    expect(davErrorText(0)).toContain('连不上')
    expect(davErrorText(401)).toContain('应用密码')
    expect(davErrorText(404)).toContain('目录不存在')
    expect(davErrorText(507)).toContain('空间不足')
    expect(davErrorText(418, '细节')).toBe('细节')
  })
})

describe('动作', () => {
  it('测试连接：Depth 0 + PROPFIND + Basic 头', async () => {
    const { send, seen } = fake([{ status: 207, text: '' }])
    await davTest(CFG, send)
    expect(seen[0].method).toBe('PROPFIND')
    expect(seen[0].url).toBe('https://dav.jianguoyun.com/dav/ghx')
    expect(seen[0].headers.Depth).toBe('0')
    expect(seen[0].headers.Authorization).toBe(`Basic ${btoa('me@example.com:app-pass')}`)
  })

  it('目录不存在时自动 MKCOL 建目录，建好算连上', async () => {
    const { send, seen } = fake([
      { status: 404, text: '' },
      { status: 201, text: '' },
    ])
    await davTest(CFG, send)
    expect(seen.map((r) => r.method)).toEqual(['PROPFIND', 'MKCOL'])
    expect(seen[1].url).toBe('https://dav.jianguoyun.com/dav/ghx')
  })

  it('目录已存在（405）也算连上', async () => {
    const { send } = fake([
      { status: 404, text: '' },
      { status: 405, text: '' },
    ])
    await expect(davTest(CFG, send)).resolves.toBeUndefined()
  })

  it('建目录被拒时把 MKCOL 的错说出来', async () => {
    const { send } = fake([
      { status: 404, text: '' },
      { status: 403, text: '' },
    ])
    await expect(davTest(CFG, send)).rejects.toMatchObject({ status: 403 })
  })

  it('根目录不存在时不乱建（只有填了 dir 才 MKCOL）', async () => {
    const { send, seen } = fake([{ status: 404, text: '' }])
    await expect(davTest({ ...CFG, dir: '' }, send)).rejects.toMatchObject({ status: 404 })
    expect(seen.map((r) => r.method)).toEqual(['PROPFIND'])
  })

  it('测试连接 401 抛 DavError 带状态', async () => {
    const { send } = fake([{ status: 401, text: 'nope' }])
    await expect(davTest(CFG, send)).rejects.toMatchObject({ status: 401 })
  })

  it('列目录用 Depth 1 并只回备份', async () => {
    const { send, seen } = fake([{ status: 207, text: XML }])
    const files = await davList(CFG, send)
    expect(seen[0].headers.Depth).toBe('1')
    expect(files.map((f) => f.name)).toEqual(['ghx-backup-zjkl0330-20261128-1830.json'])
  })

  it('上传：PUT 到编码后的文件名', async () => {
    const { send, seen } = fake([{ status: 201, text: '' }])
    await davUpload(CFG, 'ghx-backup-a-20260101-0101.json', '{"a":1}', send)
    expect(seen[0].method).toBe('PUT')
    expect(seen[0].url).toBe('https://dav.jianguoyun.com/dav/ghx/ghx-backup-a-20260101-0101.json')
    expect(seen[0].body).toBe('{"a":1}')
    expect(seen[0].headers['Content-Type']).toContain('application/json')
  })

  it('目录不存在：先 MKCOL 再重试 PUT', async () => {
    const { send, seen } = fake([
      { status: 409, text: '' },
      { status: 201, text: '' },
      { status: 201, text: '' },
    ])
    await davUpload(CFG, 'ghx-backup-a.json', '{}', send)
    expect(seen.map((r) => r.method)).toEqual(['PUT', 'MKCOL', 'PUT'])
  })

  it('上传 507 抛空间不足', async () => {
    const { send } = fake([{ status: 507, text: '' }])
    await expect(davUpload(CFG, 'ghx-backup-a.json', '{}', send)).rejects.toMatchObject({ status: 507 })
  })

  it('下载：绝对 href 直接用', async () => {
    const { send, seen } = fake([{ status: 200, text: '{"ok":1}' }])
    const text = await davDownload(
      CFG,
      { href: 'https://dav.jianguoyun.com/dav/ghx/x.json', name: 'x.json', size: 8, modified: '' },
      send,
    )
    expect(text).toBe('{"ok":1}')
    expect(seen[0].url).toBe('https://dav.jianguoyun.com/dav/ghx/x.json')
  })

  it('下载：相对 href 回退到按名字拼', async () => {
    const { send, seen } = fake([{ status: 200, text: '' }])
    await davDownload(CFG, { href: '/dav/ghx/x.json', name: 'x.json', size: 0, modified: '' }, send)
    expect(seen[0].url).toBe('https://dav.jianguoyun.com/dav/ghx/x.json')
  })

  it('删除', async () => {
    const { send, seen } = fake([{ status: 204, text: '' }])
    await davDelete(CFG, { href: '/dav/ghx/x.json', name: 'x.json', size: 0, modified: '' }, send)
    expect(seen[0].method).toBe('DELETE')
  })

  it('配置不全时不发请求', async () => {
    const { send, seen } = fake([{ status: 200, text: '' }])
    await expect(davTest({ ...CFG, pass: '' }, send)).rejects.toBeInstanceOf(DavError)
    expect(seen).toHaveLength(0)
  })
})

describe('sizeLabel', () => {
  it('三档', () => {
    expect(sizeLabel(512)).toBe('512 B')
    expect(sizeLabel(20 * 1024)).toBe('20.0 KB')
    expect(sizeLabel(2 * 1024 * 1024)).toBe('2.00 MB')
    expect(sizeLabel(0)).toBe('大小未知')
  })
})

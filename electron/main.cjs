/*
 * ghx 的桌面壳（Electron 主进程）。
 *
 * 目标不是「再写一个应用」，而是让同一份 dist/ 在 Windows / macOS / Linux 上
 * 跑出和手机一样的界面 —— 所以这里只做手机壳做过的那几件事：
 *
 *   1. 托管 dist/：起一个只监听 127.0.0.1 的静态服务，而不是 file://。
 *      file:// 的 origin 是 null，带 Authorization 头的 fetch 会触发 preflight，
 *      GitHub 虽然回 `*`，但 null origin 在部分版本上会被拒；本地 http 的
 *      origin 是正常源，预检、缓存、localStorage 行为都和浏览器一致。
 *   2. 外链一律交给系统浏览器：应用里没有第二个窗口的概念，GitHub 网页版
 *      在窄窗口里也没法用。
 *   3. 下载走系统「另存为」：网页层的 <a download> 在 Electron 里会直接落到
 *      下载目录，用户找不到；这里接管 will-download 弹保存框。
 *
 * 不做的事：自动更新（桌面版由 Release 手动换包）、托盘、多窗口。
 * 这些都会引入新的状态，和「一个页面栈」的 App 结构冲突。
 */

const { app, BrowserWindow, Menu, dialog, ipcMain, net, session, shell } = require('electron')
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const { contextMenuTemplate, restoreBounds } = require('./shell.cjs')

const ROOT = path.join(__dirname, '..')
const DIST = path.join(ROOT, 'dist')
const DEV_URL = process.env.GHX_DEV_URL || ''
const APP_ID = 'dev.zjkl.ghx'

/** 静态服务只认这些类型；其余按二进制发，避免猜错编码 */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.map': 'application/json; charset=utf-8',
}

/** 单实例：第二次启动把已有窗口拉到前台，而不是开第二份（两份会抢同一份 localStorage） */
if (!app.requestSingleInstanceLock()) {
  app.quit()
  process.exit(0)
}

let win = null
let server = null
let origin = ''

/**
 * 起本地静态服务。
 *
 * 端口交给系统分配（listen 0），避免和 vite preview / 用户自己的服务撞端口。
 * 只监听 127.0.0.1：同一局域网的其他设备访问不到，令牌不会因为开了桌面版而暴露。
 */
function startServer() {
  return new Promise((resolve, reject) => {
    const s = http.createServer((req, res) => {
      let pathname = '/'
      try {
        pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname)
      } catch {
        res.writeHead(400).end('bad request')
        return
      }
      if (pathname.endsWith('/')) pathname += 'index.html'

      /*
       * 先 resolve 再判前缀：`..%2f` 解码成 `/../../package.json` 之后，
       * path.normalize 会把 `..` 直接消掉、反而落回 dist 里，等于没挡。
       * resolve 会把它算到 dist 外面，前缀检查才有意义。
       */
      const file = path.resolve(DIST, '.' + pathname)
      if (!file.startsWith(DIST + path.sep) && file !== DIST) {
        res.writeHead(403).end('forbidden')
        return
      }

      const send = (target) => {
        fs.readFile(target, (err, buf) => {
          if (err) {
            // 目录被访问、文件丢失：单页应用只有 index.html 一个入口，回退过去
            if (target !== path.join(DIST, 'index.html')) {
              send(path.join(DIST, 'index.html'))
              return
            }
            res.writeHead(404).end('not found')
            return
          }
          res.writeHead(200, {
            'content-type': MIME[path.extname(target).toLowerCase()] || 'application/octet-stream',
            // 桌面版是本地资源，禁掉缓存反而更快看到新版本（换包后旧缓存最容易出怪问题）
            'cache-control': 'no-store',
          })
          res.end(buf)
        })
      }

      fs.stat(file, (err, st) => {
        if (!err && st.isFile()) send(file)
        else send(path.join(DIST, 'index.html'))
      })
    })

    s.on('error', reject)
    s.listen(0, '127.0.0.1', () => {
      const port = s.address().port
      origin = `http://127.0.0.1:${port}`
      resolve(s)
    })
  })
}

/** 窗口大小与位置记在 userData 里；跨显示器拔掉后坐标可能落在屏幕外，读回来要校验 */
function stateFile() {
  return path.join(app.getPath('userData'), 'window-state.json')
}

function readState() {
  try {
    const raw = JSON.parse(fs.readFileSync(stateFile(), 'utf8'))
    if (typeof raw.width !== 'number' || typeof raw.height !== 'number') return null
    return raw
  } catch {
    return null
  }
}

function saveState(box) {
  try {
    fs.writeFileSync(stateFile(), JSON.stringify(box))
  } catch {
    /* 记不住下次开小一点，不影响使用 */
  }
}

function createWindow() {
  const prev = readState()
  const options = {
    width: 1100,
    height: 780,
    minWidth: 400,
    minHeight: 520,
    backgroundColor: '#0d1117',
    title: 'ghx · GitHub 控制台',
    show: false,
    autoHideMenuBar: true,
    icon: path.join(ROOT, 'electron', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    webPreferences: {
      // 页面是纯前端，不需要任何 Node 能力；preload 只暴露版本号这类只读信息
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      spellcheck: false,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  }
  /*
   * 位置与尺寸的回读交给 shell.cjs 的纯函数：跨屏、拔屏、记录损坏都在那里判过，
   * 这里只负责把结果套到 options 上。判成不可见时什么都不设，走 Electron 的默认居中。
   */
  const { screen } = require('electron')
  const box = restoreBounds(prev, screen.getAllDisplays().map((d) => d.workArea))
  if (box) {
    options.x = box.x
    options.y = box.y
    options.width = box.width
    options.height = box.height
  }

  const w = new BrowserWindow(options)
  win = w

  // 先让窗口空白着，等页面第一帧再显示：深色背景 + 内联启动遮罩，不会闪白
  w.once('ready-to-show', () => {
    /*
     * 上次是最大化的话，这一帧再最大化。
     *
     * 不接受这一点的话：Windows 上用户把窗口拉到满屏、关掉、再打开，得到的是
     * 一个「跟屏幕一样大的普通窗口」—— 右上角的按钮画成「还原」，按下去反而缩成
     * 上一次的尺寸。尺寸记住了、状态没记住，看起来像窗口位置丢了。
     */
    if (prev?.maximized === true) w.maximize()
    w.show()
  })

  const base = DEV_URL || origin
  w.loadURL(DEV_URL || origin + '/')

  /*
   * 新窗口一律拒绝，改用系统浏览器。
   * 项目里 README 的外链是 <a target="_blank">，不拦会开出一个没有地址栏的子窗口。
   */
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })

  // 页内跳转只允许留在壳里；跳到 github.com 之类的地址交给系统浏览器
  w.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(base)) {
      e.preventDefault()
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
    }
  })

  w.on('close', () => {
    if (!w.isDestroyed()) saveState({ ...w.getBounds(), maximized: w.isMaximized() })
  })

  w.on('closed', () => {
    win = null
  })

  wireContextMenu(w)

  // F12 开调试，Ctrl+R 重载：桌面版出问题时用户至少能自己重载一次
  w.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return
    if (input.key === 'F12') {
      w.webContents.toggleDevTools()
      event.preventDefault()
    } else if ((input.control || input.meta) && input.key.toLowerCase() === 'r') {
      w.webContents.reload()
      event.preventDefault()
    } else if ((input.control || input.meta) && input.key.toLowerCase() === 'w') {
      // 桌面上的肌肉记忆：Ctrl+W / Cmd+W 关窗口。没有这条时按下去毫无反应
      w.close()
      event.preventDefault()
    }
  })

  return w
}

/**
 * 右键菜单。
 *
 * Electron 默认什么都不弹，于是输入框里右键是死键 —— 想把令牌粘进去的人
 * 会先愣一下。模板在 shell.cjs 里算（可单测），这里只把 role 交给 Electron、
 * 把「在浏览器打开」接到系统浏览器。
 */
function wireContextMenu(w) {
  w.webContents.on('context-menu', (_event, params) => {
    const tpl = contextMenuTemplate(params)
    if (tpl.length === 0) return
    const items = tpl.map((it) => {
      if (it.type === 'separator') return { type: 'separator' }
      if (it.id === 'open-link') {
        return { label: it.label, click: () => void shell.openExternal(it.url) }
      }
      return { label: it.label, role: it.role, enabled: it.enabled !== false }
    })
    Menu.buildFromTemplate(items).popup({ window: w })
  })
}

/**
 * 下载：网页层的 <a download> 会触发 will-download。
 *
 * 不接管的话文件直接落进系统下载目录，用户点了「保存」却找不到东西，
 * 在手机上还能靠通知栏，桌面上没有任何提示。这里弹系统保存框，取消就真取消。
 */
function wireDownloads() {
  session.defaultSession.on('will-download', (event, item, webContents) => {
    const owner = BrowserWindow.fromWebContents(webContents) || win
    const suggested = path.join(app.getPath('downloads'), item.getFilename())
    // 先暂停：保存框是异步的，不暂停的话后台已经开始往临时文件写了
    item.pause()
    const opts = {
      title: '保存文件',
      defaultPath: suggested,
      buttonLabel: '保存',
    }
    const done = owner && !owner.isDestroyed()
      ? dialog.showSaveDialog(owner, opts)
      : dialog.showSaveDialog(opts)
    done.then((r) => {
      if (r.canceled || !r.filePath) {
        item.cancel()
        return
      }
      item.setSavePath(r.filePath)
      item.resume()
    }).catch(() => item.cancel())
  })
}

/**
 * 云盘同步的出口。
 *
 * WebDAV 服务器（坚果云、Nextcloud、群晖）基本都不发 CORS 头，页面里 fetch
 * 会被预检拦死。主进程的 net.fetch 走 Chromium 网络栈但不做同源检查，
 * 所以由页面通过 preload 转发过来。
 *
 * 只放行 http/https：这条通道能被页面任意调用，不校验 scheme 的话
 * 一个坏网页就能拿它读 file:// 下的东西。
 */
function wireDav() {
  ipcMain.handle('dav:request', async (_event, req) => {
    if (!req || typeof req.url !== 'string' || !/^https?:\/\//i.test(req.url)) {
      throw new Error('只支持 http / https 地址')
    }
    const method = String(req.method || 'GET').toUpperCase()
    const res = await net.fetch(req.url, {
      method,
      headers: req.headers || {},
      body: typeof req.body === 'string' ? req.body : undefined,
    })
    return { status: res.status, text: await res.text() }
  })
}

async function boot() {
  // Windows 任务栏分组与通知归属；不设会用 electron.exe 的默认图标
  app.setAppUserModelId(APP_ID)

  try {
    server = await startServer()
  } catch (err) {
    dialog.showErrorBox('ghx 启动失败', `本地资源服务没能启动：\n${String(err)}`)
    app.quit()
    return
  }

  wireDownloads()
  wireDav()
  createWindow()

  app.on('second-instance', () => {
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  })
}

// 菜单栏在 Windows 上会占掉一行，功能又全在页面里，直接去掉
Menu.setApplicationMenu(null)

app.whenReady().then(boot)

app.on('window-all-closed', () => {
  // macOS 的习惯是关窗不退；Windows / Linux 上退干净，避免后台留着一个占端口的进程
  if (process.platform !== 'darwin') app.quit()
})

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow()
})

app.on('before-quit', () => {
  if (server) {
    server.close()
    server = null
  }
})

/* ---------------- 应用内下载（P2，未在 Windows 真机验证） ----------------
 *
 * 手机上由原生 DownloaderPlugin 做「下载 → 写私有目录 → 拉安装器」。
 * 桌面没有安装器这回事，需求只是「别交给浏览器」：主进程用 net 流式写盘，
 * 把进度回传给页面，完成后交回路径。
 *
 * 与手机实现的差别，都是有意为之：
 *   · 单流、不分片、不续传 —— 桌面带宽稳定，先把正确性做对；
 *   · 不弹「另存为」，固定写 下载/ghx，与现有的 will-download 行为一致；
 *   · 写盘期间用 `.part` 后缀，成功后改名；改名失败就留在 `.part`，不假装成功。
 *
 * ⚠️ 未验证：没有在 Windows / macOS 的 Electron 里跑过。因此 JS 侧入口
 * （src/lib/desktop-download.ts）只提供探测函数，下载面板仍走原通道 ——
 * 打开之前必须先真机跑一遍「大文件 / 断网 / 用户名带中文」三种情况。
 */
const dlRuns = new Map()

ipcMain.handle('dl:start', async (event, req) => {
  const fs = require('node:fs')
  const path = require('node:path')
  const { url, fileName, headers } = req || {}
  if (typeof url !== 'string' || typeof fileName !== 'string' || !url || !fileName) {
    throw new Error('参数不完整')
  }

  const dir = path.join(app.getPath('downloads'), 'ghx')
  fs.mkdirSync(dir, { recursive: true })
  const safe = fileName.replace(/[\\/:*?"<>|]/g, '_')
  const part = path.join(dir, `${safe}.part`)

  // 同名不覆盖：加 (1)(2)，用户已经下过的东西不能被悄悄顶掉
  let out = path.join(dir, safe)
  let n = 1
  while (fs.existsSync(out)) {
    const ext = path.extname(safe)
    out = path.join(dir, `${path.basename(safe, ext)} (${n++})${ext}`)
  }

  const started = Date.now()
  const sender = event.sender

  return await new Promise((resolve, reject) => {
    const request = net.request({ url, method: 'GET' })
    for (const [k, v] of Object.entries(headers || {})) request.setHeader(k, v)

    const stream = fs.createWriteStream(part)
    let bytes = 0
    let total = 0
    let lastAt = 0
    dlRuns.set(out, request)

    const fail = (err) => {
      try {
        stream.close()
      } catch {
        /* 已关闭 */
      }
      dlRuns.delete(out)
      reject(err)
    }

    request.on('response', (res) => {
      total = Number(res.headers['content-length'] || 0)
      if (res.statusCode >= 400) {
        fail(new Error(`HTTP ${res.statusCode}`))
        return
      }
      res.on('data', (chunk) => {
        bytes += chunk.length
        stream.write(chunk)
        const now = Date.now()
        // 200ms 一帧：和手机壳同一个节奏，别把主进程与渲染进程的 IPC 刷爆
        if (now - lastAt >= 200) {
          lastAt = now
          sender.send('dl:progress', { bytes, total })
        }
      })
      res.on('end', () => {
        stream.end(() => {
          let finalPath = out
          try {
            fs.renameSync(part, out)
          } catch {
            // 占用 / 跨设备：留在 .part，如实告知，不当成成功
            finalPath = part
          }
          dlRuns.delete(out)
          resolve({ path: finalPath, bytes, ms: Date.now() - started })
        })
      })
      res.on('error', fail)
    })
    request.on('error', fail)
    request.end()
  })
})

ipcMain.handle('dl:cancel', async (_event, filePath) => {
  const request = dlRuns.get(filePath)
  if (!request) return { cancelled: false }
  try {
    request.abort()
  } catch {
    /* 已经结束 */
  }
  dlRuns.delete(filePath)
  return { cancelled: true }
})

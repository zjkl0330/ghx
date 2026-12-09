/**
 * 把 `dist/` 同步进鸿蒙工程的 `rawfile/www`。
 *
 * 为什么需要这一步：ArkWeb 的 `Web({ src: $rawfile('www/index.html') })`
 * 只能读 `resources/rawfile/` 下的文件，`dist/` 在工程外面。Android 的
 * `cap sync` 干的是同一件事（拷到 `android/app/src/main/assets/public`）。
 *
 * 做三件事：
 *   1. 清空目标目录再整份拷贝 —— 增量拷贝会留下上一次构建的旧 chunk，
 *      页面引用的 hashed 文件名对不上时白屏，且很难看出是残留文件导致的；
 *   2. 把绝对路径的引用改成相对路径。vite 的 `base` 现在就是 `'./'`，
 *      正常情况下不需要改；这步是兜底：万一哪天有人把 base 改成 `'/'`，
 *      在 `resource://rawfile` 下会去根目录找 `/assets/...`，直接 404 白屏；
 *   3. 写一份 `build.json`（版本、时间、源提交）。装到设备上之后，
 *      判断「这是哪次构建」只能靠它 —— hap 里没有 git。
 *
 * 用法：
 *   pnpm build && node scripts/sync-harmony.mjs
 */
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DIST = join(ROOT, 'dist')
const WWW = join(ROOT, 'harmony', 'entry', 'src', 'main', 'resources', 'rawfile', 'www')

function die(msg) {
  console.error(`✗ ${msg}`)
  process.exit(1)
}

if (!existsSync(join(DIST, 'index.html'))) {
  die('dist/index.html 不存在，先跑 pnpm build')
}

// 1) 整份替换。`.gitkeep` 留着：仓库里得有这个目录，DevEco 编译时
//    `$rawfile('www/index.html')` 才解析得到；删掉它会让第一次打开的工程报资源缺失
mkdirSync(WWW, { recursive: true })
for (const name of readdirSync(WWW)) {
  if (name === '.gitkeep') continue
  rmSync(join(WWW, name), { recursive: true, force: true })
}
cpSync(DIST, WWW, { recursive: true })

// 2) 兜底：绝对路径改相对
const indexPath = join(WWW, 'index.html')
let html = readFileSync(indexPath, 'utf8')
const before = html
html = html.replace(/(\s(?:src|href)=")\/(?!\/)/g, '$1./')
if (html !== before) {
  writeFileSync(indexPath, html)
  console.warn('! index.html 里有绝对路径引用，已改成相对路径（检查 vite.config.ts 的 base）')
}

// 3) 校验：这三条任何一条不成立，装到设备上就是白屏
const checks = [
  ['有 index.html', existsSync(indexPath)],
  ['引用了 assets 里的脚本', /<script[^>]+src="\.\/assets\//.test(html)],
  ['没有残留的绝对路径引用', !/(\s(?:src|href)=")\/(?!\/)/.test(html)],
  ['assets 目录里有文件', existsSync(join(WWW, 'assets')) && readdirSync(join(WWW, 'assets')).length > 0],
]
let bad = 0
for (const [name, ok] of checks) {
  console.log(`  ${ok ? '✓' : '✗'} ${name}`)
  if (!ok) bad++
}
if (bad > 0) die('同步结果不完整，别打包')

// 4) 构建标记
let commit = 'unknown'
try {
  commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim()
} catch {
  /* 没有 git 也不影响同步 */
}
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
writeFileSync(
  join(WWW, 'build.json'),
  JSON.stringify({ version: pkg.version, commit, builtAt: new Date().toISOString() }, null, 2),
)

function dirSize(p) {
  let total = 0
  for (const name of readdirSync(p)) {
    const full = join(p, name)
    const st = statSync(full)
    total += st.isDirectory() ? dirSize(full) : st.size
  }
  return total
}

const mb = (dirSize(WWW) / 1024 / 1024).toFixed(1)
console.log(`✓ 已同步到 ${WWW.replace(ROOT + '/', '')}（${mb} MB，v${pkg.version} @ ${commit}）`)

// 守住 CI 的「产物可下载」约定。
//
// 背景：GitHub 的 Artifacts 只能整包 zip 下载（actions/upload-artifact#3），
// 一个 artifact 里放多个文件，用户就没办法只拿其中一个 —— 早先两个 apk 塞进
// 同一个 `ghx-<版本>`，想只要手表版也得下 24 MB 再解压。这类问题在本地跑构建
// 是看不出来的，只有真的点一次运行页面才会发现，所以用测试把约定钉住。
//
// 这个测试直接读 .github/workflows/build-apk.yml 的原文（不解析 YAML 语义），
// 因为要断言的恰恰是「文件里怎么写的」：artifact 名、path 条数、摘要步骤在不在。
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const WF = readFileSync(resolve(__dirname, '../../../.github/workflows/build-apk.yml'), 'utf8')

/** 把每个 upload-artifact 步骤切成一段：从 `uses: actions/upload-artifact` 往前找 name，往后取到下一个 `- name:`。 */
function artifactSteps(text: string): { name: string; body: string }[] {
  const lines = text.split('\n')
  const out: { name: string; body: string }[] = []
  lines.forEach((line, i) => {
    // 只认 `uses:` 那一行 —— 注释里也会提到 actions/upload-artifact（解释平台限制），
    // 一起匹配就会多出一个「未知」步骤。
    const at = /uses:\s*actions\/upload-artifact/.exec(line)
      ? line.indexOf('actions/upload-artifact')
      : -1
    if (at < 0) return
    // 往上找最近的 `- name:`（步骤起点）。找不到就叫「未知」——
    // 往上无界搜会一路越过上一步的 `- name:`，把签名校验那段也算进来。
    let name = '(未知)'
    for (let j = i; j >= 0 && i - j < 8; j--) {
      const m = /^\s*-\s+name:\s*(.+)$/.exec(lines[j])
      if (m) {
        name = m[1].trim()
        break
      }
    }
    // 往下取到下一个步骤起始
    let body = ''
    for (let j = i + 1; j < lines.length; j++) {
      if (/^\s*-\s+name:/.test(lines[j])) break
      body += lines[j] + '\n'
    }
    out.push({ name, body })
  })
  return out
}

/** 摘要步骤的正文。定位方式是「写进 $GITHUB_STEP_SUMMARY 的那一行」，不是注释里提到它的地方。 */
function summarySeg(): string {
  const at = WF.indexOf('>> "$GITHUB_STEP_SUMMARY"')
  expect(at, '找不到写 GITHUB_STEP_SUMMARY 的行').toBeGreaterThan(-1)
  // 从这段脚本的开头（最近的 `- name: Summary`）到写入行
  const start = WF.lastIndexOf('- name: Summary', at)
  return WF.slice(start < 0 ? at - 2500 : start, at)
}

describe('CI 产物：一个安装包一个 artifact', () => {
  const steps = artifactSteps(WF)

  it('至少有三个上传步骤（安卓完整版 / 手表版 / 桌面版）', () => {
    expect(steps.length).toBeGreaterThanOrEqual(3)
  })

  it('每个 artifact 的 path 只指向一个文件 —— 多文件就没法单独下载', () => {
    for (const s of steps) {
      // path 可能是单行，也可能是 `|` 块。块里的内容到下一个「缩进更浅的键」为止：
      // 不截断的话，同一层的 if-no-files-found / retention-days 会被算进 path，
      // 报错信息就会显示成「4 条」，看不出真正多出来的是哪个文件。
      const m = /^(\s*)path:\s*(\||[^\n]+)$/m.exec(s.body)
      expect(m, `${s.name} 没有 path`).toBeTruthy()
      const indent = m![1].length
      let raw = ''
      if (m![2] === '|') {
        const after = s.body.slice(m!.index + m![0].length).split('\n')
        const indented: string[] = []
        for (const line of after) {
          if (line.trim() === '') continue
          const lead = line.length - line.trimStart().length
          if (lead <= indent) break
          indented.push(line.trim())
        }
        raw = indented.join('\n')
      } else {
        raw = m![2]
      }
      const entries = raw
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith('#'))
      expect(entries.length, `${s.name} 的 path 有 ${entries.length} 条：${entries.join(', ')}`).toBe(1)
    }
  })

  it('artifact 名统一成 ghx-<版本>-<平台>，不要两套写法', () => {
    for (const s of steps) {
      const m = /name:\s*(ghx-[^\n]+)/.exec(s.body)
      expect(m, `${s.name} 里没找到 artifact 名`).toBeTruthy()
      const n = m![1].trim()
      expect(n, `${s.name} 的名字「${n}」应以 ghx- 开头且带平台后缀`).toMatch(/^ghx-\$\{\{[^}]+\}\}-(android|watch|windows)$/)
    }
  })

  it('名字不重复 —— 同名 artifact 会互相覆盖', () => {
    const names = steps.map((s) => /name:\s*(ghx-[^\n]+)/.exec(s.body)?.[1].trim())
    expect(new Set(names).size).toBe(names.length)
  })
})

describe('CI 产物：运行页面要写摘要', () => {
  it('存在写 GITHUB_STEP_SUMMARY 的步骤', () => {
    expect(WF).toContain('>> "$GITHUB_STEP_SUMMARY"')
  })

  it('摘要步骤带 if: always() —— 构建失败时更需要看见缺了什么', () => {
    const seg = summarySeg()
    expect(seg).toMatch(/if:\s*always\(\)/)
  })

  it('摘要里三端都列到，且给出 Release 链接与「不发 Release」的说明', () => {
    const seg = summarySeg()
    expect(seg).toContain('debug.apk')
    expect(seg).toContain('mini-debug.apk')
    expect(seg).toContain('win-x64.exe')
    expect(seg).toContain('releases/tag/')
    // 分支提交时要说清楚为什么没有长期下载地址
    expect(seg).toContain('不发 Release')
  })

  it('体积是现算的，不是写死的数字', () => {
    const seg = summarySeg()
    expect(seg).toContain('stat -c%s')
    expect(seg).toContain('未产出')
    // 不能出现 `| 20.5 MB |` 这种硬编码
    expect(seg).not.toMatch(/\|\s*\d+\.\d+\s*MB\s*\|/)
  })
})

describe('CI 版本：三端产物内部版本必须等于 tag 版本', () => {
  /** 取某个 job 的正文：从 `  job:` 到下一个同级 job 或文件末尾。 */
  function job(name: string): string {
    const start = WF.indexOf(`\n  ${name}:\n`)
    expect(start, `找不到 job ${name}`).toBeGreaterThan(-1)
    const rest = WF.slice(start + 1)
    const next = /\n  [a-z-]+:\n/.exec(rest)
    return next ? rest.slice(0, next.index) : rest
  }

  it('desktop job 在 Resolve version 之后调用 sync-version.mjs', () => {
    const seg = job('desktop')
    const resolveAt = seg.indexOf('Resolve version')
    const syncAt = seg.indexOf('sync-version.mjs')
    expect(resolveAt, 'desktop job 缺 Resolve version').toBeGreaterThan(-1)
    expect(syncAt, 'desktop job 缺 sync-version.mjs —— Windows 包内部版本会停在 package.json 旧值').toBeGreaterThan(resolveAt)
  })

  it('desktop job 的 Verify exe 会校验 ProductVersion 与 tag 版本一致', () => {
    const seg = job('desktop')
    expect(seg).toContain('VersionInfo.ProductVersion')
    expect(seg).toMatch(/if\s*\(\s*\$ver\s*-ne\s*\$expect/)
    expect(seg).toContain('steps.ver.outputs.version')
  })

  it('android job 校验两个 APK 的 versionName 与 versionCode', () => {
    const seg = job('build')
    expect(seg).toContain('dump badging')
    expect(seg).toMatch(/versionName/)
    expect(seg).toMatch(/versionCode/)
    expect(seg).toContain('Verify APK version')
  })

  it('版本同步在构建之前，校验在打包之后', () => {
    const seg = job('desktop')
    expect(seg.indexOf('sync-version.mjs')).toBeLessThan(seg.indexOf('pnpm build'))
    expect(seg.indexOf('pnpm dist:win')).toBeLessThan(seg.indexOf('Verify exe'))
  })
})

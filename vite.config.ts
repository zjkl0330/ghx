import { defineConfig } from 'vite'
import type { Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf-8')) as {
  version: string
}

/**
 * 两个版本（edition）：
 *
 * - `full`：手机与手表通用，带 22 MB 的 OPPO Sans；
 * - `mini`：只给手表，剔除字体，用系统字体。
 *
 * 判定只看 `--mode`，不额外依赖环境变量 —— Windows 上 `FOO=1 cmd` 不成立，
 * 而 `vite build --mode mini` 在哪都能跑。
 */
type Edition = 'full' | 'mini'

function editionPlugin(edition: Edition): Plugin {
  return {
    name: 'ghx-edition',

    // 在 vite 处理 <link> 之前删掉字体表的入口，字体就不会被解析、不会 emit
    transformIndexHtml: {
      order: 'pre',
      handler(html: string) {
        if (edition !== 'mini') return html
        return html
          .replace(/[ \t]*<link[^>]*data-ghx-font[^>]*>\s*\n?/i, '')
          .replace(/<html\b([^>]*)>/, '<html$1 data-edition="mini">')
      },
    },

    // 兜底：万一以后有人把字体又挪回 theme.css，这里直接让构建失败，
    // 而不是悄悄打出一个 20 MB 的「mini」包。
    generateBundle(_options, bundle) {
      if (edition !== 'mini') return
      for (const [key, out] of Object.entries(bundle)) {
        if (/\.(ttf|otf|woff2?)$/i.test(out.fileName)) {
          delete bundle[key]
          this.warn(`[mini] 已从产物剔除字体 ${out.fileName}`)
        }
      }
      for (const out of Object.values(bundle)) {
        if (out.type === 'asset' && /\.css$/.test(out.fileName)) {
          if (/\.(ttf|otf|woff2?)\b/i.test(String(out.source))) {
            this.error(`[mini] ${out.fileName} 里仍有字体引用，产物会白带一份字体`)
          }
        }
      }
    },
  }
}

export default defineConfig(({ mode }) => {
  const edition: Edition = mode === 'mini' ? 'mini' : 'full'

  return {
    plugins: [react(), editionPlugin(edition)],
    base: './',
    // 版本号唯一来源是 package.json，构建时注入，避免关于页写死导致与实际包不一致
    define: {
      __APP_VERSION__: JSON.stringify(pkg.version),
      __GHX_EDITION__: JSON.stringify(edition),
    },
    build: {
      outDir: 'dist',
      /*
       * 目标压到 es2017 而不是 es2020。
       *
       * es2020 会把 `?.` 与 `??` 原样留在产物里，那需要 Chrome 80 才认；
       * 没有 Google Play 的安卓机 WebView 常年停在 60~80，语法一报错整个
       * bundle 一行都不执行 —— 表现就是「启动图撤掉后一片黑」，用户只能
       * 描述成闪退。es2017（Chrome 55）把这批语法全部降级成三元与逻辑或，
       * 代价只是几 KB 体积。
       *
       * 运行时 API（如 crypto.randomUUID）不在这里管，那是 src/lib/uuid.ts 的事。
       */
      target: 'es2017',
      sourcemap: false,
    },
    server: {
      host: '127.0.0.1',
      port: 5273,
    },
  }
})

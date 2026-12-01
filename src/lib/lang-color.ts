/**
 * 语言色。
 *
 * 之前在 `RepoList`、`UserPage`、`DashboardPage`、`RepoDetailSheet` 里各抄了一份，
 * 而且抄得不一样 —— 前两个有 C / C# / Ruby / PHP / Vue / Svelte，后两个没有，
 * 同一门语言在不同页面会一个有色一个灰。这里收成一份。
 *
 * 取值按 GitHub linguist 的官方色，不自己调色：用户在网页上看到的是这个颜色，
 * App 里换一套只会让人以为语言识别错了。表里没有的语言走 `langColor()` 的灰色兜底，
 * 不做「按名字哈希出随机色」—— 那会让 Rust 这种没收录的语言每次看起来都不一样。
 */
export const LANG_COLOR: Record<string, string> = {
  TypeScript: '#3178c6',
  JavaScript: '#f1e05a',
  JSX: '#f1e05a',
  TSX: '#3178c6',
  Python: '#3572A5',
  Java: '#b07219',
  Kotlin: '#A97BFF',
  Swift: '#F05138',
  Go: '#00ADD8',
  Rust: '#dea584',
  C: '#555555',
  'C++': '#f34b7d',
  'C#': '#178600',
  Ruby: '#701516',
  PHP: '#4F5D95',
  HTML: '#e34c26',
  CSS: '#563d7c',
  SCSS: '#c6538c',
  Less: '#1d365d',
  Vue: '#41b883',
  Svelte: '#ff3e00',
  Astro: '#ff5a03',
  Dart: '#00B4AB',
  Shell: '#89e051',
  PowerShell: '#012456',
  Batchfile: '#C1F12E',
  Makefile: '#427819',
  Dockerfile: '#384d54',
  Lua: '#000080',
  Haskell: '#5e5086',
  Elixir: '#6e4a7e',
  Erlang: '#B83998',
  Clojure: '#db5855',
  Scala: '#c22d40',
  'Objective-C': '#438eff',
  R: '#198CE7',
  Julia: '#a270ba',
  Zig: '#ec915c',
  Nix: '#7e7eff',
  'Jupyter Notebook': '#DA5B0B',
  MDX: '#fcb32c',
  'Vim Script': '#199f4b',
  Assembly: '#6E4C13',
  Perl: '#0298c3',
  Groovy: '#4298b8',
  'Visual Basic .NET': '#945db7',
  TeX: '#3D6117',
  Solidity: '#AA6746',
  Verilog: '#b2b7f8',
  VHDL: '#adb2cb',
  CUDA: '#3A4E3A',
  OCaml: '#ef7a08',
  'F#': '#b845fc',
  Elm: '#60B5CC',
  Crystal: '#000100',
  Nim: '#ffc200',
  'Common Lisp': '#3fb68b',
  'Emacs Lisp': '#c065db',
  Scheme: '#1e4aec',
  Racket: '#3c5caa',
  Tcl: '#e4cc98',
  Awk: '#c30e9b',
  CoffeeScript: '#244776',
  Handlebars: '#f7931e',
  Pug: '#a86454',
  EJS: '#a91e50',
  Blade: '#f7523f',
  Smarty: '#f0c040',
  Liquid: '#67b8de',
  Twig: '#c1d026',
  Haml: '#ece2a9',
  Stylus: '#ff6347',
  WebAssembly: '#04133b',
  GLSL: '#5686a5',
  HLSL: '#aace60',
  ShaderLab: '#222c37',
  Metal: '#8f14e9',
  HCL: '#844FBA',
  PLpgSQL: '#336790',
  TSQL: '#e38c00',
  PLSQL: '#dad8d8',
  Markdown: '#083fa1',
  Roff: '#ecdebe',
}

/** 表里没有的语言统一灰色 —— 与其猜一个色，不如老实显示「不知道」 */
export const LANG_UNKNOWN = '#8b949e'

export function langColor(name: string | null | undefined): string {
  if (!name) return LANG_UNKNOWN
  return LANG_COLOR[name] ?? LANG_UNKNOWN
}

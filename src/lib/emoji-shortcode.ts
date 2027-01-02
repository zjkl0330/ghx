/**
 * GitHub 风格 emoji 短码：`:smile:` → 🙂。
 *
 * Issue、PR、README 里大量使用 `:rocket:` `:+1:` 这类写法，原样渲染就是
 * 一串冒号原文。这里只维护一张常用表，不引 emoji 数据包（体积按百 KB 计，
 * 首屏预算已经紧）。
 *
 * 规则与 GitHub 对齐：
 *   - 大小写不敏感；
 *   - 只替换表里有的名字，`12:30:45` 这类时间戳原样保留；
 *   - 短码两侧不能紧贴单词字符（`foo:smile:bar` 不替换）；
 *   - 行内代码 / 围栏代码块里不替换（由 Markdown 解析规则优先级保证）。
 */

/** 常用短码表。键一律小写，查找前先归一。 */
export const EMOJI_SHORTCODES: Record<string, string> = {
  // 笑脸与表情
  smile: '😄',
  smiley: '😃',
  grin: '😁',
  grinning: '😀',
  laughing: '😆',
  joy: '😂',
  rofl: '🤣',
  wink: '😉',
  blush: '😊',
  innocent: '😇',
  heart_eyes: '😍',
  kissing_heart: '😘',
  relaxed: '☺️',
  sweat_smile: '😅',
  thinking: '🤔',
  neutral_face: '😐',
  expressionless: '😑',
  no_mouth: '😶',
  smirk: '😏',
  unamused: '😒',
  roll_eyes: '🙄',
  grimacing: '😬',
  relieved: '😌',
  pensive: '😔',
  sleepy: '😪',
  sleeping: '😴',
  mask: '😷',
  sunglasses: '😎',
  nerd: '🤓',
  confused: '😕',
  worried: '😟',
  open_mouth: '😮',
  hushed: '😯',
  astonished: '😲',
  flushed: '😳',
  fearful: '😨',
  cold_sweat: '😰',
  cry: '😢',
  sob: '😭',
  scream: '😱',
  angry: '😠',
  rage: '😡',
  triumph: '😤',

  // 手势与人物
  '+1': '👍',
  '-1': '👎',
  thumbsup: '👍',
  thumbsdown: '👎',
  ok_hand: '👌',
  clap: '👏',
  pray: '🙏',
  muscle: '💪',
  wave: '👋',
  point_right: '👉',
  point_left: '👈',
  point_up: '👆',
  point_down: '👇',
  eyes: '👀',

  // 常见符号与物品
  tada: '🎉',
  rocket: '🚀',
  fire: '🔥',
  sparkles: '✨',
  star: '⭐',
  zap: '⚡',
  bug: '🐛',
  wrench: '🔧',
  hammer: '🔨',
  package: '📦',
  memo: '📝',
  book: '📖',
  books: '📚',
  link: '🔗',
  lock: '🔒',
  unlock: '🔓',
  key: '🔑',
  mag: '🔍',
  bulb: '💡',
  bell: '🔔',
  check: '✅',
  heavy_check_mark: '✔️',
  white_check_mark: '✅',
  x: '❌',
  warning: '⚠️',
  question: '❓',
  exclamation: '❗',
  heavy_plus_sign: '➕',
  heavy_minus_sign: '➖',
  '100': '💯',
  pushpin: '📌',
  paperclip: '📎',
  rotating_light: '🚨',
  construction: '🚧',
  stop_sign: '🛑',
  no_entry: '⛔',
  recycle: '♻️',
  information_source: 'ℹ️',
  arrow_right: '➡️',
  arrow_left: '⬅️',
  arrow_up: '⬆️',
  arrow_down: '⬇️',
  arrow_forward: '➡️',
  calendar: '📅',
  computer: '💻',
  iphone: '📱',
  gear: '⚙️',
  globe_with_meridians: '🌐',
  earth_asia: '🌏',
  coffee: '☕',
  beer: '🍺',
  pizza: '🍕',
  cake: '🎂',
  trophy: '🏆',
  medal_sports: '🏅',
  dart: '🎯',
  crown: '👑',
  white_circle: '⚪',
  red_circle: '🔴',
  green_circle: '🟢',
  blue_circle: '🔵',
  yellow_circle: '🟡',
  large_blue_diamond: '🔷',
  small_blue_diamond: '🔹',
  copyright: '©️',
  registered: '®️',
  tm: '™️',

  // 心与动植物
  heart: '❤️',
  broken_heart: '💔',
  blue_heart: '💙',
  green_heart: '💚',
  yellow_heart: '💛',
  purple_heart: '💜',
  orange_heart: '🧡',
  white_heart: '🤍',
  black_heart: '🖤',
  two_hearts: '💕',
  sparkling_heart: '💖',
  sunflower: '🌻',
  rose: '🌹',
  cherry_blossom: '🌸',
  dog: '🐶',
  cat: '🐱',
  penguin: '🐧',
  snake: '🐍',
  whale: '🐳',
}

/** 单个短码名的长度上限。GitHub 最长也就二十几个字符 */
export const SHORTCODE_MAX_LEN = 50

/** 匹配 `:name:`。捕获组只允许 GitHub 短码里出现过的字符 */
export const SHORTCODE_RE = /:([a-z0-9_+-]{1,50}):/gi

/** 名字归一化为小写 */
export function normalizeShortcodeName(name: string): string {
  return (name ?? '').trim().toLowerCase()
}

/** 查表。查不到返回 null（调用方决定保留原文） */
export function lookupShortcode(name: string): string | null {
  const key = normalizeShortcodeName(name)
  if (!key) return null
  return EMOJI_SHORTCODES[key] ?? null
}

/** 表里已有的短码名（小写），用于自动补全提示 */
export function shortcodeNames(): string[] {
  return Object.keys(EMOJI_SHORTCODES).sort()
}

function isWordChar(ch: string): boolean {
  return /[A-Za-z0-9_]/.test(ch)
}

/**
 * 把一段纯文本里的短码替换成 emoji。
 *
 * 未知短码、紧贴单词字符的短码原样返回；不做递归替换（`:smile:` 变成 emoji
 * 之后不会再去匹配一次）。
 */
export function replaceShortcodes(text: string): string {
  if (!text || text.indexOf(':') < 0) return text
  SHORTCODE_RE.lastIndex = 0
  return text.replace(SHORTCODE_RE, (all, name: string, offset: number, whole: string) => {
    const prev = offset > 0 ? whole[offset - 1] : ''
    const next = offset + all.length < whole.length ? whole[offset + all.length] : ''
    if ((prev && isWordChar(prev)) || (next && isWordChar(next))) return all
    return lookupShortcode(name) ?? all
  })
}

/**
 * 跳过行内代码段做替换。用反引号切分：偶数段在代码外，奇数段在代码内。
 * 未配对的单个反引号会把后半段都当成「代码内」，保守不替换也符合直觉。
 */
export function replaceShortcodesOutsideCode(text: string): string {
  if (!text || text.indexOf(':') < 0) return text
  const parts = text.split('`')
  for (let i = 0; i < parts.length; i += 2) {
    parts[i] = replaceShortcodes(parts[i])
  }
  return parts.join('`')
}

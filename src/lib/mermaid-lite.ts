/**
 * 轻量 Mermaid 子集渲染：把 flowchart / graph 的 `A-->B` 画成 SVG。
 *
 * 不引 mermaid.js（体积以 MB 计）；只覆盖最常见的流程图，其余保留代码块原样。
 * 节点 id 与标签做 XML 转义，不把用户文案当 HTML 注入。
 */
export function escapeXml(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  )
}

export interface DiagramNode {
  id: string
  label: string
}

export interface DiagramEdge {
  from: string
  to: string
  arrow: '->' | '-->'
  label?: string
}

export interface Diagram {
  nodes: DiagramNode[]
  edges: DiagramEdge[]
}

const ID = /^[A-Za-z0-9_.-]+$/

export function parseMermaidFlow(src: string): Diagram | null {
  const lines = src.trim().split(/\r?\n/)
  const head = lines[0]?.trim().toLowerCase() ?? ''
  if (!/^(flowchart|graph)\s+(td|tb|lr|rl|bt)?$/.test(head)) return null
  const nodes = new Map<string, string>()
  const edges: DiagramEdge[] = []
  const edgeRe = /^\s*([A-Za-z0-9_.-]+)(?:\s*\[([^\]]*)\])?\s*(-->|->)\s*([A-Za-z0-9_.-]+)(?:\s*\[([^\]]*)\])?(?:\s*\|([^|]*)\|)?\s*$/
  const nodeRe = /^\s*([A-Za-z0-9_.-]+)\s*\[([^\]]*)\]\s*$/
  for (const line of lines.slice(1)) {
    const m = edgeRe.exec(line)
    if (m) {
      const [, from, flabel, arrow, to, tlabel, elabel] = m
      if (flabel) nodes.set(from, flabel)
      else if (!nodes.has(from)) nodes.set(from, from)
      if (tlabel) nodes.set(to, tlabel)
      else if (!nodes.has(to)) nodes.set(to, to)
      edges.push({ from, to, arrow: arrow as '->' | '-->', ...(elabel ? { label: elabel } : {}) })
      continue
    }
    const n = nodeRe.exec(line)
    if (n) nodes.set(n[1], n[2])
  }
  if (nodes.size === 0 && edges.length === 0) return null
  for (const e of edges) {
    if (!ID.test(e.from) || !ID.test(e.to)) return null
  }
  return { nodes: [...nodes].map(([id, label]) => ({ id, label })), edges }
}

/** 渲染成自包含、无脚本的 SVG 字符串 */
export function renderMermaidFlow(src: string): string | null {
  const d = parseMermaidFlow(src)
  if (!d) return null
  const W = 360
  const boxW = 104
  const boxH = 36
  const n = d.nodes.length
  const gap = Math.max(12, Math.min(40, (W - n * boxW) / Math.max(1, n + 1)))
  const totalW = Math.max(W, n * boxW + (n + 1) * gap)
  const pos = new Map<string, { x: number; y: number }>()
  d.nodes.forEach((node, i) => pos.set(node.id, { x: gap + i * (boxW + gap), y: 56 }))
  const paths: string[] = []
  for (const e of d.edges) {
    const a = pos.get(e.from)
    const b = pos.get(e.to)
    if (!a || !b) continue
    const x1 = a.x + boxW / 2
    const x2 = b.x + boxW / 2
    if (a.x === b.x) {
      paths.push(
        `<path d="M${x1} ${a.y + boxH} C${x1} ${a.y + boxH + 28}, ${x2} ${b.y - 28}, ${x2} ${b.y}" stroke="var(--blue)" fill="none" stroke-width="1.6"/>`,
      )
    } else {
      const mx = (x1 + x2) / 2
      paths.push(
        `<path d="M${x1} ${a.y + boxH / 2} C${mx} ${a.y + boxH / 2}, ${mx} ${b.y + boxH / 2}, ${x2} ${b.y + boxH / 2}" stroke="var(--blue)" fill="none" stroke-width="1.6"/>`,
      )
    }
  }
  const boxes = d.nodes.map((node) => {
    const p = pos.get(node.id)!
    return (
      `<rect x="${p.x}" y="56" width="${boxW}" height="${boxH}" rx="8" fill="var(--surface-2)" stroke="var(--line)"/>` +
      `<text x="${p.x + boxW / 2}" y="79" text-anchor="middle" fill="var(--text)" font-size="12">${escapeXml(node.label.slice(0, 18))}</text>`
    )
  })
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalW} 132" width="100%" height="132" role="img">${paths.join('')}${boxes.join('')}</svg>`
}

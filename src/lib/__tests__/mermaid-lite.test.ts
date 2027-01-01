import { describe, expect, it } from 'vitest'
import { parseMermaidFlow, renderMermaidFlow } from '../mermaid-lite'

describe('轻量 Mermaid 流程图', () => {
  it('解析 flowchart 节点与边并渲染 SVG', () => {
    const svg = renderMermaidFlow('flowchart LR\nA[开始] --> B[结束]')
    expect(svg).toContain('<svg')
    expect(svg).toContain('开始')
    expect(svg).toContain('结束')
    expect(parseMermaidFlow('flowchart LR\nA-->B')?.edges).toHaveLength(1)
  })

  it('不支持的图类型返回 null 让调用方降级为代码块', () => {
    expect(renderMermaidFlow('sequenceDiagram\nA->>B: hi')).toBeNull()
    expect(renderMermaidFlow('flowchart TD\nA["<script>"] --> B')).toContain('&lt;script&gt;')
  })
})

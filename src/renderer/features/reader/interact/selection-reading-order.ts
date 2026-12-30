import { collectSpans } from '../anchors/annotation-anchor'
import type { TextInterval } from '../anchors/geometry-types'
import { readPageLayout } from './selection-page-layout'

/** UI04/RW2：用户选同一正文块的两端时，PDF 可能把对栏的文字写在它们之间；端点
 *  不贡献字符时（下行行首 0、前行行尾行长），最后相交项还会只是对栏文字或对栏
 *  行尾独立空格。判栏优先用与归一化偏移严格对应的非空白 Text 有效端点（同一
 *  节点且 span.start+局部偏移相等，含 0/行长；方向由调用方的文档序 Range 承担），
 *  未匹配的元素槽位或空白吸附逐端回退原相交两端判据，不按数字猜邻项。只有能
 *  证明同一水平带内存在对栏文字才拆出原始半开区间：滤空返回 []（复制空串、
 *  无灰块、无待保存锚、无提示），剩一段或多段都交调用方走可靠的项几何分段链；
 *  null 仍走原有连续选区（明确跨栏、跨段或回读旧标注）。range=本次有效边界
 *  Range，offsets=同一边界一次归一化的偏移——本函数不重复吸附，不重排文字层。 */
export function disjointSelection(layer: HTMLElement, range: Range, offsets: TextInterval): TextInterval[] | null {
  const page = readPageLayout(layer)
  if (!page?.layout.gutters.length) return null
  const { items, member, layout } = page
  const boxes = new Map(items.map(item => [item.text, item.box]))
  const { spans } = collectSpans(layer)
  const selected = spans.filter(s => s.start < offsets.end && s.end > offsets.start)
  const first = selected[0]
  const last = selected.at(-1)
  if (!first || !last) return null
  const blockOf = (node: Text) => {
    const box = boxes.get(node)
    const id = box && member.get(box)
    return id === undefined ? undefined : layout.blocks[id]
  }
  // 端点定块：边界与归一化偏移严格对应（同一 Text 节点、span.start+局部偏移相等）
  // 且非空白才有效；否则该端回退相交端。端点不贡献字符（0/行长）仍以所在块为准
  const endpointBlock = (boundary: Node, offset: number, position: number) => {
    if (boundary.nodeType !== Node.TEXT_NODE) return undefined
    const text = boundary as Text
    const span = spans.find(s => s.node === text)
    if (span === undefined || span.start + offset !== position || text.data.trim() === '') return undefined
    return blockOf(text)
  }
  const origin = endpointBlock(range.startContainer, range.startOffset, offsets.start) ?? blockOf(first.node)
  const terminal = endpointBlock(range.endContainer, range.endOffset, offsets.end) ?? blockOf(last.node)
  if (!origin?.column || terminal !== origin) return null
  const gutter = layout.gutters.find(g => origin.y0 < g.y1 && origin.y1 > g.y0)
  if (!gutter) return null

  const opposite = selected.map(({ node }) => {
    const block = blockOf(node)
    return block?.column !== undefined && block.column !== origin.column && block.y0 < gutter.y1 && block.y1 > gutter.y0
  })
  if (!opposite.some(Boolean)) return null

  // PDF.js 可在两栏之间单独插入一个空白项。它只分隔两栏，不是栏内词隙。
  // 不对正文做 trim、断词清洗或换行替换；区间始终指向原始 UTF-16 位置。
  const parts: TextInterval[] = []
  let start = offsets.start
  for (const [i, span] of selected.entries()) {
    const separator = (opposite[i - 1] || opposite[i + 1]) && !span.node.data.trim()
    if (!opposite[i] && !separator) continue
    if (span.start > start) parts.push({ start, end: span.start })
    start = span.end
  }
  if (start < offsets.end) parts.push({ start, end: offsets.end })
  return parts
}

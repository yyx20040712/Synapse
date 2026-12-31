/** P0 / V08i。沿用 pdf-evidence 的第二页和短行，另做错行、多段、独立图注页。 */
import { leftRows } from './pdf-evidence'
import { assemblePdf, PDF_KNOWN_TEXT } from './pdf-factory'

export type FlowOrder = 'columns' | 'interleaved'
export type FlowVariant = 'body' | 'single' | 'left' | 'left-alone' | 'right' | 'right-alone'
  | 'divider' | 'blank' | 'mixed' | 'fork' | 'revised'

/** S6 的独立四槽位小样，非 Helvetica PDF 文本。 */
export const boundaryText = ['左甲', '右甲', '左乙', '右乙'] as const

function line(text: string, x: number, y: number, size = 10) {
  const escaped = text.replaceAll('(', '\\(').replaceAll(')', '\\)')
  return { y, op: `BT /F1 ${size} Tf ${x} ${y} Td (${escaped}) Tj ET` }
}

// 只写 ASCII 操作数。字形有自己的基线，交错排流时公式仍是一行。
const formula = {
  y: 254,
  op: [line('Q = A', 46, 254), line('i', 72, 251, 7), line('v', 80, 254), line('2', 85, 258, 7), line('(5)', 107, 254)]
    .map((part) => part.op).join('\n')
}
const plot = 'q 1 w 168 242 m 194 256 l 225 246 l 265 259 l S Q'
const stream = (body: string) => `<< /Length ${body.length} >>\nstream\n${body}\nendstream`
const page = (id: number) =>
  `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 306 396] /Resources << /Font << /F1 7 0 R >> >> /Contents ${id} 0 R >>`

function edgeCaption(x: number, y: number) {
  return [line('Fig. 2 Side channel', x, y, 8), line('fed by runoff.', x, y - 12, 8)]
}

function leftRowsOf(variant: FlowVariant) {
  const replaceEnd = variant === 'left' || variant === 'left-alone'
  return [
    line('A Spring water enters.', 12, 330), line(leftRows[2], 12, 316),
    line('B Banks slope inward.', 12, 292), line('As Fig. 2 shows, flow rises.', 12, 278),
    variant === 'divider' ? line('Seasonal flow changes', 78, 254, 14) : formula,
    line('C1 Rain fills the basin.', 12, 230), line('Water passes the lock.', 12, 216),
    // S4 替换边界段，保留至少三条常规行，避免仅靠剩余正文行数不足拒绝换栏。
    ...(replaceEnd ? [line('Thin banks dry slowly.', 12, 202), ...edgeCaption(12, variant === 'left' ? 180 : 144)]
      : [line('C2 Crests move slowly.', 12, 192), line('Runoff reaches the bay.', 12, 178)])
  ]
}

function rightRowsOf(variant: FlowVariant) {
  const replaceHead = variant === 'right' || variant === 'right-alone'
  const secondLine = variant === 'revised' ? 'Winds raise the waves.' : 'Winds drive the waves.'
  const rows = [
    ...(replaceHead ? edgeCaption(162, variant === 'right' ? 324 : 363)
      : [line('D1 Drops feed the pool.', 162, 324), line(secondLine, 162, 310)]),
    line('D2 Water turns north.', 162, 286), line('Rain ends before dawn.', 162, 272)
  ]
  if (replaceHead) rows.push(line('Fields absorb the rain.', 162, 258))
  if (variant === 'divider') {
    rows.push(line('Local currents slow.', 162, 224), line('Mud settles in ponds.', 162, 210))
  } else if (variant === 'mixed') {
    rows.push(line('Fig. 2 Basin level', 162, 214), line('at the weir.', 162, 200))
  } else if (variant === 'body' || variant === 'revised' || variant === 'fork') {
    rows.push(line('Fig. 2 Basin level', 162, 224, 8), line('at the weir.', 162, 212, 8))
  }
  if (variant === 'fork') {
    rows.push(line('E East bank', 162, 186), line('F West bank', 232, 186),
      line('meets sand.', 162, 172), line('meets clay.', 232, 172))
  } else {
    rows.push(line('E Flood gates reopen.', 162, 186), line('Boats reach the coast.', 162, 172))
  }
  return rows
}

/** 第二页 306×396pt。按栏先左后右；交错只改绘制顺序，不动实字或坐标。 */
export function createFlowPdf(order: FlowOrder, variant: FlowVariant = 'body'): Uint8Array {
  const rows = leftRowsOf(variant)
  const body = [line('River flow study', 103, 380, 14).op]
  if (variant === 'single') {
    body.push('q 1 0 0 1 72 0 cm', ...rows.map((row) => row.op), 'Q')
  } else {
    rows.push(...rightRowsOf(variant))
    if (order === 'interleaved') rows.sort((a, b) => b.y - a.y)
    body.push(...rows.map((row) => row.op))
    if (variant === 'body' || variant === 'mixed' || variant === 'fork' || variant === 'revised') body.push(plot)
  }
  return assemblePdf([
    '<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    page(5), page(6), stream(line(PDF_KNOWN_TEXT, 12, 330).op), stream(body.join('\n')),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ])
}

import { assemblePdf, PDF_KNOWN_TEXT } from './pdf-factory'

// 相同的文字、位置和字形。只改变内容流顺序；第二页用于双页布局右侧的原生拖选。
export const leftRows = ['L1 flow upstream', 'L2 water depth', 'L3 end.', 'L4 open channel', 'L5 narrow inlet'] as const
export const rightRows = ['R1 outside area', 'R2 unselected', 'R3 right bank', 'R4 other paper', 'R5 left out'] as const

const line = (text: string, x: number, y: number, size = 10) =>
  `BT /F1 ${size} Tf ${x} ${y} Td (${text}) Tj ET`
const stream = (body: string) => `<< /Length ${body.length} >>\nstream\n${body}\nendstream`
const page = (content: number) =>
  `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 270 340] /Resources << /Font << /F1 7 0 R >> >> /Contents ${content} 0 R >>`

export function createEvidencePdf(order: 'columns' | 'interleaved'): Uint8Array {
  const left = leftRows.map((text, i) => line(text, 14, 284 - i * 13))
  const right = rightRows.map((text, i) => line(text, 143, 278 - i * 13))
  const rows = order === 'columns' ? [...left, ...right] : left.flatMap((text, i) => [text, right[i]!])
  // 混排窄字、上下标和一个分式。分数线没有文字，不能充当选字端点。
  const formula = [
    line('Q =', 14, 180), line('i', 40, 185, 7), line('A', 52, 180), line('n', 60, 176, 7),
    line('u', 88, 187, 8), line('v', 88, 173, 8), '0.5 w 84 184 m 98 184 l S',
    line('iiiiWWWW', 14, 135, 14)
  ]
  return assemblePdf([
    '<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    page(5), page(6), stream(line(PDF_KNOWN_TEXT, 14, 284)), stream([...rows, ...formula].join('\n')),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ])
}

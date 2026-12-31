import type { Page } from '@playwright/test'

interface Box { left: number; right: number; top: number; bottom: number }
interface Glyph { ch: string; x: number; y: number }
interface Frame {
  width: number
  height: number
  boxes: Box[]
}

/** P5④：参照来自同一笔已经逐字核实的松手灰块，不从标注记录推算正确位置。
 * 保留页内 CSS 像素和页尺寸，重开后按当前页尺寸换算，不把滚动距离算进来。 */
export async function readMarkFrame(win: Page, rows: readonly string[], annotationId?: string) {
  return win.locator('[data-page-root="2"]').evaluate((page, args) => {
    const origin = page.querySelector('.textLayer')!.getBoundingClientRect()
    const selector = args.id === null ? '[data-testid="selection-rect"]' : '[data-testid="annotation-rect"]'
    const elements = Array.from(page.querySelectorAll<HTMLElement>(selector))
    const boxes = elements.map(el => {
      const r = el.getBoundingClientRect()
      return { left: r.left - origin.left, right: r.right - origin.left, top: r.top - origin.top, bottom: r.bottom - origin.top }
    })
    const spans = Array.from(page.querySelectorAll('.textLayer span'))
    const range = document.createRange()
    const glyphs = args.rows.map(text => {
      const node = spans.find(s => s.textContent === text)?.firstChild
      if (!(node instanceof Text)) throw new Error(`样本行未呈现：${text}`)
      return [...text].flatMap((ch, i) => {
        if (!ch.trim()) return []
        range.setStart(node, i)
        range.setEnd(node, i + 1)
        const r = range.getBoundingClientRect()
        return [{ ch, x: (r.left + r.right) / 2 - origin.left, y: (r.top + r.bottom) / 2 - origin.top }]
      })
    })
    const correctSource = elements.every(el => (args.id === null || el.dataset.annotationId === args.id)
      && el.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
    return { width: origin.width, height: origin.height, boxes, glyphs, correctSource }
  }, { rows, id: annotationId ?? null })
}

/** 每条线与一个已核过的行带一一对应；禁止用另一行同样的字或一条跨栏长线顶替。
 * 左右边和行底最多相差半个 CSS 像素（布局取整）；线高不随 PDF 缩放。 */
export function underlineCoverage(release: Frame, current: Frame & { glyphs: Glyph[][]; correctSource: boolean }) {
  if (!current.correctSource || !release.boxes.length || current.boxes.length !== release.boxes.length) {
    return { error: '下划线来源、可见性或数量不符', count: current.boxes.length }
  }
  const sx = current.width / release.width, sy = current.height / release.height
  const lines: Box[] = []
  for (const [i, mark] of current.boxes.entries()) {
    const gray = release.boxes[i]!
    const expected = { left: gray.left * sx, right: gray.right * sx, top: gray.top * sy, bottom: gray.bottom * sy }
    if (Math.abs(mark.bottom - mark.top - 2) > 0.05 || Math.abs(mark.bottom - expected.bottom) > 0.5
      || Math.abs(mark.left - expected.left) > 0.5 || Math.abs(mark.right - expected.right) > 0.5) {
      return { error: '下划线行底、宽度或厚度不符', index: i, expected, mark }
    }
    lines.push({ ...mark, top: expected.top })
  }
  return current.glyphs.map(row => row.filter(({ x, y }) =>
    lines.some(r => r.left <= x && x <= r.right && r.top <= y && y <= r.bottom)
  ).map(glyph => glyph.ch).join(''))
}

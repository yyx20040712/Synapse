import type { Annotation, AnnotationInput } from '../../src/shared/models/annotation'
import type { SqliteDb } from '../../src/main/db/connection'

/** 文字层为「甲X乙Y丙」，X、Y 属于另一栏。 */
export function multiInput(): AnnotationInput {
  return {
    page: 0, kind: 'highlight', color: 'yellow', comment: '',
    quoteText: '甲乙丙', prefixText: '', suffixText: 'X乙Y丙', startOffset: 0, endOffset: 1,
    multiAnchor: {
      version: 1,
      parts: [
        { startOffset: 0, endOffset: 1, quoteText: '甲', prefixText: '', suffixText: 'X乙Y丙' },
        { startOffset: 2, endOffset: 3, quoteText: '乙', prefixText: '甲X', suffixText: 'Y丙' },
        { startOffset: 4, endOffset: 5, quoteText: '丙', prefixText: '甲X乙Y', suffixText: '' }
      ]
    },
    rects: [0.1, 0.2, 0.3].map(y => ({ page: 0, x: 0.1, y, w: 0.04, h: 0.02 }))
  }
}

/** 仅供模拟另一写端已经换锚的单段行，不通过正式批注更新入口制造冲突。 */
export function replaceStoredAnchor(db: SqliteDb, row: Annotation): void {
  const result = db.prepare(`
    UPDATE annotations SET page = ?, quote_text = ?, prefix_text = ?, suffix_text = ?,
      start_offset = ?, end_offset = ?, rects_json = ?, sort_key = ?, comment = ?, updated_at = ?
    WHERE id = ? AND paper_id = ?
  `).run(row.page, row.quoteText, row.prefixText, row.suffixText, row.startOffset, row.endOffset,
    JSON.stringify(row.rects), `${row.page}:${String(row.startOffset).padStart(8, '0')}`,
    row.comment, row.updatedAt, row.id, row.paperId)
  if (result.changes !== 1) throw new Error('未命中待换锚的标注')
}

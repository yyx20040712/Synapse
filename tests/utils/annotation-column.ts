/** 文字层「左甲右甲左乙右乙」。从左乙读到右甲，首段比末段靠后、靠下。 */
export function columnInput() {
  return {
    page: 0, kind: 'highlight' as const, color: 'yellow' as const, comment: '已提交的跨栏批注',
    startOffset: 4, endOffset: 6, prefixText: '左甲右甲', suffixText: '右乙', quoteText: '左乙右甲',
    multiAnchor: {
      version: 2 as const, columnBreak: 1,
      parts: [
        { startOffset: 4, endOffset: 6, quoteText: '左乙', prefixText: '左甲右甲', suffixText: '右乙' },
        { startOffset: 2, endOffset: 4, quoteText: '右甲', prefixText: '左甲', suffixText: '左乙右乙' }
      ]
    },
    rects: [
      { page: 0, x: 0.1, y: 0.8, w: 0.2, h: 0.02 },
      { page: 0, x: 0.6, y: 0.1, w: 0.2, h: 0.02 }
    ]
  }
}

/** 文字层「左甲左乙右甲右乙」。同栏相邻原段已经合并，跨栏相邻处仍断开。 */
export function adjacentColumnInput() {
  const input = columnInput()
  return {
    ...input, startOffset: 0, endOffset: 4, prefixText: '', suffixText: '右甲右乙', quoteText: '左甲左乙右甲',
    multiAnchor: {
      ...input.multiAnchor,
      parts: [
        { startOffset: 0, endOffset: 4, quoteText: '左甲左乙', prefixText: '', suffixText: '右甲右乙' },
        { startOffset: 4, endOffset: 6, quoteText: '右甲', prefixText: '左甲左乙', suffixText: '右乙' }
      ]
    }
  }
}

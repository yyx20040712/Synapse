import { expect, it } from 'vitest'
import { annotationSchema, annotationInputSchema } from '../../../src/shared/models/annotation'
import { readerAnnotationCreateDraftSchema } from '../../../src/shared/history/reader-topic-contract'
import { readerAnnotationExpectationSchema } from '../../../src/shared/ipc/reader-write-expectation.schemas'
import { multiInput } from '../../utils/annotation-parts'

it('新建、历史和条件行接受同一个分段锚，拒绝把各段之间的对栏并入引文或定位范围', () => {
  const input = multiInput()
  const row = { ...input, id: 'a', paperId: 'p', createdAt: 't', updatedAt: 't' }
  const draft = { kind: 'annotation-create', workspaceId: 'w', paperId: 'p', input }
  const expected = { workspaceId: 'w', annotationId: 'a', paperId: 'p', row }
  expect(annotationInputSchema.safeParse(input).success).toBe(true)
  expect(readerAnnotationCreateDraftSchema.parse(draft).input).toEqual(input)
  expect(readerAnnotationExpectationSchema.parse(expected).row).toEqual(row)
  for (const patch of [
    { endOffset: 5 }, { startOffset: 1 }, { prefixText: '异' }, { suffixText: '' },
    { quoteText: '甲X乙Y丙' }, { quoteText: '甲丙' }, { page: 1 }, { rects: [] },
    { multiAnchor: null }, { multiAnchor: { ...input.multiAnchor, version: 2 } }
  ]) {
    expect(annotationSchema.safeParse({ ...row, ...patch }).success).toBe(false)
    expect(annotationInputSchema.safeParse({ ...input, ...patch }).success).toBe(false)
  }
})

it('分段用原始 UTF-16 半开区间，不接收空段、重叠、倒序、相连或长度不符的段', () => {
  const input = multiInput()
  const [first, middle, last] = input.multiAnchor!.parts
  const accepts = (parts: unknown[], quoteText = '甲乙丙') =>
    annotationInputSchema.safeParse({ ...input, quoteText, multiAnchor: { version: 1, parts } }).success
  const astral = { ...last, quoteText: '𠮷', endOffset: 6 }
  expect(accepts([first, middle, astral], '甲乙𠮷')).toBe(true)
  expect(accepts([first], '甲')).toBe(false)
  expect(accepts([first, last, middle], '甲丙乙')).toBe(false)
  expect(accepts([first, first, last], '甲甲丙')).toBe(false)
  expect(accepts([first, { ...middle, startOffset: 1, endOffset: 2 }, last])).toBe(false)
  expect(accepts([first, { ...middle, quoteText: '', endOffset: 2 }, last], '甲丙')).toBe(false)
  expect(accepts([first, { ...middle, endOffset: 4 }, last])).toBe(false)
  expect(accepts([first, { ...middle, page: 1 }, last])).toBe(false)
})

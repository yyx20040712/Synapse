import { expect, it } from 'vitest'
import {
  annotationInputSchema, annotationSchema, multiAnchorSchema, sameAnnotationOrigin, sameMultiAnchor
} from '../../../src/shared/models/annotation'
import { readerAnnotationCreateDraftSchema } from '../../../src/shared/history/reader-topic-contract'
import { readerAnnotationExpectationSchema } from '../../../src/shared/ipc/reader-write-expectation.schemas'
import { multiInput } from '../../utils/annotation-parts'
import { columnInput } from '../../utils/annotation-column'

const rowOf = (input: object) => ({ ...input, id: 'a', paperId: 'p', createdAt: 't', updatedAt: 't' })

it('跨栏引文按阅读首段定位，创建、历史、条件行不重排原段或矩形', () => {
  const input = columnInput()
  const row = rowOf(input)
  const draft = { kind: 'annotation-create', workspaceId: 'w', paperId: 'p', input }
  const expected = { workspaceId: 'w', annotationId: 'a', paperId: 'p', row }
  expect(annotationInputSchema.safeParse(input).success).toBe(true)
  expect(annotationSchema.parse(row)).toEqual(row)
  expect(readerAnnotationCreateDraftSchema.parse(draft).input).toEqual(input)
  expect(readerAnnotationExpectationSchema.parse(expected).row).toEqual(row)
  expect(input.multiAnchor.parts.map(part => part.startOffset)).toEqual([4, 2])
  for (const patch of [
    { startOffset: 2 }, { endOffset: 4 }, { prefixText: '左甲' }, { suffixText: '左乙右乙' },
    { quoteText: '右甲左乙' }, { quoteText: '左乙' }, { rects: [] },
    { rects: [input.rects[0], { ...input.rects[1], page: 1 }] },
    { rects: [input.rects[0], { ...input.rects[1], w: 0 }] }
  ]) {
    expect(annotationInputSchema.safeParse({ ...input, ...patch }).success).toBe(false)
    expect(annotationSchema.safeParse({ ...row, ...patch }).success).toBe(false)
  }
})

it('两侧都须有字，换栏位置是原段下标，不允许省略、截断或附加字段', () => {
  const anchor = columnInput().multiAnchor
  expect(multiAnchorSchema.safeParse(anchor).success).toBe(true)
  for (const columnBreak of [undefined, null, '1', -1, 0, 1.5, 2, 3]) {
    expect(multiAnchorSchema.safeParse({ ...anchor, columnBreak }).success).toBe(false)
  }
  expect(multiAnchorSchema.safeParse({ version: 2, parts: anchor.parts }).success).toBe(false)
  expect(multiAnchorSchema.safeParse({ ...anchor, page: 0 }).success).toBe(false)
  expect(multiAnchorSchema.safeParse({ ...multiInput().multiAnchor, columnBreak: 1 }).success).toBe(false)
})

it('栏内有间隔且递增，栏间可相邻、可倒置，但不能与另组的非相邻段重叠', () => {
  const text = '甲乙丙丁戊己庚辛壬癸'
  const accepts = (ranges: [number, number][], columnBreak = 2) => multiAnchorSchema.safeParse({
    version: 2, columnBreak,
    parts: ranges.map(([start, end]) => ({
      startOffset: start, endOffset: end, quoteText: text.slice(start, end),
      prefixText: text.slice(0, start), suffixText: text.slice(end)
    }))
  }).success
  expect(accepts([[0, 4], [4, 6]], 1)).toBe(true)
  expect(accepts([[2, 4], [6, 8], [0, 2], [4, 6]])).toBe(true)
  expect(accepts([[2, 4], [6, 8], [0, 2], [3, 5]])).toBe(false)
  expect(accepts([[2, 4], [6, 8], [0, 2], [6, 8]])).toBe(false)
  expect(accepts([[0, 2], [2, 4], [6, 8]])).toBe(false)
  expect(accepts([[0, 2], [4, 6], [6, 8]], 1)).toBe(false)
  expect(accepts([[4, 6], [0, 2], [8, 10]])).toBe(false)
  expect(accepts([[0, 2], [8, 10], [4, 6]], 1)).toBe(false)
})

it('组界不改变原段的 UTF-16 计数，纯空白不作为一段', () => {
  const { parts } = columnInput().multiAnchor
  const accepts = (quoteText: string, endOffset = 4) => multiAnchorSchema.safeParse({
    version: 2, columnBreak: 1, parts: [parts[0], { ...parts[1], quoteText, endOffset }]
  }).success
  expect(accepts('𠮷')).toBe(true)
  expect(accepts(' 甲')).toBe(true)
  expect(accepts('𠮷', 3)).toBe(false)
  expect(accepts(' ', 3)).toBe(false)
  expect(accepts('', 2)).toBe(false)
})

it('同一组三段有两种合法换栏位置，只换组界也不是同一原锚', () => {
  const input = multiInput()
  const make = (columnBreak: number) => annotationSchema.safeParse(rowOf({
    ...input, multiAnchor: { ...input.multiAnchor, version: 2, columnBreak }
  }))
  const one = make(1)
  const two = make(2)
  expect([one.success, two.success]).toEqual([true, true])
  if (!one.success || !two.success) return
  const copy = structuredClone(one.data)
  expect(sameMultiAnchor(one.data.multiAnchor, copy.multiAnchor)).toBe(true)
  expect(sameAnnotationOrigin(one.data, copy)).toBe(true)
  expect(sameMultiAnchor(one.data.multiAnchor, two.data.multiAnchor)).toBe(false)
  expect(sameAnnotationOrigin(one.data, two.data)).toBe(false)
  expect(sameMultiAnchor(one.data.multiAnchor, input.multiAnchor)).toBe(false)
})

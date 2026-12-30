// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { multiInput } from '../../utils/annotation-parts'
import { subscribePaperFragmentInvalidation } from '../../../src/renderer/shared/paper-fragment-invalidation'
import { installReaderFragmentProjection } from '../../../src/renderer/features/reader/state/reader-fragment-projection'
import { toOperationInput } from '../../../src/renderer/features/reader/state/annotation-undo'

const row = { ...multiInput(), id: 'a', paperId: 'p', createdAt: 't', updatedAt: 't' }

it('操作层重建载荷包含各段原始上下文，不带旧身份且不共用可变子段', () => {
  const input = toOperationInput(row)
  expect(input).toEqual(multiInput())
  expect(input.multiAnchor!.parts[1] === row.multiAnchor!.parts[1]).toBe(false)
})

it('仅中段上下文改变也使图侧片段重新取数，等值重读不发布', () => {
  const replacement = structuredClone(row)
  replacement.multiAnchor!.parts[1]!.prefixText = '另一个位置'
  let changes = 0
  const remove = subscribePaperFragmentInvalidation('p', () => { changes++ })
  const slice = (a: typeof row) => ({ tabs: { p: { annotations: [a] } } })
  try {
    installReaderFragmentProjection(listener => {
      listener(slice(structuredClone(row)), slice(row))
      expect(changes).toBe(0)
      listener(slice(replacement), slice(row))
    })
    expect(changes).toBe(1)
  } finally {
    remove()
  }
})

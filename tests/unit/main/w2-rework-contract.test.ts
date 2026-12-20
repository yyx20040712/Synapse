import { expect, it } from 'vitest'
import { topicHistoryRequestSchema } from '../../../src/shared/history/topic-isolation-surface'
import { fixtureSource } from '../../utils/history-folder-fixture'

const request = { requestId: 1, originInstance: 'tab-w2', source: fixtureSource('default', 'w2:1', '__main__'), unit: { unitId: 'u', domain: 'reader', command: 'annotation-create', scopeId: ['p'], forward: { kind: 'annotation-create', workspaceId: 'default', paperId: 'p', input: { page: 0, kind: 'highlight', color: 'yellow', quoteText: '', prefixText: '', suffixText: '', startOffset: 0, endOffset: 1, rects: [], comment: '' } }, inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } } } }
it('W2 正向白名单拒绝其他域、命令、scope、载荷和额外字段', () => {
  expect(topicHistoryRequestSchema.safeParse(request).success).toBe(true)
  for (const unit of [ { ...request.unit, domain: 'lineage' }, { ...request.unit, command: 'other' }, { ...request.unit, scopeId: ['p', 'q'] }, { ...request.unit, forward: {} }, { ...request.unit, inverse: { undo: { kind: 'pending', extra: true }, redo: { kind: 'pending' } } } ]) {
    expect(topicHistoryRequestSchema.safeParse({ ...request, unit }).success).toBe(false)
  }
})

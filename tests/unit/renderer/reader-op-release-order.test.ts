// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'

const mocks = vi.hoisted(() => ({ updateAnnotation: vi.fn() }))
makeApiStub({ reader: { updateAnnotation: mocks.updateAnnotation } })

import {
  configureReaderHistoryBackend,
  resetReaderHistoryBackendForTests,
  setReaderHistoryWorkspaceId
} from '../../../src/renderer/shared/history/reader-history-backend'
import { clearReaderOpHistory, openReaderOpHistory, pushUndo } from '../../../src/renderer/features/reader/state/annotation-undo'
import { undoTabOperations } from '../../../src/renderer/features/reader/state/reader-history-commands'
import { registerDraftFlush, unregisterDraftFlush } from '../../../src/renderer/features/reader/interact/annotation-draft-registry'
import { clearAllTextHistory, subscribeTextTarget, textGeneration } from '../../../src/renderer/features/reader/state/reader-text-history'
import { makeAnnotation } from '../../utils/factories'
import type { Annotation } from '../../../src/shared/models/annotation'

const P = 'p-release-order'
const A: Annotation = { ...makeAnnotation('a'), id: 'a-release', paperId: P }

beforeEach(() => {
  vi.clearAllMocks()
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('ws-release-order')
  openReaderOpHistory(P)
  pushUndo(P, { kind: 'comment-edit', before: { ...A, comment: 'old' }, after: { ...A, comment: 'new' } })
  mocks.updateAnnotation.mockResolvedValue({ ok: true, data: { ...A, comment: 'old', updatedAt: 'server-time' } })
})

afterEach(() => {
  unregisterDraftFlush(A.id)
  clearReaderOpHistory(P)
  clearAllTextHistory()
  resetReaderHistoryBackendForTests()
})

describe('操作层释放与文本代际', () => {
  it('文本代际通知完成于预写句柄释放前', async () => {
    const target = { paperId: P, kind: 'annotation-comment', annotationId: A.id } as const
    const unsubscribe = subscribeTextTarget(target, () => undefined)
    let generationAtRelease = -1
    registerDraftFlush(A.id, () => Promise.resolve('clean'), {
      paperId: P,
      prepare: () => ({
        run: async () => true,
        release: () => { generationAtRelease = textGeneration(target) }
      })
    })
    await expect(undoTabOperations(P)).resolves.toMatchObject({ done: true })
    expect(textGeneration(target)).toBe(1)
    expect(generationAtRelease).toBe(1)
    unsubscribe()
  })

  it('预写失败返回 write-failed 且零反向写', async () => {
    registerDraftFlush(A.id, () => Promise.resolve('clean'), {
      paperId: P,
      prepare: () => ({ run: async () => false, release: () => undefined })
    })
    await expect(undoTabOperations(P)).resolves.toEqual({ done: false, reason: 'write-failed' })
    expect(mocks.updateAnnotation).not.toHaveBeenCalled()
  })
})

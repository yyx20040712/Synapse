// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  save: vi.fn()
}))
makeApiStub({ notes: { get: mocks.get, save: mocks.save } })

import {
  configureReaderHistoryBackend,
  resetReaderHistoryBackendForTests,
  setReaderHistoryWorkspaceId
} from '../../../src/renderer/shared/history/reader-history-backend'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import type { Note } from '../../../src/shared/models/note'

const NOTE: Note = {
  id: 'n-authority',
  paperId: 'p-note',
  contentMd: '导入值',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z'
}

beforeEach(() => {
  vi.useFakeTimers()
  mocks.get.mockReset()
  mocks.save.mockReset()
  useNotesStore.setState({ noteByPaper: {} })
  useNotesStore.getState().resetEditStateForTests()
})

afterEach(() => {
  resetReaderHistoryBackendForTests()
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe('notes reader 条件写', () => {
  it('普通自动保存和反向写都携带权威 expected；off 不携带', async () => {
    configureReaderHistoryBackend('reader')
    setReaderHistoryWorkspaceId('ws-notes')
    mocks.get.mockResolvedValue({ ok: true, data: NOTE })
    mocks.save.mockImplementation(async (req) => ({
      ok: true,
      data: { ...NOTE, contentMd: req.contentMd, updatedAt: `${req.contentMd}-time` }
    }))
    await useNotesStore.getState().load(NOTE.paperId)
    useNotesStore.getState().edit(NOTE.paperId, { contentMd: '本地新值' })
    await useNotesStore.getState().persistNow(NOTE.paperId)
    expect(mocks.save).toHaveBeenCalledWith({
      paperId: NOTE.paperId,
      contentMd: '本地新值',
      expected: { workspaceId: 'ws-notes', paperId: NOTE.paperId, row: NOTE }
    })

    configureReaderHistoryBackend('off')
    mocks.save.mockClear()
    await useNotesStore.getState().historyWriteNow(NOTE.paperId, 'off-value')
    expect(mocks.save).toHaveBeenCalledWith({ paperId: NOTE.paperId, contentMd: 'off-value' })
  })
})

// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'

const mocks = vi.hoisted(() => ({ save: vi.fn(), get: vi.fn() }))
makeApiStub({ notes: { save: mocks.save, get: mocks.get } })

import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import {
  configureReaderHistoryBackend,
  resetReaderHistoryBackendForTests,
  setReaderHistoryWorkspaceId
} from '../../../src/renderer/shared/history/reader-history-backend'

const P = 'p-flush-recheck'

beforeEach(() => {
  vi.clearAllMocks()
  resetTabLanes()
  resetReaderHistoryBackendForTests()
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('ws-flush-recheck')
  useNotesStore.setState({ noteByPaper: {} })
  useNotesStore.getState().resetEditStateForTests()
  useNotesStore.getState().markAuthoritativeLoaded(P)
  useNotesStore.getState().edit(P, { contentMd: 'queued draft' })
})

afterEach(() => {
  resetReaderHistoryBackendForTests()
  resetTabLanes()
})

describe('总评收口等待后复查', () => {
  it('等待在途期间进入结构冲突时零重试并保留失败态', async () => {
    mocks.save.mockRejectedValueOnce(new Error('first failure'))
    await useNotesStore.getState().flushNow(P, { bypassStructureConflict: true })
    expect(useNotesStore.getState().noteByPaper[P]).toMatchObject({ pending: true, saveFailed: true })

    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    let conflictAtSave = false
    mocks.save.mockImplementationOnce(async () => {
      const state = useNotesStore.getState()
      useNotesStore.setState({
        noteByPaper: {
          ...state.noteByPaper,
          [P]: { ...state.noteByPaper[P]!, structureConflict: true }
        }
      })
      conflictAtSave = true
      await gate
      throw new Error('conflict')
    })
    const flight = useNotesStore.getState().flush(P)
    await vi.waitFor(() => expect(conflictAtSave).toBe(true))
    release()
    await flight
    expect(mocks.save).toHaveBeenCalledTimes(2)
    expect(useNotesStore.getState().noteByPaper[P]).toMatchObject({
      contentMd: 'queued draft',
      pending: true,
      saveFailed: true,
      structureConflict: true
    })
  })
})

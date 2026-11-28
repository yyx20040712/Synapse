// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'

const mocks = vi.hoisted(() => ({ save: vi.fn() }))
const mocksGet = vi.hoisted(() => ({ get: vi.fn() }))
makeApiStub({ notes: { save: mocks.save, get: mocksGet.get } })

import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import {
  configureReaderHistoryBackend,
  currentReaderAuthorityEpoch,
  resetReaderHistoryBackendForTests,
  setReaderHistoryWorkspaceId
} from '../../../src/renderer/shared/history/reader-history-backend'
import {
  beginNotesAuthorityRead,
  finishNoteAuthorityRead
} from '../../../src/renderer/features/notes/notes-authoritative-load'
import { noteAuthorityReading } from '../../../src/renderer/features/notes/notes-authority'
import type { Note } from '../../../src/shared/models/note'

const P = 'p-note-conflict'
const note = (contentMd: string): Note => ({
  id: 'n-base',
  paperId: P,
  contentMd,
  createdAt: 'created',
  updatedAt: `${contentMd}-time`
})

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  mocks.save.mockReset()
  resetTabLanes()
  useNotesStore.setState({ noteByPaper: {} })
  useNotesStore.getState().resetEditStateForTests()
})

afterEach(() => {
  resetReaderHistoryBackendForTests()
  vi.clearAllTimers()
  vi.useRealTimers()
  resetTabLanes()
})

describe('结构冲突后的总评收口', () => {
  it('自动卸载/关闭收口不再重试，显式保存可用最新权威重试', async () => {
    mocks.save.mockRejectedValueOnce(new Error('conflict'))
    configureReaderHistoryBackend('reader')
    setReaderHistoryWorkspaceId('ws-conflict')
    useNotesStore.getState().edit(P, { contentMd: '本地草稿' })
    mocksGet.get.mockResolvedValue({ ok: true, data: note('imported note') })
    await useNotesStore.getState().load(P)
    expect(useNotesStore.getState().noteByPaper[P]).toMatchObject({ pending: true })
    expect(useNotesStore.getState().noteByPaper[P]).toMatchObject({
      saveFailed: true,
      structureConflict: true
    })
    expect(useNotesStore.getState().noteByPaper[P]).toMatchObject({
      contentMd: '本地草稿',
      pending: true,
      saveFailed: true,
      structureConflict: true
    })

    await useNotesStore.getState().flush(P)
    expect(mocks.save).toHaveBeenCalledTimes(0)
    await useNotesStore.getState().flushNow(P)
    expect(mocks.save).toHaveBeenCalledTimes(0)
    await useNotesStore.getState().flushAllNow()
    expect(mocks.save).toHaveBeenCalledTimes(0)
    expect(useNotesStore.getState().noteByPaper[P]).toMatchObject({
      contentMd: '本地草稿',
      pending: true,
      saveFailed: true,
      structureConflict: true
    })

    mocks.save.mockReset()
    mocks.save.mockResolvedValue({ ok: true, data: note('本地草稿') })
    await useNotesStore.getState().saveNow(P)
    expect(mocks.save).toHaveBeenCalledTimes(1)
    expect(useNotesStore.getState().noteByPaper[P]).toMatchObject({
      contentMd: '本地草稿',
      pending: false,
      saveFailed: false,
      structureConflict: false
    })
  })

  it('权威读取冻结取消既有 timer，自动收口与显式保存都零派发', async () => {
    configureReaderHistoryBackend('reader')
    setReaderHistoryWorkspaceId('ws-reading-freeze')
    mocksGet.get.mockResolvedValue({ ok: true, data: note('original') })
    await useNotesStore.getState().load(P)
    useNotesStore.getState().edit(P, { contentMd: 'reading draft' })
    useNotesStore.getState().saveSoon(P)
    const epoch = currentReaderAuthorityEpoch()
    beginNotesAuthorityRead([P], epoch)
    expect(noteAuthorityReading(P)).toBe(true)

    await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS + 100)
    expect(mocks.save).not.toHaveBeenCalled()
    await useNotesStore.getState().flush(P)
    await useNotesStore.getState().flushNow(P)
    await useNotesStore.getState().flushAllNow()
    await useNotesStore.getState().saveNow(P)
    expect(mocks.save).not.toHaveBeenCalled()
    expect(useNotesStore.getState().noteByPaper[P]).toMatchObject({
      pending: true,
      contentMd: 'reading draft'
    })

    finishNoteAuthorityRead(P, epoch)
    mocks.save.mockResolvedValue({ ok: true, data: note('reading draft') })
    await useNotesStore.getState().saveNow(P)
    expect(mocks.save).toHaveBeenCalledTimes(1)
    expect(mocks.save).toHaveBeenCalledWith({
      paperId: P,
      contentMd: 'reading draft',
      expected: { workspaceId: 'ws-reading-freeze', paperId: P, row: note('original') }
    })
  })
})

// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'

const mocks = vi.hoisted(() => ({ save: vi.fn() }))
const mocksGet = vi.hoisted(() => ({ get: vi.fn() }))
makeApiStub({ notes: { save: mocks.save, get: mocksGet.get } })

import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import {
  configureReaderHistoryBackend,
  currentReaderAuthorityEpoch,
  resetReaderHistoryBackendForTests
} from '../../../src/renderer/shared/history/reader-history-backend'
import {
  beginNotesAuthorityRead,
  finishNoteAuthorityRead
} from '../../../src/renderer/features/notes/notes-authoritative-load'
import { noteAuthorityReading, resetNoteAuthorityForTests } from '../../../src/renderer/features/notes/notes-authority'
import { resetNoteTopicWriteForTests } from '../../../src/renderer/features/notes/notes-topic-write'
import { resetNoteAssociationsForTests } from '../../../src/renderer/features/notes/notes-topic-reconcile'
import {
  setupW4IsolationFixture,
  teardownW4IsolationFixture,
  db,
  repos
} from '../../utils/w4-isolation-fixture'
import { seedPaper } from '../../utils/lineage-history-db'
import { makeTab } from '../../utils/factories'
import type { Note } from '../../../src/shared/models/note'

// [W12-E2 02b] 每用例互异篇 id（notes 族静态世界——loadedOnce/loadSeq 按篇分键）
const P1 = 'p-note-conflict-a'
const P2 = 'p-note-conflict-b'

/** 权威行=真实库行（expectedRow 核账对真实库——id/updatedAt 必须一致）；
 *  api.notes.get 返回同一真实行驱动权威基线。 */
function seedAuthorityRow(paperId: string, contentMd: string): Note {
  const row = repos.notes.upsert({ paperId, contentMd })
  if (row === null) throw new Error('权威行预置失败')
  mocksGet.get.mockImplementation(async (req: { paperId: string }) => (
    req.paperId === paperId ? { ok: true as const, data: row } : { ok: true as const, data: null }
  ))
  return row
}

/** 真桥世界＋tab 实例（writeNoteViaTopic fail-closed 需 instanceId） */
function seedTab(paperId: string): void {
  useReaderStore.setState({
    tabs: { [paperId]: makeTab(paperId, { instanceId: `tab-${paperId}` }) },
    order: [paperId],
    activeId: paperId
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  mocks.save.mockReset()
  resetTabLanes()
  resetReaderHistoryBackendForTests()
  configureReaderHistoryBackend('reader')
  resetNoteAuthorityForTests()
  resetNoteTopicWriteForTests()
  resetNoteAssociationsForTests()
  setupW4IsolationFixture({
    workspaceRef: { current: 'default' },
    submitCalls: () => [],
    submitCommands: () => [],
    submitGate: () => null,
    failRequestIds: () => new Set<number>()
  })
  seedPaper(db, P1)
  seedPaper(db, P2)
  useNotesStore.setState({ noteByPaper: {} })
  useNotesStore.getState().resetEditStateForTests()
})

afterEach(() => {
  resetReaderHistoryBackendForTests()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  vi.clearAllTimers()
  vi.useRealTimers()
  resetTabLanes()
  teardownW4IsolationFixture()
})

describe('结构冲突后的总评收口', () => {
  it('自动卸载/关闭收口不再重试，显式保存可用最新权威重试', async () => {
    const P = P1
    seedTab(P)
    seedAuthorityRow(P, 'imported note')
    useNotesStore.getState().edit(P, { contentMd: '本地草稿' })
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
    await useNotesStore.getState().flushNow(P)
    await useNotesStore.getState().flushAllNow()
    expect(mocks.save).toHaveBeenCalledTimes(0)
    expect(useNotesStore.getState().noteByPaper[P]).toMatchObject({
      contentMd: '本地草稿',
      pending: true,
      saveFailed: true,
      structureConflict: true
    })

    // [W12-E2 02b] 显式保存唯一路由=topic 正向：提交恰一 paper-note-save、
    // 真实库行落为草稿值；api.notes.save 作旧普通写零调用哨兵
    await useNotesStore.getState().saveNow(P)
    expect(mocks.save).not.toHaveBeenCalled()
    expect(repos.notes.findByPaper(P)?.contentMd).toBe('本地草稿')
    expect(useNotesStore.getState().noteByPaper[P]).toMatchObject({
      contentMd: '本地草稿',
      pending: false,
      saveFailed: false,
      structureConflict: false
    })
  })

  it('权威读取冻结取消既有 timer，自动收口与显式保存都零派发', async () => {
    const P = P2
    seedTab(P)
    const authorityRow = seedAuthorityRow(P, 'original')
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
    // [W12-E2 02b] 解冻后显式保存恰一 topic 提交：expectedRow=最新权威行（真实库行）
    await useNotesStore.getState().saveNow(P)
    expect(mocks.save).not.toHaveBeenCalled()
    expect(repos.notes.findByPaper(P)?.contentMd).toBe('reading draft')
    expect(repos.notes.findByPaper(P)?.id).toBe(authorityRow.id)
    expect(useNotesStore.getState().noteByPaper[P]).toMatchObject({
      contentMd: 'reading draft',
      pending: false,
      saveFailed: false,
      structureConflict: false
    })
  })
})

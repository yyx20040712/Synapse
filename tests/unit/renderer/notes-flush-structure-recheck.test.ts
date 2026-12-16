// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'

const mocks = vi.hoisted(() => ({ save: vi.fn(), get: vi.fn() }))
makeApiStub({ notes: { save: mocks.save, get: mocks.get } })

import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import {
  configureReaderHistoryBackend,
  resetReaderHistoryBackendForTests
} from '../../../src/renderer/shared/history/reader-history-backend'
import { recordNoteAuthorityEcho, resetNoteAuthorityForTests } from '../../../src/renderer/features/notes/notes-authority'
import { resetNoteTopicWriteForTests } from '../../../src/renderer/features/notes/notes-topic-write'
import { resetNoteAssociationsForTests } from '../../../src/renderer/features/notes/notes-topic-reconcile'
import {
  setupW4IsolationFixture,
  teardownW4IsolationFixture,
  db,
  repos,
  type W4SubmitGate
} from '../../utils/w4-isolation-fixture'
import { seedPaper } from '../../utils/lineage-history-db'
import { makeTab } from '../../utils/factories'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'

const P = 'p-flush-recheck'

// [W12-E2 02b] 真桥世界自持旋钮：提交到达 id 表＋门扣（到达≠结算两等待）
let submitIds: number[] = []
let holdGate: W4SubmitGate | null = null
let gateArmed = false
const armGate = (): void => { gateArmed = true }
const releaseGate = (): void => { holdGate?.release(); holdGate = null; gateArmed = false }
const waitForSubmits = async (n: number): Promise<void> => {
  for (let i = 0; i < 5000 && submitIds.length < n; i++) await Promise.resolve()
  for (let i = 0; i < 40; i++) await Promise.resolve()
}

beforeEach(() => {
  vi.clearAllMocks()
  resetReaderHistoryBackendForTests()
  configureReaderHistoryBackend('reader')
  submitIds = []; holdGate = null; gateArmed = false
  resetTabLanes()
  resetNoteAuthorityForTests()
  resetNoteTopicWriteForTests()
  resetNoteAssociationsForTests()
  setupW4IsolationFixture({
    workspaceRef: { current: 'default' },
    submitCalls: () => submitIds,
    submitCommands: () => [],
    submitGate: () => {
      if (holdGate !== null) return holdGate
      if (gateArmed && submitIds.length > 0) {
        holdGate = { requestId: submitIds[submitIds.length - 1] ?? 0, release: () => undefined, armed: false }
      }
      return holdGate
    },
    failRequestIds: () => new Set<number>()
  })
  seedPaper(db, P)
  // writeNoteViaTopic fail-closed 需 tab 实例身份（bridge.tabInstanceIdOf 读 reader store）
  useReaderStore.setState({ tabs: { [P]: makeTab(P, { instanceId: 'tab-flush-recheck' }) }, order: [P], activeId: P })
  useNotesStore.setState({ noteByPaper: {} })
  useNotesStore.getState().resetEditStateForTests()
  useNotesStore.getState().markAuthoritativeLoaded(P)
  useNotesStore.getState().edit(P, { contentMd: 'queued draft' })
})

afterEach(() => {
  resetReaderHistoryBackendForTests()
  resetTabLanes()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  teardownW4IsolationFixture()
})

describe('总评收口等待后复查', () => {
  it('等待在途期间进入结构冲突时零重试并保留失败态', async () => {
    // [W12-E2 02b] 普通写唯一路由=topic 正向（writeNoteViaTopic）：两笔均真失败——
    // 第一笔=真实端态漂移（严格条件写指纹核 contentMd，回显行≠库行→核指纹冲突）；
    // 第二笔=门扣在途注入结构冲突，释放后同一漂移仍拒。失败态与草稿保留、恰两笔
    // 提交；api.notes.save 作旧普通写零调用哨兵。
    const seeded = repos.notes.upsert({ paperId: P, contentMd: '权威行' })
    recordNoteAuthorityEcho(seeded)
    repos.notes.upsert({ paperId: P, contentMd: '漂移' })
    await useNotesStore.getState().flushNow(P, { bypassStructureConflict: true })
    expect(useNotesStore.getState().noteByPaper[P]).toMatchObject({ pending: true, saveFailed: true })

    armGate()
    const flight = useNotesStore.getState().flush(P)
    await waitForSubmits(2)
    const state = useNotesStore.getState()
    useNotesStore.setState({
      noteByPaper: {
        ...state.noteByPaper,
        [P]: { ...state.noteByPaper[P]!, structureConflict: true }
      }
    })
    releaseGate()
    await flight
    expect(submitIds).toHaveLength(2)
    expect(mocks.save).not.toHaveBeenCalled()
    expect(useNotesStore.getState().noteByPaper[P]).toMatchObject({
      contentMd: 'queued draft',
      pending: true,
      saveFailed: true,
      structureConflict: true
    })
  })
})

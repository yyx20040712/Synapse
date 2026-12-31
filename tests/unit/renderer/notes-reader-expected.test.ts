// @vitest-environment jsdom
// [W12-E2 02b] 02b 唯一路由后的条件写锁：
// - 普通自动保存（persistNow）恒走 W1 paper-note-save topic 提交——观察点=submitCallsArr/
//   submitCommandsArr＋真实 DB 行；api.notes.save 作旧正向零调用哨兵。
// - 局部逆写（historyWriteNow）仍走 strict notes.save 且必带完整 expected
//   （workspace+paper+row——02b 去 off 分支后无「不携带」形态）。
import { setupTopicWorld, teardownW4IsolationFixture, repos, db } from '../../utils/w4-isolation-fixture'
import { seedPaper } from '../../utils/lineage-history-db'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  save: vi.fn()
}))
makeApiStub({ notes: { get: mocks.get, save: mocks.save } })

import { resetReaderHistoryBackendForTests } from '../../../src/renderer/shared/history/reader-history-backend'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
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
  setupTopicWorld()
  // writeNoteViaTopic 需要 tab 实例身份（fail-closed）——本篇 seed 实例
  useReaderStore.setState({
    tabs: { [NOTE.paperId]: makeTab(NOTE.paperId, { instanceId: 'tab-notes-expected' }) },
    order: [NOTE.paperId],
    activeId: NOTE.paperId
  })
  useNotesStore.setState({ noteByPaper: {} })
  useNotesStore.getState().resetEditStateForTests()
})

afterEach(() => {
  teardownW4IsolationFixture()
  resetReaderHistoryBackendForTests()
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe('notes reader 条件写', () => {
  it('普通自动保存恰一 paper-note-save topic 提交并落库；反向写必带完整 expected（strict notes.save）', async () => {
    const knobs = setupTopicWorld()
    knobs.submitCallsArr.length = 0
    knobs.submitCommandsArr.length = 0
    // 真实 DB 预置权威行（topic 写的 expectedRow 核账对真实库——api get 与 DB
    // 必须同值同 id；外键前提：先 seed 篇行）
    seedPaper(db, NOTE.paperId)
    const seeded = repos.notes.upsert({ paperId: NOTE.paperId, contentMd: NOTE.contentMd })
    mocks.get.mockResolvedValue({ ok: true, data: seeded })
    await useNotesStore.getState().load(NOTE.paperId)
    useNotesStore.getState().edit(NOTE.paperId, { contentMd: '本地新值' })
    await useNotesStore.getState().persistNow(NOTE.paperId)
    // 普通写=topic 恰一提交（真实 coordinator 回执），旧 notes.save 零调用
    expect(knobs.submitCallsArr).toHaveLength(1)
    expect(knobs.submitCommandsArr).toContain('paper-note-save')
    expect(mocks.save).not.toHaveBeenCalled()
    // 真实 DB 行已落新值
    expect(repos.notes.findByPaper(NOTE.paperId)?.contentMd).toBe('本地新值')

    // 局部逆写：strict notes.save 恰一，必带完整 expected（02b 无「不携带」形态；
    // workspace=会话课题 default，row=普通写回显登记后的最新权威行）
    const echoedRow = repos.notes.findByPaper(NOTE.paperId)
    expect(echoedRow).not.toBeNull()
    knobs.submitCallsArr.length = 0
    await useNotesStore.getState().historyWriteNow(NOTE.paperId, 'off-value')
    expect(knobs.submitCallsArr).toHaveLength(0) // 逆写不走 topic 正向
    expect(mocks.save).toHaveBeenCalledTimes(1)
    expect(mocks.save).toHaveBeenCalledWith({
      paperId: NOTE.paperId,
      contentMd: 'off-value',
      expected: { workspaceId: 'default', paperId: NOTE.paperId, row: echoedRow }
    })
  })
})

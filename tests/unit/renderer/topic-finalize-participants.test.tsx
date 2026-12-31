// @vitest-environment jsdom
/**
 * W5a-2 领域收口端口：reader flush-only 段零清账（对照完整 finalizeTab 清账）、
 * lineage lane 只收口不清账（drain 成功/预 flush 失败/busy 拒绝）、registry 级
 * 挂起图 B 的真实结果不被活动图 A 的 clean 遮住（逐 entry 独立判定）、stale 复
 * 核与悬浮笔记零草稿放行。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'

const patchNode = vi.fn(() => Promise.resolve({ ok: true as const, data: { id: 'n', paperId: 'p', title: '原图卡', year: 2026, month: 1, slot: 0, folderId: 'graph-a', x: 8, y: 9, createdAt: '', updatedAt: '' } }))
makeApiStub({
  lineage: { patchNode }
})

import {
  clearAllTextHistory,
  canRedoText,
  canUndoText,
  pushTextCommit
} from '../../../src/renderer/features/reader/state/reader-text-history'
import { flushTabForFinalize } from '../../../src/renderer/features/reader/state/reader-finalize-port'
import { finalizeTab } from '../../../src/renderer/features/reader/state/reader-save-coordinator'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import { createSessionLane } from '../../../src/renderer/features/lineage/lineage-session-lane'
import { freshSession } from '../../../src/renderer/features/lineage/lineage-session-fresh'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
import { settleFloatingNoteDraft } from '../../../src/renderer/features/lineage/lineage-closeout-port'
import type { SessionLane } from '../../../src/renderer/features/lineage/lineage-session-lane'
import type { SessionEntry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { setReaderHistoryWorkspaceId, configureReaderHistoryBackend } from '../../../src/renderer/shared/history/reader-history-backend'
configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('ws-02b-unpin') // [W12-E1②] 过渡期缺省已改 lineage；本件锁旧档(off)语义——显式钉住维持原合约


beforeEach(() => {
  vi.clearAllMocks()
  resetTabLanes()
  clearAllTextHistory()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  resetLineageSessionsForTests()
})

afterEach(() => {
  resetLineageSessionsForTests()
})

describe('W5a-2 reader flush-only 段（reader-finalize-port）', () => {
  it('成功后零清账：unfinalized 保持、文本 redo 不清；对照完整 finalizeTab 清账', async () => {
    const tab = makeTab('p-1', { unfinalized: true })
    useReaderStore.setState({ tabs: { 'p-1': tab }, order: ['p-1'], activeId: 'p-1' })
    const textKey = { paperId: 'p-1', kind: 'paper-note' } as const
    // 推进文本 undo 后 settle 生成 redo 项（clearTabTextRedo 的清账对象=redo；
    // undo 保留——§3 显式保存行既有语义）
    pushTextCommit(textKey, 'v0', 'v1')
    const outcome = await flushTabForFinalize('p-1', 0)
    expect(outcome.ok).toBe(true)
    expect(useReaderStore.getState().tabs['p-1']?.unfinalized).toBe(true)
    expect(canUndoText(textKey)).toBe(true)
    // 对照：完整 finalizeTab 在同一初始态下清账（既有语义复核——W5a-2 提取零行为变）
    const finalizeOk = await finalizeTab('p-1')
    expect(finalizeOk).toBe(true)
    expect(useReaderStore.getState().tabs['p-1']?.unfinalized).toBe(false)
    expect(canRedoText(textKey)).toBe(false)
  })

  it('标注写失败残留（dirty）时 flush-only 失败且零清账', async () => {
    const tab = makeTab('p-1', { unfinalized: true, dirty: true })
    useReaderStore.setState({ tabs: { 'p-1': tab }, order: ['p-1'], activeId: 'p-1' })
    const outcome = await flushTabForFinalize('p-1', 0)
    expect(outcome.ok).toBe(false)
    expect(outcome.failureReason).toBe('标注写失败')
    expect(useReaderStore.getState().tabs['p-1']?.unfinalized).toBe(true)
  })
})

/** 直接构造 lane（w3-node-reverse-guard 先例——deps 注入，不经 registry 单例）。 */
function makeLane(folderId: string): { entry: SessionEntry; lane: SessionLane } {
  const data = freshSession('default', folderId, 1)
  data.status = 'ready'
  data.unfinalized = true
  data.nodes = [{
    id: 'n', paperId: 'p', title: '原图卡', year: 2026, month: 1, slot: 0,
    folderId, x: 1, y: 2, createdAt: '', updatedAt: ''
  }]
  data.redoStack = [{ id: 'h-1', folderId, command: 'moveNode', changes: [] }]
  const entry = { key: folderId, data, lane: null as unknown as SessionLane } as SessionEntry
  const lane = createSessionLane({
    entry,
    write(patch) {
      const next = typeof patch === 'function' ? patch(entry.data) : patch
      Object.assign(entry.data, next)
    },
    isActive: () => true,
    pageVisible: () => true,
    dragPending: () => false,
    reconcile: async () => 'dropped',
    clearFocus: () => undefined,
    alive: () => true
  })
  return { entry, lane }
}

describe('W5a-2 lineage 只收口不清账体（lane.closeout）', () => {
  it('drain 成功 ok=true 且不清账：unfinalized/redoStack 保持', async () => {
    const { entry, lane } = makeLane('graph-a')
    patchNode.mockResolvedValueOnce({ ok: true as const, data: { id: 'n', paperId: 'p', title: '原图卡', year: 2026, month: 1, slot: 0, folderId: 'graph-a', x: 8, y: 9, createdAt: '', updatedAt: '' } })
    lane.enqueue({ kind: 'patch-node', id: 'n', patch: { x: 8, y: 9 } })
    const outcome = await lane.closeout()
    expect(outcome.ok).toBe(true)
    expect(entry.data.unfinalized).toBe(true)
    expect(entry.data.redoStack).toHaveLength(1)
    expect(entry.data.queue).toHaveLength(0)
  })

  it('预 flush 失败（写 IPC 拒绝）ok=false，队首保留、不清账', async () => {
    const { entry, lane } = makeLane('graph-b')
    patchNode.mockRejectedValueOnce(new Error('写失败'))
    lane.enqueue({ kind: 'patch-node', id: 'n', patch: { x: 8, y: 9 } })
    const outcome = await lane.closeout()
    expect(outcome.ok).toBe(false)
    expect(outcome.reason).toBe('flush-failed')
    expect(entry.data.unfinalized).toBe(true)
    expect(entry.data.redoStack).toHaveLength(1)
  })

  it('普通 flush 在途=排队等待（不拒绝——W5r1 审核 C：saving 正是要等对象）', async () => {
    const { entry, lane } = makeLane('graph-c')
    patchNode.mockResolvedValueOnce({ ok: true as const, data: { id: 'n', paperId: 'p', title: '原图卡', year: 2026, month: 1, slot: 0, folderId: 'graph-c', x: 2, y: 0, createdAt: '', updatedAt: '' } })
    entry.data.inflight = { kind: 'flush' }
    lane.enqueue({ kind: 'patch-node', id: 'n', patch: { x: 2 } })
    const outcome = await lane.closeout()
    expect(outcome.ok).toBe(true)
    expect(entry.data.queue).toHaveLength(0)
  })
})

describe('W5a-2 registry 级逐图收口（lineage-closeout-port）', () => {
  it('挂起图 B 的真实失败不被活动图 A 的 clean 遮住（逐 entry 独立判定）', async () => {
    const activeA = lineageRegistry.ensure('graph-a')
    activeA.data.status = 'ready'
    const hungB = lineageRegistry.ensure('graph-b')
    hungB.data.status = 'ready'
    hungB.data.nodes = [{
      id: 'n', paperId: 'p', title: '挂起图卡', year: 2026, month: 1, slot: 0,
      folderId: 'graph-b', x: 1, y: 2, createdAt: '', updatedAt: ''
    }]
    // B 有失败写（写 IPC 拒绝）；A 干净
    patchNode.mockRejectedValueOnce(new Error('挂起图写失败'))
    hungB.lane.enqueue({ kind: 'patch-node', id: 'n', patch: { x: 8, y: 9 } })
    const captures = lineageRegistry.sessions().map((entry) => ({
      folderId: entry.key,
      sessionGeneration: entry.data.sessionGeneration,
      editRevision: entry.data.editRevision
    }))
    const byFolder = new Map(captures.map((capture) => [capture.folderId, capture]))
    const captureA = byFolder.get('graph-a')!
    const captureB = byFolder.get('graph-b')!
    const { settleLineageEntry } = await import('../../../src/renderer/features/lineage/lineage-closeout-port')
    const resultA = await settleLineageEntry(captureA)
    const resultB = await settleLineageEntry(captureB)
    // A clean 不清洗 B 的失败：B 判失败、A 判成功（逐 entry 独立）
    expect(resultA.ok).toBe(true)
    expect(resultB.ok).toBe(false)
    expect(resultB.reason).toBe('flush-failed')
  })

  it('entry 消亡后收口判 stale（零写零清账）', async () => {
    const entry = lineageRegistry.ensure('graph-gone')
    entry.data.status = 'ready'
    const capture = { folderId: entry.key, sessionGeneration: entry.data.sessionGeneration, editRevision: entry.data.editRevision }
    lineageRegistry.remove('graph-gone')
    const { settleLineageEntry } = await import('../../../src/renderer/features/lineage/lineage-closeout-port')
    const result = await settleLineageEntry(capture)
    expect(result.ok).toBe(false)
    expect(result.reason).toBe('stale')
  })

  it('settleFloatingNoteDraft 零草稿放行', async () => {
    await expect(settleFloatingNoteDraft()).resolves.toEqual({ ok: true, folderIds: [] })
  })
})

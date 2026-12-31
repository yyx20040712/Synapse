// @vitest-environment jsdom
/**
 * [回炉 W-B1·R-W1 / 设计稿 §8.3「旧图响应只回写原会话」、§2.6 #43]
 * [Task 4 T4] recovery-host-ports 的 refreshDerivedFields 随恢复域退役后，改为普通 keyed
 * 图读（registry.loader.load——响应同时携带派生三面 paperMetrics/pubNos/tagNames）的身份
 * 准入锁：迟到响应按发起时 folderId＋sessionGeneration＋loadSeq＋epoch 写回原会话；会话已
 * 非活动仍写原会话、已失活重建（同名新代）或原 entry 已死则丢弃。断言读注册表会话数据面
 * 与活动投影。always-active 裸 describe（K3）。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'

const stubApi = makeApiStub({
  lineage: {
    graph: vi.fn(),
    patchNode: vi.fn(),
    removeNode: vi.fn(),
    upsertEdge: vi.fn(),
    removeEdge: vi.fn(),
    upsertLineTypes: vi.fn(),
    upsertFloatingNote: vi.fn(),
    removeFloatingNote: vi.fn(),
    historyUnit: vi.fn()
  }
})

import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { lineageRegistry as registry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { defaultLineTypeNames, type LineageNode } from '@shared/models/lineage'
import type { LineageGraphRes } from '../../../src/shared/ipc/schemas'
import { rebuildLineageEntry } from './lineage-entry-rebuild'

const A = 'f-a'
const B = 'f-b'

function node(id: string, folderId: string): LineageNode {
  return { id, paperId: `paper-${id}`, title: `节点${id}`, year: 2022, x: 1, y: 1, month: 9, slot: 0, folderId, createdAt: 't', updatedAt: 't' }
}

const settle = async (turns = 12): Promise<void> => {
  for (let i = 0; i < turns; i++) await Promise.resolve()
}
const state = () => useLineageStore.getState()

/** 派生读桩：挂起至用例放行；回包含可辨识的派生三面 */
function deferredDerivedRead(): { release: () => void } {
  let release!: () => void
  stubApi.lineage.graph.mockImplementation(() => new Promise<{ ok: true; data: LineageGraphRes }>((resolve) => {
    release = () => {
      const data: LineageGraphRes = {
        nodes: [], edges: [], lineTypeNames: defaultLineTypeNames(), floatingNotes: [],
        paperMetrics: { 'paper-A1': { citedByCount: 3, venueTier: null } },
        pubNos: { 'paper-A1': 7 },
        tagNames: { 'paper-A1': ['恢复标签'] }
      }
      resolve({ ok: true as const, data })
    }
  }))
  return { release: () => release() }
}

beforeEach(() => {
  resetLineageSessionsForTests() // 多会话夹具：跨用例不复用旧会话
  vi.clearAllMocks()
  useLineageStore.setState({
    nodes: [node('A1', '__main__')], edges: [], floatingNotes: [], paperMetrics: {}, pubNos: {}, tagNames: {}, lineTypeNames: defaultLineTypeNames(),
    status: 'ready', error: null, saveStatus: 'clean', lastWriteError: null, queue: [], flushing: false, inflight: null,
    needsReload: false, undoStack: [], redoStack: [], unfinalized: false, editRevision: 0, folderId: '__main__'
  })
  for (const folder of [A, B]) {
    registry.ensure(folder)
    registry.update(folder, { nodes: [node(`${folder}-1`, folder)], status: 'ready' })
  }
})

describe('普通 keyed 派生回读的身份准入', () => {
  it('A 读在途切到 B：A 的派生数据写回 A 会话，不写入 B', async () => {
    state().setFolder(A) // A 为活动会话
    expect(state().folderId).toBe(A)
    const read = deferredDerivedRead()
    const loading = registry.loader.load(registry.entry(A)!)
    await settle()
    expect(stubApi.lineage.graph).toHaveBeenCalledWith({ folderId: A })
    state().setFolder(B) // 读在途时切到 B
    await settle()
    expect(state().folderId).toBe(B)
    read.release()
    await loading
    await settle()
    expect(registry.entry(B)?.data.paperMetrics).toEqual({}) // B 不被写入
    expect(registry.entry(B)?.data.pubNos).toEqual({})
    expect(registry.entry(B)?.data.tagNames).toEqual({})
    expect(state().paperMetrics).toEqual({}) // 活动投影（B）同样不被写入
    expect(registry.entry(A)?.data.paperMetrics).toEqual({ 'paper-A1': { citedByCount: 3, venueTier: null } }) // 写回原会话
    expect(registry.entry(A)?.data.pubNos).toEqual({ 'paper-A1': 7 })
    expect(registry.entry(A)?.data.tagNames).toEqual({ 'paper-A1': ['恢复标签'] })
  })

  it('派生读在途时目标会话失活重建（同名新代）：迟到数据不写新会话', async () => {
    state().setFolder(A)
    const previous = registry.entry(A)!
    const generationBefore = previous.data.sessionGeneration
    const read = deferredDerivedRead()
    const loading = registry.loader.load(previous)
    await settle()
    // 旧 discardSession 造态=移除旧 entry＋同名新代（失活重建），用测试助手；不是同 entry 原位换代
    const { previous: old, entry: fresh } = rebuildLineageEntry(registry, A, {
      nodes: [node('A-next', A)],
      edges: [],
      lineTypeNames: defaultLineTypeNames(),
      floatingNotes: [],
      status: 'ready'
    })
    expect(old === previous).toBe(true)
    expect(registry.isAlive(previous)).toBe(false)
    expect(fresh === previous).toBe(false)
    expect(registry.entry(A)!.data.sessionGeneration).not.toBe(generationBefore)
    read.release()
    await loading
    await settle()
    expect(registry.entry(A)!.data.paperMetrics).toEqual({})
    expect(state().paperMetrics).toEqual({})
  })

  it('对照：目标会话仍是发起时的那个会话（未切换、未换代）→派生数据写入并同步活动投影', async () => {
    state().setFolder(A)
    const read = deferredDerivedRead()
    const loading = registry.loader.load(registry.entry(A)!)
    await settle()
    read.release()
    await loading
    await settle()
    expect(registry.entry(A)!.data.pubNos).toEqual({ 'paper-A1': 7 })
    expect(state().pubNos).toEqual({ 'paper-A1': 7 }) // 活动投影同步
  })
})

// @vitest-environment jsdom
/**
 * [Task 4 T8] 作用域边界——renderer 旅程（真实 registry/store＋真实 W1 协调器/
 * 两域适配器/真实 reader 作用域边界服务经隔离桥桩；夹具单源=
 * w7-recovery-boundary-fixture）。图恢复载入/接管/替换专用流程随磁盘恢复域退役
 * （R23），本件保留其非磁盘义务（V02b：前置=合法单夹真实写，旁夹存量经
 * settled-history-fixture 在旁夹会话单独结算后按原顺序插回——不留跨夹造史）：
 * - reader 真关页边界只清关闭实例 reader 单元：旁图与主图历史（含 future）原样；
 * - 错代边界 stale 零清（reader 与旁项原样）；
 * - 旧图请求真实派发后挂起回执＋会话失活/离场：旧事实仍 ack、无再发布、新投影
 *   不被旧回显污染（本题只用 MAIN 单夹，无旁夹前提）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import { makeApiStub } from '../../utils/api-client-mock'
makeApiStub({
  folders: { list: vi.fn() },
  lineage: {
    graph: vi.fn(), patchNode: vi.fn(), removeNode: vi.fn(), upsertEdge: vi.fn(), removeEdge: vi.fn(),
    upsertLineTypes: vi.fn(), upsertFloatingNote: vi.fn(), removeFloatingNote: vi.fn(), historyUnit: vi.fn()
  }
})
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { lineagePageUnmounted } from '../../../src/renderer/features/lineage/lineage-page-presence'
import { commitReaderScopeClosedInstance } from '../../../src/renderer/shared/history/topic-scope-boundary'
import { rebuildLineageEntry } from './lineage-entry-rebuild'
import {
  insertSettledPeerStock,
  setupRecoveryBoundaryHarness,
  teardownRecoveryBoundaryHarness,
  type RecoveryBoundaryHarness,
  NAMES_MAIN_SECOND,
  WS,
  MAIN,
  makeNode
} from './w7-recovery-boundary-fixture'

let h: RecoveryBoundaryHarness

beforeEach(async () => {
  h = await setupRecoveryBoundaryHarness()
})

afterEach(async () => {
  await teardownRecoveryBoundaryHarness()
})

const snapshot = () => h.coordinator.getSnapshot(h.generation)
const scopeTally = (side: 'past' | 'future') =>
  snapshot()[side].map((u) => `${u.domain}:${u.scopeId.join(',')}`)

describe('W7c/Task 4 T8 作用域边界（renderer 旅程）', () => {
  it('reader 真关页边界只清关闭实例 reader 单元：旁图与主图历史（含 future）原样', async () => {
    // 前置（合法单夹真实写）完成后，旁夹会话结算的原件按原顺序插回（afterId=null）
    await insertSettledPeerStock(h)
    expect(scopeTally('past')).toEqual(['lineage:f-other', 'reader:p-reader'])
    expect(scopeTally('future')).toEqual(['lineage:__main__'])
    expect(snapshot().version).toBe(3)
    const outcome = await commitReaderScopeClosedInstance({
      workspaceId: WS,
      sessionGeneration: h.generation,
      paperId: 'p-reader',
      closedInstance: 'tab-recovery-probe'
    })
    expect(outcome).toMatchObject({ phase: 'committed', epoch: 1, version: 4 })
    expect(h.boundaryCalls).toEqual([{
      domain: 'reader',
      scopeId: 'p-reader',
      closedInstance: 'tab-recovery-probe',
      generation: h.generation
    }])
    // 只清 reader 关闭实例单元；旁图 past 与主图 future 原序原样，课题代际不动
    expect(scopeTally('past')).toEqual(['lineage:f-other'])
    expect(scopeTally('future')).toEqual(['lineage:__main__'])
    expect(snapshot().version).toBe(4)
    expect(snapshot().generation).toBe(h.generation)
  })

  it('错代边界 stale 零清：reader 与旁图/主图历史原样', async () => {
    // 前置（合法单夹真实写）完成后，旁夹会话结算的原件按原顺序插回（afterId=null）
    await insertSettledPeerStock(h)
    const before = {
      past: scopeTally('past'),
      future: scopeTally('future'),
      version: snapshot().version
    }
    // 先锚定已知混史存量（双侧原件与精确版本），再核 stale 零清
    expect(before.past).toEqual(['lineage:f-other', 'reader:p-reader'])
    expect(before.future).toEqual(['lineage:__main__'])
    expect(before.version).toBe(3)
    const outcome = await commitReaderScopeClosedInstance({
      workspaceId: WS,
      sessionGeneration: 'gen-stale',
      paperId: 'p-reader',
      closedInstance: 'tab-recovery-probe'
    })
    expect(outcome).toEqual({ phase: 'stale' })
    expect(h.boundaryCalls).toEqual([{
      domain: 'reader',
      scopeId: 'p-reader',
      closedInstance: 'tab-recovery-probe',
      generation: 'gen-stale'
    }])
    expect(scopeTally('past')).toEqual(before.past)
    expect(scopeTally('future')).toEqual(before.future)
    expect(snapshot().version).toBe(before.version)
  })

  it('旧图请求真实派发后挂起回执＋会话失活/离场：旧事实仍 ack、无再发布、新投影不变', async () => {
    const oldEntry = lineageRegistry.entry(MAIN)!
    const oldMainGen = oldEntry.data.sessionGeneration
    // 挂起主图新色行名重命名回执（requestId=4——setup 内已用 1..3；coordinator
    // 已提交，仅传输面挂起）→ 真实请求已入账但 renderer 未获终态
    h.holdRequestIds.add(4)
    useLineageStore.getState().saveLineTypeNames(NAMES_MAIN_SECOND)
    await new Promise((r) => setTimeout(r, 0))
    for (let i = 0; i < 40; i++) await Promise.resolve()
    expect(snapshot().version).toBe(4)
    expect(scopeTally('past')).toEqual(['reader:p-reader', 'lineage:__main__'])
    expect(scopeTally('future')).toEqual([])
    expect(h.ackCalls).not.toContain(4)
    // 会话失活/离场：真实移除旧 entry＋同名新代（T5 助手）＋页面离场；新投影就位
    const rebuilt = rebuildLineageEntry(lineageRegistry, MAIN, {
      nodes: [makeNode('A1', MAIN, { x: 99, y: 99 }), makeNode('A1-new', MAIN, { x: 2, y: 2 })],
      status: 'ready'
    })
    lineagePageUnmounted()
    expect(rebuilt.previous === oldEntry).toBe(true)
    expect(lineageRegistry.isAlive(oldEntry), '旧 entry 出表成孤儿').toBe(false)
    expect(rebuilt.entry.data.sessionGeneration).toBeGreaterThan(oldMainGen)
    expect(lineageRegistry.entry(MAIN) === rebuilt.entry).toBe(true)
    const newNodes = ['A1@99,99', 'A1-new@2,2']
    const projection = () => rebuilt.entry.data.nodes.map((n) => `${n.id}@${n.x},${n.y}`)
    const newLineNames = [...rebuilt.entry.data.lineTypeNames]
    expect(projection()).toEqual(newNodes)
    expect(useLineageStore.getState().nodes.map((n) => `${n.id}@${n.x},${n.y}`)).toEqual(newNodes)
    const published: number[] = []
    h.coordinator.subscribe(h.generation, (event) => published.push(event.version))
    h.releaseHolds()
    await new Promise((r) => setTimeout(r, 0))
    for (let i = 0; i < 40; i++) await Promise.resolve()
    // 旧事实 ack 到位（client observe→acknowledge 链）；无再发布/旧回显不污染新投影
    expect(h.ackCalls).toContain(4)
    expect(h.coordinator.getAcknowledgedRequestId(h.generation)).toBe(4)
    expect(published, '释放旧回执不触发新的历史发布').toEqual([])
    expect(snapshot().version).toBe(4)
    expect(scopeTally('past')).toEqual(['reader:p-reader', 'lineage:__main__'])
    expect(scopeTally('future')).toEqual([])
    expect(lineageRegistry.entry(MAIN) === rebuilt.entry).toBe(true)
    expect(rebuilt.entry.data.sessionGeneration).toBeGreaterThan(oldMainGen)
    expect(projection()).toEqual(newNodes)
    expect(rebuilt.entry.data.lineTypeNames).toEqual(newLineNames)
    expect(rebuilt.entry.data.lineTypeNames).not.toEqual(NAMES_MAIN_SECOND)
    expect(useLineageStore.getState().nodes.map((n) => `${n.id}@${n.x},${n.y}`)).toEqual(newNodes)
  })
})

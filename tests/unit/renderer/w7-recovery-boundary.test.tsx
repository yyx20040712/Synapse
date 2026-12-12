// @vitest-environment jsdom
/**
 * W7c 恢复替换边界——renderer 旅程（真实 registry/store＋真实恢复宿主端口装配
 * ＋真实 W1 协调器/两域适配器/真实作用域边界服务经隔离桥桩；夹具单源=
 * w7-recovery-boundary-fixture）。覆盖：
 * - 目标=活动图：boundary 恰一次（domain/scope/closedInstance=旧图会话身份/
 *   课题代际）＋目标换代 U=1 Q=payload.queue H/R 清（§2.5 #39）＋W1 目标双侧
 *   清、旁图与同夹 reader 全保留（域限定）＋takeOver 原样回写；
 * - 目标≠活动图：原活动图挂起（他图 W1 单元/会话代际原样）＋目标替换并路由；
 * - 三态：确认取消（零载入零边界）、载入前失败（预检读取失败——零边界）、
 *   takeOver 后段失败（清除保持、槽按旧规则可重试、门不开）；
 * - 旧 W3 回执挂起：replace 后释放回执——旧事实 ack 到位、无再发布（快照无该
 *   单元、版本稳定）、新投影不被旧回显覆盖。
 * 既有替换作用域语义锁=recovery-replace-target-only（不重复其 #39 全断面）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import { makeApiStub } from '../../utils/api-client-mock'
const stubApi = makeApiStub({
  folders: { list: vi.fn() },
  lineage: {
    graph: vi.fn(), patchNode: vi.fn(), removeNode: vi.fn(), upsertEdge: vi.fn(), removeEdge: vi.fn(),
    upsertLineTypes: vi.fn(), upsertFloatingNote: vi.fn(), removeFloatingNote: vi.fn(), historyUnit: vi.fn()
  }
})
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import {
  setupRecoveryBoundaryHarness,
  teardownRecoveryBoundaryHarness,
  type RecoveryBoundaryHarness,
  NAMES_MAIN_SECOND
} from './w7-recovery-boundary-fixture'

let h: RecoveryBoundaryHarness
const graphRow = (id: string, x: number, y: number, folderId: string) => ({
  id, paperId: null, title: `节点${id}`, year: 2026, month: 1, slot: 0, x, y, folderId, createdAt: 't', updatedAt: 't'
})
const graphOk = (nodes: ReturnType<typeof graphRow>[]) => ({
  ok: true as const,
  data: { nodes, edges: [], lineTypeNames: ['待命名', '待命名', '待命名', '待命名', '待命名', '待命名'], floatingNotes: [] }
})

beforeEach(async () => {
  stubApi.lineage.graph.mockResolvedValue(graphOk([graphRow('A1', 1, 1, '__main__'), graphRow('B1', 5, 5, 'f-other')]))
  stubApi.folders.list.mockResolvedValue({ ok: true as const, data: [{ id: '__main__', name: '主图' }, { id: 'f-other', name: '旁图' }] })
  stubApi.lineage.patchNode.mockImplementation(async (req: { id: string; x?: number; y?: number }) => ({
    ok: true as const,
    data: { ...graphRow(req.id, req.x ?? 1, req.y ?? 1, '__main__'), updatedAt: 'server' }
  }))
  h = await setupRecoveryBoundaryHarness(() => true)
})

afterEach(async () => {
  await teardownRecoveryBoundaryHarness(h.db)
})

const snapshot = () => h.coordinator.getSnapshot(h.generation)
const scopeTally = (side: 'past' | 'future') =>
  snapshot()[side].map((u) => `${u.domain}:${u.scopeId.join(',')}`)

describe('W7c 恢复替换边界（renderer 旅程）', () => {
  it('目标=活动图：boundary 恰一次（closedInstance=旧图会话身份）＋目标换代 U=1/Q/H/R 清＋W1 目标双侧清、旁图与 reader 保留＋takeOver 原样回写', async () => {
    expect(scopeTally('past')).toEqual(['lineage:f-other', 'reader:p-reader'])
    expect(scopeTally('future')).toEqual(['lineage:__main__'])
    expect(snapshot().version).toBe(4)
    const oldMainGen = lineageRegistry.entry('__main__')!.data.sessionGeneration
    await h.flow.run('tok', () => true)
    // 边界恰一次：lineage 域、scope=目标图、closedInstance=旧图会话身份字符串形
    expect(h.boundaryCalls).toEqual([{ domain: 'lineage', scopeId: '__main__', closedInstance: String(oldMainGen), generation: h.generation }])
    // 目标会话换代与 #39（恢复替换作用域：H/R 清、U=1、Q=payload.queue、副本图）
    const target = lineageRegistry.entry('__main__')!.data
    expect(target.sessionGeneration).toBeGreaterThan(oldMainGen)
    expect({ undo: target.undoStack, redo: target.redoStack, unfinalized: target.unfinalized, queue: target.queue, needsReload: target.needsReload })
      .toEqual({ undo: [], redo: [], unfinalized: true, queue: h.payload.queue, needsReload: true })
    expect(target.nodes.map((n) => `${n.id}@${n.x},${n.y}`)).toEqual(['A1@99,99', 'A1-new@2,2'])
    // W1：目标图双侧清零；旁图 lineage 单元与 reader 单元（域限定）全保留；版本=4 提交＋1 清除
    expect(scopeTally('past')).toEqual(['lineage:f-other', 'reader:p-reader'])
    expect(scopeTally('future')).toEqual([])
    expect(snapshot().version).toBe(5)
    // takeOver 原样回写（payload 原样传端口）
    expect(h.saveCalls).toEqual([h.payload])
  })

  it('目标≠活动图：原活动图挂起（他图 W1 单元/会话代际原样），目标替换并路由', async () => {
    const other = lineageRegistry.entry('f-other')!
    const otherBefore = {
      gen: other.data.sessionGeneration,
      nodes: other.data.nodes.map((n) => `${n.id}@${n.x},${n.y}`),
      queue: other.data.queue
    }
    useLineageStore.getState().setFolder('f-other') // 原活动图=旁图（目标≠活动）
    await h.flow.run('tok', () => true)
    // 路由到恢复目标；原活动图（旁图）会话身份/图/队列引用原样（挂起态不被波及）
    expect(lineageRegistry.activeFolder()).toBe('__main__')
    const otherAfter = lineageRegistry.entry('f-other')!
    expect(otherAfter.data.sessionGeneration).toBe(otherBefore.gen)
    expect(otherAfter.data.nodes.map((n) => `${n.id}@${n.x},${n.y}`)).toEqual(otherBefore.nodes)
    expect(otherAfter.data.queue).toBe(otherBefore.queue)
    // 他图 W1 单元保留＋目标边界只及主图
    expect(scopeTally('past')).toEqual(['lineage:f-other', 'reader:p-reader'])
    expect(scopeTally('future')).toEqual([])
    expect(h.boundaryCalls).toHaveLength(1)
    expect(h.boundaryCalls[0]!.scopeId).toBe('__main__')
  })

  it('三态：确认取消零载入零边界；载入前失败零边界；takeOver 后段失败清除保持、槽可重试、门不开', async () => {
    // 段一：确认取消——零载入零边界零 W1 变化（零 save 零门开）
    h.ask.mockImplementation(async () => false)
    await h.flow.run('tok', () => true)
    expect(h.boundaryCalls).toEqual([])
    expect(h.saveCalls).toEqual([])
    expect(scopeTally('past')).toEqual(['lineage:f-other', 'reader:p-reader'])
    expect(snapshot().version).toBe(4)
    // 段二：载入前失败（预检读取失败=阻断可重试）——零载入零边界
    stubApi.lineage.graph.mockRejectedValue(new Error('graph down'))
    h.ask.mockImplementation(async () => true)
    await h.flow.run('tok', () => true)
    expect(h.boundaryCalls).toEqual([])
    expect(h.saveCalls).toEqual([])
    expect(h.ask).toHaveBeenCalledWith({ kind: 'preflight-unavailable' })
    // 段三：takeOver 后段失败——清除保持（已替换=R4 成功点）、save 恰一次、门不开
    stubApi.lineage.graph.mockResolvedValue(graphOk([graphRow('A1', 1, 1, '__main__')]))
    h.setSavePending()
    await h.flow.run('tok', () => true)
    expect(h.boundaryCalls).toEqual([{ domain: 'lineage', scopeId: '__main__', closedInstance: expect.any(String), generation: h.generation }])
    expect(h.saveCalls).toHaveLength(1)
    expect(snapshot().version).toBe(5)
    expect(scopeTally('future')).toEqual([])
    expect(h.gateSpy).not.toHaveBeenCalledWith(true)
  })

  it('旧 W3 回执挂起：替换端口直驱（在途回执冻结完整流程的落定步——沿既有行为）——replace 后释放回执，旧事实 ack 到位、无再发布、新投影不被旧回显覆盖', async () => {
    // 挂起主图第二个 W3 位移回执（requestId=5——setup 内已用 1..4；coordinator
    // 已提交，仅传输面挂起）→ 真实替换端口载入（boundary 清旧单元）→ 释放回执。
    // 全流程不经此例：落定步会等待在途写（既有行为）——端口是本例被测面。
    const oldMainGen = lineageRegistry.entry('__main__')!.data.sessionGeneration
    h.holdRequestIds.add(5)
    useLineageStore.getState().saveLineTypeNames(NAMES_MAIN_SECOND)
    await new Promise((r) => setTimeout(r, 0))
    for (let i = 0; i < 40; i++) await Promise.resolve()
    expect(snapshot().version).toBe(5) // 提交已入账（回执挂起不阻塞 main 结算）
    expect(scopeTally('past')).toEqual(['lineage:f-other', 'reader:p-reader', 'lineage:__main__'])
    expect(await h.host.loadPayloadIsolated!(h.payload, () => true)).toBe(true)
    expect(h.boundaryCalls).toEqual([{ domain: 'lineage', scopeId: '__main__', closedInstance: String(oldMainGen), generation: h.generation }])
    expect(scopeTally('past')).toEqual(['lineage:f-other', 'reader:p-reader'])
    expect(scopeTally('future')).toEqual([])
    h.releaseHolds()
    await new Promise((r) => setTimeout(r, 0))
    for (let i = 0; i < 40; i++) await Promise.resolve()
    // 旧事实 ack 到位（client observe→acknowledge 链）；无再发布：快照不复活、版本稳定
    expect(h.ackCalls).toContain(5)
    expect(scopeTally('past')).toEqual(['lineage:f-other', 'reader:p-reader'])
    expect(snapshot().version).toBe(6)
    // 新投影不被旧回显覆盖：替换后副本图坐标保持（孤儿 entry 不投影）
    const target = lineageRegistry.entry('__main__')!.data
    expect(target.sessionGeneration).toBeGreaterThan(oldMainGen)
    expect(target.nodes.map((n) => `${n.id}@${n.x},${n.y}`)).toEqual(['A1@99,99', 'A1-new@2,2'])
  })
})

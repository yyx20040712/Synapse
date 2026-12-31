// @vitest-environment jsdom
/**
 * W5a-3 组合根状态机/单飞/竞态：busy 拒绝重复、settling 期间新修订（含改回
 * 原值）→changed 零过期、失败与部分成功分流且零 finalize IPC、丢回执→
 * unknown→同号核账成功、成功路径凭证谓词（成功 true/新编辑 false/后续 W1
 * 正向 false/换代 false）、发令与回执之间的新修订不被旧成功误清 U。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import { makeApiStub } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'

const mocks = vi.hoisted(() => ({ patchNode: vi.fn() }))
makeApiStub({
  lineage: {
    patchNode: mocks.patchNode,
    upsertFloatingNote: vi.fn(() => Promise.resolve({ ok: true as const, data: { id: 'note-1', folderId: 'graph-note', x: 0, y: 0, content: 'W5r1 笔记正文', createdAt: '', updatedAt: '' } }))
  }
})

import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
import {
  observeAndRefresh,
  peekTopicHistorySession,
  resetTopicHistoryClientForTests
} from '../../../src/renderer/shared/history/topic-history-client'

/** 桥 Result 展包（成功路径断言面；失败形状由 unwrap 生产面承担）。 */
function unwrapBridgeResult(result: { ok: boolean; data?: unknown }): unknown {
  if (!result.ok || result.data === undefined) throw new Error('桥调用失败')
  return result.data
}
import { resetTopicFinalizeIntentsForTests } from '../../../src/renderer/shared/history/topic-finalize-intent-registry'
import {
  isCurrentFinalized,
  resetTopicFinalizeCoordinatorForTests,
  runTopicGlobalFinalize
} from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import {
  closeFinalizeIoWorlds,
  finalizeSubmitCount,
  installCommentWriteGate,
  setupFinalizeIoWorld,
  startRealCommentWrite,
  waitForCommentWriteHeld
} from '../../utils/w11-t-finalize-io'
// [T6.3-B 旧合约补接线] 协议试件的信封来源 C：经生产通道安装已核活动夹（真实
// IO 世界自装真实代际 C；本件 stub 桥用本世界 generation 常量——装配单源=
// tests/utils/renderer-fixture-folder）
import { installFixtureFolder, currentFixtureFolder, resetFixtureFolder } from '../../utils/renderer-fixture-folder'
import { resetCommentIsolationForTests } from '../../../src/renderer/features/reader/interact/annotation-comment-isolation'
import { resetTopicFinalizeViewForTests, getTopicFinalizeView } from '../../../src/renderer/app/topic-finalize/result-store'
import { topicHistoryResponseSchema, topicHistorySnapshotSchema } from '../../../src/shared/history/topic-isolation-surface'
import type { TopicHistoryRequest } from '../../../src/shared/history/topic-contract'

const generation = 'w5-races:1'
let submittedRequests: Array<{ generation: string; request: TopicHistoryRequest }> = []
/** submit 拦截链：每项=一次 submit 的行为（deferred gate/throw/响应）。 */
let submitScript: Array<(req: { generation: string; request: TopicHistoryRequest }) => Promise<unknown>> = []

function snapshotOf(version: number) {
  return topicHistorySnapshotSchema.parse({
    status: 'active', generation, version, past: [], future: [],
    currentGeneration: generation, currentVersion: version
  })
}

function committedResponse(req: { request: TopicHistoryRequest }, committedVersion: number) {
  return topicHistoryResponseSchema.parse({
    generation, requestId: req.request.requestId, status: 'committed', committedVersion,
    currentGeneration: generation, currentVersion: committedVersion
  })
}

let bridgeVersion = 0

type BridgeSubmitReq = { generation: string; request: TopicHistoryRequest }

function installBridge(): void {
  bridgeVersion = 0
  // INV-197：同号核实复用首次提交版本，不能把再次交付模拟成又清了一次历史。
  const committed = new Map<number, number>()
  // 桥形状按隔离 IPC 合约（submit 收 {generation, request}；Result 折叠由
  // unwrap 消费侧承担）——stub 以结构字面量装配后断言桥类型（stub 不复现
  // zod 推断的精确载荷类型，行为面按 IPC 合约）。
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true as const, data: { workspaceId: 'default', acknowledgedRequestId: 0, snapshot: snapshotOf(bridgeVersion) } }),
    submit: async (req: BridgeSubmitReq) => {
      submittedRequests.push(req)
      const step = submitScript.shift()
      if (step !== undefined) return await step(req)
      const id = req.request.requestId
      const version = committed.get(id) ?? ++bridgeVersion
      committed.set(id, version)
      return { ok: true as const, data: committedResponse(req, version) }
    },
    snapshot: async () => ({ ok: true as const, data: snapshotOf(bridgeVersion) }),
    acknowledge: async () => ({ ok: true as const, data: { ok: true } }),
    cancel: async () => ({ ok: true as const, data: { generation, requestId: 1, status: 'cancelled' as const, currentGeneration: generation, currentVersion: 0 } })
  } as unknown as NonNullable<typeof window.apiHistoryIsolation>
}

beforeEach(() => {
  vi.clearAllMocks()
  submittedRequests = []
  submitScript = []
  resetTabLanes()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  useNotesStore.getState().resetEditStateForTests()
  resetLineageSessionsForTests()
  // [W11-T] 真实失败回执的失败凭据/收口句柄按篇键持久（R3 语义）——用例间清真实写链状态
  resetCommentIsolationForTests()
  resetTopicHistoryClientForTests()
  resetTopicFinalizeIntentsForTests()
  resetTopicFinalizeCoordinatorForTests()
  resetTopicFinalizeViewForTests()
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('default')
  installBridge()
  // [T6.3-B] prepare 接纳刻冻结的已核活动夹 C（真实 IO 世界再按其真实代际换装）
  installFixtureFolder('default', generation)
})

afterEach(() => {
  closeFinalizeIoWorlds()
  resetLineageSessionsForTests()
  resetTopicHistoryClientForTests()
  resetTopicFinalizeIntentsForTests()
  resetTopicFinalizeCoordinatorForTests()
  resetTopicFinalizeViewForTests()
  // [T6.3-B] 已核 C 随夹具拆装复位（closeFinalizeIoWorlds 同源复位——双保险）
  resetFixtureFolder()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  configureReaderHistoryBackend('off' as any)
  delete window.apiHistoryIsolation
})

import {
  configureReaderHistoryBackend,
  setReaderHistoryWorkspaceId
} from '../../../src/renderer/shared/history/reader-history-backend'

function seedReaderTab(paperId: string, patch: Record<string, unknown> = {}): void {
  const tab = makeTab(paperId, { folderId: currentFixtureFolder().folderId, ...patch })
  useReaderStore.setState((s) => ({ tabs: { ...s.tabs, [paperId]: tab }, order: [...s.order, paperId], activeId: paperId }))
}

describe('W5r1 审核 #3：丢回执核账只确认原封口', () => {
  it('audit: 核账重试窗口中的新修订不被旧成功回执清 U，也不扩大关联清理', async () => {
    seedReaderTab('p-1', { instanceId: 'i1', editRevision: 0, unfinalized: true })
    // 首次封口（修订 0）发令，回执丢失
    submitScript.push(async () => {
      throw new Error('IPC 传输失败')
    })
    const first = await runTopicGlobalFinalize()
    expect(first.outcome).toBe('unknown')
    // 重试窗口：用户把同一篇改到修订 2（新编辑未定稿）
    useReaderStore.setState((s) => ({ tabs: { ...s.tabs, 'p-1': { ...s.tabs['p-1']!, editRevision: 2 } } }))
    // 同号核账成功：main 已提交（修订 0 封口），新编辑必须保留未定稿
    const retry = await runTopicGlobalFinalize()
    expect(retry.outcome).toBe('success')
    expect(useReaderStore.getState().tabs['p-1']?.unfinalized).toBe(true)
    // 凭证谓词按首次封口向量判断——重试窗口的新修订使其为 false
    expect(isCurrentFinalized()).toBe(false)
    // 恰两次同号同载荷（核账——不另发独立清史）
    expect(submittedRequests).toHaveLength(2)
    expect(submittedRequests[0]?.request.requestId).toBe(submittedRequests[1]?.request.requestId)
  })
})

describe('W5r1 审核关闭：取消竞态/启动失败/回显分离/实例身份', () => {
  it('audit6: 收口期间进入 quit 冻结——封口前取消零清史（真实写 IO 扣交付）', async () => {
    // [W11-T 回炉 B1] 真实 coordinator＋SQLite 世界：写目标=真实库行种子，
    // 门扣在委托之前——release 后继续调真实 coordinator.submit 原句柄
    const world = setupFinalizeIoWorld()
    world.seedCommentTarget('p-1', { instanceId: 'i1', editRevision: 0 })
    const { setQuitClosing } = await import('../../../src/renderer/app/quit-closing-gate')
    const gate = installCommentWriteGate({ holdReply: true })
    startRealCommentWrite('p-1', 'quit 冻结竞态批注正文')
    await waitForCommentWriteHeld(gate)
    const flight = runTopicGlobalFinalize()
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    // 收口仍在途时进入 quit 冻结（closing gate 置位），再释放收口
    setQuitClosing(true)
    gate.release()
    const outcome = await flight
    expect(outcome.outcome).toBe('cancelled')
    // 封口前取消=零封口（在途的只有参与者写，恰一笔真实库事务）
    expect(finalizeSubmitCount(world.submits())).toBe(0)
    expect(world.submits()).toHaveLength(1)
    // 原样放回（委托/返回字节对比——无任何字段补写）
    expect(gate.returnedAsDelegated(), 'D 原样放回（字节对比）').toBe(true)
    // 解冻（afterEach 环境隔离）
    setQuitClosing(false)
  })

  it('audit4: 挂载悬浮笔记先交接后收口——本轮成功且零 changed、草稿落库', async () => {
    // 活动图会话 ready+悬浮笔记编辑草稿（挂载句柄在场）
    installFixtureFolder('default', generation, 'graph-note')
    const entry = lineageRegistry.ensure('graph-note')
    entry.data.status = 'ready'
    entry.data.floatingNotes = [{ id: 'note-1', folderId: 'graph-note', x: 0, y: 0, content: '库内旧正文', createdAt: '', updatedAt: '' }]
    // 编辑中草稿属活动图（fire 交接目标=活动会话）
    lineageRegistry.activate('graph-note')
    const noteDraft = await import('../../../src/renderer/features/lineage/lineage-note-draft')
    noteDraft.registerNoteDraftFlush(() => {
      // 挂载句柄：草稿正文转 store 暂存（真实收口链——noteOps.updateFloatingNote）
      entry.lane.noteOps.updateFloatingNote('note-1', { content: 'W5r1 笔记正文' })
      noteDraft.setNoteDraftSnapshot(null)
    })
    noteDraft.setNoteDraftSnapshot({ noteId: 'note-1', text: 'W5r1 笔记正文' })
    expect(noteDraft.noteDraftPending()).toBe(true)
    const outcome = await runTopicGlobalFinalize()
    expect(outcome.outcome).toBe('success')
    // 交接的草稿已随原图收口落库（队列清零、不误判 changed、零 finalize IPC 之外无新增）
    expect(entry.data.queue).toHaveLength(0)
    expect(entry.data.floatingNotes[0]?.content).toBe('W5r1 笔记正文')
    expect(submittedRequests).toHaveLength(1)
    noteDraft.unregisterNoteDraftFlush()
  })

  it('audit6b: quit 冻结期间的入口触发=cancelled 且零 IPC', async () => {
    seedReaderTab('p-1', { instanceId: 'i1', editRevision: 0 })
    const { setQuitClosing } = await import('../../../src/renderer/app/quit-closing-gate')
    setQuitClosing(true)
    const outcome = await runTopicGlobalFinalize()
    expect(outcome.outcome).toBe('cancelled')
    expect(submittedRequests).toEqual([])
    setQuitClosing(false)
  })

  it('audit7: 隔离桥 start 失败=受控失败终态（view 非 busy、可显式重试）', async () => {
    seedReaderTab('p-1', { instanceId: 'i1', editRevision: 0 })
    // 桥 start 拒绝（桥门为真但传输失败）
    const bridge = window.apiHistoryIsolation!
    bridge.start = (async () => ({ ok: false as const, error: { code: 'FAILED', message: 'start 失败' } })) as unknown as typeof bridge.start
    const outcome = await runTopicGlobalFinalize()
    expect(outcome.outcome).toBe('failed')
    expect(getTopicFinalizeView().kind).toBe('failed')
    // flight 已释放——重试不再 busy
    const second = await runTopicGlobalFinalize()
    expect(second.outcome).not.toBe('busy')
  })

  it('audit8: committed 后 snapshot/ack 失败=unconfirmed（不清账）；重试完成核对后按原向量清账', async () => {
    seedReaderTab('p-1', { instanceId: 'i1', editRevision: 0, unfinalized: true })
    const bridge = window.apiHistoryIsolation!
    // 提交 committed；snapshot 持续拒绝（权威回显未确认——含响应观察路径的
    // 刷新尝试）直到测试翻转标志
    let snapshotOk = false
    bridge.snapshot = (async () => {
      if (!snapshotOk) {
        return { ok: false as const, error: { code: 'FAILED', message: 'snapshot 失败' } }
      }
      return { ok: true as const, data: topicHistorySnapshotSchema.parse({ status: 'active', generation, version: Math.max(1, bridgeVersion), past: [], future: [], currentGeneration: generation, currentVersion: Math.max(1, bridgeVersion) }) }
    }) as unknown as typeof bridge.snapshot
    const first = await runTopicGlobalFinalize()
    expect(first.outcome).toBe('unconfirmed')
    // 已提交事实保留（边界登记）但凭证不建、U 未清
    expect(isCurrentFinalized()).toBe(false)
    expect(useReaderStore.getState().tabs['p-1']?.unfinalized).toBe(true)
    // 权威快照恢复（真实 main 清史后 snapshot 可见封口版本）
    snapshotOk = true
    // 重试=同号核账（不再发独立清史）→权威快照恢复→按原向量清账
    const retry = await runTopicGlobalFinalize()
    console.log('PROBE-A8-RETRY', JSON.stringify(retry), 'bridgeVersion', bridgeVersion)
    expect(retry.outcome).toBe('success')
    expect(submittedRequests).toHaveLength(2)
    expect(submittedRequests[0]?.request.requestId).toBe(submittedRequests[1]?.request.requestId)
    expect(isCurrentFinalized()).toBe(true)
    expect(useReaderStore.getState().tabs['p-1']?.unfinalized).toBe(false)
  })

  it('audit9: 回执期间同篇实例替换——旧回执不清新实例的 U；凭证谓词同身份条件', async () => {
    seedReaderTab('p-1', { instanceId: 'old-i', editRevision: 1, unfinalized: true })
    // 提交在途窗内同篇换新实例（同修订）
    submitScript.push(async (req) => {
      useReaderStore.setState((s) => {
        const old = s.tabs['p-1']!
        const newTab = { ...old, instanceId: 'new-i', unfinalized: true }
        return { tabs: { ...s.tabs, 'p-1': newTab } }
      })
      bridgeVersion = Math.max(bridgeVersion, 1)
      return { ok: true as const, data: committedResponse(req, 1) }
    })
    const outcome = await runTopicGlobalFinalize()
    expect(outcome.outcome).toBe('success')
    // 新实例 U 不被旧回执误清
    expect(useReaderStore.getState().tabs['p-1']?.unfinalized).toBe(true)
    // 凭证谓词同身份条件——实例换代即失效
    expect(isCurrentFinalized()).toBe(false)
  })
})

describe('W5a-3 课题全局定稿状态机', () => {
  it('busy：真实写 IO 扣交付的在途 flight 期间重复触发立即返回 busy 且不产生第二次封口', async () => {
    // [W11-T 回炉 B1] 真实 coordinator＋SQLite 世界：写目标=真实库行种子
    const world = setupFinalizeIoWorld()
    world.seedCommentTarget('p-1', { instanceId: 'i1', editRevision: 0 })
    const gate = installCommentWriteGate({ holdReply: true })
    startRealCommentWrite('p-1', 'busy 单飞批注正文')
    await waitForCommentWriteHeld(gate)
    const flight = runTopicGlobalFinalize()
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    const second = await runTopicGlobalFinalize()
    expect(second.outcome).toBe('busy')
    // 在途提交只有参与者写本身，零封口
    expect(finalizeSubmitCount(world.submits())).toBe(0)
    gate.release()
    const outcome = await flight
    expect(outcome.outcome).toBe('success')
    // 恰一次封口（另有一笔已真实提交的参与者写）
    expect(finalizeSubmitCount(world.submits())).toBe(1)
    expect(world.submits()).toHaveLength(2)
    // 原样放回（委托/返回字节对比——无任何字段补写）
    expect(gate.returnedAsDelegated(), 'D 原样放回（字节对比）').toBe(true)
  })

  it('settling 期间新修订（含改回原值）→changed：零过期、零 finalize IPC、新 U 保留', async () => {
    // [W11-T 回炉 B1] 真实 coordinator＋SQLite 世界：p-1 写目标=真实库行种子
    const world = setupFinalizeIoWorld()
    world.seedCommentTarget('p-1', { instanceId: 'i1', editRevision: 0, unfinalized: false })
    seedReaderTab('p-2', { instanceId: 'i2', editRevision: 3, unfinalized: true })
    const gate = installCommentWriteGate({ holdReply: true })
    startRealCommentWrite('p-1', 'changed 竞态批注正文')
    await waitForCommentWriteHeld(gate)
    const flight = runTopicGlobalFinalize()
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    // 保存期间的新用户编辑：p-2 修订前进（值再改回也算——修订向量判定）
    useReaderStore.setState((s) => ({ tabs: { ...s.tabs, 'p-2': { ...s.tabs['p-2']!, editRevision: 4 } } }))
    gate.release()
    const outcome = await flight
    expect(outcome.outcome).toBe('changed')
    expect((outcome as { message: string }).message).toBe('保存期间有新修改，当前文件夹未定稿')
    // 零封口（未发送清史；在途提交只有参与者写）
    expect(finalizeSubmitCount(world.submits())).toBe(0)
    expect(world.submits()).toHaveLength(1)
    // 新编辑 U 保留
    expect(useReaderStore.getState().tabs['p-2']?.unfinalized).toBe(true)
    // 原样放回（委托/返回字节对比——无任何字段补写）
    expect(gate.returnedAsDelegated(), 'D 原样放回（字节对比）').toBe(true)
    // 第二轮：settling 期间值改回原值但修订继续前进（3→4→5）——仍 changed，
    // 不可用旧回执清新 U（真实写 IO 扣交付同型；第二轮写=同值→真实协调器
    // noop 折叠 no_change，仍是一次真实提交时点）
    const gate2 = installCommentWriteGate({ holdReply: true })
    startRealCommentWrite('p-1', 'changed 竞态批注正文')
    await waitForCommentWriteHeld(gate2)
    const flight2 = runTopicGlobalFinalize()
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    useReaderStore.setState((s) => ({ tabs: { ...s.tabs, 'p-2': { ...s.tabs['p-2']!, editRevision: 5 } } }))
    gate2.release()
    expect((await flight2).outcome).toBe('changed')
    expect(finalizeSubmitCount(world.submits())).toBe(0)
    expect(useReaderStore.getState().tabs['p-2']?.unfinalized).toBe(true)
    expect(gate2.returnedAsDelegated(), 'D 原样放回（字节对比）').toBe(true)
  })

  it('失败与部分成功分流：reader 真实写一次被拒+lineage 实际提交=partial；零 finalize IPC 且凭据不建档', async () => {
    // [W11-T 回炉 B1] 真实 coordinator＋SQLite 世界：目标行真库触发器拒一次
    // ——真实写事务中止→协调器真实终态失败回执（非合成回执）
    const world = setupFinalizeIoWorld()
    const target = world.seedCommentTarget('p-1', { instanceId: 'i1', editRevision: 0 })
    // lineage 分支带实际待写（patch-node 落库成功=实际提交——不接受无待办 clean
    // 替代成功分支）
    const entry = lineageRegistry.ensure('__main__')
    entry.data.status = 'ready'
    entry.data.nodes = [{
      id: 'n', paperId: 'p', title: '图卡', year: 2026, month: 1, slot: 0,
      folderId: '__main__', x: 1, y: 2, createdAt: '', updatedAt: ''
    }]
    mocks.patchNode.mockResolvedValueOnce({ ok: true as const, data: { id: 'n', paperId: 'p', title: '图卡', year: 2026, month: 1, slot: 0, folderId: '__main__', x: 8, y: 9, createdAt: '', updatedAt: '' } })
    entry.lane.enqueue({ kind: 'patch-node', id: 'n', patch: { x: 8, y: 9 } })
    const gate = installCommentWriteGate({ rejectOnceFor: { paperId: 'p-1', annotationId: target.id } })
    const write = startRealCommentWrite('p-1', 'partial 分流批注正文')
    expect(((await write) as { ok: boolean }).ok, '前提：真实写一次被拒').toBe(false)
    expect(gate.requests()).toHaveLength(1)
    // 真实协调器终态（合成回执替代=delegateRaw 缺席即红）
    expect(gate.delegateRaw()?.data).toMatchObject({ status: 'failed' })
    const outcome = await runTopicGlobalFinalize()
    // 有实际提交分支（lineage 落库成功）→partial
    expect(outcome.outcome).toBe('partial')
    expect((outcome as { message: string }).message).toContain('p-1')
    expect((outcome as { message: string }).message).toContain('已保留')
    // lineage 队列已清（实际提交证据）
    expect(entry.data.queue).toHaveLength(0)
    // 零 finalize IPC（提交面恰一笔=被拒的参与者写本身）；凭证未建档
    expect(finalizeSubmitCount(world.submits())).toBe(0)
    expect(world.submits()).toHaveLength(1)
    expect(isCurrentFinalized()).toBe(false)
  })

  it('纯失败：reader 真实写一次被拒→全部参与者失败→failed（不全映射成 false 空话）', async () => {
    // [W11-T 回炉 B1] 真实写事务拒一次（目标行触发器——真实终态回执）
    const world = setupFinalizeIoWorld()
    const target = world.seedCommentTarget('p-1', { instanceId: 'i1', editRevision: 0 })
    const gate = installCommentWriteGate({ rejectOnceFor: { paperId: 'p-1', annotationId: target.id } })
    const write = startRealCommentWrite('p-1', '纯失败批注正文')
    expect(((await write) as { ok: boolean }).ok, '前提：真实写一次被拒').toBe(false)
    expect(gate.requests()).toHaveLength(1)
    expect(gate.delegateRaw()?.data).toMatchObject({ status: 'failed' })
    const outcome = await runTopicGlobalFinalize()
    expect(outcome.outcome).toBe('failed')
    expect(getTopicFinalizeView().kind).toBe('failed')
    expect(finalizeSubmitCount(world.submits())).toBe(0)
    expect(world.submits()).toHaveLength(1)
  })

  it('丢回执→unknown；重试同号核账成功（不再另清后来历史）', async () => {
    seedReaderTab('p-1', { instanceId: 'i1', editRevision: 0 })
    // 首次 submit 丢回执（IPC throw）
    submitScript.push(async () => {
      throw new Error('IPC 传输失败')
    })
    const first = await runTopicGlobalFinalize()
    expect(first.outcome).toBe('unknown')
    expect(getTopicFinalizeView().kind).toBe('unknown')
    // 同号重试成功：main 已清则共享终态（只结算一次）；响应携带同 committedVersion
    const retry = await runTopicGlobalFinalize()
    expect(retry.outcome).toBe('success')
    // 两次提交同号同载荷（同号核账——不是第二次独立清史）
    expect(submittedRequests).toHaveLength(2)
    expect(submittedRequests[0]?.request.requestId).toBe(submittedRequests[1]?.request.requestId)
    expect(submittedRequests[0]?.request).toEqual(submittedRequests[1]?.request)
    expect(isCurrentFinalized()).toBe(true)
  })

  it('成功路径：凭证谓词成功 true；后续 W1 正向/新编辑/换代均 false；参与者 U 清且捕获修订后的新编辑保留', async () => {
    seedReaderTab('p-1', { instanceId: 'i1', editRevision: 0, unfinalized: true })
    const outcome = await runTopicGlobalFinalize()
    console.log('PROBE-SUCCESS', JSON.stringify(outcome), JSON.stringify(getTopicFinalizeView()))
    expect(outcome.outcome).toBe('success')
    expect((outcome as { sealedHistoryVersion: number }).sealedHistoryVersion).toBe(1)
    expect(isCurrentFinalized()).toBe(true)
    // 成功清捕获修订时的 U
    expect(useReaderStore.getState().tabs['p-1']?.unfinalized).toBe(false)
    // 后续真实业务命令（W1 正向经桥提交推进投影版本）→ 凭证失效
    const bridge = window.apiHistoryIsolation!
    const forwardRequest: TopicHistoryRequest = {
      requestId: 2,
      // [T6.3-B] 直接构造的正向请求补信封身份：实例=本篇已种子 tab（真实实例）、
      // 来源=当前已核 C（store 现值，不从请求反推）
      originInstance: 'i1',
      source: currentFixtureFolder(),
      unit: {
        unitId: 'fwd-1', domain: 'reader', scopeId: ['p-1'], command: 'annotation-create',
        forward: { kind: 'annotation-create', workspaceId: 'default', paperId: 'p-1', input: {} },
        inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
      }
    }
    // 经桥提交并经 client 观察推进投影（响应观察+刷新快照）
    const session = peekTopicHistorySession()
    if (session === null) throw new Error('会话未绑定')
    const forwardResponse = topicHistoryResponseSchema.parse(
      unwrapBridgeResult(await bridge.submit({ generation, request: forwardRequest }))
    )
    await observeAndRefresh(session, forwardResponse)
    expect(isCurrentFinalized()).toBe(false)
    // 新用户编辑（修订前进）→ false
    useReaderStore.setState((s) => ({ tabs: { ...s.tabs, 'p-1': { ...s.tabs['p-1']!, editRevision: 1, unfinalized: true } } }))
    expect(isCurrentFinalized()).toBe(false)
    // 换代（会话重绑）→ false
    resetTopicHistoryClientForTests()
    expect(isCurrentFinalized()).toBe(false)
  })

  it('发令与回执之间新修订：提交在途时的新编辑不被旧成功回执误清 U', async () => {
    seedReaderTab('p-1', { instanceId: 'i1', editRevision: 0, unfinalized: true })
    // 桥延迟响应：发清史意图与 main CAS 之间允许有序交接（新编辑按新修订保留）。
    // 真实 main 在提交后 snapshot 立即可见封口后版本——桥在延迟窗内推进快照版本
    // （snapshot 版本取 max(当前, 已提交封口)）
    submitScript.push(async (req) => {
      await new Promise<void>((resolve) => setTimeout(resolve, 20))
      bridgeVersion = Math.max(bridgeVersion, 1)
      return { ok: true as const, data: committedResponse(req, 1) }
    })
    const flight = runTopicGlobalFinalize()
    await new Promise<void>((resolve) => setTimeout(resolve, 5))
    // IPC 在途窗内的新用户编辑（新修订）
    useReaderStore.setState((s) => ({ tabs: { ...s.tabs, 'p-1': { ...s.tabs['p-1']!, editRevision: 1 } } }))
    const outcome = await flight
    expect(outcome.outcome).toBe('success')
    // 成功仅确认捕获修订向量：捕获后的新修订不被旧回执误清（unfinalized 保持）
    expect(useReaderStore.getState().tabs['p-1']?.unfinalized).toBe(true)
    // 凭证谓词立即失效（新修订未定稿——显示 busy 不是清账许可）
    expect(isCurrentFinalized()).toBe(false)
  })
})

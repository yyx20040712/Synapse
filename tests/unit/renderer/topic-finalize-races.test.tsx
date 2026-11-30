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
  installW5FinalizeTestHooks,
  isCurrentFinalized,
  resetTopicFinalizeCoordinatorForTests,
  runTopicGlobalFinalize
} from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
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
  // 桥形状按隔离 IPC 合约（submit 收 {generation, request}；Result 折叠由
  // unwrap 消费侧承担）——stub 以结构字面量装配后断言桥类型（stub 不复现
  // zod 推断的精确载荷类型，行为面按 IPC 合约）。
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true as const, data: { workspaceId: 'default', snapshot: snapshotOf(bridgeVersion) } }),
    submit: async (req: BridgeSubmitReq) => {
      submittedRequests.push(req)
      const step = submitScript.shift()
      if (step !== undefined) return await step(req)
      bridgeVersion += 1
      return { ok: true as const, data: committedResponse(req, bridgeVersion) }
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
  resetTopicHistoryClientForTests()
  resetTopicFinalizeIntentsForTests()
  resetTopicFinalizeCoordinatorForTests()
  resetTopicFinalizeViewForTests()
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('default')
  installBridge()
  installW5FinalizeTestHooks()
})

afterEach(() => {
  resetLineageSessionsForTests()
  resetTopicHistoryClientForTests()
  resetTopicFinalizeIntentsForTests()
  resetTopicFinalizeCoordinatorForTests()
  resetTopicFinalizeViewForTests()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  configureReaderHistoryBackend('off' as any)
  delete window.apiHistoryIsolation
})

import {
  configureReaderHistoryBackend,
  setReaderHistoryWorkspaceId
} from '../../../src/renderer/shared/history/reader-history-backend'

function seedReaderTab(paperId: string, patch: Record<string, unknown> = {}): void {
  const tab = makeTab(paperId, patch as never)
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
  it('audit6: 收口期间进入 quit 冻结——封口前取消零清史', async () => {
    seedReaderTab('p-1', { instanceId: 'i1', editRevision: 0 })
    const { setQuitClosing } = await import('../../../src/renderer/app/quit-closing-gate')
    const hooks = (window as unknown as { __synapseW5FinalizeTestHooks?: { deferReaderTabFlush(id: string): { release(): void } } }).__synapseW5FinalizeTestHooks
    const gate = hooks!.deferReaderTabFlush('p-1')
    const flight = runTopicGlobalFinalize()
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    // 收口仍在途时进入 quit 冻结（closing gate 置位），再释放收口
    setQuitClosing(true)
    gate.release()
    const outcome = await flight
    expect(outcome.outcome).toBe('cancelled')
    // 封口前取消=零清史
    expect(submittedRequests).toEqual([])
    // 解冻（afterEach 环境隔离）
    setQuitClosing(false)
  })

  it('audit4: 挂载悬浮笔记先交接后收口——本轮成功且零 changed、草稿落库', async () => {
    // 活动图会话 ready+悬浮笔记编辑草稿（挂载句柄在场）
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
  it('busy：在途 flight 期间重复触发立即返回 busy 且不产生第二次 IPC', async () => {
    seedReaderTab('p-1', { instanceId: 'i1', editRevision: 0 })
    // defer 某篇 flush：驱动 settling 在途
    const hooks = (window as unknown as { __synapseW5FinalizeTestHooks?: { deferReaderTabFlush(id: string): { release(): void } } }).__synapseW5FinalizeTestHooks
    expect(hooks).toBeDefined()
    const gate = hooks!.deferReaderTabFlush('p-1')
    const flight = runTopicGlobalFinalize()
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    const second = await runTopicGlobalFinalize()
    expect(second.outcome).toBe('busy')
    expect(submittedRequests).toEqual([])
    gate.release()
    const outcome = await flight
    expect(outcome.outcome).toBe('success')
    // 恰一次 IPC
    expect(submittedRequests).toHaveLength(1)
  })

  it('settling 期间新修订（含改回原值）→changed：零过期、零 finalize IPC、新 U 保留', async () => {
    seedReaderTab('p-1', { instanceId: 'i1', editRevision: 0, unfinalized: false })
    seedReaderTab('p-2', { instanceId: 'i2', editRevision: 3, unfinalized: true })
    const hooks = (window as unknown as { __synapseW5FinalizeTestHooks?: { deferReaderTabFlush(id: string): { release(): void } } }).__synapseW5FinalizeTestHooks
    const gate = hooks!.deferReaderTabFlush('p-1')
    const flight = runTopicGlobalFinalize()
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    // 保存期间的新用户编辑：p-2 修订前进（值再改回也算——修订向量判定）
    useReaderStore.setState((s) => ({ tabs: { ...s.tabs, 'p-2': { ...s.tabs['p-2']!, editRevision: 4 } } }))
    gate.release()
    const outcome = await flight
    expect(outcome.outcome).toBe('changed')
    expect((outcome as { message: string }).message).toBe('保存期间有新修改，课题未定稿')
    // 零 finalize IPC（未发送清史）
    expect(submittedRequests).toEqual([])
    // 新编辑 U 保留
    expect(useReaderStore.getState().tabs['p-2']?.unfinalized).toBe(true)
    // 第二轮：settling 期间值改回原值但修订继续前进（3→4→5）——仍 changed，
    // 不可用旧回执清新 U
    const hooks2 = (window as unknown as { __synapseW5FinalizeTestHooks?: { deferReaderTabFlush(id: string): { release(): void } } }).__synapseW5FinalizeTestHooks
    const gate2 = hooks2!.deferReaderTabFlush('p-1')
    const flight2 = runTopicGlobalFinalize()
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    useReaderStore.setState((s) => ({ tabs: { ...s.tabs, 'p-2': { ...s.tabs['p-2']!, editRevision: 5 } } }))
    gate2.release()
    expect((await flight2).outcome).toBe('changed')
    expect(submittedRequests).toEqual([])
    expect(useReaderStore.getState().tabs['p-2']?.unfinalized).toBe(true)
  })

  it('失败与部分成功分流：reader 失败+lineage 实际提交=partial；零 finalize IPC 且凭据不建档', async () => {
    seedReaderTab('p-1', { instanceId: 'i1', editRevision: 0, dirty: true })
    // lineage 分支带实际待写（patch-node 落库成功=实际提交——不接受无待办 clean
    // 替代成功分支）
    const entry = lineageRegistry.ensure('graph-a')
    entry.data.status = 'ready'
    entry.data.nodes = [{
      id: 'n', paperId: 'p', title: '图卡', year: 2026, month: 1, slot: 0,
      folderId: 'graph-a', x: 1, y: 2, createdAt: '', updatedAt: ''
    }]
    mocks.patchNode.mockResolvedValueOnce({ ok: true as const, data: { id: 'n', paperId: 'p', title: '图卡', year: 2026, month: 1, slot: 0, folderId: 'graph-a', x: 8, y: 9, createdAt: '', updatedAt: '' } })
    entry.lane.enqueue({ kind: 'patch-node', id: 'n', patch: { x: 8, y: 9 } })
    const hooks = (window as unknown as { __synapseW5FinalizeTestHooks?: { injectReaderTabFlushFailure(id: string): void } }).__synapseW5FinalizeTestHooks
    hooks!.injectReaderTabFlushFailure('p-1')
    const outcome = await runTopicGlobalFinalize()
    // 有实际提交分支（lineage 落库成功）→partial
    expect(outcome.outcome).toBe('partial')
    expect((outcome as { message: string }).message).toContain('p-1')
    expect((outcome as { message: string }).message).toContain('已保留')
    // lineage 队列已清（实际提交证据）
    expect(entry.data.queue).toHaveLength(0)
    // 零 finalize IPC；凭证未建档
    expect(submittedRequests).toEqual([])
    expect(isCurrentFinalized()).toBe(false)
  })

  it('纯失败：全部参与者失败→failed（不全映射成 false 空话）', async () => {
    seedReaderTab('p-1', { instanceId: 'i1', editRevision: 0, dirty: true })
    const hooks = (window as unknown as { __synapseW5FinalizeTestHooks?: { injectReaderTabFlushFailure(id: string): void } }).__synapseW5FinalizeTestHooks
    hooks!.injectReaderTabFlushFailure('p-1')
    const outcome = await runTopicGlobalFinalize()
    expect(outcome.outcome).toBe('failed')
    expect(getTopicFinalizeView().kind).toBe('failed')
    expect(submittedRequests).toEqual([])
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

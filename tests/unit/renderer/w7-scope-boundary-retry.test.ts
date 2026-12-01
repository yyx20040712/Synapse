// @vitest-environment jsdom
/**
 * [F-UNDOHIST-02 W7 返工 F5] 边界客户端同号待确认记录：回执未确认（重试耗尽）
 * 后不丢弃原 boundaryId——同 scope 下一轮提交续用同号（main 幂等账本返原终
 * 态，R3「同号重试至确认」）；终态确认后摘除记录；换代后随会话消亡（不跨代
 * 续用）。F5 残留（r2）：待确认记录=完整冻结提交载荷——重试只在完整身份元组
 * 精确匹配时按原载荷续试；同 scope 新实例先续试在途前一边界至终态再独立提交
 * 新号（两号分账——旧号复用新载荷会让 main 幂等账本掩盖新实例或消耗旧身份）。
 * F5 残留（r3）：按实例分账有序集合——在途续试耗尽不丢新入队实例。F5 残留
 * （r4）：旧代迟到回执只摘自身条目、代际剪枝单点=权威当前代绑定切换观察口
 * （响应处理内零代际剪枝——旧调用代次剪当前全表会误伤新代待确认记录）。
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import { configureReaderHistoryBackend, resetReaderHistoryBackendForTests } from '../../../src/renderer/shared/history/reader-history-backend'
import {
  commitReaderScopeClosedInstance,
  resetTopicScopeBoundaryForTests,
  type TopicScopeBoundaryOutcome
} from '../../../src/renderer/shared/history/topic-scope-boundary'
import * as topicScopeBoundaryClient from '../../../src/renderer/shared/history/topic-scope-boundary'
import {
  topicScopeBoundaryResSchema,
  type TopicScopeBoundaryRequest,
  type TopicScopeBoundaryResponse
} from '../../../src/shared/history/topic-scope-boundary'
import { createTopicScopeBoundaryService } from '../../../src/main/services/history/topic-scope-boundary'

const seenBoundaryIds: string[] = []
let failAll = true

function installBridge(): void {
  window.apiHistoryIsolation = {
    async start() { throw new Error('本件不触 start') },
    async submit() { throw new Error('本件不触 submit') },
    async snapshot() { throw new Error('本件不触 snapshot') },
    async acknowledge() { throw new Error('本件不触 acknowledge') },
    async cancel() { throw new Error('本件不触 cancel') },
    async scopeBoundary(req: TopicScopeBoundaryRequest) {
      seenBoundaryIds.push(req.boundaryId)
      if (failAll) throw new Error('回执传输丢失（F5 注入）')
      return {
        ok: true as const,
        data: { phase: 'committed' as const, boundaryId: req.boundaryId, epoch: 1, version: 2 }
      }
    }
  }
}

beforeEach(() => {
  seenBoundaryIds.length = 0
  failAll = true
  resetTopicScopeBoundaryForTests()
  resetReaderHistoryBackendForTests()
  configureReaderHistoryBackend('reader')
  installBridge()
})

afterEach(() => {
  resetTopicScopeBoundaryForTests()
  resetReaderHistoryBackendForTests()
  delete window.apiHistoryIsolation
})

const SCOPE = { workspaceId: 'default', sessionGeneration: 'gen-f5:1', paperId: 'p-f5', closedInstance: 'inst-A' }

it('F5：重试耗尽后保留同号待确认记录——下一轮同 scope 提交续用原 boundaryId', async () => {
  const first = await commitReaderScopeClosedInstance(SCOPE)
  expect(first).toMatchObject({ phase: 'failed', reason: 'scope-boundary-unconfirmed' })
  expect(seenBoundaryIds).toHaveLength(3) // 单轮 ≤3 次同号重试
  const second = await commitReaderScopeClosedInstance(SCOPE)
  expect(second).toMatchObject({ phase: 'failed', reason: 'scope-boundary-unconfirmed' })
  // 返工前：每轮生成新 boundaryId（原号被丢弃）——返工后续用同号
  expect(new Set(seenBoundaryIds).size).toBe(1)
})

it('F5：终态确认后摘除待确认记录——新边界用新号；换代后旧代记录不跨代续用', async () => {
  await commitReaderScopeClosedInstance(SCOPE)
  expect(seenBoundaryIds).toHaveLength(3)
  // main 恢复可达：本轮提交即获 committed 终态
  failAll = false
  const committed = await commitReaderScopeClosedInstance(SCOPE)
  expect(committed).toMatchObject({ phase: 'committed', epoch: 1, version: 2 })
  const confirmedId = seenBoundaryIds[3]
  expect(seenBoundaryIds[0]).toBe(confirmedId) // 终态轮沿用同号（待确认记录在案）
  // 记录已摘除：新边界=新 boundaryId
  failAll = true
  await commitReaderScopeClosedInstance(SCOPE)
  expect(seenBoundaryIds[4]).not.toBe(confirmedId)
  // 换代：新代 scopeKey 不同——旧代待确认记录不跨代续用
  const nextGen = await commitReaderScopeClosedInstance({ ...SCOPE, sessionGeneration: 'gen-f5:2' })
  expect(nextGen).toMatchObject({ phase: 'failed', reason: 'scope-boundary-unconfirmed' })
  expect(seenBoundaryIds[7]).not.toBe(seenBoundaryIds[4])
})

// ---------------------------------------------------------------------------
// F5 残留（r2/r3/r4）：真实 main 服务探针（真实 createTopicScopeBoundaryService
// 经隔离桥桩＋可控丢弃层）。丢弃点：before=请求未达 main；after=main 已记账但
// 回执全丢；hold-committed/hold-stale=旧代响应扣留（committed 支=到达即记账冻
// 结响应；stale 支=请求整体扣留、释放时才经 main 判读）。审核岗红探针形态：
// 旧号复用新载荷两类错（r2）、在途续试耗尽丢新实例（r3）、旧代迟到回执触发代
// 际剪枝误伤新代待确认记录（r4）。
// ---------------------------------------------------------------------------

const R2_WS = 'default'
const R2_GEN = 'gen-f5r2:1'
const R2_GEN2 = 'gen-f5r2:2'
const R2_PAPER = 'p-f5r2'

interface R2Harness {
  /** 实达 main 的请求（boundaryId＋载荷 closedInstance），到达序 */
  mainSeen: Array<{ boundaryId: string; closedInstance: string }>
  /** main 服务实跑 expire-scope 清除的记录（幂等重放零调用） */
  evictCalls: Array<{ generation: string; closedInstance: string; domain: string }>
  setDrop(mode: 'none' | 'before' | 'after' | 'hold-committed' | 'hold-stale'): void
  /** 切权威当前代（main 服务侧 isGenerationActive 翻转） */
  setGeneration(gen: string): void
  commit(closedInstance: string): Promise<TopicScopeBoundaryOutcome>
  commitGen(closedInstance: string, generation: string): Promise<TopicScopeBoundaryOutcome>
  /** 释放扣留响应：committed 支交付到达时冻结的原响应；stale 支释放时才经 main 判读 */
  releaseHeld(): void
  /** 账本探针：绕过客户端直接按指定 boundaryId＋载荷重放（不记入 mainSeen） */
  probe(closedInstance: string, boundaryId: string): Promise<{ phase: string; epoch?: number }>
  probeGen(closedInstance: string, generation: string, boundaryId: string): Promise<{ phase: string; epoch?: number }>
}

function installRealMainBridge(): R2Harness {
  const mainSeen: R2Harness['mainSeen'] = []
  const evictCalls: R2Harness['evictCalls'] = []
  let drop: 'none' | 'before' | 'after' | 'hold-committed' | 'hold-stale' = 'none'
  let currentGeneration = R2_GEN
  interface HeldRequest {
    req: TopicScopeBoundaryRequest
    frozen: TopicScopeBoundaryResponse | undefined
    resolve: (result: { ok: true; data: TopicScopeBoundaryResponse }) => void
  }
  const held: HeldRequest[] = []
  const boundaryService = createTopicScopeBoundaryService({
    isGenerationActive: (gen) => gen === currentGeneration,
    currentWorkspaceId: () => R2_WS,
    isHistoryFaulted: () => false,
    evict: (generation, cause) => {
      if (cause.kind !== 'expire-scope') throw new Error('本件只触 expire-scope')
      evictCalls.push({ generation, closedInstance: cause.closedInstance, domain: cause.domain })
      return { status: 'evicted', removedPastUnitIds: [], removedFutureUnitIds: [], removedGrantIds: [], version: evictCalls.length }
    },
    markHistoryFault: () => undefined
  })
  const scopeBoundaryImpl = async (req: TopicScopeBoundaryRequest) => {
    if (drop === 'before') throw new Error('请求未达 main（F5 注入）')
    if (drop === 'hold-committed' || drop === 'hold-stale') {
      const frozen = drop === 'hold-committed'
        ? topicScopeBoundaryResSchema.parse(boundaryService.apply(req))
        : undefined
      if (frozen !== undefined) mainSeen.push({ boundaryId: req.boundaryId, closedInstance: req.closedInstance })
      return new Promise<{ ok: true; data: TopicScopeBoundaryResponse }>((resolve) => {
        held.push({ req, frozen, resolve })
      })
    }
    const data = topicScopeBoundaryResSchema.parse(boundaryService.apply(req))
    mainSeen.push({ boundaryId: req.boundaryId, closedInstance: req.closedInstance })
    if (drop === 'after') throw new Error('回执丢失（F5 注入）')
    return { ok: true as const, data }
  }
  const probeImpl = async (req: TopicScopeBoundaryRequest) => {
    if (drop !== 'none') throw new Error('账本探针只在传输恢复后使用')
    const data = topicScopeBoundaryResSchema.parse(boundaryService.apply(req))
    return { ok: true as const, data }
  }
  window.apiHistoryIsolation = {
    async start() { throw new Error('本件不触 start') },
    async submit() { throw new Error('本件不触 submit') },
    async snapshot() { throw new Error('本件不触 snapshot') },
    async acknowledge() { throw new Error('本件不触 acknowledge') },
    async cancel() { throw new Error('本件不触 cancel') },
    scopeBoundary: scopeBoundaryImpl
  }
  return {
    mainSeen,
    evictCalls,
    setDrop: (mode) => {
      drop = mode
    },
    setGeneration: (gen) => {
      currentGeneration = gen
    },
    commit: (closedInstance) =>
      commitReaderScopeClosedInstance({ workspaceId: R2_WS, sessionGeneration: R2_GEN, paperId: R2_PAPER, closedInstance }),
    commitGen: (closedInstance, generation) =>
      commitReaderScopeClosedInstance({ workspaceId: R2_WS, sessionGeneration: generation, paperId: R2_PAPER, closedInstance }),
    releaseHeld: () => {
      for (const item of held.splice(0)) {
        const staleJudged = item.frozen === undefined
        const data = item.frozen ?? topicScopeBoundaryResSchema.parse(boundaryService.apply(item.req))
        if (staleJudged) mainSeen.push({ boundaryId: item.req.boundaryId, closedInstance: item.req.closedInstance })
        item.resolve({ ok: true, data })
      }
    },
    probe: async (closedInstance, boundaryId) => {
      const result = await probeImpl({
        workspaceId: R2_WS, sessionGeneration: R2_GEN, domain: 'reader', scopeId: R2_PAPER, closedInstance, boundaryId
      })
      return topicScopeBoundaryResSchema.parse(result.data)
    },
    probeGen: async (closedInstance, generation, boundaryId) => {
      const result = await probeImpl({
        workspaceId: R2_WS, sessionGeneration: generation, domain: 'reader', scopeId: R2_PAPER, closedInstance, boundaryId
      })
      return topicScopeBoundaryResSchema.parse(result.data)
    }
  }
}

/** 宏任务一拍：等微任务链落定（扣留轮悬停在首试响应上、记账已同步完成） */
function settleTick(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0)
  })
}

/**
 * 切新代观察口（修复后由 topic-history-client 绑定安装新代时接线调用；现行实
 * 现无此口——可选调用，红跑经现行实现暴露响应内代际剪枝误伤）。
 */
function notifyGenerationSwitch(gen: string): void {
  ;(topicScopeBoundaryClient as unknown as { notifyTopicScopeBoundaryGenerationSwitch?: (currentGeneration: string) => void })
    .notifyTopicScopeBoundaryGenerationSwitch?.(gen)
}

it('F5 残留：A 已达 main 回执全丢——同篇新实例 B 以自己的新号独立提交达终态（不被旧 committed 掩盖）', async () => {
  const h = installRealMainBridge()
  h.setDrop('after') // A 的请求实达 main 并记账，回执全丢
  const first = await h.commit('inst-A')
  expect(first).toMatchObject({ phase: 'failed', reason: 'scope-boundary-unconfirmed' })
  // 回执丢失≠未达：A 已按 inst-A 清除并记账（2、3 次同号重试为幂等重放零清除）
  expect(h.evictCalls).toEqual([{ generation: R2_GEN, closedInstance: 'inst-A', domain: 'reader' }])
  const idA = h.mainSeen[0]!.boundaryId
  h.setDrop('none')
  const second = await h.commit('inst-B')
  // B 达自己的 committed 终态（epoch=2 独立水线）；返工前 B 复用 idA 被 main
  // 幂等重放掩盖（返回 A 的 epoch=1 且跳过 inst-B 清除）
  expect(second).toMatchObject({ phase: 'committed', epoch: 2 })
  const idB = h.mainSeen[h.mainSeen.length - 1]!.boundaryId
  expect(idB).not.toBe(idA)
  // B 轮请求序：先按原载荷续试在途 A（idA+inst-A），后 B 自己的新号载荷（idB+inst-B）
  expect(h.mainSeen.map((r) => [r.boundaryId, r.closedInstance])).toEqual([
    [idA, 'inst-A'], [idA, 'inst-A'], [idA, 'inst-A'],
    [idA, 'inst-A'],
    [idB, 'inst-B']
  ])
  // B 实例真实被清除（两号分账互不掩盖）
  expect(h.evictCalls).toEqual([
    { generation: R2_GEN, closedInstance: 'inst-A', domain: 'reader' },
    { generation: R2_GEN, closedInstance: 'inst-B', domain: 'reader' }
  ])
  // main 账本两条独立记录：各自幂等重放返回各自终态（零新清除）
  expect(await h.probe('inst-A', idA)).toMatchObject({ phase: 'committed', epoch: 1 })
  expect(await h.probe('inst-B', idB)).toMatchObject({ phase: 'committed', epoch: 2 })
  expect(h.evictCalls).toHaveLength(2)
})

it('F5 残留：A 断线→B 轮续试 A 仍断线→C 轮恢复——A、B、C 三条独立记录，B 实例入截止集不被丢弃', async () => {
  const h = installRealMainBridge()
  h.setDrop('before')
  expect(await h.commit('inst-A')).toMatchObject({ phase: 'failed', reason: 'scope-boundary-unconfirmed' })
  expect(h.mainSeen).toHaveLength(0)
  // B 轮：先按原载荷续试 A 仍断线（耗尽）——B 的冻结载荷必须已在案顺延（返工
  // 前该路径返回前不保存 B，B 的真实关闭被丢弃）
  expect(await h.commit('inst-B')).toMatchObject({ phase: 'failed', reason: 'scope-boundary-unconfirmed' })
  expect(h.mainSeen).toHaveLength(0)
  expect(h.evictCalls).toHaveLength(0)
  h.setDrop('none')
  const third = await h.commit('inst-C')
  // C 轮恢复：A、B、C 按入队顺序逐个独立收口——C 返自己的 committed 终态
  //（epoch=3 独立水线；返工前仅 A、C 两条，B 被丢弃且 C 冒领 epoch=2）
  expect(third).toMatchObject({ phase: 'committed', epoch: 3 })
  const idA = h.mainSeen[0]!.boundaryId
  const idB = h.mainSeen[1]!.boundaryId
  const idC = h.mainSeen[2]!.boundaryId
  expect(idA).not.toBe(idB)
  expect(idB).not.toBe(idC)
  // 到达 main 的请求序与载荷：三实例各携自己的载荷与自己的号
  expect(h.mainSeen.map((r) => [r.boundaryId, r.closedInstance])).toEqual([
    [idA, 'inst-A'],
    [idB, 'inst-B'],
    [idC, 'inst-C']
  ])
  // B 实例真实入截止集（expire-scope 等值匹配清除——不因 A 断线而丢失身份）
  expect(h.evictCalls).toEqual([
    { generation: R2_GEN, closedInstance: 'inst-A', domain: 'reader' },
    { generation: R2_GEN, closedInstance: 'inst-B', domain: 'reader' },
    { generation: R2_GEN, closedInstance: 'inst-C', domain: 'reader' }
  ])
  // main 账本三条独立记录：各自幂等重放返回各自终态（零新清除）
  expect(await h.probe('inst-A', idA)).toMatchObject({ phase: 'committed', epoch: 1 })
  expect(await h.probe('inst-B', idB)).toMatchObject({ phase: 'committed', epoch: 2 })
  expect(await h.probe('inst-C', idC)).toMatchObject({ phase: 'committed', epoch: 3 })
  expect(h.evictCalls).toHaveLength(3)
})

it('F5 残留：A 未达 main——B 轮先按原载荷续试 A 达成再独立提交；旧号不被 B 载荷消耗（账本两条独立记录）', async () => {
  const h = installRealMainBridge()
  h.setDrop('before') // A 的请求根本没到 main
  const first = await h.commit('inst-A')
  expect(first).toMatchObject({ phase: 'failed', reason: 'scope-boundary-unconfirmed' })
  expect(h.mainSeen).toHaveLength(0)
  expect(h.evictCalls).toHaveLength(0)
  h.setDrop('none')
  const second = await h.commit('inst-B')
  expect(second).toMatchObject({ phase: 'committed', epoch: 2 })
  const idA = h.mainSeen[0]!.boundaryId
  const idB = h.mainSeen[1]!.boundaryId
  expect(idB).not.toBe(idA)
  // 到达 main 的请求序与载荷：旧号 idA 按 A 原载荷（inst-A）续试达成——不被 B
  // 载荷消耗（返工前 idA 携 inst-B 载荷首次到达，A 身份丢失且 B 冒领 epoch=1）
  expect(h.mainSeen.map((r) => [r.boundaryId, r.closedInstance])).toEqual([
    [idA, 'inst-A'],
    [idB, 'inst-B']
  ])
  // A 与 B 的实例各自真实被清除
  expect(h.evictCalls).toEqual([
    { generation: R2_GEN, closedInstance: 'inst-A', domain: 'reader' },
    { generation: R2_GEN, closedInstance: 'inst-B', domain: 'reader' }
  ])
  // main 账本两条独立记录：各自幂等重放返回各自终态（零新清除）
  expect(await h.probe('inst-A', idA)).toMatchObject({ phase: 'committed', epoch: 1 })
  expect(await h.probe('inst-B', idB)).toMatchObject({ phase: 'committed', epoch: 2 })
  expect(h.evictCalls).toHaveLength(2)
})

it('F5 残留：旧代 A 迟到 committed 回执——只摘自身条目，新代 [B,C] 两账不被旧调用代次剪枝误伤', async () => {
  const h = installRealMainBridge()
  h.setDrop('hold-committed')
  const aRound = h.commitGen('inst-A', R2_GEN)
  await settleTick()
  // 旧代 A 已实达 main 记账（evict inst-A），响应扣留在途（轮悬停）
  expect(h.evictCalls).toEqual([{ generation: R2_GEN, closedInstance: 'inst-A', domain: 'reader' }])
  const idA = h.mainSeen[0]!.boundaryId
  // 切权威当前代（观察口沿绑定刷新路径）→ 新代 B 传输耗尽保留
  h.setGeneration(R2_GEN2)
  notifyGenerationSwitch(R2_GEN2)
  h.setDrop('before')
  expect(await h.commitGen('inst-B', R2_GEN2)).toMatchObject({ phase: 'failed', reason: 'scope-boundary-unconfirmed' })
  expect(h.mainSeen).toHaveLength(1) // 新代 B 仍未达 main
  // 释放旧 A 迟到 committed 回执：只摘 A 自身条目——新代 B 记录不得被剪
  h.setDrop('none')
  h.releaseHeld()
  expect(await aRound).toMatchObject({ phase: 'committed' })
  // 新代 C 恢复：先按原载荷续试 B 达成再独立提交——C epoch=2（返工前 B 被
  // 旧调用代次剪掉：仅 [C]、epoch=1）
  const cRound = await h.commitGen('inst-C', R2_GEN2)
  expect(cRound).toMatchObject({ phase: 'committed', epoch: 2 })
  const idB = h.mainSeen[1]!.boundaryId
  const idC = h.mainSeen[2]!.boundaryId
  expect(idB).not.toBe(idA)
  expect(idC).not.toBe(idB)
  expect(h.mainSeen.map((r) => [r.boundaryId, r.closedInstance])).toEqual([
    [idA, 'inst-A'], [idB, 'inst-B'], [idC, 'inst-C']
  ])
  // B 入截止集（不被误伤丢失身份）；A 按自身 committed 终态收口
  expect(h.evictCalls).toEqual([
    { generation: R2_GEN, closedInstance: 'inst-A', domain: 'reader' },
    { generation: R2_GEN2, closedInstance: 'inst-B', domain: 'reader' },
    { generation: R2_GEN2, closedInstance: 'inst-C', domain: 'reader' }
  ])
  // 新代账本两条独立记录（各自幂等重放返回各自终态、零新清除）
  expect(await h.probeGen('inst-B', R2_GEN2, idB)).toMatchObject({ phase: 'committed', epoch: 1 })
  expect(await h.probeGen('inst-C', R2_GEN2, idC)).toMatchObject({ phase: 'committed', epoch: 2 })
  expect(h.evictCalls).toHaveLength(3)
})

it('F5 残留：旧代 A 迟到 stale 回执——零清除零剪枝误伤，新代 [B,C] 两账', async () => {
  const h = installRealMainBridge()
  h.setDrop('hold-stale')
  const aRound = h.commitGen('inst-A', R2_GEN)
  await settleTick()
  // 请求整体扣留：未达 main、零清除
  expect(h.mainSeen).toHaveLength(0)
  expect(h.evictCalls).toHaveLength(0)
  h.setGeneration(R2_GEN2)
  notifyGenerationSwitch(R2_GEN2)
  h.setDrop('before')
  expect(await h.commitGen('inst-B', R2_GEN2)).toMatchObject({ phase: 'failed', reason: 'scope-boundary-unconfirmed' })
  // 释放：旧代已失效→main 判 stale（零清除）；客户端只摘 A 自身条目
  h.setDrop('none')
  h.releaseHeld()
  expect(await aRound).toMatchObject({ phase: 'stale' })
  expect(h.evictCalls).toHaveLength(0) // stale 零清除
  // 新代 C 恢复：[B,C] 两账、C epoch=2（返工前 stale 迟到同样剪掉 B：仅 [C]、epoch=1）
  const cRound = await h.commitGen('inst-C', R2_GEN2)
  expect(cRound).toMatchObject({ phase: 'committed', epoch: 2 })
  // 释放时 stale 判读=A 请求迟到达 main（零清除）——到达序 [A,B,C]
  const idA = h.mainSeen[0]!.boundaryId
  const idB = h.mainSeen[1]!.boundaryId
  const idC = h.mainSeen[2]!.boundaryId
  expect(idC).not.toBe(idB)
  expect(h.mainSeen.map((r) => [r.boundaryId, r.closedInstance])).toEqual([
    [idA, 'inst-A'], [idB, 'inst-B'], [idC, 'inst-C']
  ])
  expect(h.evictCalls).toEqual([
    { generation: R2_GEN2, closedInstance: 'inst-B', domain: 'reader' },
    { generation: R2_GEN2, closedInstance: 'inst-C', domain: 'reader' }
  ])
  expect(await h.probeGen('inst-B', R2_GEN2, idB)).toMatchObject({ phase: 'committed', epoch: 1 })
  expect(await h.probeGen('inst-C', R2_GEN2, idC)).toMatchObject({ phase: 'committed', epoch: 2 })
  expect(h.evictCalls).toHaveLength(2)
})

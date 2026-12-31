/**
 * W7d/R3（单相协议）作用域边界服务（main 侧）。store 移除后 renderer 经隔离
 * IPC 提交边界，本件在同步段完成三件事：核会话代际与课题（不匹配=stale 零清
 * 除）→按来源实例等值匹配走 G 的 expire-scope 清除（双侧旧单元＋重挂资格＋
 * 截止集登记；不登记任何永久实体键）→按 boundaryId 幂等记账（同号重放返回原
 * 终态，不得重跑匹配删除后来同篇新单元）。账本随会话代际隔离，换代后旧代
 * boundaryId 一律 stale。原始删除 keys 只来自 main 内部（cause 固定 expire-
 * scope），本件不暴露通用数据库删除接口。
 * Task 4（R23）：lineage 恢复替换边界随恢复载入退役，请求只剩 reader 域——本
 * 件不做域分派，恒物化 paper 类型键与 reader 作用域。
 */
import {
  topicScopeBoundaryResSchema,
  type TopicScopeBoundaryRequest,
  type TopicScopeBoundaryResponse
} from '../../../shared/history/topic-scope-boundary'
import { singleKindKey } from '../../../shared/history/topic-entity-deps'
import type { EvictionCause, EvictionOutcome } from './topic-history-eviction'

export interface TopicScopeBoundaryPorts {
  /** 会话代际是否仍活跃（组合根接协调器 getSnapshot；不匹配即 stale）。 */
  isGenerationActive(generation: string): boolean
  /** 当前课题 id（组合根读装配面现值；不匹配即 stale——边界不跨课题清除）。 */
  currentWorkspaceId(): string
  /** F1 historyFault 锁（锁定期边界提交零清除直接 failed）。 */
  isHistoryFaulted(): boolean
  /** G 清除单口（组合根包 fault 门与异常锁；本件不直触协调器栈）。 */
  evict(generation: string, cause: EvictionCause): EvictionOutcome
  /** evict 异常时置进程级 historyFault 锁（F1 同型；登记后零清除）。 */
  markHistoryFault(): void
}

interface CommittedOutcome {
  boundaryId: string
  epoch: number
  version: number
}

/** 每会话代际一册：boundaryId→原终态；scopeId→已提交边界计数水线（epoch）。 */
interface GenerationLedger {
  outcomes: Map<string, CommittedOutcome>
  epochByScope: Map<string, number>
}

export function createTopicScopeBoundaryService(ports: TopicScopeBoundaryPorts) {
  const ledgers = new Map<string, GenerationLedger>()

  /** 换代剪枝：账本只留当前活跃代际（旧代随会话废弃，boundaryId 一律 stale）。 */
  function ledgerFor(generation: string): GenerationLedger | undefined {
    if (!ports.isGenerationActive(generation)) {
      ledgers.delete(generation)
      return undefined
    }
    for (const known of ledgers.keys()) {
      if (known !== generation && !ports.isGenerationActive(known)) ledgers.delete(known)
    }
    const existing = ledgers.get(generation)
    if (existing !== undefined) return existing
    const fresh: GenerationLedger = { outcomes: new Map(), epochByScope: new Map() }
    ledgers.set(generation, fresh)
    return fresh
  }

  /**
   * 提交边界。请求已经共享 schema 校验（preload 出站与 main 入站各解析一次；
   * 本件不设第二份校验），只有 reader 域成员。响应逐支经 schema 兜底（形状漂
   * 移在此暴露；IPC 装配返回前再校验一次）。
   */
  function apply(request: TopicScopeBoundaryRequest): TopicScopeBoundaryResponse {
    const stale = (): TopicScopeBoundaryResponse => ({
      phase: 'stale',
      boundaryId: request.boundaryId
    })
    if (request.workspaceId !== ports.currentWorkspaceId()) return stale()
    const ledger = ledgerFor(request.sessionGeneration)
    if (ledger === undefined) return stale()
    // 幂等：同 boundaryId 返回原终态（不重跑匹配——后来同篇新单元不受影响）
    const replayed = ledger.outcomes.get(request.boundaryId)
    if (replayed !== undefined) {
      return topicScopeBoundaryResSchema.parse({
        phase: 'committed',
        boundaryId: replayed.boundaryId,
        epoch: replayed.epoch,
        version: replayed.version
      })
    }
    if (ports.isHistoryFaulted()) {
      return topicScopeBoundaryResSchema.parse({
        phase: 'failed',
        boundaryId: request.boundaryId,
        reason: 'history-fault'
      })
    }
    let outcome: EvictionOutcome
    try {
      outcome = ports.evict(request.sessionGeneration, {
        kind: 'expire-scope',
        // W7 返工 F6：作用域→类型化实体键物化（Q6 单源——键正规化/相等判定单源
        // =topic-entity-deps）。Task 4（R23）：请求只剩 reader 域，本件不做域分
        // 派，恒物化 paper 键与 reader 作用域；原始删除键只来自 main 内部，
        // renderer 不传键。
        domain: 'reader',
        keys: [singleKindKey('paper', request.scopeId)],
        closedInstance: request.closedInstance
      })
    } catch (error) {
      ports.markHistoryFault()
      return topicScopeBoundaryResSchema.parse({
        phase: 'failed',
        boundaryId: request.boundaryId,
        reason: error instanceof Error ? error.message : 'scope-boundary-evict-failed'
      })
    }
    if (outcome.status === 'stale') return stale()
    const scopeKey = `${request.sessionGeneration}:${request.scopeId}`
    const previousEpoch = ledger.epochByScope.get(scopeKey) ?? 0
    const epoch = previousEpoch + 1
    ledger.epochByScope.set(scopeKey, epoch)
    const committed: CommittedOutcome = {
      boundaryId: request.boundaryId,
      epoch,
      version: outcome.version
    }
    ledger.outcomes.set(request.boundaryId, committed)
    return topicScopeBoundaryResSchema.parse({
      phase: 'committed',
      boundaryId: committed.boundaryId,
      epoch: committed.epoch,
      version: committed.version
    })
  }

  return { apply }
}

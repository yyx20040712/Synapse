/**
 * W1 课题会话历史协调器。每个活跃课题会话唯一持有栈、版本、代际和请求
 * 终态账本；SQLite 业务写仍由注入的同步事务端口执行。
 */
import { randomUUID } from 'node:crypto'
import type { FolderContext } from '../../../shared/history/folder-context'
import {
  isSameTopicHistoryRequest,
  type TextLocalReconcileJudge,
  type TopicHistoryDomainAdapter,
  type TopicHistoryEvent,
  type TopicHistoryReconcileOutcome,
  type TopicHistoryRequest,
  type TopicHistoryRequestSnapshot,
  type TopicHistoryRequestStatus,
  type TopicHistoryResponse,
  type TopicHistorySnapshot,
  type TopicHistoryTransactionPort,
  type TopicHistoryUnit
} from '../../../shared/history/topic-contract'
import { TopicHistoryStack } from './topic-history-stack'
import { runReconcileSettlement } from './topic-history-settlement'
import {
  cloneRequest,
  createDeferredResponse,
  isForwardRequest,
  isReconcileRequest,
  isFinalizeRequest,
  isTerminal,
  type TopicRequestRecord,
  type TopicSessionState
} from './topic-history-state'
import { buildResponse, finishRecord, publishSession } from './topic-history-coordinator-internals'
import { runFinalizeSettlement } from './topic-history-finalize'
import { evictInSession, topicUnitRejectionReason, type EvictionCause, type EvictionOutcome } from './topic-history-eviction'
import { runTopicDomain } from './topic-history-domain-runner'
import {
  FolderHistoryScopeError,
  inspectFolderHistory,
  type FolderHistoryFacts,
  type FolderHistoryReads
} from './folder-history-scope'

export function createTopicHistoryCoordinator(input: {
  processEpoch?: string
  domainAdapters: ReadonlyMap<TopicHistoryUnit['domain'], TopicHistoryDomainAdapter>
  withTransaction: TopicHistoryTransactionPort['withTransaction']
  /** W4 局部文本和解的标准化判定端口（reader 域实现注入；缺省拒绝和解命令）。 */
  reconcileJudge?: TextLocalReconcileJudge
  /**
   * G 投影缺口：按键清除同步段登记后的单向通知口（main→renderer 由组合根
   * 接 IPC 发送；协调器不触 webContents）。
   */
  onEvicted?: (event: { generation: string; version: number }) => void
  /**
   * W7 返工 F3：historyFault 进程锁读口（bootstrap 注入 evict 一致性故障
   * latch）。锁置位后：新请求在 submit 入口未登记拒绝；已入队未提交的请求在
   * 领域执行面（runner 任务起步/admit 放行后/事务准入）与和解/重挂队列起步
   * （F3 残留 r2）登记拒绝终态（零 SQL）；已提交账本的同号核对不受锁影响。
   */
  isHistoryFaulted?: () => boolean
  /**
   * [T6.2-D1] 工作事实读口（组合根按实际仓储活取注入；只读口，不参与
   * submit/cancel/evict 路径）。缺席=readFolderHistory 明确失败关门（合成
   * 夹具不受影响）；查询抛错原样上抛，不当无工作。
   */
  folderHistoryReads?: FolderHistoryReads
}) {
  const {
    processEpoch = randomUUID(), domainAdapters, withTransaction, reconcileJudge,
    onEvicted, isHistoryFaulted, folderHistoryReads
  } = input
  let active: TopicSessionState | undefined
  let nextGenerationNumber = 1

  function sessionFor(generation: string): TopicSessionState | undefined {
    return active?.generation === generation ? active : undefined
  }

  function response(
    generation: string,
    requestId: number,
    status: TopicHistoryResponse['status'],
    reason?: string,
    committedVersion?: number,
    unrecorded?: true,
    settledUnit?: TopicHistoryUnit,
    reconcile?: TopicHistoryReconcileOutcome
  ): TopicHistoryResponse {
    return buildResponse(
      active,
      generation,
      requestId,
      status,
      reason,
      committedVersion,
      unrecorded,
      settledUnit,
      reconcile
    )
  }

  // 领域执行整体（含注释与 G 三次准入）在 topic-history-domain-runner：
  // 协调器只保留薄转发（active 经 getter 注入，不暴露栈与 Map）。
  function runOnDomain(
    session: TopicSessionState,
    record: TopicRequestRecord,
    domain: TopicHistoryUnit['domain'],
    selectedUnit: TopicHistoryUnit
  ): Promise<void> {
    return runTopicDomain(
      { getActive: () => active, domainAdapters, withTransaction, isHistoryFaulted },
      session,
      record,
      domain,
      selectedUnit
    )
  }

  function enqueue(session: TopicSessionState, record: TopicRequestRecord): void {
    const request = record.request
    if (isForwardRequest(request)) {
      void runOnDomain(session, record, request.unit.domain, request.unit)
      return
    }
    // W4 和解命令（裁决 2）：与逆向命令同走 commandQueue 序列化；结算本体在
    // 协调器内执行（零 SQL 写），栈实际变化才递增版本并发布。
    if (isReconcileRequest(request)) {
      if (reconcileJudge === undefined) {
        finishRecord(active, session, record, 'rejected', 'reconcile-judge-missing')
        return
      }
      const previous = session.commandQueue
      const task = previous.then(async () => {
        if ((record.status as TopicHistoryRequestStatus) === 'cancelled') return
        if (!session.active) {
          finishRecord(active, session, record, 'stale', 'generation-stale')
          return
        }
        if (session.publishFault) {
          finishRecord(active, session, record, 'rejected', 'publish-fault')
          return
        }
        // W7 返工 F3 残留（r2）：锁置位后已入队未提交的和解/重挂请求在队列起
        // 步处登记拒绝终态（零 SQL——不进和解结算/重挂插回；已提交账本的同号
        // 核对不受锁影响，与逆向分支 r1 F3 同口径）。
        if (isHistoryFaulted?.() === true) {
          finishRecord(active, session, record, 'rejected', 'history-fault')
          return
        }
        let outcome
        try {
          outcome = runReconcileSettlement({ session, record, judge: reconcileJudge })
        } catch {
          finishRecord(active, session, record, 'failed', 'coordinator-error')
          return
        }
        // W5 重挂资格登记：removed 的真实锚与原载荷进入本代资格表（settlement
        // 核实消费；定稿成功清表、换代随会话废弃——主控裁决 3）。
        if (outcome.reconcile?.outcome === 'removed' && outcome.reconcile.removedUnit !== undefined) {
          session.remountGrants.set(outcome.reconcile.removedUnit.unitId, {
            anchor: outcome.reconcile.removedAnchor ?? { side: 'past', predecessorUnitId: null },
            unit: outcome.reconcile.removedUnit
          })
        }
        if (outcome.reconcile !== undefined) record.reconcile = outcome.reconcile
        if (outcome.status === 'committed' && !publishSession(session)) session.publishFault = true
        finishRecord(active, session, record, outcome.status, outcome.reason, outcome.committedVersion)
      })
      session.commandQueue = task.then(
        () => undefined,
        () => undefined
      )
      return
    }
    // W5 全局定稿（finalize-topic）：零领域写，与逆向/和解同走 commandQueue
    // 序列化；守卫与清史结算本体在 topic-history-finalize（同一同步段完成）。
    if (isFinalizeRequest(request)) {
      const previous = session.commandQueue
      const task = previous.then(async () => {
        runFinalizeSettlement(active, session, record)
      })
      session.commandQueue = task.then(
        () => undefined,
        () => undefined
      )
      return
    }
    const previous = session.commandQueue
    const task = previous.then(async () => {
      if ((record.status as TopicHistoryRequestStatus) === 'cancelled') return
      if (!session.active) {
        finishRecord(active, session, record, 'stale', 'generation-stale')
        return
      }
      if (session.publishFault) {
        finishRecord(active, session, record, 'rejected', 'publish-fault')
        return
      }
      // W7 返工 F3：锁置位后已入队未提交的逆向请求在队列起步处登记拒绝终态
      // （零 SQL——不进选顶/领域执行；已提交账本不受影响）。
      if (isHistoryFaulted?.() === true) {
        finishRecord(active, session, record, 'rejected', 'history-fault')
        return
      }
      const selected =
        request.direction === 'undo' ? session.stack.top('undo') : session.stack.top('redo')
      if (!selected || selected.unitId !== request.expectedUnitId) {
        finishRecord(active, session, record, 'rejected', 'history-top-conflict')
        return
      }
      if (request.expectedHistoryVersion !== session.version) {
        finishRecord(active, session, record, 'rejected', 'history-version-conflict')
        return
      }
      // G 三次准入之选顶面：栈顶单元命中已删键/截止实例即终态拒绝（零 SQL，
      // 不把已摘顶交领域执行；已摘顶时由上方 top/version 检查按现有顶拒绝）。
      const topRejection = topicUnitRejectionReason(session, selected)
      if (topRejection !== null) {
        finishRecord(active, session, record, 'rejected', topRejection)
        return
      }
      await runOnDomain(session, record, selected.domain, selected)
    })
    session.commandQueue = task.then(
      () => undefined,
      () => undefined
    )
  }

  function submit(
    generation: string,
    request: TopicHistoryRequest
  ): Promise<TopicHistoryResponse> {
    const session = sessionFor(generation)
    if (!session || !session.active) {
      return Promise.resolve(
        response(generation, request.requestId, 'stale', 'generation-stale')
      )
    }
    const requestId = request.requestId
    if (!Number.isSafeInteger(requestId) || requestId < 1) {
      return Promise.resolve(response(generation, requestId, 'rejected', 'invalid-request-id', undefined, true))
    }
    const existing = session.requests.get(requestId)
    if (existing) {
      if (!isSameTopicHistoryRequest(existing.request, request)) {
        return Promise.resolve(
          response(generation, requestId, 'rejected', 'request-payload-conflict', undefined, true)
        )
      }
      if (isTerminal(existing.status)) {
        return Promise.resolve(
          response(
            generation,
            requestId,
            existing.status as TopicHistoryResponse['status'],
            existing.reason,
            existing.committedVersion,
            undefined,
            existing.settledUnit
          )
        )
      }
      return existing.response.promise
    }
    if (requestId <= session.acknowledgedRequestId) {
      return Promise.resolve(response(generation, requestId, 'stale', 'request-reclaimed'))
    }
    // W7 返工 F3：锁定期新请求一律未登记拒绝（上方 existing 分支已先行放行
    // 已登记账本的同号核对——锁不遮蔽已提交事实）。
    if (isHistoryFaulted?.() === true) {
      return Promise.resolve(response(generation, requestId, 'rejected', 'history-fault', undefined, true))
    }
    const deferred = createDeferredResponse()
    const record: TopicRequestRecord = {
      request: cloneRequest(request),
      status: 'accepted',
      response: deferred
    }
    session.requests.set(requestId, record)
    enqueue(session, record)
    return deferred.promise
  }

  function cancelRequest(generation: string, requestOrId: number | TopicHistoryRequest) {
    const request = typeof requestOrId === 'number' ? null : requestOrId
    const requestId = typeof requestOrId === 'number' ? requestOrId : requestOrId.requestId
    const session = sessionFor(generation)
    if (!session || !session.active) {
      return response(generation, requestId, 'stale', 'generation-stale')
    }
    if (requestId <= session.acknowledgedRequestId) {
      return response(generation, requestId, 'stale', 'request-reclaimed')
    }
    const record = session.requests.get(requestId)
    if (record && request && !isSameTopicHistoryRequest(record.request, request)) {
      return response(generation, requestId, 'rejected', 'request-payload-conflict', undefined, true)
    }
    if (!record) {
      if (
        !request ||
        !Number.isSafeInteger(requestId) ||
        requestId < 1
      ) {
        return { ...response(generation, requestId, 'stale'), status: 'unknown' }
      }
      const cancelledRecord: TopicRequestRecord = {
        request: cloneRequest(request),
        status: 'accepted',
        response: createDeferredResponse()
      }
      session.requests.set(requestId, cancelledRecord)
      finishRecord(active, session, cancelledRecord, 'cancelled', 'before-arrival')
      return response(generation, requestId, 'cancelled', 'before-arrival')
    }
    if (isTerminal(record.status)) {
      return response(
        generation,
        requestId,
        record.status as TopicHistoryResponse['status'],
        record.reason,
        record.committedVersion
      )
    }
    if (record.status === 'executing') {
      return { ...response(generation, requestId, 'committed'), status: 'result_unknown' }
    }
    finishRecord(active, session, record, 'cancelled', 'before-dispatch')
    return response(generation, requestId, 'cancelled', 'before-dispatch')
  }
  function queryRequest(generation: string, requestId: number): TopicHistoryRequestSnapshot {
    const session = sessionFor(generation)
    const metadata = {
      generation,
      currentGeneration: active?.generation ?? '',
      currentVersion: active?.version ?? 0
    }
    if (!session || !session.active) {
      return { requestId, ...metadata, status: 'stale', reason: 'generation-stale' }
    }
    if (requestId <= session.acknowledgedRequestId) {
      return { requestId, ...metadata, status: 'stale', reason: 'request-reclaimed' }
    }
    const record = session.requests.get(requestId)
    if (!record) return { requestId, ...metadata, status: 'unknown' }
    return {
      requestId,
      ...metadata,
      status: record.status,
      ...(record.reason === undefined ? {} : { reason: record.reason }),
      ...(record.committedVersion === undefined ? {} : { committedVersion: record.committedVersion })
    }
  }
  function getSnapshot(generation: string): TopicHistorySnapshot {
    const session = sessionFor(generation)
    if (!session || !session.active) {
      return {
        status: 'stale',
        generation,
        version: 0,
        past: [],
        future: [],
        currentGeneration: active?.generation ?? '',
        currentVersion: active?.version ?? 0
      }
    }
    const stack = session.stack.snapshot()
    return {
      status: 'active',
      generation,
      version: session.version,
      past: stack.past,
      future: stack.future,
      currentGeneration: generation,
      currentVersion: session.version
    }
  }

  function acknowledgeThrough(generation: string, requestId: number): boolean {
    const session = sessionFor(generation)
    if (!session || !session.active || !Number.isSafeInteger(requestId)) return false
    if (requestId <= session.acknowledgedRequestId) return true
    for (let id = session.acknowledgedRequestId + 1; id <= requestId; id += 1) {
      const record = session.requests.get(id)
      if (!record || !isTerminal(record.status)) return false
    }
    for (let id = session.acknowledgedRequestId + 1; id <= requestId; id += 1) {
      session.requests.delete(id)
    }
    session.acknowledgedRequestId = requestId
    return true
  }

  function subscribe(
    generation: string,
    listener: (event: TopicHistoryEvent) => void
  ): { status: 'active' | 'stale'; unsubscribe: () => void } {
    const session = sessionFor(generation)
    if (!session || !session.active) return { status: 'stale', unsubscribe: () => undefined }
    session.listeners.add(listener)
    return { status: 'active', unsubscribe: () => session.listeners.delete(listener) }
  }

  function newSession(workspaceId: string) {
    if (active) {
      active.active = false
      active.stack.clear()
      active.requests.clear()
      active.listeners.clear()
    }
    const generation = `${processEpoch}:${nextGenerationNumber}`
    nextGenerationNumber += 1
    const session: TopicSessionState = {
      generation,
      active: true,
      version: 0,
      stack: new TopicHistoryStack(),
      requests: new Map(),
      acknowledgedRequestId: 0,
      commandQueue: Promise.resolve(),
      domainQueues: new Map(),
      listeners: new Set(),
      publishFault: false,
      remountGrants: new Map(),
      // G/R1：拒绝表与截止集随会话新建（换代自然抛弃旧表——不解禁旧代语义，
      // 旧代整体 stale）。
      deletedKeys: new Set(),
      expiredInstances: new Map()
    }
    active = session
    return { workspaceId, sessionGeneration: generation }
  }

  /**
   * G 按键清除薄转发（R1）：同步、先核 generation/active；栈与 Map 不出协调
   * 器。实际变化的同步段内登记拒绝表/摘资格/推进版本并发布，随后经 onEvicted
   * 单向通知（renderer 同代较新才拉权威快照）。
   */
  function evict(generation: string, cause: EvictionCause): EvictionOutcome {
    const session = sessionFor(generation)
    if (!session || !session.active) {
      return {
        status: 'stale',
        removedPastUnitIds: [],
        removedFutureUnitIds: [],
        removedGrantIds: [],
        version: 0
      }
    }
    const outcome = evictInSession(session, cause)
    if (outcome.status === 'evicted') onEvicted?.({ generation, version: outcome.version })
    return outcome
  }

  function resumePublish(generation: string) {
    const session = sessionFor(generation)
    if (!session || !session.active) return { status: 'stale' as const }
    if (!session.publishFault) return { status: 'committed' as const }
    session.publishFault = !publishSession(session)
    if (session.publishFault) return { status: 'active' as const }
    return { status: 'committed' as const }
  }

  /**
   * [T6.2-D1] 只读工作事实（判定单源=folder-history-scope；不经 IPC 写面，
   * 不装范围、不移栈、不摘资格）。失代与进程锁先拒；publishFault 与归属冲突
   * 在判定内闭合——都拒绝，不猜无工作；读口未注入=装配缺失明确失败。
   */
  function readFolderHistory(source: FolderContext): FolderHistoryFacts {
    const session = sessionFor(source.generation)
    if (!session || !session.active) {
      throw new FolderHistoryScopeError('CONFLICT', '课题历史会话不活跃，无法读取工作事实')
    }
    if (isHistoryFaulted?.() === true) {
      throw new FolderHistoryScopeError('CONFLICT', '课题历史进程锁置位，工作事实不明')
    }
    if (folderHistoryReads === undefined) {
      throw new FolderHistoryScopeError('CONFLICT', '工作事实读口未装配')
    }
    return inspectFolderHistory(session, source, folderHistoryReads)
  }

  return {
    newSession,
    submit,
    cancelRequest,
    queryRequest,
    getSnapshot,
    getAcknowledgedRequestId: (generation: string) => sessionFor(generation)?.acknowledgedRequestId,
    acknowledgeThrough,
    subscribe,
    resumePublish,
    evict,
    readFolderHistory
  }
}


/**
 * W1 课题会话历史协调器。每个活跃课题会话唯一持有栈、版本、代际和请求
 * 终态账本；SQLite 业务写仍由注入的同步事务端口执行。
 */
import { randomUUID } from 'node:crypto'
import {
  isSameTopicHistoryRequest,
  type TextLocalReconcileJudge,
  type TopicHistoryDomainAdapter,
  type TopicHistoryDomainInput,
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
import {
  prepareSettlement,
  runReconcileSettlement,
  TopicTransactionAbort,
  type PreparedTopicSettlement
} from './topic-history-settlement'
import {
  cloneRequest,
  createDeferredResponse,
  isForwardRequest,
  isReconcileRequest,
  isFinalizeRequest,
  isTerminal,
  requestCommand,
  requestUnitId,
  type TopicRequestRecord,
  type TopicSessionState
} from './topic-history-state'
import { buildResponse, finishRecord, publishSession } from './topic-history-coordinator-internals'
import { runFinalizeSettlement } from './topic-history-finalize'

export function createTopicHistoryCoordinator(input: {
  processEpoch?: string
  domainAdapters: ReadonlyMap<TopicHistoryUnit['domain'], TopicHistoryDomainAdapter>
  withTransaction: TopicHistoryTransactionPort['withTransaction']
  /** W4 局部文本和解的标准化判定端口（reader 域实现注入；缺省拒绝和解命令）。 */
  reconcileJudge?: TextLocalReconcileJudge
}) {
  const { processEpoch = randomUUID(), domainAdapters, withTransaction, reconcileJudge } = input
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

  function runOnDomain(
    session: TopicSessionState,
    record: TopicRequestRecord,
    domain: TopicHistoryUnit['domain'],
    selectedUnit: TopicHistoryUnit
  ): Promise<void> {
    const request = record.request
    // 和解/定稿命令不经领域路径（enqueue 已路由到 commandQueue）——本域执行面
    // 只收正向与逆向请求
    if (isReconcileRequest(request) || isFinalizeRequest(request)) {
      finishRecord(active, session, record, 'rejected', 'domain-scope-conflict')
      return Promise.resolve()
    }
    const adapter = domainAdapters.get(domain)
    if (!adapter) {
      finishRecord(active, session, record, 'rejected', 'domain-missing')
      return Promise.resolve()
    }
    const previous = session.domainQueues.get(domain) ?? Promise.resolve()
    const task = previous.then(async () => {
      if ((record.status as TopicHistoryRequestStatus) === 'cancelled') return
      if (!session.active) {
        finishRecord(active, session, record, 'stale', 'generation-stale')
        return
      }
      const reverseCommand = !isForwardRequest(request)
      if (reverseCommand && session.publishFault) {
        finishRecord(active, session, record, 'rejected', 'publish-fault')
        return
      }
      try {
        await adapter.admit(request)
      } catch {
        if (session.active) finishRecord(active, session, record, 'failed', 'admit-failed')
        else finishRecord(active, session, record, 'stale', 'generation-stale')
        return
      }
      if ((record.status as TopicHistoryRequestStatus) === 'cancelled') return
      if (!session.active) {
        finishRecord(active, session, record, 'stale', 'generation-stale')
        return
      }
      if (reverseCommand && session.publishFault) {
        finishRecord(active, session, record, 'rejected', 'publish-fault')
        return
      }

      const direction = isForwardRequest(request) ? 'forward' : request.direction
      const expectedId = isForwardRequest(request) ? request.unit.unitId : request.expectedUnitId
      const expectedVersion = isForwardRequest(request) ? session.version : request.expectedHistoryVersion

      record.status = 'executing'
      const domainInput: TopicHistoryDomainInput = {
        sessionGeneration: session.generation,
        requestId: request.requestId,
        direction,
        command: requestCommand(request),
        unitId: requestUnitId(request),
        selectedUnit,
        unit: isForwardRequest(request) ? request.unit.forward : null,
        expectedHistoryVersion: expectedVersion,
        relatedUnits: [
          ...session.stack.snapshot().past,
          ...session.stack.snapshot().future
        ].filter((unit) =>
          unit.domain === domain &&
          unit.unitId !== (selectedUnit?.unitId ?? '') &&
          unit.scopeId.length === (selectedUnit?.scopeId.length ?? 0) &&
          unit.scopeId.every((value, index) => value === selectedUnit?.scopeId[index])
        )
      }
      let settlement: PreparedTopicSettlement
      try {
        settlement = withTransaction(() => {
          if (!isForwardRequest(request)) {
            const currentTop = session.stack.top(request.direction)
            if (currentTop?.unitId !== expectedId) {
              throw new TopicTransactionAbort({ kind: 'rejected', reason: 'history-top-conflict' })
            }
            if (expectedVersion !== session.version) {
              throw new TopicTransactionAbort({ kind: 'rejected', reason: 'history-version-conflict' })
            }
          }
          const result = adapter.execute(domainInput)
          if (result.kind !== 'committed') throw new TopicTransactionAbort(result)
          return prepareSettlement(domain, domainInput, result, session.stack)
        })
      } catch (error) {
        const result = error instanceof TopicTransactionAbort ? error.result : undefined
        if (result?.kind === 'noop') finishRecord(active, session, record, 'no_change', result.reason)
        else if (result?.kind === 'rejected') finishRecord(active, session, record, 'rejected', result.reason)
        else finishRecord(active, session, record, 'failed', 'rolled-back')
        return
      }

      session.stack.replaceUnits(settlement.dependencyById)
      if (settlement.direction === 'forward') session.stack.pushForward(settlement.settlementUnit)
      else if (settlement.direction === 'undo') session.stack.settleUndo(settlement.settlementUnit)
      else session.stack.settleRedo(settlement.settlementUnit)
      session.version += 1
      record.settledUnit = settlement.settlementUnit
      finishRecord(active, session, record, 'committed', undefined, session.version)
      if (!publishSession(session)) session.publishFault = true
    })
    session.domainQueues.set(
      domain,
      task.then(
        () => undefined,
        () => {
          if (!isTerminal(record.status)) {
            finishRecord(active, session, record, 'failed', 'coordinator-error')
          }
        }
      )
    )
    return task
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
      remountGrants: new Map()
    }
    active = session
    return { workspaceId, sessionGeneration: generation }
  }

  function resumePublish(generation: string) {
    const session = sessionFor(generation)
    if (!session || !session.active) return { status: 'stale' as const }
    if (!session.publishFault) return { status: 'committed' as const }
    session.publishFault = !publishSession(session)
    if (session.publishFault) return { status: 'active' as const }
    return { status: 'committed' as const }
  }

  return {
    newSession,
    submit,
    cancelRequest,
    queryRequest,
    getSnapshot,
    acknowledgeThrough,
    subscribe,
    resumePublish
  }
}


/**
 * Task 5/D 夹具桥（reader-scope-world.tsx 的传输/闸门单源）：
 * - 七方法隔离桥（`start/submit/snapshot/acknowledge/cancel/scopeBoundary/onEvicted`）
 *   按 shared schema 透传，submit/snapshot/cancel/ack 直连真实协调器，scopeBoundary
 *   包真实 createTopicScopeBoundaryService（到达→委托→真实结果→交付逐段留痕）。
 * - 一次性闸门：hold* 返回句柄，await reached 即证明命中；release() 放行；不靠定时器。
 *   关页边界闸（before-delegate/after-result）与提交回执闸（before-main/after-commit）、
 *   读顶快照闸分账——提交回执不是关页回执，evicted 事件也不是边界响应交付。
 * - onEvicted 订阅表承载组合根接线（installTopicLifecycleEvictions），事件经 schema 校验后
 *   向订阅者广播。
 */
import {
  topicHistoryAckReqSchema,
  topicHistoryCancelReqSchema,
  topicHistoryCancelResSchema,
  topicHistoryEvictedEventSchema,
  topicHistoryResponseSchema,
  topicHistorySnapshotReqSchema,
  topicHistorySnapshotSchema,
  topicHistoryStartResSchema,
  topicHistorySubmitReqSchema,
  type TopicHistoryEvictedEvent,
  type TopicHistoryIsolationApi
} from '../../../src/shared/history/topic-isolation-surface'
import {
  topicScopeBoundaryReqSchema,
  topicScopeBoundaryResSchema,
  type TopicScopeBoundaryRequest,
  type TopicScopeBoundaryResponse
} from '../../../src/shared/history/topic-scope-boundary'
import type {
  TopicHistoryRequest,
  TopicHistoryResponse,
  TopicHistorySnapshot
} from '../../../src/shared/history/topic-contract'

export type BoundaryGateStage = 'before-delegate' | 'after-result'
export type SubmitGateStage = 'before-main' | 'after-commit'

export interface HoldHandle<T> {
  /** 闸门实际命中并挂起时以当前记录兑现（未命中不兑现）。 */
  readonly reached: Promise<T>
  /** 闸门是否已被本次请求认领（命中）。 */
  matched(): boolean
  /** 放行；幂等。 */
  release(): void
}

export interface BoundaryCallRecord {
  readonly index: number
  readonly workspaceId: string
  readonly generation: string
  readonly paperId: string
  readonly closedInstance: string
  readonly boundaryId: string
  readonly domain: 'reader'
  readonly request: TopicScopeBoundaryRequest
  arrivedSeq: number
  heldAt: BoundaryGateStage | null
  delegatedSeq: number | null
  result: TopicScopeBoundaryResponse | null
  resultSeq: number | null
  deliveredSeq: number | null
}

export interface EvictedEventRecord {
  readonly seq: number
  readonly generation: string
  readonly version: number
  readonly listenerCount: number
}

export interface SubmitCallRecord {
  readonly index: number
  readonly generation: string
  readonly requestId: number
  readonly kind: 'unit' | 'reverse' | 'reconcile' | 'finalize'
  readonly domain: string | null
  readonly command: string | null
  readonly direction: 'undo' | 'redo' | null
  readonly scopeId: readonly string[]
  readonly unitId: string | null
  readonly originInstance: string | null
  readonly expectedUnitId: string | null
  readonly expectedHistoryVersion: number | null
  arrivedSeq: number
  heldAt: SubmitGateStage | null
  mainStartSeq: number | null
  mainDoneSeq: number | null
  mainResultStatus: string | null
  mainResultReason: string | null
  committedVersion: number | null
  deliveredSeq: number | null
  transportError: string | null
}

export interface SubmitFailureArm {
  hits(): number
  clear(): void
}

export interface SnapshotCallRecord {
  readonly index: number
  readonly generation: string
  arrivedSeq: number
  status: 'active' | 'stale' | null
  version: number | null
  pastCount: number | null
  futureCount: number | null
  held: boolean
  deliveredSeq: number | null
}

export interface CancelCallRecord {
  readonly index: number
  readonly seq: number
  readonly requestId: number
  readonly status: string
  readonly unrecorded: boolean
  readonly currentVersion: number
}

export interface AckCallRecord {
  readonly index: number
  readonly seq: number
  readonly generation: string
  readonly requestId: number
  readonly ok: boolean
}

export interface EvictedHub {
  emit(event: TopicHistoryEvictedEvent): void
  subscribe(listener: (event: TopicHistoryEvictedEvent) => void): () => void
  records(): readonly EvictedEventRecord[]
  listenerCount(): number
}

/** 事件表：main onEvicted 单一出口（与 sendTopicHistoryEvicted 同 schema 兜底）。 */
export function createEvictedHub(): EvictedHub {
  const listeners = new Set<(event: TopicHistoryEvictedEvent) => void>()
  const log: EvictedEventRecord[] = []
  let seq = 0
  return {
    emit(raw) {
      const event = topicHistoryEvictedEventSchema.parse(raw)
      seq += 1
      log.push({ seq, generation: event.generation, version: event.version, listenerCount: listeners.size })
      for (const listener of [...listeners]) listener(event)
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    records: () => log,
    listenerCount: () => listeners.size
  }
}

/** 真实协调器最小端口（组合根装配件结构子集）。 */
export interface ReaderScopeCoordinatorPort {
  submit(generation: string, request: TopicHistoryRequest): Promise<TopicHistoryResponse>
  getSnapshot(generation: string): TopicHistorySnapshot
  getAcknowledgedRequestId(generation: string): number | undefined
  acknowledgeThrough(generation: string, requestId: number): boolean
  cancelRequest(generation: string, requestOrId: number | TopicHistoryRequest): unknown
}

export interface CreateReaderScopeBridgeInput {
  workspaceId: string
  generation(): string
  coordinator: ReaderScopeCoordinatorPort
  /** 真实 createTopicScopeBoundaryService(...).apply */
  scopeBoundary(request: TopicScopeBoundaryRequest): TopicScopeBoundaryResponse
  evicted: EvictedHub
}

export type BoundaryMatch = (record: Readonly<BoundaryCallRecord>) => boolean
export type SubmitMatch = (record: Readonly<SubmitCallRecord>) => boolean
export type SnapshotMatch = (record: Readonly<SnapshotCallRecord>) => boolean

export interface ReaderScopeBridge {
  readonly api: TopicHistoryIsolationApi
  boundaryCalls(): readonly BoundaryCallRecord[]
  holdBoundary(stage: BoundaryGateStage, match?: BoundaryMatch): HoldHandle<BoundaryCallRecord>
  evictedEvents(): readonly EvictedEventRecord[]
  submitCalls(): readonly SubmitCallRecord[]
  reverseSubmits(): SubmitCallRecord[]
  unitSubmits(): SubmitCallRecord[]
  holdSubmit(stage: SubmitGateStage, match?: SubmitMatch): HoldHandle<SubmitCallRecord>
  /** 委托前传输硬失败注入（命中计次；命中记录 transportError 并抛出，客户端按既有重试语义重交）。 */
  failSubmit(match: SubmitMatch, message?: string): SubmitFailureArm
  snapshotCalls(): readonly SnapshotCallRecord[]
  holdSnapshot(match?: SnapshotMatch): HoldHandle<SnapshotCallRecord>
  cancelCalls(): readonly CancelCallRecord[]
  acknowledgeCalls(): readonly AckCallRecord[]
  startCount(): number
  listenerCount(): number
  releaseAllHolds(): void
}

interface GateEntry<T> {
  match: (record: T) => boolean
  claimed: boolean
  markReached(record: T): void
  readonly released: Promise<void>
  release(): void
}

function armGate<T>(list: GateEntry<T>[], match?: (record: T) => boolean): HoldHandle<T> {
  let markReached!: (record: T) => void
  const reached = new Promise<T>((resolve) => { markReached = resolve })
  let release!: () => void
  const released = new Promise<void>((resolve) => { release = resolve })
  const entry: GateEntry<T> = {
    match: match ?? (() => true),
    claimed: false,
    markReached,
    released,
    release: () => release()
  }
  list.push(entry)
  return { reached, matched: () => entry.claimed, release: () => entry.release() }
}

async function awaitGate<T>(list: GateEntry<T>[], record: T, onHold: () => void): Promise<void> {
  const gate = list.find((candidate) => !candidate.claimed && candidate.match(record))
  if (gate === undefined) return
  gate.claimed = true
  onHold()
  gate.markReached(record)
  await gate.released
}

function requestShape(request: TopicHistoryRequest): Pick<SubmitCallRecord,
  'kind' | 'domain' | 'command' | 'direction' | 'scopeId' | 'unitId' | 'originInstance' | 'expectedUnitId' | 'expectedHistoryVersion'> {
  if ('unit' in request) {
    return {
      kind: 'unit', domain: request.unit.domain, command: request.unit.command, direction: null,
      scopeId: [...request.unit.scopeId], unitId: request.unit.unitId,
      originInstance: request.originInstance ?? null, expectedUnitId: null, expectedHistoryVersion: null
    }
  }
  if ('direction' in request) {
    return {
      kind: 'reverse', domain: null, command: null, direction: request.direction, scopeId: [],
      unitId: null, originInstance: request.originInstance ?? null,
      expectedUnitId: request.expectedUnitId, expectedHistoryVersion: request.expectedHistoryVersion
    }
  }
  if ('reconcile' in request) {
    return {
      kind: 'reconcile', domain: 'reader', command: request.reconcile.kind, direction: null,
      scopeId: [request.reconcile.paperId], unitId: null, originInstance: null,
      expectedUnitId: null, expectedHistoryVersion: request.reconcile.expectedHistoryVersion
    }
  }
  return {
    kind: 'finalize', domain: null, command: request.finalize.kind, direction: null, scopeId: [],
    unitId: null, originInstance: null, expectedUnitId: null,
    expectedHistoryVersion: request.finalize.expectedHistoryVersion
  }
}

export function createReaderScopeBridge(input: CreateReaderScopeBridgeInput): ReaderScopeBridge {
  const { workspaceId, generation, coordinator, scopeBoundary, evicted } = input
  let seq = 0
  const tick = (): number => ++seq
  const boundaryLog: BoundaryCallRecord[] = []
  const submitLog: SubmitCallRecord[] = []
  const snapshotLog: SnapshotCallRecord[] = []
  const cancelLog: CancelCallRecord[] = []
  const ackLog: AckCallRecord[] = []
  let startCountValue = 0
  const boundaryGates: Record<BoundaryGateStage, GateEntry<BoundaryCallRecord>[]> = {
    'before-delegate': [], 'after-result': []
  }
  const submitGates: Record<SubmitGateStage, GateEntry<SubmitCallRecord>[]> = {
    'before-main': [], 'after-commit': []
  }
  const snapshotGates: GateEntry<SnapshotCallRecord>[] = []
  let submitFailure: { match: SubmitMatch; message: string; hits: number } | null = null

  const api: TopicHistoryIsolationApi = {
    async start() {
      startCountValue += 1
      const gen = generation()
      const data = topicHistoryStartResSchema.parse({
        workspaceId,
        acknowledgedRequestId: coordinator.getAcknowledgedRequestId(gen) ?? 0,
        snapshot: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(gen))
      })
      return { ok: true as const, data }
    },
    async submit(req) {
      // 请求按生产 main 入站同 schema 校验（缺字段/旧形状在此暴露，不静默放行）。
      topicHistorySubmitReqSchema.parse(req)
      const record: SubmitCallRecord = {
        index: submitLog.length, generation: req.generation, requestId: req.request.requestId,
        ...requestShape(req.request), arrivedSeq: tick(), heldAt: null, mainStartSeq: null, mainDoneSeq: null,
        mainResultStatus: null, mainResultReason: null, committedVersion: null,
        deliveredSeq: null, transportError: null
      }
      submitLog.push(record)
      await awaitGate(submitGates['before-main'], record, () => { record.heldAt = 'before-main' })
      if (submitFailure !== null && submitFailure.match(record)) {
        submitFailure.hits += 1
        record.transportError = submitFailure.message
        throw new Error(submitFailure.message)
      }
      record.mainStartSeq = tick()
      let response: ReturnType<typeof topicHistoryResponseSchema.parse>
      try {
        response = topicHistoryResponseSchema.parse(await coordinator.submit(req.generation, req.request))
      } catch (error) {
        record.transportError = error instanceof Error ? error.message : String(error)
        throw error
      }
      record.mainDoneSeq = tick()
      record.mainResultStatus = response.status
      record.mainResultReason = response.reason ?? null
      record.committedVersion = response.committedVersion ?? null
      await awaitGate(submitGates['after-commit'], record, () => { record.heldAt = 'after-commit' })
      record.deliveredSeq = tick()
      return { ok: true as const, data: response }
    },
    async snapshot(rawReq) {
      const req = topicHistorySnapshotReqSchema.parse(rawReq)
      const record: SnapshotCallRecord = {
        index: snapshotLog.length, generation: req.generation, arrivedSeq: tick(),
        status: null, version: null, pastCount: null, futureCount: null, held: false, deliveredSeq: null
      }
      snapshotLog.push(record)
      const snapshot = topicHistorySnapshotSchema.parse(coordinator.getSnapshot(req.generation))
      record.status = snapshot.status
      record.version = snapshot.version
      record.pastCount = snapshot.past.length
      record.futureCount = snapshot.future.length
      await awaitGate(snapshotGates, record, () => { record.held = true })
      record.deliveredSeq = tick()
      return { ok: true as const, data: snapshot }
    },
    async acknowledge(rawReq) {
      const req = topicHistoryAckReqSchema.parse(rawReq)
      const ok = coordinator.acknowledgeThrough(req.generation, req.requestId)
      ackLog.push({ index: ackLog.length, seq: tick(), generation: req.generation, requestId: req.requestId, ok })
      return { ok: true as const, data: { ok } }
    },
    async cancel(rawReq) {
      const req = topicHistoryCancelReqSchema.parse(rawReq)
      const response = topicHistoryCancelResSchema.parse(
        coordinator.cancelRequest(req.generation, req.request as TopicHistoryRequest)
      )
      cancelLog.push({
        index: cancelLog.length, seq: tick(), requestId: response.requestId, status: response.status,
        unrecorded: response.unrecorded === true, currentVersion: response.currentVersion
      })
      return { ok: true as const, data: response }
    },
    async scopeBoundary(rawReq) {
      const req = topicScopeBoundaryReqSchema.parse(rawReq)
      const record: BoundaryCallRecord = {
        index: boundaryLog.length, workspaceId: req.workspaceId, generation: req.sessionGeneration,
        paperId: req.scopeId, closedInstance: req.closedInstance, boundaryId: req.boundaryId,
        domain: req.domain, request: req, arrivedSeq: tick(), heldAt: null,
        delegatedSeq: null, result: null, resultSeq: null, deliveredSeq: null
      }
      boundaryLog.push(record)
      await awaitGate(boundaryGates['before-delegate'], record, () => { record.heldAt = 'before-delegate' })
      record.delegatedSeq = tick()
      const data = topicScopeBoundaryResSchema.parse(scopeBoundary(req))
      record.result = data
      record.resultSeq = tick()
      await awaitGate(boundaryGates['after-result'], record, () => { record.heldAt = 'after-result' })
      record.deliveredSeq = tick()
      return { ok: true as const, data }
    },
    onEvicted(listener) {
      return evicted.subscribe(listener)
    }
  }
  window.apiHistoryIsolation = api
  return {
    api,
    boundaryCalls: () => boundaryLog,
    holdBoundary: (stage, match) => armGate(boundaryGates[stage], match),
    evictedEvents: () => evicted.records(),
    submitCalls: () => submitLog,
    reverseSubmits: () => submitLog.filter((call) => call.kind === 'reverse'),
    unitSubmits: () => submitLog.filter((call) => call.kind === 'unit'),
    holdSubmit: (stage, match) => armGate(submitGates[stage], match),
    failSubmit(match, message = 'transport-failure-injected') {
      const state = { match, message, hits: 0 }
      submitFailure = state
      return { hits: () => state.hits, clear: () => { if (submitFailure === state) submitFailure = null } }
    },
    snapshotCalls: () => snapshotLog,
    holdSnapshot: (match) => armGate(snapshotGates, match),
    cancelCalls: () => cancelLog,
    acknowledgeCalls: () => ackLog,
    startCount: () => startCountValue,
    listenerCount: () => evicted.listenerCount(),
    releaseAllHolds() {
      for (const gates of Object.values(boundaryGates)) for (const gate of gates) gate.release()
      for (const gates of Object.values(submitGates)) for (const gate of gates) gate.release()
      for (const gate of snapshotGates) gate.release()
    }
  }
}

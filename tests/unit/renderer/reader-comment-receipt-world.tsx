/**
 * Task 5 / BR 私有测试世界（新增件，非测试件）：批注 comment 保存原请求核实。
 *
 * 复用 B 私有世界（真实 AnnotationPopups / ReaderToolbarCommands / W1 协调器 /
 * 内存 SQLite），只在其桥外再加一层观测与故障：
 * - 提交/取消/确认全量桥记录（含完整 request 信封、unitId、冻结前后正文、终态）；
 * - 原号核实链路故障：到达前断、执行后丢回执、取消通信断线、取消未登记响应；
 * - window.api.reader.listAnnotations 接真实 repos（回显权威行核实可用）；
 * - 全局定稿入口（下一轮真实封口）及逐用例定稿状态复位。
 * 不改 B 私有夹具本体；不引用尚未存在的产品模块，使旧实现上也能加载并按
 * 业务断言跑红。
 */
import { act } from 'react'
import { vi } from 'vitest'
import { beginDetachedSaveWorld, type DetachedSaveWorld } from './reader-save-detached-world'
import { repos } from '../../utils/w4-isolation-fixture'
import { topicHistoryCancelResSchema } from '../../../src/shared/history/topic-isolation-surface'
import type { TopicHistoryRequest } from '../../../src/shared/history/topic-contract'
import {
  resetTopicFinalizeCoordinatorForTests,
  runTopicGlobalFinalize,
  type TopicFinalizeOutcome
} from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { resetTopicFinalizeViewForTests } from '../../../src/renderer/app/topic-finalize/result-store'
import { resetTopicFinalizeBoundaryForTests } from '../../../src/renderer/shared/history/topic-finalize-boundary'

type Envelope = { generation: string; request: TopicHistoryRequest }

export interface ReceiptFacts {
  requestId: number
  generation: string
  command: string
  annotationId: string
  comment: string
  beforeComment: string
  afterComment: string
  unitId: string
  originInstance: string
}

export interface ReceiptSubmitRecord extends ReceiptFacts {
  request: Envelope
  transport: 'delivered' | 'before-main-drop' | 'after-main-drop'
  reply: string
  reason: string | null
  committedVersion: number | null
  settledUnitId: string | null
}

export interface ReceiptCancelRecord extends ReceiptFacts {
  request: Envelope
  transport: 'delivered' | 'cancel-down'
  status: string
  reason: string | null
  unrecorded: boolean
  committedVersion: number | null
}

export interface ReceiptAckRecord {
  requestId: number
  ok: boolean
}

export interface ReceiptLog {
  submits: ReceiptSubmitRecord[]
  cancels: ReceiptCancelRecord[]
  acks: ReceiptAckRecord[]
  events: string[]
}

export interface ReceiptFaultsPatch {
  beforeMain?: number
  afterMain?: number
  annotationId?: string | null
  cancelDown?: number
  cancelUnrecorded?: number
}

export interface ReceiptFaults {
  beforeMain: number
  afterMain: number
  annotationId: string | null
  cancelDown: number
  cancelUnrecorded: number
}

export interface ReceiptWorld extends Omit<DetachedSaveWorld, 'log' | 'setFaults' | 'dispose'> {
  readonly log: ReceiptLog
  readonly faults: ReceiptFaults
  setFaults(next: ReceiptFaultsPatch): void
  recover(): void
  finalize(): Promise<TopicFinalizeOutcome>
  dispose(): Promise<void>
}

function cloneEnvelope(req: Envelope): Envelope {
  return structuredClone(req)
}

/** 从完整请求信封读取业务字段（不改请求；只读快照）。 */
function factsOf(req: Envelope): ReceiptFacts {
  const body = req.request as unknown as {
    requestId: number
    originInstance?: unknown
    unit?: {
      command?: unknown
      unitId?: unknown
      forward?: {
        annotationId?: unknown
        before?: { comment?: unknown }
        after?: { comment?: unknown }
      }
    }
    direction?: unknown
    reconcile?: unknown
    finalize?: { kind: string }
  }
  const unit = body.unit
  const command = typeof unit?.command === 'string'
    ? unit.command
    : body.finalize !== undefined ? body.finalize.kind
      : body.direction !== undefined ? 'reverse'
        : body.reconcile !== undefined ? 'reconcile' : 'other'
  const annotationId = typeof unit?.forward?.annotationId === 'string' ? unit.forward.annotationId : ''
  const beforeComment = typeof unit?.forward?.before?.comment === 'string' ? unit.forward.before.comment : ''
  const afterComment = typeof unit?.forward?.after?.comment === 'string' ? unit.forward.after.comment : ''
  return {
    requestId: body.requestId,
    generation: req.generation,
    command,
    annotationId,
    comment: afterComment,
    beforeComment,
    afterComment,
    unitId: typeof unit?.unitId === 'string' ? unit.unitId : '',
    originInstance: typeof body.originInstance === 'string' ? body.originInstance : ''
  }
}

async function flushMicrotasks(turns = 200): Promise<void> {
  for (let i = 0; i < turns; i += 1) await Promise.resolve()
}

interface WindowApiShape {
  reader?: Record<string, unknown>
  [key: string]: unknown
}

export function beginReceiptWorld(): ReceiptWorld {
  resetTopicFinalizeCoordinatorForTests()
  resetTopicFinalizeViewForTests()
  resetTopicFinalizeBoundaryForTests()
  const base = beginDetachedSaveWorld()
  const log: ReceiptLog = { submits: [], cancels: [], acks: [], events: [] }
  const faults: ReceiptFaults = {
    beforeMain: 0,
    afterMain: 0,
    annotationId: null,
    cancelDown: 0,
    cancelUnrecorded: 0
  }
  const win = window as unknown as { api?: WindowApiShape }
  const previousApi = win.api
  win.api = {
    ...(previousApi ?? {}),
    reader: {
      ...(previousApi?.reader ?? {}),
      listAnnotations: async (req: { paperId: string }) => ({
        ok: true as const,
        data: repos.annotations.listByPaper(req.paperId)
      })
    }
  }

  const bridge = window.apiHistoryIsolation!
  const baseSubmit = bridge.submit.bind(bridge)
  const baseCancel = bridge.cancel.bind(bridge)
  const baseAck = bridge.acknowledge.bind(bridge)

  bridge.submit = async (req) => {
    const facts = factsOf(req)
    const record: ReceiptSubmitRecord = {
      ...facts,
      request: cloneEnvelope(req),
      transport: 'delivered',
      reply: 'unknown',
      reason: null,
      committedVersion: null,
      settledUnitId: null
    }
    log.submits.push(record)
    log.events.push(`submit:${facts.requestId}`)
    const isComment = facts.command === 'annotation-comment-save'
    const faulted = isComment && (faults.annotationId === null || faults.annotationId === facts.annotationId)
    if (faulted && faults.beforeMain > 0) {
      faults.beforeMain -= 1
      record.transport = 'before-main-drop'
      record.reply = 'not-delivered'
      throw new Error('t5r-before-main-drop')
    }
    let result: Awaited<ReturnType<typeof baseSubmit>>
    try {
      result = await baseSubmit(req)
    } catch (error) {
      record.reply = 'error'
      throw error
    }
    if (result.ok) {
      const data = result.data
      record.reply = data.status
      record.reason = data.reason ?? null
      record.committedVersion = data.committedVersion ?? null
      record.settledUnitId = data.settledUnit?.unitId ?? null
    } else {
      record.reply = `error:${result.error.code}`
    }
    if (faulted && faults.afterMain > 0) {
      faults.afterMain -= 1
      record.transport = 'after-main-drop'
      throw new Error('t5r-after-main-drop')
    }
    return result
  }

  bridge.cancel = async (req) => {
    const facts = factsOf(req)
    const record: ReceiptCancelRecord = {
      ...facts,
      request: cloneEnvelope(req),
      transport: 'delivered',
      status: 'unknown',
      reason: null,
      unrecorded: false,
      committedVersion: null
    }
    log.cancels.push(record)
    log.events.push(`cancel:${facts.requestId}`)
    if (faults.cancelDown > 0) {
      faults.cancelDown -= 1
      record.transport = 'cancel-down'
      record.status = 'error'
      throw new Error('t5r-cancel-down')
    }
    if (faults.cancelUnrecorded > 0) {
      faults.cancelUnrecorded -= 1
      const data = topicHistoryCancelResSchema.parse({
        generation: req.generation,
        requestId: req.request.requestId,
        status: 'rejected',
        reason: 'request-payload-conflict',
        unrecorded: true,
        currentGeneration: req.generation,
        currentVersion: 0
      })
      record.status = data.status
      record.reason = data.reason ?? null
      record.unrecorded = data.unrecorded === true
      return { ok: true as const, data }
    }
    const result = await baseCancel(req)
    if (result.ok) {
      record.status = result.data.status
      record.reason = result.data.reason ?? null
      record.unrecorded = result.data.unrecorded === true
      record.committedVersion = result.data.committedVersion ?? null
    } else {
      record.status = `error:${result.error.code}`
    }
    return result
  }

  bridge.acknowledge = async (req) => {
    const result = await baseAck(req)
    log.acks.push({ requestId: req.requestId, ok: result.ok ? result.data.ok : false })
    log.events.push(`ack:${req.requestId}`)
    return result
  }

  const world: ReceiptWorld = {
    ...base,
    log,
    faults,
    setFaults(next) {
      if (next.beforeMain !== undefined) faults.beforeMain = next.beforeMain
      if (next.afterMain !== undefined) faults.afterMain = next.afterMain
      if (next.annotationId !== undefined) faults.annotationId = next.annotationId
      if (next.cancelDown !== undefined) faults.cancelDown = next.cancelDown
      if (next.cancelUnrecorded !== undefined) faults.cancelUnrecorded = next.cancelUnrecorded
    },
    recover() {
      faults.beforeMain = 0
      faults.afterMain = 0
      faults.cancelDown = 0
      faults.cancelUnrecorded = 0
      faults.annotationId = null
    },
    async finalize() {
      let outcome: TopicFinalizeOutcome = { outcome: 'busy' }
      await act(async () => {
        const flight = runTopicGlobalFinalize()
        await flushMicrotasks()
        await vi.advanceTimersByTimeAsync(150)
        outcome = await flight
        await flushMicrotasks()
      })
      return outcome
    },
    async dispose() {
      faults.beforeMain = 0
      faults.afterMain = 0
      faults.cancelDown = 0
      faults.cancelUnrecorded = 0
      faults.annotationId = null
      resetTopicFinalizeCoordinatorForTests()
      await base.dispose()
      resetTopicFinalizeViewForTests()
      resetTopicFinalizeBoundaryForTests()
      if (previousApi === undefined) delete win.api
      else win.api = previousApi
    }
  }
  return world
}

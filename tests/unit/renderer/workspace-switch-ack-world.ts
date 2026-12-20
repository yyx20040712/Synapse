/**
 * [F-FOLDERFLOW-01] workspace-switch-ack 测试夹具（同前缀测试件共用；非测试件）。
 *
 * 严格桥（window.apiHistoryIsolation）可编排世界：提交按请求号幂等共享终态、
 * ACK 行为按调用序脚本化（ok/fail/hold）、权威快照可按调用序指定一次读失败、
 * 只读 start 可覆盖核实输入或按调用序挂起。断言面全部经既有出口：
 * prepareWorkspaceSwitch 真实入口、桥调用记录、投影公开读面
 * （queryRequest/continuousAcknowledgementRequestId）、toast-store
 * 直连 spy（makeApiStub 注入）。不 import 被测新增件（红证相位零依赖）。
 * [T6.3-B] 已核活动夹经 renderer-fixture-folder 装配：每例重装、用后 teardown 复位。
 */
import { expect, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'
import { installFixtureFolder, resetFixtureFolder } from '../../utils/renderer-fixture-folder'
import {
  topicHistoryResponseSchema,
  topicHistorySnapshotSchema
} from '../../../src/shared/history/topic-isolation-surface'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import {
  configureReaderHistoryBackend,
  setReaderHistoryWorkspaceId
} from '../../../src/renderer/shared/history/reader-history-backend'
import {
  peekTopicHistorySession,
  resetTopicHistoryClientForTests
} from '../../../src/renderer/shared/history/topic-history-client'
import { resetTopicFinalizeIntentsForTests } from '../../../src/renderer/shared/history/topic-finalize-intent-registry'
import { resetTopicFinalizeCoordinatorForTests } from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { resetTopicFinalizeViewForTests } from '../../../src/renderer/app/topic-finalize/result-store'
import { installNoteTopicBridge } from '../../../src/renderer/shared/history/note-topic-ports'
import { resetNoteTopicWriteForTests } from '../../../src/renderer/features/notes/notes-topic-write'

const notesGetSpy = vi.fn()
export const workspaceSwitchSpy = vi.fn()
const stubApi = makeApiStub({
  notes: { get: notesGetSpy },
  workspaces: { switch: workspaceSwitchSpy }
})
void stubApi

/** ACK 行为步：ok=主端确认成功；fail=主端回执 not-ok（水位不动）；hold=挂起待放行。 */
type AckStep = 'ok' | 'fail' | 'hold'

export interface AckWorldState {
  generation: string
  /** 业务历史版本（每次新请求 committed +1；同号幂等不增）。 */
  version: number
  /** ACK 调用记录（requestId 序列——「不代确认/恰一补 ACK/不越号」的观察面）。 */
  ackCalls: number[]
  /** cancel 调用记录（requestId 序列——「不补空取消」的观察面）。 */
  cancelCalls: number[]
  /** 只读 start 调用数（含首次绑定；补核实读=额外增量）。 */
  startCalls: number
  submitRequestIds: number[]
  ackScript: AckStep[]
  ackDefault: AckStep
  heldAcks: Array<(ok: boolean) => void>
  startHoldFromCall: number | null
  heldStarts: Array<() => void>
  submitThrowOnce: boolean
  startOverride: null | {
    workspaceId?: string
    generation?: string
    status?: 'active' | 'stale'
    acknowledgedRequestId?: number
    malformed?: boolean
    throws?: boolean
  }
  /** startOverride 生效的起始调用序（1=首次绑定；补核实读为第 2 次——设 2 使绑定不受污染）。 */
  startOverrideFromCall: number | null
  /** 权威快照按调用序失败一次的序号（null=不失败；定稿首次权威核实读=第 2 次快照调用）。 */
  snapshotFailOnCall: number | null
  snapshotCalls: number
  /** 主端确认末号 H（ack ok 即记账——start 默认回它）。 */
  confirmedThrough: number
  committedByRequestId: Map<number, unknown>
}

export const world: AckWorldState = {
  generation: 'ack-switch:1',
  version: 0,
  ackCalls: [],
  cancelCalls: [],
  startCalls: 0,
  submitRequestIds: [],
  ackScript: [],
  ackDefault: 'ok',
  heldAcks: [],
  startHoldFromCall: null,
  heldStarts: [],
  submitThrowOnce: false,
  startOverride: null,
  startOverrideFromCall: null,
  snapshotFailOnCall: null,
  snapshotCalls: 0,
  confirmedThrough: 0,
  committedByRequestId: new Map()
}

function snapshotOf(version: number, generation: string, status: 'active' | 'stale') {
  return topicHistorySnapshotSchema.parse({
    status, generation, version, past: [], future: [],
    currentGeneration: generation, currentVersion: version
  })
}

function installAckWorldBridge(): void {
  window.apiHistoryIsolation = {
    start: async () => {
      world.startCalls += 1
      if (world.startHoldFromCall !== null && world.startCalls >= world.startHoldFromCall) {
        await new Promise<void>((resolve) => {
          world.heldStarts.push(resolve)
        })
      }
      const o = world.startOverride !== null &&
        (world.startOverrideFromCall === null || world.startCalls >= world.startOverrideFromCall)
        ? world.startOverride
        : null
      if (o?.throws === true) throw new Error('start 传输失败')
      if (o?.malformed === true) {
        // 错形：缺 snapshot 成员——严格解析（topicHistoryStartResSchema）抛错
        return { ok: true as const, data: { workspaceId: 'default', acknowledgedRequestId: 0 } }
      }
      const wsId = o?.workspaceId ?? 'default'
      const gen = o?.generation ?? world.generation
      const status = o?.status ?? 'active'
      return {
        ok: true as const,
        data: {
          workspaceId: wsId,
          acknowledgedRequestId: o?.acknowledgedRequestId ?? world.confirmedThrough,
          snapshot: snapshotOf(world.version, gen, status)
        }
      }
    },
    submit: async (req: { request: { requestId: number; unit?: { unitId: string; command: string; forward?: Record<string, unknown> } } }) => {
      const requestId = req.request.requestId
      world.submitRequestIds.push(requestId)
      if (world.submitThrowOnce) {
        world.submitThrowOnce = false
        throw new Error('submit 传输失败')
      }
      const cached = world.committedByRequestId.get(requestId)
      if (cached !== undefined) return { ok: true as const, data: cached }
      world.version += 1
      const unit = req.request.unit
      let data: unknown
      if (unit?.command === 'paper-note-save') {
        const forward = unit.forward as { workspaceId: string; paperId: string; contentMd: string; expectedRow: unknown }
        const baseline = forward.expectedRow as { id: string; createdAt: string } | null
        const echo = {
          id: baseline?.id ?? `n-${forward.paperId}`,
          paperId: forward.paperId,
          contentMd: forward.contentMd,
          createdAt: baseline?.createdAt ?? 't0',
          updatedAt: 't2'
        }
        const restore = (expected: unknown, row: unknown) => ({
          kind: 'paper-note-restore', workspaceId: forward.workspaceId, paperId: forward.paperId,
          noteId: echo.id, expected, row
        })
        const undoRow = baseline ?? { ...echo, contentMd: '' }
        data = topicHistoryResponseSchema.parse({
          generation: world.generation, requestId, status: 'committed', committedVersion: world.version,
          currentGeneration: world.generation, currentVersion: world.version,
          settledUnit: {
            unitId: unit.unitId, domain: 'reader', scopeId: [forward.paperId], command: 'paper-note-save',
            forward: { kind: 'paper-note-save', workspaceId: forward.workspaceId, paperId: forward.paperId, before: baseline, after: echo },
            inverse: { undo: restore(echo, undoRow), redo: restore(undoRow, echo) }
          }
        })
      } else {
        data = topicHistoryResponseSchema.parse({
          generation: world.generation, requestId, status: 'committed', committedVersion: world.version,
          currentGeneration: world.generation, currentVersion: world.version
        })
      }
      world.committedByRequestId.set(requestId, data)
      return { ok: true as const, data }
    },
    snapshot: async () => {
      world.snapshotCalls += 1
      if (world.snapshotFailOnCall !== null && world.snapshotCalls === world.snapshotFailOnCall) {
        world.snapshotFailOnCall = null
        throw new Error('权威快照读取失败')
      }
      return { ok: true as const, data: snapshotOf(world.version, world.generation, 'active') }
    },
    acknowledge: async (req: { generation: string; requestId: number }) => {
      world.ackCalls.push(req.requestId)
      const step: AckStep = world.ackScript.length > 0
        ? (world.ackScript.shift() as AckStep)
        : world.ackDefault
      if (step === 'hold') {
        return await new Promise((resolve) => {
          world.heldAcks.push((ok) => {
            if (ok && req.requestId > world.confirmedThrough) world.confirmedThrough = req.requestId
            resolve({ ok: true as const, data: { ok } })
          })
        })
      }
      if (step === 'ok' && req.requestId > world.confirmedThrough) world.confirmedThrough = req.requestId
      return { ok: true as const, data: { ok: step === 'ok' } }
    },
    cancel: async (req: { request: { requestId: number } }) => {
      world.cancelCalls.push(req.request.requestId)
      return {
        ok: true as const,
        data: {
          generation: world.generation, requestId: req.request.requestId, status: 'cancelled' as const,
          currentGeneration: world.generation, currentVersion: world.version
        }
      }
    }
  } as unknown as NonNullable<typeof window.apiHistoryIsolation>
}

/** 全量复位＋装桥（每个用例 before 入口；桥形状与隔离档同表面）。 */
export function setupAckWorld(): void {
  world.version = 0
  world.ackCalls = []
  world.cancelCalls = []
  world.startCalls = 0
  world.submitRequestIds = []
  world.ackScript = []
  world.ackDefault = 'ok'
  world.heldAcks = []
  world.startHoldFromCall = null
  world.heldStarts = []
  world.submitThrowOnce = false
  world.startOverride = null
  world.startOverrideFromCall = null
  world.snapshotFailOnCall = null
  world.snapshotCalls = 0
  world.confirmedThrough = 0
  world.committedByRequestId = new Map()
  resetTopicHistoryClientForTests()
  resetTopicFinalizeIntentsForTests()
  resetTopicFinalizeCoordinatorForTests()
  resetTopicFinalizeViewForTests()
  resetNoteTopicWriteForTests()
  resetTabLanes()
  notesGetSpy.mockReset()
  workspaceSwitchSpy.mockReset()
  useNotesStore.getState().resetEditStateForTests()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  useLineageStore.setState({
    nodes: [],
    edges: [],
    saveStatus: 'clean',
    queue: [],
    flushing: false,
    lastWriteError: null,
    undoStack: [],
    redoStack: []
  })
  // [T6.3-B] 每例复位重装已核活动夹（代=world.generation 与 mock 桥同源；
  // 缺装=写链 fail-closed，不默认成功）。
  resetFixtureFolder()
  installFixtureFolder('default', world.generation)
  installAckWorldBridge()
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('default')
  installNoteTopicBridge({ tabInstanceIdOf: (paperId) => useReaderStore.getState().tabs[paperId]?.instanceId })
}

/** 真实总评写入口的种子：打开 tab（实例身份）+ load 基线 + edit 待写。 */
export async function seedDirtyNote(paperId: string, content: string): Promise<void> {
  useReaderStore.setState((s) => ({
    tabs: { ...s.tabs, [paperId]: makeTab(paperId, { instanceId: `i-${paperId}` }) },
    order: s.order.includes(paperId) ? s.order : [...s.order, paperId],
    activeId: paperId
  }))
  notesGetSpy.mockResolvedValueOnce({
    ok: true as const,
    data: { id: `n-${paperId}`, paperId, contentMd: '基线', createdAt: 't0', updatedAt: 't1' }
  })
  await useNotesStore.getState().load(paperId)
  useNotesStore.getState().edit(paperId, { contentMd: content })
}

/** 微任务排空（async 链逐跳——世界内无真实定时器路径）。 */
export async function drain(turns = 60): Promise<void> {
  for (let i = 0; i < turns; i += 1) await Promise.resolve()
}

/** 排空到条件成立或轮数耗尽（红相位世界无补核挂起点时不死等）。条件=挂起点
 *  登记（heldAcks/heldStarts 入列）——非恒真；绿色路径确曾到达所扣点由其后
 *  续断言证实（确认/提示/调用计数），不在本 helper 内硬性要求（红相位须可放行）。 */
export async function drainUntil(settled: () => boolean, turns = 80): Promise<void> {
  for (let i = 0; i < turns && !settled(); i += 1) await Promise.resolve()
}

export function releaseHeldAcks(ok = true): void {
  for (const release of world.heldAcks.splice(0)) release(ok)
}

export function releaseHeldStarts(): void {
  for (const release of world.heldStarts.splice(0)) release()
}

/** L 已推进读面：through 落入已确认前缀（终态记账已消费）。 */
export function expectConfirmedThrough(through: number): void {
  const session = peekTopicHistorySession()
  expect(session).not.toBeNull()
  expect(session?.projection.queryRequest(through).status).toBe('stale')
  expect(session?.projection.continuousAcknowledgementRequestId()).toBeNull()
}

/** L 未推进读面：through 仍为已观察终态未消费（补核未推进或未进入）。 */
export function expectNotConfirmedThrough(through: number): void {
  const session = peekTopicHistorySession()
  expect(session).not.toBeNull()
  expect(session?.projection.queryRequest(through).status).toBe('committed')
  expect(session?.projection.continuousAcknowledgementRequestId()).toBe(through)
}

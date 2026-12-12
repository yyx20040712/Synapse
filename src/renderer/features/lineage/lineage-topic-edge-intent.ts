/**
 * W9④ 独立边编辑意图件（renderer 冻结→W1 正向；复用 lineage-topic-isolation-
 * lane 既有链位与 per-graph owner——owner 槽经 owner 门面注入，本件不另造一套）。
 * - freeze/gesture→payload：lineage-edit-commands 传手势原参，本件按手势捕获
 *   会话身份（workspace/folder/代/epoch）并构造 strict 载荷（expected=冻结业务
 *   形状，null 归一；draw 的 UUID 已由命令层捕获一次）。
 * - prepare：分配请求号即冻结载荷（同 topic-reader-request prepare 族形态；originInstance=
 *   图会话身份字符串形，strict 必填）；同号同载荷重试复用原冻结请求。
 * - submit：pending 逆side（main 结算面从实际行重建）。
 * - runTopicEdgeIntent：lane.edge 的执行体——意图键、在途 owner 占用、chainTask
 *   入链（准入→drain→复核→提交）与成功回显（lineage-topic-edge-echo）沿 lane.move
 *   同链序；接纳反馈不冒称落库成功（无成功 toast；失败 toast 错误面）。
 * gates（flushing/dragPending/frozen/pageVisible）在 lane.edge 薄壳先判——本件
 * 只处理「已过闸手势」的入链与 owner。
 */
import type { LineageAnchor, LineageEdge, LineageViaPoint } from '@shared/models/lineage'
import type { LineageEdgeStylePayload } from '@shared/history/lineage-style-contract'
import {
  lineageEdgeStateOf,
  type LineageEdgeIntentPayload,
  type LineageEdgeState
} from '@shared/history/lineage-edge-contract'
import type { TopicHistoryRequest, TopicHistoryUnit } from '@shared/history/topic-contract'
import {
  acknowledgeReady,
  allocateTopicHistoryRequestId,
  api,
  ensureTopicHistorySession,
  observeAndRefresh,
  topicHistoryIsolationActive,
  type TopicHistoryClientState,
  type TopicHistoryUnitOutcome
} from '../../shared/history/topic-history-client'
import { unwrap } from '../../api/client'
import { currentReaderHistoryWorkspaceId } from '../../shared/history/reader-history-backend'
import { showToast } from '../../shared/ui/toast-store'
import { applyTopicEdgeEcho } from './lineage-topic-edge-echo'
import { writeFailure } from './lineage-write-failure'
import { lineageTopicDrainGate } from './lineage-topic-drain-gate'
import type { DrainOutcome } from './lineage-write-queue'
import type { ReconcileOutcome } from './lineage-write-conflicts'
import type { LineageSession, SessionPatch } from './lineage-session-registry'

/** 命令层手势原参（lineage-edit-commands 薄传——冻结在 lane.edge 薄壳完成）。
 *  [W9⑤] style 臂=既有边线形/颜色应用（applyEdgeLineStyle——dashed/color 成对
 *  置，冻结行随手势捕获；载荷 strict 子型在 lineage-style-contract） */
export type TopicEdgeGesture =
  | { command: 'draw'; edgeId: string; from: string; to: string; payload: { dashed: boolean; color: string; label: string; fromAnchor: LineageAnchor | null; toAnchor: LineageAnchor | null } }
  | { command: 'label'; edgeId: string; row: LineageEdge; label: string }
  | { command: 'style'; edgeId: string; row: LineageEdge; dashed: boolean; color: string }
  | { command: 'via'; edgeId: string; row: LineageEdge; via: LineageViaPoint[] | null }
  | { command: 'reconnect'; edgeId: string; row: LineageEdge; next: { end: 'from' | 'to'; anchor: LineageAnchor; node: string } }
  | { command: 'delete'; edgeId: string; row: LineageEdge }

/** 冻结意图（payload=strict 正向载荷；epochAtFreeze=捕获的图结构失效代）。
 *  [W9⑤] 载荷并集扩入 edge-style（lineage-style-contract 子型——④五子型行为零变） */
export interface FrozenTopicEdgeIntent {
  payload: LineageEdgeIntentPayload | LineageEdgeStylePayload
  epochAtFreeze: number
  generation: number
  folderId: string
  session: TopicHistoryClientState | null
  request?: { generation: string; request: TopicHistoryRequest }
}

const expectedOf = (row: LineageEdge): LineageEdgeState => lineageEdgeStateOf(row)

export function freezeTopicEdgeIntent(gesture: TopicEdgeGesture, session: LineageSession): FrozenTopicEdgeIntent {
  const folderId = session.folderId
  const generation = session.sessionGeneration
  const common = { workspaceId: currentReaderHistoryWorkspaceId(), folderId, edgeId: gesture.edgeId }
  const payload: LineageEdgeIntentPayload | LineageEdgeStylePayload =
    gesture.command === 'draw'
      ? { kind: 'edge-draw', ...common, fromNode: gesture.from, toNode: gesture.to, label: gesture.payload.label, dashed: gesture.payload.dashed, color: gesture.payload.color, fromAnchor: gesture.payload.fromAnchor, toAnchor: gesture.payload.toAnchor }
      : gesture.command === 'label'
        ? { kind: 'edge-label', ...common, expected: expectedOf(gesture.row), label: gesture.label }
        : gesture.command === 'style'
          ? { kind: 'edge-style', ...common, expected: expectedOf(gesture.row), dashed: gesture.dashed, color: gesture.color }
          : gesture.command === 'via'
          ? { kind: 'edge-via', ...common, expected: expectedOf(gesture.row), via: gesture.via }
          : gesture.command === 'reconnect'
            ? { kind: 'edge-reconnect', ...common, expected: expectedOf(gesture.row), end: gesture.next.end, node: gesture.next.node, anchor: gesture.next.anchor }
            : { kind: 'edge-delete', ...common, expected: expectedOf(gesture.row) }
  return { payload, epochAtFreeze: session.invalidationEpoch, generation, folderId, session: null }
}

export type PreparedTopicEdgeIntent = { done: true; prepared: FrozenTopicEdgeIntent } | { done: false }

export async function prepareTopicEdgeIntent(intent: FrozenTopicEdgeIntent): Promise<PreparedTopicEdgeIntent> {
  const frozen: FrozenTopicEdgeIntent = { ...intent, payload: structuredClone(intent.payload) }
  const session = await ensureTopicHistorySession()
  if (session.workspaceId !== frozen.payload.workspaceId) return { done: false }
  return { done: true, prepared: { ...frozen, session } }
}

export async function submitPreparedTopicEdgeIntent(prepared: FrozenTopicEdgeIntent): Promise<TopicHistoryUnitOutcome> {
  const session = prepared.session!
  const request = prepared.request ?? {
    generation: session.generation,
    request: {
      requestId: allocateTopicHistoryRequestId(session),
      originInstance: String(prepared.generation),
      unit: {
        unitId: crypto.randomUUID(),
        domain: 'lineage',
        command: prepared.payload.kind,
        scopeId: [prepared.folderId],
        forward: prepared.payload,
        inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
      } satisfies TopicHistoryUnit
    }
  }
  prepared.request = request
  const response = await unwrap(api().submit(request))
  await observeAndRefresh(session, response).catch(() => undefined)
  if (response.currentGeneration !== session.generation) return { done: false, reason: 'stale' }
  const confirmationOk = await acknowledgeReady(session).catch(() => false)
  void confirmationOk
  if (response.status === 'committed' || response.status === 'no_change') return { done: true, response }
  return {
    done: false,
    reason: response.status === 'stale' || response.status === 'cancelled' ? 'stale' : response.status === 'rejected' ? 'rejected' : 'failed',
    ...(response.reason === undefined ? {} : { detail: response.reason })
  }
}

/** lane.edge owner 门面（同图单 owner 槽在 lane 闭包——经本门面占用/查询） */
export interface TopicEdgeOwnerGate {
  blocked(key: string): boolean
  sameFlight(key: string): boolean
  retainedPrepared(key: string): FrozenTopicEdgeIntent | null
  beginUnknown(key: string, prepared: FrozenTopicEdgeIntent, epochAtFreeze: number): boolean
  /** 提交终态已获：清 unknown（结果未知保留语义由 submit 复用原冻结请求承担） */
  clearUnknown(): void
  setFlight(key: string, running: Promise<boolean>): void
  clearFlight(key: string): void
}

export interface TopicEdgeLaneDeps {
  get(): LineageSession
  write(patch: SessionPatch): void
  alive(): boolean
  isActive(): boolean
  pageVisible(): boolean
  chainTask<T>(task: () => Promise<T>): Promise<T>
  /** [W9 返工 B2] 完整 DrainOutcome（ok/conflictTouched/conflictMessage）——排空不放行 */
  drain(): Promise<DrainOutcome>
  /** [W9 返工 B2] 链尾和解端口（conflictTouched/needsReload 时的既有和解，同 flush 尾） */
  reconcile?(): Promise<ReconcileOutcome>
  settleIoPhase(): void
}

/**
 * lane.edge 执行体（链序=lineage-topic-isolation-lane.move 逐段同构）：意图键含
 * 载荷全量（同手势重复事件复用在途/保留意图）；真实 submit 前两段准入＋drain；
 * epoch 只拦从未派发的新意图（W7b/R6）；提交成功按端态回显，失败写错误面＋
 * toast（不冒称落库成功——接纳段无成功反馈）。
 */
export function runTopicEdgeIntent(input: { deps: TopicEdgeLaneDeps; owner: TopicEdgeOwnerGate; intent: FrozenTopicEdgeIntent }): boolean {
  const { deps, owner, intent } = input
  if (!topicHistoryIsolationActive()) return false
  const s = deps.get()
  const folderId = s.folderId
  const generation = s.sessionGeneration
  // 意图身份：画边的 edgeId=实现细节（命令层每次生成新 UUID）——身份键剥离，
  // 同手势重复 UI 事件与「已派发未知」的原号核账重试才能命中同一意图（新建
  // UUID 意图捕获一次=首次冻结载荷的 edgeId 沿保留意图复用）；编辑/删除子型
  // 身份=edgeId+expected+值（载荷全量）。
  const identity = intent.payload.kind === 'edge-draw' ? { ...intent.payload, edgeId: '(draw-intent)' } : intent.payload
  const intentKey = JSON.stringify([currentReaderHistoryWorkspaceId(), folderId, generation, 'edge', identity])
  if (owner.blocked(intentKey)) return false
  if (owner.sameFlight(intentKey)) return true
  const retained = owner.retainedPrepared(intentKey)
  const epochAtFreeze = retained !== null ? retained.epochAtFreeze : intent.epochAtFreeze
  const preparation = retained !== null
    ? Promise.resolve({ done: true as const, prepared: retained })
    : prepareTopicEdgeIntent(intent)
  const execute = async (): Promise<boolean> => {
    try {
      return await deps.chainTask(async () => {
        const prepared = await preparation
        if (!prepared.done) {
          writeFailed(deps, '课题历史会话已变化')
          return false
        }
        if (!admission(deps, folderId, generation, false) || !deps.pageVisible()) return false
        const drained = await deps.drain()
        if (!drained.ok) return false
        // [W9 返工 B2] 图域冲突待重读门（图族单源=lineage-topic-drain-gate）：
        // 排空不放行——先经既有链尾和解，applied 才可继续；未 applied=明确拒绝
        // 零提交（不吞不静默重试）。和解后的身份/epoch 复核由下方既有
        // admission/epoch 拦承担（同图族写前终检）
        if (!(await lineageTopicDrainGate(deps, drained, (message) => writeFailed(deps, message)))) return false
        if (!admission(deps, folderId, generation, false) || !deps.pageVisible()) return false
        const dispatched = retained !== null && retained.request !== undefined
        if (!dispatched && epochAtFreeze !== undefined && deps.get().invalidationEpoch !== epochAtFreeze) return false
        if (!owner.beginUnknown(intentKey, prepared.prepared, epochAtFreeze)) return false
        deps.write({ saveStatus: 'saving' })
        const outcome = await submitPreparedTopicEdgeIntent(prepared.prepared)
        owner.clearUnknown()
        if (!outcome.done) {
          writeFailed(deps, outcome.detail ?? outcome.reason)
          return false
        }
        if (outcome.response.status === 'committed') {
          applyTopicEdgeEcho(deps, outcome.response.settledUnit, folderId, generation, outcome.response.committedVersion, epochAtFreeze)
        }
        return true
      }).then((applied) => {
        deps.settleIoPhase()
        return applied
      }).catch((error: unknown) => {
        writeFailed(deps, String(error))
        return false
      })
    } catch {
      return false
    }
  }
  const running = execute().finally(() => {
    owner.clearFlight(intentKey)
  })
  owner.setFlight(intentKey, running)
  void running
  return true
}

function admission(deps: TopicEdgeLaneDeps, folderId: string, generation: number, requireActive: boolean): boolean {
  const s = deps.get()
  return deps.alive() && s.folderId === folderId && s.sessionGeneration === generation &&
    (!requireActive || (deps.isActive() && deps.pageVisible()))
}

function writeFailed(deps: TopicEdgeLaneDeps, message: string): void {
  deps.write(writeFailure(message, 'save'))
  showToast(message, 'error')
}

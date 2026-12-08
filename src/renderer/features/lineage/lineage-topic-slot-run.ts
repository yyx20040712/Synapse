/**
 * [W9⑦] 拖放重排隔离执行体（lane.reroute——复用 lineage-topic-isolation-lane
 * 既有链位与 per-graph owner：owner 槽经 owner 门面注入 lane 闭包，本件不另造
 * 一套；链序=lineage-topic-edge-intent 同构）。
 * - 接纳段（owner 检查已过即接纳确定，同步段内）：乐观图投影——冻结新序的
 *   有效 slot delta＋应清 via 边（editRevision 随接纳段前进，提交回执不再加一
 *   同一修订〔w9-impl-plan §3.1〕）；冻结值只取自 intent 载荷（dragEnd 后闭包
 *   不回读活动会话补值）。
 * - 意图键=手势身份 dragId（非 nodeId——同一手势重复 finish 不是第二项：在途
 *   sameFlight 共享、终态 markSettled 门闩零派发；连拖=不同 dragId=独立意图，
 *   在途等前驱重入派发——统一状态机「冻结意图→等前驱/入原 lane」）。
 * - 内部 settle 写（落位数据写）：免 pageVisible 与用户三闸（同 B8 settleEdit
 *   语义——quit/切图落位不丢）；准入（存活∧同图∧同代）、drain、epoch 拦从未
 *   派发者同图族。提交终态 markSettled（传输丢失不闩——保留意图原号核账重试
 *   沿 retained 路径）；成功回显（lineage-topic-slot-echo，正向不加修订）。
 */
import type { LineageNode } from '@shared/models/lineage'
import { lineageOrder } from '@shared/models/lineage'
import { topicHistoryIsolationActive } from '../../shared/history/topic-history-client'
import { currentReaderHistoryWorkspaceId } from '../../shared/history/reader-history-backend'
import { showToast } from '../../shared/ui/toast-store'
import { applyTopicSlotRerouteEcho } from './lineage-topic-slot-echo'
import {
  prepareTopicSlotRerouteIntent,
  submitPreparedTopicSlotRerouteIntent,
  type FrozenTopicSlotRerouteIntent
} from './lineage-topic-slot-intent'
import { writeFailure } from './lineage-write-failure'
import { lineageTopicDrainGate } from './lineage-topic-drain-gate'
import type { DrainOutcome } from './lineage-write-queue'
import type { ReconcileOutcome } from './lineage-write-conflicts'
import type { LineageSession, SessionPatch } from './lineage-session-registry'

/** lane.reroute owner 门面（同图单 owner 槽在 lane 闭包——经本门面占用/查询） */
export interface TopicSlotRerouteOwnerGate {
  blocked(key: string): boolean
  sameFlight(key: string): boolean
  /** 当前在途意图的执行 promise（null=槽空闲）——连拖等前驱用 */
  currentFlight(): Promise<boolean> | null
  retainedPrepared(key: string): FrozenTopicSlotRerouteIntent | null
  beginUnknown(key: string, prepared: FrozenTopicSlotRerouteIntent, epochAtFreeze: number | undefined): boolean
  /** 提交终态已获：清 unknown＋闩同手势（结果未知保留语义由 submit 复用原冻结请求承担） */
  clearUnknown(): void
  /** 提交终态门闩（同 dragId 重复 finish 零派发——传输丢失不闩） */
  markSettled(key: string): void
  setFlight(key: string, running: Promise<boolean>): void
  clearFlight(key: string): void
}

export interface TopicSlotRerouteLaneDeps {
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

/** 意图键=手势身份 dragId（lane 短路闩与执行体共用一份派生） */
export function slotRerouteIntentKey(intent: FrozenTopicSlotRerouteIntent, s: { folderId: string; sessionGeneration: number }): string {
  return JSON.stringify([currentReaderHistoryWorkspaceId(), s.folderId, s.sessionGeneration, 'slot-reroute', intent.payload.dragId])
}

/** 接纳段乐观投影（冻结新序有效 slot delta＋应清 via 边；零有效 delta=零写） */
function applyOptimisticReroute(deps: TopicSlotRerouteLaneDeps, intent: FrozenTopicSlotRerouteIntent): void {
  const payload = intent.payload
  const afterSlot = new Map(payload.order.map((id, i) => [id, i] as const))
  const clearVia = new Set(payload.expectedViaEdges.map((e) => e.id))
  deps.write((st) => {
    const nodes = st.nodes.map((n: LineageNode) => {
      const slot = afterSlot.get(n.id)
      return slot === undefined || (n.slot ?? null) === slot ? n : { ...n, slot }
    })
    const edges = clearVia.size === 0
      ? st.edges
      : st.edges.map((e) => (clearVia.has(e.id) && e.via !== undefined && e.via.length > 0 ? { ...e, via: undefined } : e))
    const changed = nodes.some((n, i) => n !== st.nodes[i]) || edges.some((e, i) => e !== st.edges[i])
    return changed ? { nodes: lineageOrder(nodes), edges, unfinalized: true, editRevision: st.editRevision + 1 } : {}
  })
}

/** lane.reroute 执行体入口（链序/等前驱/接纳段语义见本件头注） */
export function runTopicSlotRerouteIntent(input: { deps: TopicSlotRerouteLaneDeps; owner: TopicSlotRerouteOwnerGate; intent: FrozenTopicSlotRerouteIntent }): boolean {
  const { deps, owner, intent } = input
  if (!topicHistoryIsolationActive()) return false
  const s = deps.get()
  const folderId = s.folderId
  const generation = s.sessionGeneration
  const intentKey = slotRerouteIntentKey(intent, s)
  if (owner.sameFlight(intentKey)) return true
  const predecessor = owner.blocked(intentKey) ? owner.currentFlight() : null
  if (predecessor === null && owner.blocked(intentKey)) return false // 保留未知意图占用（非在途）——busy 拒
  // ── 接纳段（同步；owner 已确认接纳）——冻结值乐观投影，不等回执 ──
  applyOptimisticReroute(deps, intent)
  const retained = owner.retainedPrepared(intentKey)
  const epochAtFreeze = retained !== null ? retained.epochAtFreeze : intent.epochAtFreeze
  const preparation = retained !== null
    ? Promise.resolve({ done: true as const, prepared: retained })
    : prepareTopicSlotRerouteIntent(intent)
  const execute = async (): Promise<boolean> => {
    try {
      return await deps.chainTask(async () => {
        const prepared = await preparation
        if (!prepared.done) {
          writeFailed(deps, '课题历史会话已变化')
          return false
        }
        if (!admission(deps, folderId, generation)) return false
        const drained = await deps.drain()
        if (!drained.ok) return false
        // [W9 返工 B2] 图域冲突待重读门（图族单源=lineage-topic-drain-gate）：
        // 排空不放行——先经既有链尾和解，applied 才可继续；未 applied=明确拒绝
        // 零提交（不吞不静默重试）。和解后的身份/epoch 复核由下方既有
        // admission/epoch 拦承担（同图族写前终检）
        if (!(await lineageTopicDrainGate(deps, drained, (message) => writeFailed(deps, message)))) return false
        if (!admission(deps, folderId, generation)) return false
        const dispatched = retained !== null && retained.request !== undefined
        if (!dispatched && epochAtFreeze !== undefined && deps.get().invalidationEpoch !== epochAtFreeze) return false
        if (!owner.beginUnknown(intentKey, prepared.prepared, epochAtFreeze)) return false
        deps.write({ saveStatus: 'saving' })
        const outcome = await submitPreparedTopicSlotRerouteIntent(prepared.prepared)
        owner.clearUnknown()
        owner.markSettled(intentKey) // 提交终态已获（传输丢失不闩——同手势重试走 retained 原号核账）
        if (!outcome.done) {
          writeFailed(deps, outcome.detail ?? outcome.reason)
          return false
        }
        if (outcome.response.status === 'committed') {
          applyTopicSlotRerouteEcho(deps, outcome.response.settledUnit, folderId, generation, outcome.response.committedVersion, epochAtFreeze, false)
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
  const start = (): Promise<boolean> => {
    const flight = execute().finally(() => {
      owner.clearFlight(intentKey)
    })
    owner.setFlight(intentKey, flight)
    return flight
  }
  const running = predecessor !== null
    ? predecessor.catch(() => false).then(start) // 等前驱：前驱结算后同手势重入派发（冻结值不变）
    : start()
  void running
  return true
}

function admission(deps: TopicSlotRerouteLaneDeps, folderId: string, generation: number): boolean {
  const s = deps.get()
  return deps.alive() && s.folderId === folderId && s.sessionGeneration === generation
}

function writeFailed(deps: TopicSlotRerouteLaneDeps, message: string): void {
  deps.write(writeFailure(message, 'save'))
  showToast(message, 'error')
}

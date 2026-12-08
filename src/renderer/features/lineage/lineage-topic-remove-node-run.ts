/**
 * [W9⑧] 删节点级联隔离执行体（lane.removeNode——复用 lineage-topic-isolation-
 * lane 既有链位与 per-graph owner：owner 槽经 owner 门面注入，本件不另造一套；
 * 链序=lineage-topic-edge-intent 同构）。
 * - 接纳段（owner 检查已过即接纳确定，同步段内）：乐观图投影——节点移除＋级
 *   联边移除＋存留边 via 清（editRevision 随接纳段前进，提交回执不再加一同一
 *   修订〔w9-impl-plan §3.1〕）；冻结值只取自 intent 载荷（不回读活动会话补
 *   值）。拒绝后乐观投影不回滚（错误面+toast——与④⑤⑥⑦同族边界，视觉端态
 *   权威值随图和解重读）。
 * - 意图键=nodeId（同一节点重复手势：节点经乐观移除后菜单不可再达；已派发未
 *   知时经 retainedPrepared 同号同载荷核账）；owner 在途占用=busy 拒（同④
 *   菜单手势——接纳反馈不冒称落库成功）。
 * - 用户手势 pageVisible 门在 lane 薄壳先判（同 edge/names）；准入（存活∧同图
 *   ∧同代）、drain、epoch 拦从未派发者同图族。提交成功回显（lineage-topic-
 *   remove-node-echo，正向不加修订）。
 */
import type { LineageEdge, LineageNode } from '@shared/models/lineage'
import { lineageOrder } from '@shared/models/lineage'
import { topicHistoryIsolationActive } from '../../shared/history/topic-history-client'
import { currentReaderHistoryWorkspaceId } from '../../shared/history/reader-history-backend'
import { showToast } from '../../shared/ui/toast-store'
import { applyTopicRemoveNodeEcho } from './lineage-topic-remove-node-echo'
import {
  prepareTopicRemoveNodeIntent,
  submitPreparedTopicRemoveNodeIntent,
  type FrozenTopicRemoveNodeIntent
} from './lineage-topic-remove-node-intent'
import { writeFailure } from './lineage-write-failure'
import { lineageTopicDrainGate } from './lineage-topic-drain-gate'
import type { DrainOutcome } from './lineage-write-queue'
import type { ReconcileOutcome } from './lineage-write-conflicts'
import type { LineageSession, SessionPatch } from './lineage-session-registry'

/** lane.removeNode owner 门面（同图单 owner 槽在 lane 闭包——经本门面占用/查询） */
export interface TopicRemoveNodeOwnerGate {
  blocked(key: string): boolean
  sameFlight(key: string): boolean
  retainedPrepared(key: string): FrozenTopicRemoveNodeIntent | null
  beginUnknown(key: string, prepared: FrozenTopicRemoveNodeIntent, epochAtFreeze: number | undefined): boolean
  /** 提交终态已获：清 unknown（结果未知保留语义由 submit 复用原冻结请求承担） */
  clearUnknown(): void
  setFlight(key: string, running: Promise<boolean>): void
  clearFlight(key: string): void
}

export interface TopicRemoveNodeLaneDeps {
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

/** 意图键=nodeId（lane 短路闩与执行体共用一份派生） */
export function removeNodeIntentKey(intent: FrozenTopicRemoveNodeIntent, s: { folderId: string; sessionGeneration: number }): string {
  return JSON.stringify([currentReaderHistoryWorkspaceId(), s.folderId, s.sessionGeneration, 'remove-node', intent.payload.nodeId])
}

/** 接纳段乐观投影（节点移除＋级联边移除＋存留边 via 清——冻结三集合端态） */
function applyOptimisticRemove(deps: TopicRemoveNodeLaneDeps, intent: FrozenTopicRemoveNodeIntent): void {
  const payload = intent.payload
  const cascade = new Set(payload.expectedCascadeEdges.map((e) => e.id))
  const clearVia = new Set(payload.expectedSurvivingViaEdges.map((e) => e.id))
  deps.write((st) => {
    const nodes = st.nodes.filter((n: LineageNode) => n.id !== payload.nodeId)
    const edges = st.edges
      .filter((e: LineageEdge) => !cascade.has(e.id))
      .map((e) => (clearVia.has(e.id) && e.via !== undefined && e.via.length > 0 ? { ...e, via: undefined } : e))
    const changed = nodes.some((n, i) => n !== st.nodes[i]) || edges.some((e, i) => e !== st.edges[i])
    return changed || nodes.length !== st.nodes.length ? { nodes: lineageOrder(nodes), edges, unfinalized: true, editRevision: st.editRevision + 1 } : {}
  })
}

/** lane.removeNode 执行体入口（链序/接纳段语义见本件头注） */
export function runTopicRemoveNodeIntent(input: { deps: TopicRemoveNodeLaneDeps; owner: TopicRemoveNodeOwnerGate; intent: FrozenTopicRemoveNodeIntent }): boolean {
  const { deps, owner, intent } = input
  if (!topicHistoryIsolationActive()) return false
  const s = deps.get()
  const folderId = s.folderId
  const generation = s.sessionGeneration
  const intentKey = removeNodeIntentKey(intent, s)
  if (owner.sameFlight(intentKey)) return true
  if (owner.blocked(intentKey)) return false // 在途/保留意图占用——busy 拒（菜单手势同④）
  // ── 接纳段（同步；owner 已确认接纳）——冻结值乐观投影，不等回执 ──
  applyOptimisticRemove(deps, intent)
  const retained = owner.retainedPrepared(intentKey)
  const epochAtFreeze = retained !== null ? retained.epochAtFreeze : intent.epochAtFreeze
  const preparation = retained !== null
    ? Promise.resolve({ done: true as const, prepared: retained })
    : prepareTopicRemoveNodeIntent(intent)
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
        const outcome = await submitPreparedTopicRemoveNodeIntent(prepared.prepared)
        owner.clearUnknown()
        if (!outcome.done) {
          writeFailed(deps, outcome.detail ?? outcome.reason)
          return false
        }
        if (outcome.response.status === 'committed') {
          applyTopicRemoveNodeEcho(deps, outcome.response.settledUnit, folderId, generation, outcome.response.committedVersion, epochAtFreeze, false)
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

function admission(deps: TopicRemoveNodeLaneDeps, folderId: string, generation: number): boolean {
  const s = deps.get()
  return deps.alive() && s.folderId === folderId && s.sessionGeneration === generation
}

function writeFailed(deps: TopicRemoveNodeLaneDeps, message: string): void {
  deps.write(writeFailure(message, 'save'))
  showToast(message, 'error')
}

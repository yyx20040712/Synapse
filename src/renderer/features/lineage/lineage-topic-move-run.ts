/**
 * W3 节点位移正向执行体（[W9⑧ 拆件申报] 自 lineage-topic-isolation-lane 迁出
 * ——计划 §6「把 forward 与 touched 回显分件」：lane 只留编排/owner 槽/薄壳，
 * 动作体与注释逐字随迁、行为逐位一致；本件不复制 per-graph owner——槽经
 * TopicMoveOwnerGate 门面注入，同一 unknownTopicCommand/flight 单槽）。
 * - 链序：意图冻结（坐标+会话身份）→chainTask 入链→prepare→准入→drain→复核
 *   →epoch 拦从未派发者→占 unknown 槽→submit→回显（lineage-topic-node-echo）。
 * - 意图键=[workspaceId,folderId,generation,nodeId,x,y]（F-UNDOHIST-02：同代
 *   刷新可改变当前坐标；同目标重试复用完整冻结请求）。
 * - W7b/R6 epoch 只拦从未派发的新意图；W7c/R3-补编：正向意图携带来源图会话
 *   身份（strict 必填——身份入冻结对象，重试沿原冻结件不换身份）。
 */
import {
  prepareTopicNodeMove,
  submitPreparedTopicNodeMove,
  topicHistoryIsolationActive,
  type FrozenTopicNodeMove
} from '../../shared/history/topic-history-client'
import { currentReaderHistoryWorkspaceId } from '../../shared/history/reader-history-backend'
import { showToast } from '../../shared/ui/toast-store'
import { admissionFor, applyTopicNodeEcho, type TopicNodeEchoDeps } from './lineage-topic-node-echo'
import { writeFailure } from './lineage-write-failure'

/** lane.move owner 门面（同图单 owner 槽在 lane 闭包——经本门面占用/查询） */
export interface TopicMoveOwnerGate {
  blocked(key: string): boolean
  sameFlight(key: string): boolean
  retainedPrepared(key: string): FrozenTopicNodeMove | null
  /** 保留意图的捕获 epoch（槽字段在 UnknownTopicCommand 成员上——prepared 不携） */
  retainedEpoch(key: string): number | undefined
  beginUnknown(key: string, prepared: FrozenTopicNodeMove, epochAtFreeze: number | undefined): boolean
  /** 提交终态已获：清 unknown（结果未知保留语义由 submit 复用原冻结请求承担） */
  clearUnknown(): void
  setFlight(key: string, running: Promise<boolean>): void
  clearFlight(key: string): void
}

export interface TopicMoveLaneDeps extends TopicNodeEchoDeps {
  chainTask<T>(task: () => Promise<T>): Promise<T>
  drain(): Promise<{ ok: boolean }>
  settleIoPhase(): void
}

/** lane.move 执行体入口（链序/epoch 拦截/回显语义见本件头注；行为=迁出前逐位一致） */
export function runTopicNodeMove(input: { deps: TopicMoveLaneDeps; owner: TopicMoveOwnerGate;
  node: { id: string; x: number | null; y: number | null }; x: number; y: number }): boolean {
  const { deps, owner, node } = input
  if (!topicHistoryIsolationActive()) return false
  if (!deps.pageVisible()) return true
  // F-UNDOHIST-02：同代刷新可改变当前坐标；同目标重试仍复用完整冻结请求。
  const intentKey = JSON.stringify([
    currentReaderHistoryWorkspaceId(), deps.get().folderId, deps.get().sessionGeneration,
    node.id, input.x, input.y
  ])
  if (owner.blocked(intentKey) || owner.sameFlight(intentKey)) return true
  const retained = owner.retainedPrepared(intentKey)
  const generation = deps.get().sessionGeneration
  const folderId = deps.get().folderId
  // W7b/R6：意图冻结时捕获目标图结构失效代（真实派发紧前复核；epoch 字段在
  // UnknownTopicCommand 成员上——经门面 retainedEpoch 取原捕获值）。
  const epochAtFreeze = retained === null
    ? deps.get().invalidationEpoch
    : owner.retainedEpoch(intentKey)
  // 坐标与 session 在入链前冻结；链入口同步占位，让现有 save 等待位移。
  // W7c/R3-补编：正向意图携带来源图会话身份（strict 必填——恢复替换边界据
  // 它等值匹配清除旧会话单元；身份入冻结对象，重试沿原冻结件不换身份）。
  const preparation = retained === null
    ? prepareTopicNodeMove({
        kind: 'node-move', workspaceId: currentReaderHistoryWorkspaceId(),
        folderId, nodeId: node.id,
        before: { x: node.x, y: node.y }, after: { x: input.x, y: input.y }
      }, String(generation))
    : Promise.resolve({ done: true as const, prepared: retained })

  const execute = async (): Promise<boolean> => {
    try {
      return await deps.chainTask(async () => {
        const prepared = await preparation
        if (!prepared.done) {
          deps.write(writeFailure('课题历史会话已变化', 'save'))
          showToast('课题历史会话已变化', 'error')
          return false
        }
        if (!admissionFor(deps, folderId, generation, false)) return false
        if (!deps.pageVisible()) return false
        if (!(await deps.drain()).ok) return false
        if (!admissionFor(deps, folderId, generation, false)) return false
        if (!deps.pageVisible()) return false
        // W7b/R6 事务前准入＋W7 返工 F1：epoch 拦截只作用于**从未派发**的
        // 新意图（结构失效已推进→不派发不分配请求号，零写零账目缺口；新
        // 意图捕获新代不受影响）。已派发回执未知的保留意图走同号同载荷核
        // 账（重试=提交原号查终态并 ack/reclaim），捕获 epoch 只由回显段
        // 跳过旧 UI 上下文，不拦核账提交。
        const dispatched = retained !== null && retained.request !== undefined
        if (!dispatched && epochAtFreeze !== undefined && deps.get().invalidationEpoch !== epochAtFreeze) return false
        if (!owner.beginUnknown(intentKey, prepared.prepared, epochAtFreeze)) return false
        deps.write({ saveStatus: 'saving' })
        const outcome = await submitPreparedTopicNodeMove(prepared.prepared)
        owner.clearUnknown()
        if (!outcome.done) {
          const message = outcome.detail ?? outcome.reason
          deps.write(writeFailure(message, 'save'))
          showToast(message, 'error')
          return false
        }
        if (outcome.response.status === 'committed') {
          applyTopicNodeEcho(deps, outcome.response.settledUnit, folderId, generation, outcome.response.committedVersion, epochAtFreeze)
        }
        return true
      }).then((applied) => {
        deps.settleIoPhase()
        return applied
      }).catch((error: unknown) => {
        deps.write(writeFailure(String(error), 'save'))
        showToast(String(error), 'error')
        deps.settleIoPhase()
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

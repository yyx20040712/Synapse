/**
 * W3 隔离课题历史的 per-graph 命令控制器。每幅图只保留一个结果未知请求；
 * 同意图沿 W2 形态复用原冻结对象，不同意图等待同图明确结算。
 */
import {
  prepareTopicHistoryUnitReverse,
  prepareTopicNodeMove,
  submitPreparedTopicHistoryUnitReverse,
  submitPreparedTopicNodeMove,
  topicHistoryIsolationActive,
  type FrozenTopicNodeMove,
  type PreparedTopicHistoryUnitReverse
} from '../../shared/history/topic-history-client'
import { currentReaderHistoryWorkspaceId } from '../../shared/history/reader-history-backend'
import { peekTopicHistorySession } from '../../shared/history/topic-history-client'
import { peekTopicFinalizeBoundary } from '../../shared/history/topic-finalize-boundary'
import { showToast } from '../../shared/ui/toast-store'
import { lineageNodeMoveSchema, type LineageNodeMove } from '@shared/history/lineage-topic-contract'
import type { LineageHistoryDirection } from '@shared/ipc/lineage-history.schemas'
import type { TopicHistoryUnit } from '@shared/history/topic-contract'
import { historyWriteErrorSource, writeFailure } from './lineage-write-failure'
import type { DrainOutcome } from './lineage-write-queue'
import type { LineageSession, SessionPatch } from './lineage-session-registry'

export interface LineageTopicIsolationDeps {
  get(): LineageSession
  write(patch: SessionPatch): void
  isActive(): boolean
  alive(): boolean
  pageVisible(): boolean
  chainTask<T>(task: () => Promise<T>): Promise<T>
  drain(): Promise<DrainOutcome>
  settleIoPhase(): void
}

export interface LineageTopicIsolationLane {
  move(node: { id: string; x: number | null; y: number | null }, x: number, y: number): boolean
  history(direction: LineageHistoryDirection): Promise<boolean>
}

type UnknownTopicCommand =
  | { kind: 'move'; key: string; prepared: FrozenTopicNodeMove; epochAtFreeze?: number }
  | { kind: 'reverse'; key: string; prepared: PreparedTopicHistoryUnitReverse; epochAtFreeze?: number }

interface TopicCommandFlight {
  key: string
  running: Promise<boolean>
}

function admissionFor(deps: LineageTopicIsolationDeps, folderId: string, generation: number, requireActive: boolean): boolean {
  const s = deps.get()
  return deps.alive() && s.folderId === folderId && s.sessionGeneration === generation &&
    (!requireActive || (deps.isActive() && deps.pageVisible()))
}

function topicNodeMoveEcho(unit: TopicHistoryUnit | undefined): LineageNodeMove | null {
  if (unit === undefined) return null
  const parsed = lineageNodeMoveSchema.safeParse(unit.forward)
  return parsed.success ? parsed.data : null
}

function applyTopicNodeEcho(
  deps: LineageTopicIsolationDeps,
  unit: TopicHistoryUnit | undefined,
  folderId: string,
  generation: number,
  committedVersion?: number,
  /** [W7b/R6] 意图冻结时的目标图 invalidationEpoch；已推进=旧回执跳过目标图回显。 */
  epochAtFreeze?: number
): void {
  const echo = topicNodeMoveEcho(unit)
  if (echo === null || !admissionFor(deps, folderId, generation, false)) return
  // W7b/R6：结构失效已推进（如快照导入改写坐标）=冻结前的旧回执跳过旧 UI 上
  // 下文（权威值随图和解重读；不重发 SQL、不构造 W1 快照代次）。
  if (epochAtFreeze !== undefined && deps.get().invalidationEpoch !== epochAtFreeze) return
  // W5r1（审核 #2）：定稿边界前的提交回执且投影已推进=该单元已被定稿过期——
  // 坐标已在库且可能被后续编辑覆盖，不回写旧坐标覆盖新投影（边界后/无更晚投
  // 影照常回显）。
  if (committedVersion !== undefined) {
    const session = peekTopicHistorySession()
    const boundary = session !== null ? peekTopicFinalizeBoundary(session.generation) : null
    const projection = session?.projection.snapshot ?? null
    if (boundary !== null && committedVersion <= boundary.sealedVersion && projection !== null && projection.version > committedVersion) {
      return
    }
  }
  deps.write((s) => ({
    nodes: s.nodes.map((item) => item.id === echo.nodeId
      ? { ...item, x: echo.after.x, y: echo.after.y }
      : item),
    unfinalized: true,
    editRevision: s.editRevision + 1
  }))
}

export function createLineageTopicIsolationLane(deps: LineageTopicIsolationDeps): LineageTopicIsolationLane {
  const { get, write } = deps
  let unknownTopicCommand: UnknownTopicCommand | null = null
  let topicCommandFlight: TopicCommandFlight | null = null
  const sameUnknown = (key: string): boolean => unknownTopicCommand?.key === key
  const sameFlight = (key: string): boolean => topicCommandFlight?.key === key
  const blocked = (key: string): boolean =>
    (unknownTopicCommand !== null && !sameUnknown(key)) ||
    (topicCommandFlight !== null && !sameFlight(key))

  return {
    move(node, x, y) {
      if (!topicHistoryIsolationActive()) return false
      if (!deps.pageVisible()) return true
      // F-UNDOHIST-02：同代刷新可改变当前坐标；同目标重试仍复用完整冻结请求。
      const intentKey = JSON.stringify([
        currentReaderHistoryWorkspaceId(), get().folderId, get().sessionGeneration,
        node.id, x, y
      ])
      if (blocked(intentKey) || sameFlight(intentKey)) return true
      const retained = sameUnknown(intentKey) && unknownTopicCommand?.kind === 'move'
        ? unknownTopicCommand.prepared
        : null
      const generation = get().sessionGeneration
      const folderId = get().folderId
      // W7b/R6：意图冻结时捕获目标图结构失效代（真实派发紧前复核）。
      const epochAtFreeze = retained === null
        ? get().invalidationEpoch
        : (unknownTopicCommand?.kind === 'move' ? unknownTopicCommand.epochAtFreeze : undefined)
      // 坐标与 session 在入链前冻结；链入口同步占位，让现有 save 等待位移。
      // W7c/R3-补编：正向意图携带来源图会话身份（strict 必填——恢复替换边界据
      // 它等值匹配清除旧会话单元；身份入冻结对象，重试沿原冻结件不换身份）。
      const preparation = retained === null
        ? prepareTopicNodeMove({
            kind: 'node-move', workspaceId: currentReaderHistoryWorkspaceId(),
            folderId, nodeId: node.id,
            before: { x: node.x, y: node.y }, after: { x, y }
          }, String(generation))
        : Promise.resolve({ done: true as const, prepared: retained })

      const execute = async (): Promise<boolean> => {
        try {
          return await deps.chainTask(async () => {
            const prepared = await preparation
            if (!prepared.done) {
              write(writeFailure('课题历史会话已变化', 'save'))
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
            if (!dispatched && epochAtFreeze !== undefined && get().invalidationEpoch !== epochAtFreeze) return false
            if (unknownTopicCommand === null) {
              unknownTopicCommand = { kind: 'move', key: intentKey, prepared: prepared.prepared, epochAtFreeze }
            } else if (unknownTopicCommand.key !== intentKey) return false
            write({ saveStatus: 'saving' })
            const outcome = await submitPreparedTopicNodeMove(prepared.prepared)
            unknownTopicCommand = null
            if (!outcome.done) {
              const message = outcome.detail ?? outcome.reason
              write(writeFailure(message, 'save'))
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
            write(writeFailure(String(error), 'save'))
            showToast(String(error), 'error')
            deps.settleIoPhase()
            return false
          })
        } catch {
          return false
        }
      }
      const running = execute().finally(() => {
        if (topicCommandFlight?.key === intentKey) topicCommandFlight = null
      })
      topicCommandFlight = { key: intentKey, running }
      void running
      return true
    },

    async history(direction) {
      const s = get()
      if (!topicHistoryIsolationActive() || s.status !== 'ready') return false
      const generation = s.sessionGeneration
      const folderId = s.folderId
      const intentKey = JSON.stringify([
        currentReaderHistoryWorkspaceId(), folderId, generation, direction
      ])
      if (blocked(intentKey)) return false
      if (sameFlight(intentKey)) return await topicCommandFlight!.running
      // W7b/R6：意图冻结时捕获目标图结构失效代（真实派发紧前复核与回显跳过）。
      const epochAtFreeze = sameUnknown(intentKey) && unknownTopicCommand?.kind === 'reverse'
        ? unknownTopicCommand.epochAtFreeze
        : s.invalidationEpoch

      const execute = async (): Promise<boolean> => {
        const retained = sameUnknown(intentKey) && unknownTopicCommand?.kind === 'reverse'
          ? unknownTopicCommand.prepared
          : null
        let prepared: { done: true; prepared: PreparedTopicHistoryUnitReverse } | { done: false }
        try {
          prepared = retained === null
            ? await prepareTopicHistoryUnitReverse({
                workspaceId: currentReaderHistoryWorkspaceId(),
                domain: 'lineage', scopeId: folderId, direction,
                // W7d：逆向信封 originInstance 为 strict 必填——lineage 携带图会
                // 话身份过门（registry 计数为 number，身份以字符串过契约）；
                // W7c：同身份即恢复替换边界的清除匹配键（来源实例等值）
                originInstance: String(generation)
              })
            : { done: true, prepared: retained }
        } catch (error: unknown) {
          const message = error instanceof Error ? error.message : String(error)
          write(writeFailure(message, historyWriteErrorSource(direction)))
          showToast(message, 'error')
          deps.settleIoPhase()
          return false
        }
        if (!prepared.done) return false

        try {
          return await deps.chainTask(async () => {
            if (!(await deps.drain()).ok) return false
            // 真实 submit 前才登记 pending；drain 或切图拒绝不遗留旧栈顶。
            if (!admissionFor(deps, folderId, generation, true)) return false
            // W7b/R6 事务前准入＋W7 返工 F1：epoch 拦截只作用于**从未派发**的
            // 新意图（请求号在 submit 内才分配，跳过=零账目缺口；新意图捕获新
            // 代不受影响）。已派发回执未知的保留意图走同号同载荷核账（提交原
            // 号查终态并 ack/reclaim），捕获 epoch 只由回显段跳过旧 UI 上下文。
            const dispatched = retained !== null && retained.request !== undefined
            if (!dispatched && epochAtFreeze !== undefined && get().invalidationEpoch !== epochAtFreeze) return false
            if (unknownTopicCommand === null) {
              unknownTopicCommand = { kind: 'reverse', key: intentKey, prepared: prepared.prepared, epochAtFreeze }
            } else if (unknownTopicCommand.key !== intentKey) return false
            write({ saveStatus: 'saving' })
            const outcome = await submitPreparedTopicHistoryUnitReverse(prepared.prepared)
            unknownTopicCommand = null
            if (!outcome.done || outcome.response.status !== 'committed') {
              if (!outcome.done) {
                const message = outcome.detail ?? outcome.reason
                write(writeFailure(message, historyWriteErrorSource(direction)))
                showToast(message, 'error')
              }
              return false
            }
            // 已派发结果按原图存活和同代准入；活动图变化不丢旧会话回显。
            applyTopicNodeEcho(deps, outcome.response.settledUnit, folderId, generation, outcome.response.committedVersion, epochAtFreeze)
            return true
          }).then((applied) => {
            deps.settleIoPhase()
            return applied
          }).catch((error: unknown) => {
            write(writeFailure(String(error), historyWriteErrorSource(direction)))
            showToast(String(error), 'error')
            deps.settleIoPhase()
            return false
          })
        } catch {
          return false
        }
      }
      const running = execute().finally(() => {
        if (topicCommandFlight?.key === intentKey) topicCommandFlight = null
      })
      topicCommandFlight = { key: intentKey, running }
      return await running
    }
  }
}

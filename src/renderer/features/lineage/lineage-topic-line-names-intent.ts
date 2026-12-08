/**
 * W9⑤ 色行名意图件（renderer 冻结→W1 正向；独立件——不 import ④动作开关/
 * 私有件；复用 lineage-topic-isolation-lane 既有链位与 per-graph 单 owner 槽
 * ——owner 门面经本件接口注入 lane 闭包（同槽的类型视图，不另造一套槽位））。
 * - freeze：lineage-edit-commands 传六行 after（LineTypeMenu 行内改名提交——
 *   空名/未改/锁期已在 UI 面零写），本件捕获会话身份（workspace/folder/代/
 *   epoch）与六行 before=手势时会话 lineTypeNames（不读执行时的活动夹；数组
 *   序=行 index，固定色身份=LINE_TYPE_COLORS 同位序）。
 * - prepare：分配请求号即冻结载荷（同图族 prepare 形态；originInstance=图会话
 *   身份字符串形）；同号同载荷重试复用原冻结请求。
 * - submit：pending 逆side（main 结算面从实际行重建整组六行）。
 * - runTopicLineNamesIntent：lane.names 执行体——意图键（载荷全量：同手势重复
 *   事件复用在途/保留意图）、在途 owner 占用、chainTask 入链（准入→drain→复核
 *   →提交）与成功回显（lineage-topic-line-names-echo）沿图族同链序；接纳反馈
 *   不冒称落库成功（无成功 toast；失败 toast 错误面）。
 * gates（flushing/dragPending/frozen/pageVisible）在 lane.names 薄壳先判——本
 * 件只处理「已过闸手势」的入链与 owner。
 */
import type { LineTypeNamesIntentPayload } from '@shared/history/lineage-style-contract'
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
import { applyTopicLineNamesEcho } from './lineage-topic-line-names-echo'
import { writeFailure } from './lineage-write-failure'
import { lineageTopicDrainGate } from './lineage-topic-drain-gate'
import type { DrainOutcome } from './lineage-write-queue'
import type { ReconcileOutcome } from './lineage-write-conflicts'
import type { LineageSession, SessionPatch } from './lineage-session-registry'

/** 冻结意图（payload=strict 正向载荷；epochAtFreeze=捕获的图结构失效代） */
export interface FrozenTopicLineNamesIntent {
  payload: LineTypeNamesIntentPayload
  epochAtFreeze: number
  generation: number
  folderId: string
  session: TopicHistoryClientState | null
  request?: { generation: string; request: TopicHistoryRequest }
}

export function freezeTopicLineNamesIntent(names: string[], session: LineageSession): FrozenTopicLineNamesIntent {
  const folderId = session.folderId
  return {
    payload: {
      kind: 'line-type-names', workspaceId: currentReaderHistoryWorkspaceId(), folderId,
      expected: [...session.lineTypeNames], // 手势时本夹六行 before（不读执行时的活动夹）
      names: [...names]
    },
    epochAtFreeze: session.invalidationEpoch,
    generation: session.sessionGeneration,
    folderId,
    session: null
  }
}

export type PreparedTopicLineNamesIntent = { done: true; prepared: FrozenTopicLineNamesIntent } | { done: false }

export async function prepareTopicLineNamesIntent(intent: FrozenTopicLineNamesIntent): Promise<PreparedTopicLineNamesIntent> {
  const frozen: FrozenTopicLineNamesIntent = { ...intent, payload: structuredClone(intent.payload) }
  const session = await ensureTopicHistorySession()
  if (session.workspaceId !== frozen.payload.workspaceId) return { done: false }
  return { done: true, prepared: { ...frozen, session } }
}

export async function submitPreparedTopicLineNamesIntent(prepared: FrozenTopicLineNamesIntent): Promise<TopicHistoryUnitOutcome> {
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

/** lane.names owner 门面（同图单 owner 槽在 lane 闭包——经本门面占用/查询） */
export interface TopicLineNamesOwnerGate {
  blocked(key: string): boolean
  sameFlight(key: string): boolean
  retainedPrepared(key: string): FrozenTopicLineNamesIntent | null
  beginUnknown(key: string, prepared: FrozenTopicLineNamesIntent, epochAtFreeze: number): boolean
  /** 提交终态已获：清 unknown（结果未知保留语义由 submit 复用原冻结请求承担） */
  clearUnknown(): void
  setFlight(key: string, running: Promise<boolean>): void
  clearFlight(key: string): void
}

export interface TopicLineNamesLaneDeps {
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
 * lane.names 执行体（链序=图族执行体逐段同构）：意图键含载荷全量（同手势重复
 * UI 事件复用在途/保留意图）；真实 submit 前两段准入＋drain；epoch 只拦从未派
 * 发的新意图（W7b/R6）；提交成功按端态回显，失败写错误面＋toast（不冒称落库
 * 成功——接纳段无成功反馈）。
 */
export function runTopicLineNamesIntent(input: { deps: TopicLineNamesLaneDeps; owner: TopicLineNamesOwnerGate; intent: FrozenTopicLineNamesIntent }): boolean {
  const { deps, owner, intent } = input
  if (!topicHistoryIsolationActive()) return false
  const s = deps.get()
  const folderId = s.folderId
  const generation = s.sessionGeneration
  const intentKey = JSON.stringify([currentReaderHistoryWorkspaceId(), folderId, generation, 'line-names', intent.payload])
  if (owner.blocked(intentKey)) return false
  if (owner.sameFlight(intentKey)) return true
  const retained = owner.retainedPrepared(intentKey)
  const epochAtFreeze = retained !== null ? retained.epochAtFreeze : intent.epochAtFreeze
  const preparation = retained !== null
    ? Promise.resolve({ done: true as const, prepared: retained })
    : prepareTopicLineNamesIntent(intent)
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
        const outcome = await submitPreparedTopicLineNamesIntent(prepared.prepared)
        owner.clearUnknown()
        if (!outcome.done) {
          writeFailed(deps, outcome.detail ?? outcome.reason)
          return false
        }
        if (outcome.response.status === 'committed') {
          applyTopicLineNamesEcho(deps, outcome.response.settledUnit, folderId, generation, outcome.response.committedVersion, epochAtFreeze)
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

function admission(deps: TopicLineNamesLaneDeps, folderId: string, generation: number, requireActive: boolean): boolean {
  const s = deps.get()
  return deps.alive() && s.folderId === folderId && s.sessionGeneration === generation &&
    (!requireActive || (deps.isActive() && deps.pageVisible()))
}

function writeFailed(deps: TopicLineNamesLaneDeps, message: string): void {
  deps.write(writeFailure(message, 'save'))
  showToast(message, 'error')
}

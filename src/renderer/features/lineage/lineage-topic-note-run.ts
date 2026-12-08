/**
 * [W9⑥] 悬浮笔记隔离执行体（lane.note——复用 lineage-topic-isolation-lane 既有
 * 链位与 per-graph owner：owner 槽经 owner 门面注入，本件不另造一套；链序=
 * lineage-topic-edge-intent 同构）。
 * - 接纳段（owner 检查已过即接纳确定，同步段内）：乐观图投影（add 插入/edit
 *   全载荷合成/remove 移除——editRevision 随接纳段前进，提交回执不再加一同一
 *   修订〔w9-impl-plan §3.1：不得以 editRevision 未随回执更新谎报未接纳而丢稿〕）
 *   ＋创建同步认领原动作引用（本地同一 UUID、原动作引用和图代→乐观显示编辑，
 *   P2 复焦许可按该引用过滤消费）。
 * - 意图键（add 剥离 noteId：重复 UI 事件与原号核账命中同一意图）、在途 owner
 *   占用、chainTask 入链（准入→drain→复核→epoch 拦从未派发者→提交）、成功回显
 *   （lineage-topic-note-echo）与 P2 创建复焦事实（note-create-write-receipt：同
 *   动作引用→真实写回 id→链终态才许可；失败/拒绝/切图废弃，迟到创建不当第二次
 *   创建）。接纳反馈不冒称落库成功（无成功 toast；失败 toast 错误面）。
 *   residual=内部收口写：免 pageVisible（quit/切工作区交接发生在页外），其余
 *   准入/epoch 门同 user 手势。
 * - 等前驱（统一状态机「编辑中→真实提交边界：冻结意图→等前驱/入原 lane」）：
 *   owner 槽被**在途**意图占用时，笔记提交不丢弃丢稿——冻结后排在当前 flight
 *   之后重入派发（同号同载荷重查准入）；槽被保留的未知意图（非在途，原号核账
 *   面）占用才按 busy 拒绝。创建接纳段恒同步（乐观显示编辑不受排队影响）。
 */
import type { WriteAction } from '@shared/recovery/schemas'
import type { FloatingNote } from '@shared/models/lineage'
import { topicHistoryIsolationActive } from '../../shared/history/topic-history-client'
import { showToast } from '../../shared/ui/toast-store'
import { publishNoteCreateFact } from './note-create-write-receipt'
import { applyTopicNoteEcho } from './lineage-topic-note-echo'
import { writeFailure } from './lineage-write-failure'
import { lineageTopicDrainGate } from './lineage-topic-drain-gate'
import { currentNoteWriteSource } from './lineage-note-draft-identity'
import type { DrainOutcome } from './lineage-write-queue'
import type { ReconcileOutcome } from './lineage-write-conflicts'
import type { LineageSession, SessionPatch } from './lineage-session-registry'
import {
  prepareTopicNoteIntent,
  submitPreparedTopicNoteIntent,
  type FrozenTopicNoteIntent,
  type TopicNoteGesture
} from './lineage-topic-note-intent'

/** lane.note owner 门面（同图单 owner 槽在 lane 闭包——经本门面占用/查询） */
export interface TopicNoteOwnerGate {
  blocked(key: string): boolean
  sameFlight(key: string): boolean
  /** 当前在途意图的执行 promise（null=槽空闲）——笔记提交边界等前驱用 */
  currentFlight(): Promise<boolean> | null
  retainedPrepared(key: string): FrozenTopicNoteIntent | null
  beginUnknown(key: string, prepared: FrozenTopicNoteIntent, epochAtFreeze: number | undefined): boolean
  clearUnknown(): void
  setFlight(key: string, running: Promise<boolean>): void
  clearFlight(key: string): void
}

export interface TopicNoteLaneDeps {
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

/** P2 事实链实例基座（隔离链独立计数——与 B8 写链 chainSeq 计数空间隔离，防同
 *  号 chain-settled 冒领：B8 每链任务也广播 chain-settled，订阅方按 chainId 匹配） */
const NOTE_CHAIN_BASE = 10_000_000
let noteChainSeq = 0

/** 接纳段乐观投影（本地时间戳=乐观显示值，提交回显以服务器行整行替换） */
const optimisticRow = (folderId: string, x: number, y: number, content: string): FloatingNote => {
  const now = new Date().toISOString()
  return { id: '', folderId, x, y, content, createdAt: now, updatedAt: now }
}

/** lane.note 执行体入口（链序/等前驱/接纳段语义见本件头注） */
export function runTopicNoteIntent(input: { deps: TopicNoteLaneDeps; owner: TopicNoteOwnerGate; gesture: TopicNoteGesture; intent: FrozenTopicNoteIntent }): boolean {
  const { deps, owner, gesture, intent } = input
  if (!topicHistoryIsolationActive()) return false
  // [W9⑥-B1 返工] 准入与意图键按**捕获身份**复核（intent 冻结值）：residual=原
  // 编辑会话（图域/会话代），user=手势会话（freeze 与当前一致）。不以执行时
  // deps.get() 现值替代捕获身份——跨图/换代同 id 时当前会话不是原 owner
  const folderId = intent.folderId
  const generation = intent.generation
  const identity = intent.payload.kind === 'floating-note-add' ? { ...intent.payload, noteId: '(add-intent)' } : intent.payload
  const intentKey = JSON.stringify([intent.workspaceId, folderId, generation, 'floating-note', identity])
  if (owner.sameFlight(intentKey)) return true
  const predecessor = owner.blocked(intentKey) ? owner.currentFlight() : null
  if (predecessor === null && owner.blocked(intentKey)) return false // 保留未知意图占用（非在途）——busy 拒
  // ── 接纳段（同步；owner 已确认接纳）──
  const internal = currentNoteWriteSource()?.source === 'residual'
  let acceptAction: WriteAction | undefined
  if (gesture.command === 'add') {
    const row = { ...optimisticRow(intent.folderId, gesture.x, gesture.y, gesture.content), id: gesture.noteId }
    deps.write((st) => ({ floatingNotes: [...st.floatingNotes, row], unfinalized: true, editRevision: st.editRevision + 1 }))
    acceptAction = { kind: 'upsert-floating-note', input: { id: gesture.noteId, folderId: intent.folderId, x: gesture.x, y: gesture.y, content: gesture.content }, isNew: true }
    gesture.onAccept?.(gesture.noteId, acceptAction) // 原动作引用同一同步段认领
  } else if (gesture.command === 'edit') {
    const row = { ...optimisticRow(gesture.row.folderId, gesture.x, gesture.y, gesture.content), id: gesture.row.id, createdAt: gesture.row.createdAt }
    deps.write((st) => ({ floatingNotes: st.floatingNotes.map((n) => (n.id === gesture.row.id ? row : n)), unfinalized: true, editRevision: st.editRevision + 1 }))
  } else {
    deps.write((st) => ({ floatingNotes: st.floatingNotes.filter((n) => n.id !== gesture.row.id), unfinalized: true, editRevision: st.editRevision + 1 }))
  }
  const retained = owner.retainedPrepared(intentKey)
  const epochAtFreeze = retained !== null ? retained.epochAtFreeze : intent.epochAtFreeze
  const preparation = retained !== null
    ? Promise.resolve({ done: true as const, prepared: retained })
    : prepareTopicNoteIntent(intent)
  let chainId = 0 // P2 事实链实例（接纳后派发段赋值；异常路径据已发布事实匹配）
  const execute = async (): Promise<boolean> => {
    try {
      return await deps.chainTask(async () => {
        const prepared = await preparation
        if (!prepared.done) {
          writeFailed(deps, '课题历史会话已变化')
          return false
        }
        if (!admission(deps, folderId, generation) || (!internal && !deps.pageVisible())) return false
        const drained = await deps.drain()
        if (!drained.ok) return false
        // [W9 返工 B2] 图域冲突待重读门（图族单源=lineage-topic-drain-gate）：
        // 排空不放行——先经既有链尾和解，applied 才可继续；未 applied=明确拒绝
        // 零提交（不吞不静默重试）。和解后的身份/epoch 复核由下方既有
        // admission/epoch 拦承担（同图族写前终检）
        if (!(await lineageTopicDrainGate(deps, drained, (message) => writeFailed(deps, message)))) return false
        if (!admission(deps, folderId, generation) || (!internal && !deps.pageVisible())) return false
        const dispatched = retained !== null && retained.request !== undefined
        if (!dispatched && epochAtFreeze !== undefined && deps.get().invalidationEpoch !== epochAtFreeze) return false
        if (!owner.beginUnknown(intentKey, prepared.prepared, epochAtFreeze)) return false
        deps.write({ saveStatus: 'saving' })
        chainId = acceptAction !== undefined ? NOTE_CHAIN_BASE + ++noteChainSeq : 0
        if (acceptAction !== undefined) publishNoteCreateFact({ type: 'drain-start', action: acceptAction, chainId }) // P2：Q→W（已派发）
        const outcome = await submitPreparedTopicNoteIntent(prepared.prepared)
        owner.clearUnknown()
        if (!outcome.done) {
          if (acceptAction !== undefined) publishNoteCreateFact({ type: outcome.reason === 'failed' ? 'failure' : 'conflict-discard', action: acceptAction, chainId })
          writeFailed(deps, outcome.detail ?? outcome.reason)
          return false
        }
        if (outcome.response.status === 'committed') {
          const echoed = applyTopicNoteEcho(deps, outcome.response.settledUnit, folderId, generation, outcome.response.committedVersion, epochAtFreeze, false)
          if (acceptAction !== undefined) {
            publishNoteCreateFact({ type: 'success', action: acceptAction, chainId, savedId: echoed?.id ?? intent.payload.noteId }) // W→A（真实写回 id）
            publishNoteCreateFact({ type: 'chain-settled', action: null, chainId, settled: 'clean' }) // A→Ø（链终态才许可）
          }
        } else if (acceptAction !== undefined) {
          publishNoteCreateFact({ type: 'success', action: acceptAction, chainId, savedId: intent.payload.noteId }) // no_change=行已证实在场
          publishNoteCreateFact({ type: 'chain-settled', action: null, chainId, settled: 'clean' })
        }
        return true
      }).then((applied) => {
        deps.settleIoPhase()
        return applied
      }).catch((error: unknown) => {
        if (acceptAction !== undefined) publishNoteCreateFact({ type: 'failure', action: acceptAction, chainId })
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
    ? predecessor.catch(() => false).then(start) // 等前驱：前驱结算后同号同载荷重入派发
    : start()
  void running
  return true
}

function admission(deps: TopicNoteLaneDeps, folderId: string, generation: number): boolean {
  const s = deps.get()
  return deps.alive() && s.folderId === folderId && s.sessionGeneration === generation
}

function writeFailed(deps: TopicNoteLaneDeps, message: string): void {
  deps.write(writeFailure(message, 'save'))
  showToast(message, 'error')
}

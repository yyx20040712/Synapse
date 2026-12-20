/**
 * [W5a-3] topic-finalize/participants —— 来源夹定稿参与者捕获与收口（组合根装配
 * 面）。
 *
 * ── 行为层（捕获与校验顺序——w5 实现计划参与者表）──
 * - captureParticipants（同步快照）：冻结当前课题全部相关参与者的身份与修订——
 *   reader 打开 tab（paperId/instanceId/editRevision）、全 registry 图 entry
 *   （folderId/sessionGeneration/editRevision）、comment 关联证据集（封口快照——
 *   主控裁决 7 的 old/new 边界）；workspaceId+sessionGeneration 同批冻结。
 * - settleParticipants（W5r1 修订）：悬浮笔记交接先行（fire/残留入队并更新这
 *   些 entry 的捕获修订基准——交接产生的修订前进不算新编辑）→ 已捕获总评立存
 *  （含未开 tab 的待写篇）→ reader 每篇 flush-only 段+comment 收口凭据（领域
 *   端口）→ lineage 每 entry 只收口不清账（挂起图用 registry 原 entry 原 lane）。
 *   篇与图并行，失败也等待已启动分支，不短路；手持无主失败草稿/意图结果未知
 *   不静默丢。anySuccess 只认实际提交（收口前确有待写且收口成功）。
 *   [L3b-r3] 可选写入轮次起点沿 notes 立存、逐篇 flush-only 段与未开篇收口下传
 *   （轮内已失败的篇不再派发）；收口后按轮末次检查——本轮涉及篇中实际失败过的
 *   篇补失败凭据，不只看最新 pending。
 * - captureRoundIdentities（[L3b-r3] 同步快照）：课题定稿在本轮起点取值刻的涉及
 *   身份——打开 tab、在途与未打开的待写/失败总评篇；没有实例不编造身份。
 * - participantsChangedSinceCapture（checking 重枚举）：修订向量比对——任一参与
 *   者修订前进（含改回原值）或新增/消失未收口对象即返回 true；意图未终态=不得清。
 * - clearParticipantUnfinalized：定稿成功后按捕获身份清参与者 U（reader 面核
 *   对 workspace/paperId/instanceId/修订——审核 #9；revision 前进的新编辑不被
 *   旧回执误清）。
 *
 * ── 架构层 ──
 * - app 组合根件（可跨 feature 聚合——workspace-switch 同层先例）；领域细节经
 *   reader-finalize-port / lineage-closeout-port，不直改域内 store 状态机。
 */
import { useNotesStore } from '../../features/notes/notes.store'
import { useReaderStore } from '../../features/reader/state/reader.store'
import { hasPendingAnnotationDrafts } from '../../features/reader/interact/annotation-draft-registry'
import {
  flushTabForFinalize,
  readerTabCloseoutVerdict,
  clearReaderTabUnfinalized,
  noteCloseoutFailureReason
} from '../../features/reader/state/reader-finalize-port'
import { flushNotesForTab, tabFlushError, tabNotePending } from '../../features/reader/state/reader-close-tab'
import {
  captureLineageEntries,
  settleLineageEntry,
  clearLineageEntryUnfinalized,
  settleFloatingNoteDraft,
  captureLineageForwardWaits,
  type LineageEntryCapture
} from '../../features/lineage/lineage-closeout-port'
import {
  hasUnsettledTopicFinalizeIntents
} from '../../shared/history/topic-finalize-intent-registry'
import { laneDepth, laneDrain } from '../../shared/tab-write-lane'
import { papersFailedInRound, writeIdentityKey, type WriteIdentity, type WriteRound } from '../../shared/history/write-round'
import { lineageRegistry } from '../../features/lineage/lineage-session-registry'
import { ioUnsettled } from '../../features/lineage/lineage-io-phase'
import { hasOutstandingForward } from '../../features/lineage/lineage-forward-state'
import { noteDraftIdentity } from '../../features/lineage/lineage-note-draft-identity'
import { noteDraftSnapshot } from '../../features/lineage/lineage-note-draft'
import type { NoteDraftSnapshot } from '@shared/models/lineage-edit'

export interface ReaderTabParticipant {
  paperId: string
  folderId: string | undefined
  instanceId: string | undefined
  editRevision: number
}

export interface FinalizeCapture {
  workspaceId: string
  generation: string
  readerTabs: ReaderTabParticipant[]
  pendingNotes: string[]
  lineageEntries: LineageEntryCapture[]
  /** 悬浮笔记单槽；成功交接后同步更新基准，封口前新稿必须判 changed。 */
  noteDraft: NoteDraftSnapshot | null
  /** 仅本轮 settling 使用；成功建长期凭证前必须剥离，避免保留旧 Promise。 */
  forwardWaits: Map<string, Promise<boolean>>
}

export type FinalizeCaptureVector = Omit<FinalizeCapture, 'forwardWaits' | 'pendingNotes'>

export function finalizeCaptureVector(capture: FinalizeCapture): FinalizeCaptureVector {
  return {
    workspaceId: capture.workspaceId,
    generation: capture.generation,
    readerTabs: capture.readerTabs,
    lineageEntries: capture.lineageEntries,
    noteDraft: capture.noteDraft
  }
}

/** 同步捕获（发起/checking 各一次；两捕获之间的修订前进=新用户意图）。 */
export function captureParticipants(workspaceId: string, generation: string, withForwardWaits = false): FinalizeCapture {
  const reader = useReaderStore.getState()
  const readerTabs = reader.order.map((paperId) => ({
    paperId,
    folderId: reader.tabs[paperId]?.folderId,
    instanceId: reader.tabs[paperId]?.instanceId,
    editRevision: reader.tabs[paperId]?.editRevision ?? 0
  }))
  const lineageEntries = captureLineageEntries()
  return {
    workspaceId,
    generation,
    readerTabs,
    pendingNotes: Object.entries(useNotesStore.getState().noteByPaper)
      .filter(([, d]) => d.pending || d.saving || d.saveFailed).map(([id]) => id),
    lineageEntries,
    noteDraft: noteDraftSnapshot(),
    forwardWaits: withForwardWaits ? captureLineageForwardWaits() : new Map()
  }
}

/**
 * 本轮起点取值刻的涉及身份（[L3b-r3]，同步快照）：打开 tab（实例取 tab）、在途
 * 与未打开的待写/失败总评篇（实例取其 tab，未打开=空段）。在途写的草稿恒为
 * pending，故按 pending/saveFailed 镜像覆盖。
 */
export function captureRoundIdentities(workspaceId: string): WriteIdentity[] {
  const reader = useReaderStore.getState()
  const notes = useNotesStore.getState().noteByPaper
  const identities = new Map<string, WriteIdentity>()
  const add = (paperId: string): void => {
    const identity: WriteIdentity = { workspaceId, paperId, instanceId: reader.tabs[paperId]?.instanceId }
    identities.set(writeIdentityKey(identity), identity)
  }
  for (const paperId of reader.order) add(paperId)
  for (const [paperId, draft] of Object.entries(notes)) {
    if (draft.pending || draft.saving || draft.saveFailed) add(paperId)
  }
  return [...identities.values()]
}

/** 只收口原夹。完整快照仍用于发现修订变化和核结构写凭证，不把旁夹的只读签或旧灰点当工作。 */
export function sourceParticipants(capture: FinalizeCapture, folderId: string): FinalizeCapture | null {
  const reader = useReaderStore.getState()
  for (const tab of capture.readerTabs) {
    if (tab.folderId === folderId) continue
    const id = tab.paperId
    if (reader.tabs[id]?.dirty || capture.pendingNotes.includes(id) || laneDepth(id) > 0 || tabFlushError(id)) return null
  }
  for (const { key, data } of lineageRegistry.sessions()) {
    if (key === folderId) continue
    if (data.savedOutsideHistory || ioUnsettled(data) || hasOutstandingForward(data) || data.reverseUnknown ||
        lineageRegistry.dragPending(key)) return null
  }
  if (capture.noteDraft !== null) {
    const owner = noteDraftIdentity()
    if (!owner || owner.workspaceId !== capture.workspaceId || owner.folderId !== folderId ||
        owner.noteId !== capture.noteDraft.noteId) return null
  }
  return {
    ...capture,
    readerTabs: capture.readerTabs.filter(tab => tab.folderId === folderId),
    lineageEntries: capture.lineageEntries.filter(entry => entry.folderId === folderId)
  }
}

export interface SettleFailure {
  kind: 'reader' | 'lineage' | 'floating-note' | 'notes' | 'intent'
  /** 失败对象标识（篇名/图键/悬浮笔记）——呈现用。 */
  label: string
  /** 领域端口的真实失败原因文字（已是中文单源；不透传底层 detail）。 */
  message: string
}

export interface SettleOutcome {
  /** 全部参与者收口成功且零失败凭据。 */
  ok: boolean
  failures: SettleFailure[]
  /** 有分支实际提交（收口前确有待写且收口成功——W5r1 审核 W2/D：不接受
   *  无待办 clean 替代实际提交作为部分成功的成功分支）。 */
  anySuccess: boolean
}

const INTENT_WAIT_ROUNDS = 20

/** 等待在途意图落定（有限轮宏任务轮询；仍 pending=结果未知→失败凭据）。 */
async function waitForIntentsSettled(): Promise<boolean> {
  for (let round = 0; round < INTENT_WAIT_ROUNDS; round += 1) {
    if (!hasUnsettledTopicFinalizeIntents()) return true
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
  }
  return !hasUnsettledTopicFinalizeIntents()
}

function mergeForwardWaits(target: Map<string, Promise<boolean>>, current: Map<string, Promise<boolean>>): void {
  for (const [folderId, next] of current) {
    const prior = target.get(folderId)
    target.set(folderId, prior === undefined
      ? next
      : Promise.all([prior, next]).then(([priorOk, nextOk]) => priorOk && nextOk))
  }
}

/**
 * 参与者收口（settling 相位）。notes 先按捕获名单立存（未开 tab 的待写篇在此落库；
 * flushNow 幂等——挂载总评不双写）；reader/lineage 并行、失败也等待全部已启动
 * 分支；收口后再等意图终态（等待窗口内新写入的请求在 drain/收口落定）。
 * round=本轮起点（[L3b-r3]；未传=各收口面默认轮，语义不变）。
 */
export async function settleParticipants(capture: FinalizeCapture, round?: WriteRound): Promise<SettleOutcome> {
  const failures: SettleFailure[] = []
  let anySuccess = false
  // W5r1（审核 #4）：悬浮笔记交接先行——编辑中草稿 fire-first 入暂存、卸载残
  // 留走内部 settle 写路径；交接产生的 entry 修订前进随后并入捕获基准（同一草
  // 稿的交接结果更新可确认修订，单调输入修订只挡真正新编辑），再逐图收口
  // drain 落库。
  const floatingNoteFlight = settleFloatingNoteDraft()
  // 挂载句柄 fire 在调用同步段发生；必须先取等待 Promise，再让出微任务。
  mergeForwardWaits(capture.forwardWaits, captureLineageForwardWaits())
  const floatingNote = await floatingNoteFlight
  mergeForwardWaits(capture.forwardWaits, captureLineageForwardWaits())
  for (const folderId of floatingNote.folderIds) {
    const entry = lineageRegistry.entry(folderId)
    if (entry !== undefined && lineageRegistry.isAlive(entry)) {
      const capturedEntry = capture.lineageEntries.find((item) => item.folderId === folderId)
      if (capturedEntry !== undefined) capturedEntry.editRevision = entry.data.editRevision
    }
  }
  if (!floatingNote.ok) {
    failures.push({ kind: 'floating-note', label: '悬浮笔记', message: '悬浮笔记草稿未落库' })
  } else {
    capture.noteDraft = noteDraftSnapshot()
  }
  // 总评先按起步名单提交（包括离体稿）。写入仍由原篇链和主端实际归属决定。
  for (const id of capture.pendingNotes) {
    try {
      await useNotesStore.getState().flushNow(id, undefined, round)
    } catch {
      failures.push({ kind: 'notes', label: id, message: noteCloseoutFailureReason(id) })
    }
  }
  // reader 各打开 tab 的收口（并行；每篇=flush-only 段+comment 收口凭据）。
  // actualWork=收口前确有待写（dirty/notePending/修订推进）——W5r1 审核 W2/D：
  // 部分成功的成功分支必须来自实际提交，不接受无待办 clean 替代。
  // [W11-T] 失败/延迟不再经注入钩子：真实写链失败沿 flush/收口凭据呈现
  // （tests/{e2e,utils}/w11-t-finalize-io 真实 IO 测试世界承载）
  const readerResults = await Promise.all(
    capture.readerTabs.map(async (participant) => {
      const tabBefore = useReaderStore.getState().tabs[participant.paperId]
      const hadWork = tabBefore?.dirty === true || tabNotePending(participant.paperId)
      const flush = await flushTabForFinalize(participant.paperId, participant.editRevision, round)
      if (!flush.ok) {
        return {
          ok: false,
          failure: {
            kind: 'reader' as const,
            label: participant.paperId,
            message: flush.failureReason ?? '保存失败'
          }
        }
      }
      const verdict = await readerTabCloseoutVerdict({
        workspaceId: capture.workspaceId,
        paperId: participant.paperId,
        tabInstanceId: participant.instanceId
      })
      if (verdict !== 'ok') {
        return {
          ok: false,
          failure: {
            kind: 'reader' as const,
            label: participant.paperId,
            message: '标注收口失败'
          }
        }
      }
      return { ok: true, actualWork: hadWork || flush.revisionAtEnd > participant.editRevision }
    })
  )
  for (const result of readerResults) {
    if (result.ok && result.actualWork) anySuccess = true
    else if (!result.ok && result.failure !== undefined) failures.push(result.failure)
  }
  // lineage 各 entry 收口（挂起图独立判定——B 的真实失败不被 A 的 clean 遮住）
  // [W11-T] 旧图失败注入凭据已随 W5 钩子退役；真实图写口失败由
  // settleLineageEntry 经 lineage-closeout-port 呈现（该真实收口端口保留在用）
  const lineageResults = await Promise.all(
    capture.lineageEntries.map(async (entryCapture) => {
      const entryBefore = lineageRegistry.entry(entryCapture.folderId)
      const hadWork = entryBefore !== undefined && (
        ioUnsettled(entryBefore.data) ||
        hasOutstandingForward(entryBefore.data) ||
        entryCapture.forwardWrite != null ||
        capture.forwardWaits.has(entryCapture.folderId)
      )
      const outcome = await settleLineageEntry(entryCapture, capture.forwardWaits.get(entryCapture.folderId))
      if (outcome.ok) return { ok: true, actualWork: hadWork }
      return {
        ok: false,
        failure: {
          kind: 'lineage' as const,
          label: entryCapture.folderId,
          message: lineageFailureMessage(outcome.reason)
        }
      }
    })
  )
  for (const result of lineageResults) {
    if (result.ok && result.actualWork) anySuccess = true
    else if (!result.ok && result.failure !== undefined) failures.push(result.failure)
  }
  // 未开 tab 的残余写链 drain（notes 之外的 reader 残余——已由每篇 flush-only
  // 覆盖打开 tab；order 外 tab 不存在——写链按篇键隔离，此处兜底等待）
  await Promise.all(capture.readerTabs.map(({ paperId }) => laneDrain(paperId)))
  // notes 仍未落库的篇（首载门控/结构冲突保留）——失败凭据不静默丢
  const notes = useNotesStore.getState().noteByPaper
  for (const [paperId, draft] of Object.entries(notes)) {
    if (draft.pending || draft.saveFailed) {
      const opened = capture.readerTabs.some((tab) => tab.paperId === paperId)
      if (!opened && capture.pendingNotes.includes(paperId)) {
        await flushNotesForTab(paperId, { bypassStructureConflict: true }, round)
        const after = useNotesStore.getState().noteByPaper[paperId]
        if (after !== undefined && (after.pending || after.saveFailed)) {
          failures.push({ kind: 'notes', label: paperId, message: '笔记尚未落库' })
        }
      }
    }
  }
  // [L3b-r3] 末次检查：本轮涉及篇中实际失败过的篇（逐身份遍历，不只看最新
  // pending）——逐篇路径未报失败的（失败后被新编辑清了失败态等）在此补凭据
  for (const paperId of papersFailedInRound(round)) {
    const reported = failures.some(
      (failure) => (failure.kind === 'reader' || failure.kind === 'notes') && failure.label === paperId
    )
    if (!reported) failures.push({ kind: 'notes', label: paperId, message: noteCloseoutFailureReason(paperId) })
  }
  // 在途课题历史意图终态（结果未知不得清）
  const intentsSettled = await waitForIntentsSettled()
  if (!intentsSettled) {
    failures.push({ kind: 'intent', label: '课题历史', message: '有结果未知的在途命令' })
  }
  // W11-T：卸载时暂存的正文可能还在等另一篇的回执。全局残稿只在各篇写完后查一次。
  if (hasPendingAnnotationDrafts()) {
    failures.push({ kind: 'reader', label: '阅读器', message: '仍有未保存的批注或笔记' })
  }
  return { ok: failures.length === 0, failures, anySuccess }
}

/** lineage 收口失败的呈现文字（真实原因分类；不透传底层英文 detail）。 */
function lineageFailureMessage(reason: string | undefined): string {
  if (reason === 'busy') return '该图有在途命令'
  if (reason === 'conflict') return '保存冲突'
  if (reason === 'reconcile-not-applied') return '结构和解未完成'
  if (reason === 'stale') return '图会话已变化'
  return '保存失败'
}

/** checking 重枚举：修订/身份向量比对（不以最初 dirty 列表或 U 的 OR 为判据）。 */
export function participantsChangedSinceCapture(capture: FinalizeCapture): boolean {
  const current = captureParticipants(capture.workspaceId, capture.generation)
  const draftBefore = capture.noteDraft
  const draftAfter = current.noteDraft
  if (
    (draftBefore === null) !== (draftAfter === null) ||
    (draftBefore !== null && draftAfter !== null &&
      (draftBefore.noteId !== draftAfter.noteId || draftBefore.text !== draftAfter.text))
  ) return true
  // reader：修订前进、实例换代或集合增减
  if (current.readerTabs.length !== capture.readerTabs.length) return true
  for (const tab of current.readerTabs) {
    const before = capture.readerTabs.find((item) => item.paperId === tab.paperId)
    if (!before || tab.folderId !== before.folderId || tab.editRevision !== before.editRevision || tab.instanceId !== before.instanceId) {
      return true
    }
  }
  // lineage：修订前进、换代或集合增减
  if (current.lineageEntries.length !== capture.lineageEntries.length) return true
  for (const entry of current.lineageEntries) {
    const before = capture.lineageEntries.find((item) => item.folderId === entry.folderId)
    if (before === undefined || entry.editRevision !== before.editRevision || entry.sessionGeneration !== before.sessionGeneration) {
      return true
    }
    if (entry.forwardWrite != null && entry.forwardWrite !== before.forwardWrite) return true
  }
  return false
}

/** 定稿成功后按捕获身份清参与者 U（W5r1 审核 #9：reader 面核对 workspace/
 *  paperId/instanceId/修订；lineage 面核对同代/修订）。 */
export function clearParticipantUnfinalized(capture: FinalizeCaptureVector, folderId: string): void {
  for (const tab of capture.readerTabs) {
    if (tab.folderId !== folderId) continue
    clearReaderTabUnfinalized(tab.paperId, tab.editRevision, {
      workspaceId: capture.workspaceId,
      instanceId: tab.instanceId
    })
  }
  for (const entry of capture.lineageEntries) {
    if (entry.folderId === folderId) clearLineageEntryUnfinalized(entry)
  }
}

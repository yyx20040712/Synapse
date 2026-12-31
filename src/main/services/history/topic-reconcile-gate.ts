/**
 * [T6.3-B] 和解命令在 commandQueue 结算前只读核实活动夹（requireCurrent）、
 * 课题、篇、目标类型和 ID 归属（folder-history-scope 归属核实和目标绑定）、
 * 原件实例（originInstance 与结算单元 sourceInstance 等值，缺席身份保守不
 * 命中）。既有拒因（版本、future 侧、资格全等、原锚）在 runReconcileSettlement
 * 内保留原序，本门不消费任何结算状态；拒绝零移栈零版本零资格零发布。
 * [T6.4 去重] 本门每次执行新建一张局部实读表：requireCurrent 实读的来源夹
 * 交整栈归属核取用，同一准入内同一图夹只查库一次。
 */
import type { ActiveFolderScope } from './active-folder-scope'
import type {
  TextLocalReconcileJudge,
  TopicHistoryReconcileRequest,
  TopicHistoryRequest,
  TopicHistoryUnit
} from '../../../shared/history/topic-contract'
import { annotationSchema } from '../../../shared/models/annotation'
import { noteSchema } from '../../../shared/models/note'
import { sameAnnotationFingerprint, sameNoteFingerprint } from '../reader-write-guard'
import { isReconcileRequest } from './topic-history-state'
import {
  assertStackOwnership,
  createFolderReadTable,
  type FolderHistoryReads
} from './folder-history-scope'
import type { TopicSessionState } from './topic-history-state'

/**
 * null=放行交既有结算；'source-missing'=端口/来源/originInstance 缺失（生产
 * 装配缺失 fail-closed）；'source-scope-conflict'=C 冲突或原件归属违规；
 * 'reconcile-source-instance-conflict'=原件实例与声明不符；
 * 'reconcile-unit-payload-conflict'=课题/篇/目标类型或 ID 与原件不符（沿用
 * 既有载荷冲突原因词）。
 */
export function reconcileGateRejectionReason(input: {
  requireCurrent?: ActiveFolderScope['requireCurrent']
  folderHistoryReads: FolderHistoryReads
  session: TopicSessionState
  request: TopicHistoryRequest
}): string | null {
  const { request, session } = input
  if (!isReconcileRequest(request)) return null
  const { requireCurrent, folderHistoryReads } = input
  if (
    requireCurrent === undefined ||
    request.source === undefined ||
    request.originInstance === undefined
  ) {
    return 'source-missing'
  }
  const table = createFolderReadTable()
  try {
    requireCurrent(request.source, table)
  } catch {
    return 'source-scope-conflict'
  }
  const reads = folderHistoryReads
  // [T6.4 去重] 整栈核与下方原件核共用同一次读口记忆——同一同步段，不跨 await
  // 或事务（和解结算内另有读口，不沿用本记忆）。
  let assertSelected: (units: readonly TopicHistoryUnit[]) => void
  try {
    // [b-review] 和解实际变动前整栈归属核：removePastUnit/replaceUnits（双侧）
    // 与重挂容量裁决（摘资格）都不得清掉或挤出异夹有效工作。
    assertSelected = assertStackOwnership(session, request.source, reads, table)
  } catch {
    return 'source-scope-conflict'
  }
  const payload = request.reconcile
  if (payload.workspaceId !== request.source.workspaceId) {
    return 'reconcile-unit-payload-conflict'
  }
  const located = session.stack.findUnit(payload.relatedUnitId)
  const remountCandidate =
    located === null &&
    payload.remount !== undefined &&
    payload.remount.unit.unitId === payload.relatedUnitId
      ? payload.remount.unit
      : null
  const unit: TopicHistoryUnit | null = located?.unit ?? remountCandidate
  // 定位与挂载候选皆缺席：交既有结算分支（未命中仍 no_change / 原件 ID 不符
  // 按原 payload 冲突拒绝），本门不重复判定。
  if (unit === null) return null
  try {
    assertSelected([unit])
  } catch {
    return 'source-scope-conflict'
  }
  if (unit.sourceInstance !== undefined && unit.sourceInstance !== request.originInstance) {
    return 'reconcile-source-instance-conflict'
  }
  // 目标类型与 ID 绑定只核栈内原件；挂载候选（remount.unit）交既有结算——
  // 结算在资格全等通过后、插回前以真实 grant.unit 复用本判定（b-fix：伪造
  // 外层目标不能借合法资格重挂），grant-missing/state-conflict/原锚与未命中
  // no_change 旧序不变。
  if (located !== null) return reconcileTargetBindingConflict(payload, unit)
  return null
}

/**
 * 只在结算确需判读时取原对象，保留版本、未命中、future 和重挂资格的原判定顺序。
 * 回执与库行指纹不同就拒绝，不用后一次写的端态解释本次逆写。匹配时改指采用
 * 实库行（包括 updatedAt）；查询异常上抛，交由协调器按失败结算。
 */
export function verifyReconcileEndRow(
  payload: TopicHistoryReconcileRequest['reconcile'],
  reads: FolderHistoryReads,
  judge: TextLocalReconcileJudge
): TextLocalReconcileJudge {
  return input => {
    if (payload.annotationId !== undefined) {
      const row = reads.findAnnotation(payload.annotationId)
      const echo = annotationSchema.safeParse(input.actualEndRow)
      if (row === null || row.paperId !== payload.paperId || !echo.success || !sameAnnotationFingerprint(row, echo.data)) {
        return { kind: 'unrelated' }
      }
      return judge({ ...input, actualEndRow: row })
    }
    const row = reads.findNoteByPaper(payload.paperId)
    const echo = noteSchema.safeParse(input.actualEndRow)
    if (row === null || row.id !== payload.noteId || !echo.success || !sameNoteFingerprint(row, echo.data)) {
      return { kind: 'unrelated' }
    }
    return judge({ ...input, actualEndRow: row })
  }
}

/**
 * [T6.3-B/b-fix] 目标类型与 ID 绑定（reader 文本域恰一目标——与 strict schema
 * 两成员同口径）：payload.paperId 须等于单元 scopeId[0]，payload 声明目标类型
 * 须匹配单元 command，声明 ID 须等于单元冻结 change 的目标 ID。不符返回
 * 'reconcile-unit-payload-conflict'（既有载荷冲突原因词）。settlement 的重挂
 * 分支以真实 grant.unit 复用本判定。
 */
export function reconcileTargetBindingConflict(
  payload: { paperId: string; annotationId?: string; noteId?: string },
  unit: TopicHistoryUnit
): string | null {
  if (unit.domain !== 'reader') return 'reconcile-unit-payload-conflict'
  const scopePaperId = unit.scopeId[0]
  if (payload.paperId !== scopePaperId) return 'reconcile-unit-payload-conflict'
  const forward = unit.forward as Record<string, unknown>
  if (payload.annotationId !== undefined) {
    if (unit.command !== 'annotation-comment-save') return 'reconcile-unit-payload-conflict'
    if (forward.annotationId !== payload.annotationId) return 'reconcile-unit-payload-conflict'
    return null
  }
  if (payload.noteId !== undefined) {
    if (unit.command !== 'paper-note-save') return 'reconcile-unit-payload-conflict'
    const after = forward.after as Record<string, unknown> | undefined
    if (after === undefined || after.id !== payload.noteId) {
      return 'reconcile-unit-payload-conflict'
    }
    return null
  }
  return 'reconcile-unit-payload-conflict'
}

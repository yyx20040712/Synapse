/**
 * [W5a-2] lineage-closeout-port —— lineage 领域收口端口（组合侧枚举）。
 *
 * ── 行为层 ──
 * - 全 registry 会话的捕获/收口/复核：挂起图用 registry 原 entry（不经
 *   saveActiveFolder），每 entry 调其原 lane 的只收口不清账体（lane.closeout
 *   ——显式 drain、needsReload 时和解先行/有界续拉、CONFLICT 判据；不写
 *   redoStack/U 清账 patch——清账归 W5a-3 成功边界）。收口体与显式保存同一
 *   入口守卫（busy 拒绝不排队）。
 * - 悬浮笔记：编辑中草稿 fireLineageNoteCommit 入暂存（其 entry 的 closeout
 *   drain 落库）；编辑器已卸载的残留经 settleNoteDraftResidual 内部 settle 写
 *   路径落库。无 owner/未能成单元=失败凭据（不静默丢、不造成功）。
 * - 复核：entry 仍存活且同代、Q/F 归零、needsReload 已应用、修订捕获比对。
 *   旧 history 错误（saveStatus=error 且 Q0/F0）不阻塞收口判定——按计划
 *   「Q0/F0 的既往零写历史拒绝若无待写、无待和解且不是本轮在途请求失败」，
 *   本轮捕获的收口失败凭据由 closeout outcome 承载。
 *
 * ── 接口层 ──
 * - export function captureLineageEntries(): LineageEntryCapture[]
 * - export async function settleLineageEntry(capture): Promise<LineageEntryCloseout>
 * - export async function settleFloatingNoteDraft(): Promise<'ok' | 'failed'>
 * - export function clearLineageEntryUnfinalized(capture): boolean
 *
 * ── 架构层 ──
 * - lineage 域内件：只经 registry 单一写路径（lane/write）与会话读面；W5a-3
 *   组合根消费本件，不跨 feature 直改 store。
 */
import { lineageRegistry } from './lineage-session-registry'
import { ioUnsettled } from './lineage-io-phase'
import {
  fireLineageNoteCommit,
  hasNoteDraftFlushHandle,
  noteDraftPending,
  noteDraftSnapshot
} from './lineage-note-draft'
import { settleNoteDraftResidual } from './lineage-note-draft-settle'
import { captureEmptyNote } from './lineage-note-navigation'
import type { LineageCloseoutOutcome } from './lineage-session-lane'
import { hasFailedForward, hasOutstandingForward, type ForwardWrite } from './lineage-forward-state'

/** 收口捕获（发起时刻的 entry 身份与修订——复核判据）。 */
export interface LineageEntryCapture {
  folderId: string
  sessionGeneration: number
  editRevision: number
  /** 发起时的正向写身份；正常 pending 可等待清位，新出现/替换的未决写由复核拦截。 */
  forwardWrite?: ForwardWrite | null
  /** 仅切图时比对首次捕获的编辑会话，不参与定稿和清 U 的判定。 */
  emptyNoteEdit?: symbol | undefined
}

export function captureLineageEntries(): LineageEntryCapture[] {
  return lineageRegistry.sessions().map((entry) => ({
    folderId: entry.key,
    sessionGeneration: entry.data.sessionGeneration,
    editRevision: entry.data.editRevision,
    emptyNoteEdit: captureEmptyNote(entry.data),
    forwardWrite: entry.data.forwardWrite
  }))
}

/** S 本轮专用：在同步捕获点固定每张图当时已派发写的结果 Promise。 */
export function captureLineageForwardWaits(): Map<string, Promise<boolean>> {
  const waits = new Map<string, Promise<boolean>>()
  for (const entry of lineageRegistry.sessions()) {
    if (hasOutstandingForward(entry.data)) waits.set(entry.key, entry.lane.awaitForwardWrite())
  }
  return waits
}

export interface LineageEntryCloseout {
  ok: boolean
  /** 失败原因：stale=entry 消亡/换代；closeout reason=lane 收口体拒绝；io-unsettled=复核仍有待写 */
  reason?: 'stale' | LineageCloseoutOutcome['reason'] | 'io-unsettled'
  revisionAtEnd: number
}

/**
 * 单 entry 收口（组合根逐图调用；失败也等待本 entry 已启动分支落定——不短路
 * 其他 entry 的收口）。挂起图与活动图同路径（registry 原 entry 原 lane）。
 */
export async function settleLineageEntry(
  capture: LineageEntryCapture,
  capturedForwardResult?: Promise<boolean>
): Promise<LineageEntryCloseout> {
  const entry = lineageRegistry.entry(capture.folderId)
  if (entry === undefined || !lineageRegistry.isAlive(entry) || entry.data.sessionGeneration !== capture.sessionGeneration) {
    return { ok: false, reason: 'stale', revisionAtEnd: capture.editRevision }
  }
  // 在等待任何其他参与者前先捕获本人写结果；结构失败即使在后续 drag 窗内
  // 完成 keyed 重读并清位，本轮也只能失败，下一次 S 才可重新签成功。
  const forwardResult = capturedForwardResult ??
    (hasOutstandingForward(entry.data) ? entry.lane.awaitForwardWrite() : null)
  const failedBefore = hasFailedForward({ forwardWrite: capture.forwardWrite ?? null }) || hasFailedForward(entry.data)
  await lineageRegistry.awaitDragSettle(capture.folderId)
  if (forwardResult !== null && !(await forwardResult)) {
    return { ok: false, reason: 'flush-failed', revisionAtEnd: entry.data.editRevision }
  }
  const outcome = await entry.lane.closeout()
  const after = lineageRegistry.entry(capture.folderId)
  const revisionAtEnd = after?.data.editRevision ?? capture.editRevision
  if (!outcome.ok) {
    return { ok: false, reason: outcome.reason, revisionAtEnd }
  }
  // 复核：entry 仍存活同代且 IO 落定（Q/F 归零）；needsReload 未应用=和解缺失
  if (
    after === undefined ||
    !lineageRegistry.isAlive(after) ||
    after.data.sessionGeneration !== capture.sessionGeneration ||
    after.data.needsReload ||
    ioUnsettled(after.data)
  ) {
    return { ok: false, reason: 'io-unsettled', revisionAtEnd }
  }
  // 失败已参与本轮，即使 keyed 重读已回权威并清 forwardWrite，本轮也不签成功；
  // 下一次 S 重新捕获后才可放行。正常 pending 等成功后清位不在此列。
  if (failedBefore || hasOutstandingForward(after.data)) {
    return { ok: false, reason: 'io-unsettled', revisionAtEnd }
  }
  return { ok: true, revisionAtEnd }
}

/**
 * 悬浮笔记草稿收口：编辑中（挂载句柄在场）fire-first 入暂存（返回 'ok'——
 * 正文落库由所属 entry 的 settleLineageEntry drain 承担，复核面看
 * noteDraftPending）；已卸载残留经 settleNoteDraftResidual 落库。无 owner/
 * 未能成单元=failed（快照保留如实呈现）。
 */
export interface FloatingNoteSettleOutcome {
  ok: boolean
  /** 交接涉及的会话键（fire=活动图；residual=owner 图）——收口前更新这些
   *  entry 的捕获修订基准（W5r1 审核 #4：交接产生的修订前进不算新编辑）。 */
  folderIds: string[]
}

/** 编辑中草稿（挂载句柄在场）fire-first 入暂存；已卸载残留经内部 settle 写路径落库。 */
export async function settleFloatingNoteDraft(): Promise<FloatingNoteSettleOutcome> {
  if (!noteDraftPending()) return { ok: true, folderIds: [] }
  if (hasNoteDraftFlushHandle()) {
    // 编辑器在场：fire-first 入暂存队列（flushing 窗/句柄拒绝=closeOutDeclined
    // 语义——pending 保真，本轮凭复核面判失败）；交接目标=活动图
    fireLineageNoteCommit()
    const ok = !noteDraftPending()
    return { ok, folderIds: ok ? [lineageRegistry.activeFolder()] : [] }
  }
  // 残留径：owner 会话由 settleNoteDraftResidual 选择（先活动后其余在册）
  const snap = noteDraftSnapshot()
  const ownerFolder = snap !== null
    ? lineageRegistry.sessions().find((e) => e.data.floatingNotes.some((n) => n.id === snap.noteId))?.key
    : undefined
  const settled = await settleNoteDraftResidual()
  const ok = settled || noteDraftSnapshot() === null
  return { ok, folderIds: ok && ownerFolder !== undefined ? [ownerFolder] : [] }
}

/**
 * 全局定稿成功后按捕获身份清该图 U（revision 未前进才清——期间新编辑灰点
 * 不被旧回执误清；entry 消亡/换代=false 零写）。返回是否已清。
 */
export function clearLineageEntryUnfinalized(capture: LineageEntryCapture): boolean {
  const entry = lineageRegistry.entry(capture.folderId)
  if (entry === undefined || !lineageRegistry.isAlive(entry) || entry.data.sessionGeneration !== capture.sessionGeneration) {
    return false
  }
  if (entry.data.editRevision !== capture.editRevision) return false
  if (hasOutstandingForward(entry.data)) return false
  if (entry.data.unfinalized) {
    lineageRegistry.update(capture.folderId, { unfinalized: false })
    return true
  }
  return true
}

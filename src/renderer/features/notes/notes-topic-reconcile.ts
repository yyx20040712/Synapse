/**
 * W9① notes-topic-reconcile —— 总评局部文本撤销和解的关联域件（W4
 * annotation-comment-reconcile 同型；与 notes-topic-write 互不 import 环——
 * 写面经本件登记关联，本件不回引写面）。
 *
 * ── 局部文本撤销和解（裁决 1/5；A2 批准的原 text-local-reconcile 总评分支）──
 * - 局部 Ctrl+Z/重做的实际逆写沿既有严格整行条件写（原裸写体，独走 api.notes.save
 *   不入 W1 正向）；成功后派发 text-local-reconcile（零 SQL 写，协调器栈内结算），
 *   成功不新增全局正向记录。关联单元由提交回执登记的篇级关联表按 afterText 寻址；
 *   完全抵消响应携带的锚与原载荷由本件持有（renderer 不自记栈位），局部重做回传重挂。
 */
import { submitTopicTextLocalReconcile } from '../../shared/history/topic-comment-client'
import { currentReaderHistoryWorkspaceId } from '../../shared/history/reader-history-backend'
import {
  peekTopicHistorySession,
  topicHistoryIsolationActive
} from '../../shared/history/topic-history-client'
import { peekTopicFinalizeBoundary } from '../../shared/history/topic-finalize-boundary'
import { registerTopicProjectionSweep } from '../../shared/history/topic-projection-sweep'
import type { TopicHistorySnapshot } from '@shared/history/topic-contract'
import { readerNoteSaveChangeSchema } from '@shared/history/reader-topic-contract'
import type {
  TopicHistoryReconcileOutcome,
  TopicHistoryUnit
} from '@shared/history/topic-contract'
import type { Note } from '@shared/models/note'

interface NoteUnitAssociation {
  unitId: string
  /** 单元前值正文（null=初始缺行——可比性经空物理行承载，见 judge 分支）。 */
  beforeContent: string | null
  /** 当前有效后值（部分抵消改指后同步；重挂后恢复原后值）。 */
  afterContent: string
  originalAfterContent: string
  /** 完全抵消移栈后由协调器响应持有的重挂锚与原载荷。 */
  removed?: { anchor: { side: 'past'; predecessorUnitId: string | null }; unit: TopicHistoryUnit }
  /** 原提交的已提交版本（提交回执携带；定稿封口判旧依据——W5r2 同口径）。 */
  committedVersion: number
}

const associationsByPaper = new Map<string, NoteUnitAssociation[]>()

/** 总评保存提交回执登记关联单元（局部撤销的和解目标单源）。 */
export function recordNoteUnitAssociation(
  paperId: string,
  unit: TopicHistoryUnit,
  committedVersion: number
): void {
  if (unit.command !== 'paper-note-save') return
  // 登记入口拒绝门：原提交版本早于同代定稿封口版本的关联不再登记（W5r3 同口径
  // ——定稿清理后执行的旧回执后置步骤不得重新登记已过期关联）。
  const session = peekTopicHistorySession()
  const boundary = session !== null ? peekTopicFinalizeBoundary(session.generation) : null
  if (boundary !== null && committedVersion < boundary.sealedVersion) return
  const change = readerNoteSaveChangeSchema.safeParse(unit.forward)
  if (!change.success) return
  const list = associationsByPaper.get(paperId) ?? []
  list.push({
    unitId: unit.unitId,
    beforeContent: change.data.before?.contentMd ?? null,
    afterContent: change.data.after.contentMd,
    originalAfterContent: change.data.after.contentMd,
    committedVersion
  })
  associationsByPaper.set(paperId, list)
}

function applyReconcileOutcome(related: NoteUnitAssociation, reconcile: TopicHistoryReconcileOutcome): void {
  if (reconcile.outcome === 'removed') {
    if (reconcile.removedUnit === undefined) return
    related.removed = {
      anchor: reconcile.removedAnchor ?? { side: 'past', predecessorUnitId: null },
      unit: reconcile.removedUnit
    }
    return
  }
  if (reconcile.outcome === 'repointed') {
    const change = reconcile.repointedUnit === undefined
      ? undefined
      : readerNoteSaveChangeSchema.safeParse(reconcile.repointedUnit.forward)
    if (change?.success) related.afterContent = change.data.after.contentMd
    return
  }
  if (reconcile.outcome === 'remounted') {
    related.removed = undefined
    related.afterContent = related.originalAfterContent
  }
}

/**
 * 局部撤销/重做实际逆写成功后的和解派发：一次 SQLite 逆写、零新增全局正向记
 * 录；协调器按实际端态做移栈/改指/重挂结算。结果未知沿 W1 惯例（同号核账），
 * 失败保留现状待下次局部命令再核。
 */
export function dispatchNoteTextReconcile(args: {
  paperId: string
  /** 局部命令方向；实际逆写已按严格整行条件写落库。 */
  direction: 'undo' | 'redo'
  /** 被逆转逻辑单元的 afterText（和解目标=关联后值与之相等的单元）。 */
  reversedFrom: string
  /** 实际逆写落库后的真实端态行（回执行，非伪行）。 */
  actualEndRow: Note
}): void {
  if (!topicHistoryIsolationActive()) return
  const list = associationsByPaper.get(args.paperId)
  if (list === undefined) return
  const related = [...list].reverse().find((item) => item.afterContent === args.reversedFrom)
  if (related === undefined) return
  const source = args.direction === 'undo' ? 'local-undo' as const : 'local-redo' as const
  const remount = source === 'local-redo' && related.removed !== undefined
    ? { anchor: { ...related.removed.anchor }, unit: related.removed.unit }
    : undefined
  void submitTopicTextLocalReconcile({
    workspaceId: currentReaderHistoryWorkspaceId(),
    paperId: args.paperId,
    noteId: args.actualEndRow.id,
    relatedUnitId: related.unitId,
    source,
    actualEndRow: args.actualEndRow,
    ...(remount === undefined ? {} : { remount })
  })
    .then((outcome) => {
      if (outcome.done) applyReconcileOutcome(related, outcome.reconcile)
    })
    .catch(() => undefined)
}

// ── W5 全局定稿的关联边界（主控裁决 7 同口径）──

/**
 * 按封口边界清理旧关联：原提交版本 committedVersion < sealedVersion 的条目整条
 * 移除（含 removed 锚与前后值）；边界后新提交一律保留。generation 不匹配=不清。
 */
export function clearNoteAssociationsBeforeBoundary(boundary: {
  generation: string
  sealedVersion: number
}): void {
  const session = peekTopicHistorySession()
  if (session === null || session.generation !== boundary.generation) return
  for (const [paperId, list] of [...associationsByPaper.entries()]) {
    const kept = list.filter((item) => item.committedVersion >= boundary.sealedVersion)
    if (kept.length === 0) associationsByPaper.delete(paperId)
    else associationsByPaper.set(paperId, kept)
  }
}

/** 只读测试面：当前登记的全部关联 unitId（annotation-comment-reconcile 先例——生产代码不调用）。 */
export function listNoteAssociationUnitIds(): string[] {
  const ids: string[] = []
  for (const list of associationsByPaper.values()) {
    for (const item of list) ids.push(item.unitId)
  }
  return ids
}

/** 测试隔离锚（生产代码不调用）。 */
export function resetNoteAssociationsForTests(): void {
  associationsByPaper.clear()
}

/**
 * W11 片 E：截深/边界清除后的死镜像清理（annotation-comment-reconcile 同型判
 * 据——纯本地判读，按调用方传入的当前权威快照）：无 removed 且单元已不在快照
 * 两侧的条目整条移除；removed 镜像的字符串锚前驱已不在快照两侧→摘 removed
 * （main 容量裁决同步释放资格），锚=null 或仍快照在案→保留。摘后 removed 空
 * 且单元缺席的条目随之移除。快照未绑定（off/常规档）零清理。
 */
export function pruneDeadNoteAssociationMirrors(snapshot: TopicHistorySnapshot): void {
  const present = (unitId: string): boolean =>
    snapshot.past.some((unit) => unit.unitId === unitId) ||
    snapshot.future.some((unit) => unit.unitId === unitId)
  for (const [paperIdKey, list] of [...associationsByPaper.entries()]) {
    const kept = list.filter((item) => {
      if (item.removed !== undefined) {
        const anchorId = item.removed.anchor.predecessorUnitId
        if (anchorId !== null && !present(anchorId)) item.removed = undefined
      }
      return item.removed !== undefined || present(item.unitId)
    })
    if (kept.length === 0) associationsByPaper.delete(paperIdKey)
    else associationsByPaper.set(paperIdKey, kept)
  }
}

// W11 片 E：显式权威拉取点（bind/syncSnapshot）摘死镜像（注册口=
// topic-projection-sweep；observe 背景拉取不派发——同 annotation-comment-
// reconcile 同口径）。
registerTopicProjectionSweep(pruneDeadNoteAssociationMirrors)

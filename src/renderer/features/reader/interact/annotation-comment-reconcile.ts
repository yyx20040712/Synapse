/**
 * W4 局部文本撤销和解的关联域件（[W5a-2] 自 annotation-comment-isolation 拆出
 * ——该件已触 500 硬限；关联表/和解派发的函数与注释随代码迁移，行为逐位一致，
 * 消费面经 annotation-comment-isolation 的 re-export 兼容）。
 *
 * ── 局部文本撤销和解（裁决 1/5）──
 * - 局部 Ctrl+Z/重做的实际逆写沿既有严格整行条件写；成功后派发 text-local-
 *   reconcile（零 SQL 写，协调器栈内结算），成功不新增全局正向记录。关联单元由
 *   提交回执登记的注解级关联表按 afterText 寻址；完全抵消响应携带的锚与原载荷
 *   由本件持有（renderer 不自记栈位），局部重做回传重挂。
 */
import {
  submitTopicTextLocalReconcile
} from '../../../shared/history/topic-comment-client'
import {
  currentReaderHistoryBackend,
  currentReaderHistoryWorkspaceId
} from '../../../shared/history/reader-history-backend'
import {
  peekTopicHistorySession,
  topicHistoryIsolationActive
} from '../../../shared/history/topic-history-client'
import { peekTopicFinalizeBoundary } from '../../../shared/history/topic-finalize-boundary'
import { registerTopicProjectionSweep } from '../../../shared/history/topic-projection-sweep'
import type { TopicHistorySnapshot } from '@shared/history/topic-contract'
import { readerAnnotationCommentSaveChangeSchema } from '@shared/history/reader-topic-contract'
import type {
  TopicHistoryReconcileOutcome,
  TopicHistoryUnit
} from '@shared/history/topic-contract'
import type { Annotation } from '@shared/models/annotation'

/** 与 annotation-comment-isolation 同判据（本地计算——两件互不 import，零环）。 */
function commentIsolationWriteActive(): boolean {
  return topicHistoryIsolationActive() && currentReaderHistoryBackend() !== 'off'
}

interface CommentUnitAssociation {
  unitId: string
  beforeComment: string
  /** 当前有效后值（部分抵消改指后同步；重挂后恢复原后值）。 */
  afterComment: string
  originalAfterComment: string
  /** 完全抵消移栈后由协调器响应持有的重挂锚与原载荷。 */
  removed?: { anchor: { side: 'past'; predecessorUnitId: string | null }; unit: TopicHistoryUnit }
  /**
   * W5r2（审核 R2-P2）：原提交的已提交版本（提交回执携带的 committedVersion——
   * renderer 内存元数据，非 IPC/业务契约字段——主控裁决 7 的「不加版本字段」
   * 指契约面）。定稿封口判旧依据：committedVersion < sealedVersion=旧关联——
   * 覆盖「提交先于封口但登记（回显/后置 bookkeeping）晚于封口」窗；边界后
   * 新提交（提交版本≥封口版本）一律保留。
   */
  committedVersion: number
}

const associationsByAnnotation = new Map<string, CommentUnitAssociation[]>()

/** comment 保存提交回执登记关联单元（局部撤销的和解目标单源）。 */
export function recordCommentUnitAssociation(
  annotationId: string,
  paperId: string,
  unit: TopicHistoryUnit,
  committedVersion: number
): void {
  if (unit.command !== 'annotation-comment-save') return
  // W5r3（审核 R3-P2）登记入口拒绝门：原提交版本早于同代定稿封口版本的关联
  // 不再登记——定稿清理完成后才执行的旧 comment 后置步骤（回执/后置
  // bookkeeping 晚到）不得重新登记已过期关联；边界后新提交正常登记。
  const session = peekTopicHistorySession()
  const boundary = session !== null ? peekTopicFinalizeBoundary(session.generation) : null
  if (boundary !== null && committedVersion < boundary.sealedVersion) return
  const change = readerAnnotationCommentSaveChangeSchema.safeParse(unit.forward)
  if (!change.success) return
  const list = associationsByAnnotation.get(annotationId) ?? []
  list.push({
    unitId: unit.unitId,
    beforeComment: change.data.before.comment,
    afterComment: change.data.after.comment,
    originalAfterComment: change.data.after.comment,
    committedVersion
  })
  associationsByAnnotation.set(annotationId, list)
}

function applyReconcileOutcome(related: CommentUnitAssociation, reconcile: TopicHistoryReconcileOutcome): void {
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
      : readerAnnotationCommentSaveChangeSchema.safeParse(reconcile.repointedUnit.forward)
    if (change?.success) related.afterComment = change.data.after.comment
    return
  }
  if (reconcile.outcome === 'remounted') {
    related.removed = undefined
    related.afterComment = related.originalAfterComment
  }
}

/**
 * 局部撤销/重做实际逆写成功后的和解派发：一次 SQLite 逆写、零新增全局正向记
 * 录；协调器按实际端态做移栈/改指/重挂结算。结果未知沿 W1 惯例（同号核账），
 * 失败保留现状待下次局部命令再核。
 */
export function dispatchCommentTextReconcile(args: {
  annotationId: string
  paperId: string
  /** 局部命令方向；实际逆写已按严格整行条件写落库。 */
  direction: 'undo' | 'redo'
  /** 被逆转逻辑单元的 afterText（和解目标=关联后值与之相等的单元）。 */
  reversedFrom: string
  /** 实际逆写落库后的真实端态行（回执行，非伪行）。 */
  actualEndRow: Annotation
}): void {
  if (!commentIsolationWriteActive()) return
  const list = associationsByAnnotation.get(args.annotationId)
  if (list === undefined) return
  const related = [...list].reverse().find((item) => item.afterComment === args.reversedFrom)
  if (related === undefined) return
  const source = args.direction === 'undo' ? 'local-undo' as const : 'local-redo' as const
  const remount = source === 'local-redo' && related.removed !== undefined
    ? { anchor: { ...related.removed.anchor }, unit: related.removed.unit }
    : undefined
  void submitTopicTextLocalReconcile({
    workspaceId: currentReaderHistoryWorkspaceId(),
    paperId: args.paperId,
    annotationId: args.annotationId,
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

// ── W5 全局定稿的关联边界（主控裁决 7）──

/**
 * W5r2（审核 R2-P2）按封口边界清理旧关联：原提交版本 committedVersion <
 * sealedVersion 的条目整条移除（含 removed 锚与前后值）——判定用原提交的
 * 已提交版本，登记时点晚于封口的旧提交同样识别为旧；边界后新提交一律保留。
 * generation 不匹配=不做清理（边界只判本代）。
 */
export function clearCommentAssociationsBeforeBoundary(boundary: {
  generation: string
  sealedVersion: number
}): void {
  const session = peekTopicHistorySession()
  if (session === null || session.generation !== boundary.generation) return
  for (const [annotationId, list] of [...associationsByAnnotation.entries()]) {
    const kept = list.filter((item) => item.committedVersion >= boundary.sealedVersion)
    if (kept.length === 0) associationsByAnnotation.delete(annotationId)
    else associationsByAnnotation.set(annotationId, kept)
  }
}

/**
 * [W9③] 旧文本目标删除后失效：清除该注解的关联表条目（含完全抵消移栈持有的
 * 重挂锚与原载荷）——删除成功后遗留关联/重挂资格不得以旧 UUID 重挂（迟到的
 * 局部回执与旧 grant 由此失去 renderer 侧派发源；main 侧由重建改指与版本/
 * 判读门兜底）。删除失败路径不调用（草稿可重试，关联保留）。
 */
export function clearCommentAssociationsForAnnotation(annotationId: string): void {
  associationsByAnnotation.delete(annotationId)
}

/**
 * W11 片 E：截深/边界清除后的死镜像清理（纯本地判读——按调用方传入的当前权
 * 威快照判，不加 IPC/契约面）。判据与 main 容量裁决（topic-history-capacity
 * 释放死资格）同型：
 * ①无 removed 的条目，单元已不在快照两侧（截深/删除/截止清除确定性不可逆）
 *   →整条移除；
 * ②有 removed 的条目（完全抵消暂离 past 的合法重挂镜像），字符串锚前驱已不
 *   在快照两侧→重挂确定性不可再消费（main 同步段已释放资格）→仅摘 removed；
 *   锚=null 恒可插回栈首、锚仍快照在案（含暂居 future）→保留——不把暂离
 *   P/F 的合法 grant 一概当过期。摘后 removed 空且单元缺席的条目随 ① 移除。
 * 快照未绑定（off/常规档）不注册派发面=零清理，不动兼容档状态。
 */
export function pruneDeadCommentAssociationMirrors(snapshot: TopicHistorySnapshot): void {
  const present = (unitId: string): boolean =>
    snapshot.past.some((unit) => unit.unitId === unitId) ||
    snapshot.future.some((unit) => unit.unitId === unitId)
  for (const [annotationId, list] of [...associationsByAnnotation.entries()]) {
    const kept = list.filter((item) => {
      if (item.removed !== undefined) {
        const anchorId = item.removed.anchor.predecessorUnitId
        if (anchorId !== null && !present(anchorId)) item.removed = undefined
      }
      return item.removed !== undefined || present(item.unitId)
    })
    if (kept.length === 0) associationsByAnnotation.delete(annotationId)
    else associationsByAnnotation.set(annotationId, kept)
  }
}

// W11 片 E：显式权威拉取点（bind/syncSnapshot）摘死镜像（注册口=
// topic-projection-sweep；observe 背景拉取不派发——同一响应的移除镜像登记在
// 响应返回后，先清会误删；刷新失败不派发——缺席判死无迟到窗；幂等注册）。
registerTopicProjectionSweep(pruneDeadCommentAssociationMirrors)

/** 只读测试面：当前登记的全部关联 unitId（reset 锚同先例——生产代码不调用）。 */
export function listCommentAssociationUnitIds(): string[] {
  const ids: string[] = []
  for (const list of associationsByAnnotation.values()) {
    for (const item of list) ids.push(item.unitId)
  }
  return ids
}

/** 测试隔离锚的关联表部分（annotation-comment-isolation.resetCommentIsolationForTests 委托）。 */
export function resetCommentAssociationsForTests(): void {
  associationsByAnnotation.clear()
}

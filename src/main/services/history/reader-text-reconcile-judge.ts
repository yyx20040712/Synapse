/**
 * W4 局部文本和解的标准化判定端口（裁决 1）：比较判定驻 reader 域，协调器只
 * 接收判定并执行栈结算。指纹剔除 updatedAt 类易变字段；单元一律取自栈内已
 * 结算单元（forward=提交态 change），部分抵消按 replaceUnits 返回改指后完整
 * 单元（after 侧与 undo 期望当前端态同指实际端态，撤销写回前值不受影响）。
 * W9①：总评目标沿同端口增严格分支（reader-note-reconcile-judge 分件）——
 * 原批注请求路径零变化。
 */
import { annotationSchema } from '../../../shared/models/annotation'
import {
  readerAnnotationCommentRestoreSchema,
  type ReaderAnnotationCommentSaveChange
} from '../../../shared/history/reader-topic-contract'
import type {
  TextLocalReconcileJudge,
  TextLocalReconcileJudgement,
  TopicHistoryUnit
} from '../../../shared/history/topic-contract'
import { sameAnnotationFingerprint } from '../reader-write-guard'
import { judgeNoteUnit } from './reader-note-reconcile-judge'

function parseUnitChange(unit: TopicHistoryUnit): ReaderAnnotationCommentSaveChange | null {
  const parsed = readerAnnotationCommentRestoreSchema.safeParse(unit.forward)
  return parsed.success ? parsed.data : null
}

/** 部分抵消改指：实际端态行替换单元 after 侧；undo 的期望当前端态同步改指。 */
function repointUnit(
  unit: TopicHistoryUnit,
  change: ReaderAnnotationCommentSaveChange,
  actualEndRow: ReaderAnnotationCommentSaveChange['after']
): TextLocalReconcileJudgement {
  const undo = readerAnnotationCommentRestoreSchema.safeParse(unit.inverse.undo)
  const redo = readerAnnotationCommentRestoreSchema.safeParse(unit.inverse.redo)
  if (!undo.success || !redo.success) return { kind: 'unrelated' }
  const repointed: ReaderAnnotationCommentSaveChange = { ...change, after: actualEndRow }
  return {
    kind: 'repointed',
    unit: {
      ...unit,
      forward: repointed,
      inverse: {
        undo: { ...undo.data, before: actualEndRow },
        redo: { ...redo.data, after: actualEndRow }
      }
    }
  }
}

export function createReaderTextReconcileJudge(): TextLocalReconcileJudge {
  return ({ relatedUnit, actualEndRow }) => {
    // W9① 总评分支先行（非总评目标返回 null 落回原批注判读）
    const noteJudged = judgeNoteUnit(relatedUnit, actualEndRow)
    if (noteJudged !== null) return noteJudged
    if (relatedUnit.command !== 'annotation-comment-save') return { kind: 'unrelated' }
    const change = parseUnitChange(relatedUnit)
    if (change === null) return { kind: 'unrelated' }
    const row = annotationSchema.safeParse(actualEndRow)
    if (!row.success || row.data.id !== change.annotationId || row.data.paperId !== change.paperId) {
      return { kind: 'unrelated' }
    }
    if (sameAnnotationFingerprint(row.data, change.before)) return { kind: 'unit-before' }
    if (sameAnnotationFingerprint(row.data, change.after)) return { kind: 'unit-after' }
    return repointUnit(relatedUnit, change, row.data)
  }
}

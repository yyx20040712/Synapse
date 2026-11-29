/**
 * W4 局部文本和解的标准化判定端口（裁决 1）：比较判定驻 reader 域，协调器只
 * 接收判定并执行栈结算。指纹语义剔除 updatedAt 类易变字段——否则完全抵消被
 * 误判为部分抵消。判定输入的单元一律取自栈内已结算单元（forward 为提交态
 * change 载荷）；部分抵消按 replaceUnits 语义返回改指后的完整单元：forward 与
 * inverse.redo 的 after、inverse.undo 的 before 同指实际端态（全局重做写实际
 * 端态，撤销写回前值不受影响）。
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

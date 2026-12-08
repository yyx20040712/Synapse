/**
 * W9① 局部文本和解的总评目标判定（原 text-local-reconcile 端口的总评严格分
 * 支，A2 批准——自 reader-text-reconcile-judge 分件，原批注路径零变化）。指纹
 * 剔除 updatedAt 类易变字段；完全抵消的「单元前值」=before ?? 同 ID 空行（在
 * 场空物理行与原逻辑空基线在同 id 上可比）；部分抵消按 replaceUnits 语义改指：
 * after 侧与 undo.expected/redo.row 同指实际端态，undo.row/redo.expected 保持
 * 前值侧（初始缺行单元以同 ID 空行承载）。
 */
import { noteSchema, type Note } from '../../../shared/models/note'
import {
  readerNoteRestoreSchema,
  readerNoteSaveChangeSchema,
  type ReaderNoteSaveChange
} from '../../../shared/history/reader-topic-contract'
import type {
  TextLocalReconcileJudgement,
  TopicHistoryUnit
} from '../../../shared/history/topic-contract'
import { sameNoteFingerprint } from '../reader-write-guard'
import { emptyNoteRowOf } from './reader-topic-note'

function parseNoteUnitChange(unit: TopicHistoryUnit): ReaderNoteSaveChange | null {
  const parsed = readerNoteSaveChangeSchema.safeParse(unit.forward)
  return parsed.success ? parsed.data : null
}

/** W9① 部分抵消改指（总评）。 */
function repointNoteUnit(
  unit: TopicHistoryUnit,
  change: ReaderNoteSaveChange,
  actualEndRow: Note
): TextLocalReconcileJudgement {
  const undo = readerNoteRestoreSchema.safeParse(unit.inverse.undo)
  const redo = readerNoteRestoreSchema.safeParse(unit.inverse.redo)
  if (!undo.success || !redo.success) return { kind: 'unrelated' }
  const beforeSide = change.before ?? emptyNoteRowOf(actualEndRow)
  return {
    kind: 'repointed',
    unit: {
      ...unit,
      forward: { ...change, after: actualEndRow },
      inverse: {
        undo: { ...undo.data, expected: actualEndRow, row: change.before ?? emptyNoteRowOf(actualEndRow) },
        redo: { ...redo.data, expected: beforeSide, row: actualEndRow }
      }
    }
  }
}

/**
 * 总评目标判读：row 同篇同 noteId 的真实 Note，与前值侧/后值指纹三分类；返回
 * null=非总评单元或载荷/端态行不可证（交回调用面按 unrelated 处理）。
 */
export function judgeNoteUnit(
  relatedUnit: TopicHistoryUnit,
  actualEndRow: unknown
): TextLocalReconcileJudgement | null {
  if (relatedUnit.command !== 'paper-note-save') return null
  const change = parseNoteUnitChange(relatedUnit)
  if (change === null) return null
  const row = noteSchema.safeParse(actualEndRow)
  if (!row.success || row.data.paperId !== change.paperId || row.data.id !== change.after.id) {
    return null
  }
  const beforeSide = change.before ?? emptyNoteRowOf(change.after)
  if (sameNoteFingerprint(row.data, beforeSide)) return { kind: 'unit-before' }
  if (sameNoteFingerprint(row.data, change.after)) return { kind: 'unit-after' }
  return repointNoteUnit(relatedUnit, change, row.data)
}

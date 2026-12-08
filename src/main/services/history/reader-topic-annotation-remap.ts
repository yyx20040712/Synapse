/**
 * W9③ 类型化批注改指器（自 reader-topic-adapter 迁出并按 §3.1 第二条扩型——
 * 函数与注释随代码迁移）。重建批注（W2 create 重做重建、W9③ 撤独立删除重建）
 * 时，同篇且命中的既有单元在**同一提交**内改指新 UUID：forward、inverse.undo/
 * redo 三侧载荷、内嵌实读行、entityDeps 逐一改写。只按类型化载荷改关联键——
 * 不字符串全局替换、不改 unitId、不碰 paper/edge-pair/paper-tag 键语义；重建
 * 拥有的新 id/createdAt 取重建回显行，各历史前后业务值（含锚/正文）保留。
 * 命令覆盖：annotation-reference（类型化 ID）、annotation-comment-save（W4 整
 * 行 before/after）、annotation-create（W2 结算整行）、annotation-delete（W9③
 * 删前行＋重建回显）——create/delete 两种结算单元不覆改指则「先 create、再更新、
 * 再独立删除」旅程在新可执行载荷中残留旧 UUID。
 */
import {
  readerAnnotationCommentRestoreSchema,
  readerAnnotationCreateChangeSchema,
  readerAnnotationDeleteChangeSchema
} from '../../../shared/history/reader-topic-contract'
import type { TopicHistoryChange, TopicHistoryUnit } from '../../../shared/history/topic-contract'
import { repointAnnotationDeps } from '../../../shared/history/topic-entity-deps'
import type { Annotation } from '../../../shared/models/annotation'

function referenceId(value: unknown): string | null {
  if (typeof value !== 'object' || value === null) return null
  const record = value as { kind?: unknown; annotationId?: unknown }
  return record.kind === 'annotation-reference' && typeof record.annotationId === 'string'
    ? record.annotationId
    : null
}

function mapReferenceOrNull(value: unknown, fromId: string, toId: string): TopicHistoryChange | null {
  if (referenceId(value) !== fromId) return null
  const record = value as { kind: 'annotation-reference'; annotationId: string } & Record<string, unknown>
  return { ...record, annotationId: toId }
}

/** 重建再生字段（id/createdAt 等指纹保护字段）取重建回显行；comment/updatedAt
 *  保留原载荷语义——撤销/重做严格整行门按重建行通过。 */
function remapRow(row: Annotation, fromId: string, toId: string, rebuilt: Annotation): Annotation {
  return row.id === fromId ? { ...rebuilt, comment: row.comment, updatedAt: row.updatedAt } : row
}

function remapCreateChange(value: unknown, fromId: string, toId: string, rebuilt: Annotation): TopicHistoryChange | null {
  const parsed = readerAnnotationCreateChangeSchema.safeParse(value)
  if (!parsed.success || parsed.data.annotation?.id !== fromId) return null
  const change = parsed.data
  return { ...change, annotation: change.annotation === null ? null : remapRow(change.annotation, fromId, toId, rebuilt) }
}

function remapDeleteChange(value: unknown, fromId: string, toId: string, rebuilt: Annotation): TopicHistoryChange | null {
  const parsed = readerAnnotationDeleteChangeSchema.safeParse(value)
  if (!parsed.success || parsed.data.annotationId !== fromId) return null
  const change = parsed.data
  return { ...change, annotationId: toId, annotation: remapRow(change.annotation, fromId, toId, rebuilt) }
}

function remapCommentSaveChange(value: unknown, fromId: string, toId: string, rebuilt: Annotation): TopicHistoryChange | null {
  const parsed = readerAnnotationCommentRestoreSchema.safeParse(value)
  if (!parsed.success || parsed.data.annotationId !== fromId) return null
  const change = parsed.data
  return {
    ...change,
    annotationId: toId,
    before: remapRow(change.before, fromId, toId, rebuilt),
    after: remapRow(change.after, fromId, toId, rebuilt)
  }
}

/** 单个 change 的类型化改指：命中四类批注载荷之一才改写，其余原样返回。 */
function remapChange(value: unknown, fromId: string, toId: string, rebuilt: Annotation): TopicHistoryChange {
  return (
    mapReferenceOrNull(value, fromId, toId) ??
    remapDeleteChange(value, fromId, toId, rebuilt) ??
    remapCreateChange(value, fromId, toId, rebuilt) ??
    remapCommentSaveChange(value, fromId, toId, rebuilt) ??
    (value as TopicHistoryChange)
  )
}

/** 载荷是否引用旧批注 id（任一类型命中即该单元需要改指）。 */
function referencesAnnotationId(value: unknown, fromId: string): boolean {
  if (referenceId(value) === fromId) return true
  const deleted = readerAnnotationDeleteChangeSchema.safeParse(value)
  if (deleted.success && deleted.data.annotationId === fromId) return true
  const created = readerAnnotationCreateChangeSchema.safeParse(value)
  if (created.success && created.data.annotation?.id === fromId) return true
  const saved = readerAnnotationCommentRestoreSchema.safeParse(value)
  return saved.success && saved.data.annotationId === fromId
}

const REMAPPABLE_COMMANDS = new Set([
  'annotation-reference',
  'annotation-comment-save',
  'annotation-create',
  'annotation-delete'
])

/** 重建批注时改写同篇关联单元（G/R1）：三侧载荷与 entityDeps 同步替换两侧
 *  （annotation/comment 键改指新 UUID；paper/复合键语义不变）；同篇且源实例适
 *  用由调用面的 relatedUnits 过滤保证（relatedUnitsFor 已按域+scope 过滤）。
 *  rebuilt=重建回显行（全部再生字段单源）。 */
export function remapAnnotationUnit(
  unit: TopicHistoryUnit,
  fromId: string,
  toId: string,
  rebuilt: Annotation
): TopicHistoryUnit {
  const remapped: TopicHistoryUnit = {
    ...unit,
    forward: remapChange(unit.forward, fromId, toId, rebuilt),
    inverse: {
      undo: remapChange(unit.inverse.undo, fromId, toId, rebuilt),
      redo: remapChange(unit.inverse.redo, fromId, toId, rebuilt)
    }
  }
  if (unit.entityDeps === undefined) return remapped
  return { ...remapped, entityDeps: repointAnnotationDeps(unit.entityDeps, fromId, toId) }
}

/**
 * W2/W9③ 重建改指的依赖替换单元（凡重建都用 relatedUnitsFor→本函数→
 * replaceUnits 同提交改指两侧）：同篇、可改指命令、三侧任一引用旧 id 的既有
 * 单元逐一完整改指；无关单元（同篇不同 id/他篇同文字）原样保留不进依赖表。
 */
export function dependencyUnitsForRebuild(
  relatedUnits: readonly TopicHistoryUnit[],
  paperId: string,
  fromId: string,
  toId: string,
  rebuilt: Annotation
): TopicHistoryUnit[] {
  return relatedUnits
    .filter(
      (unit) =>
        unit.domain === 'reader' &&
        unit.scopeId[0] === paperId &&
        REMAPPABLE_COMMANDS.has(unit.command) &&
        (referencesAnnotationId(unit.forward, fromId) ||
          referencesAnnotationId(unit.inverse.undo, fromId) ||
          referencesAnnotationId(unit.inverse.redo, fromId))
    )
    .map((unit) => remapAnnotationUnit(unit, fromId, toId, rebuilt))
}

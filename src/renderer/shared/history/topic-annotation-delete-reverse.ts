/**
 * W9③：独立删除单元（command=annotation-delete）的逆向判读分件（冻结/判读按
 * 批注删除分新件——plan §6 预算行；判读本体不旁路 topic-reader-reverse-result
 * 的既有 comment/note/create 出口）。两方向：
 * - undo=重建：回显行取结算载荷 inverse.undo（annotation-create 形重建载荷——
 *   annotation=重建实回显行，真实新 id/createdAt）；快照已推进（回执滞后窗内
 *   另有提交）按当前权威业务行判读——行在=回显权威行（旧载荷只用于定位 id），
 *   行不在（已重删/改键）=判 none 不复活已删实体。
 * - redo=删除：删除 id 取结算载荷 forward（严格期望的最新重建行）；apply=
 *   remove——不闪已删 id 的定位锚由 topic-history-locate 按本方向删前行提取。
 * 非 annotation-delete 单元返回 null（调用面落回既有判读）。
 */
import { readerAnnotationCreateChangeSchema, readerAnnotationDeleteChangeSchema } from '../../../shared/history/reader-topic-contract'
import type { TopicHistorySnapshot, TopicHistoryUnit } from '../../../shared/history/topic-contract'
import type { Annotation } from '../../../shared/models/annotation'
import type { TopicHistorySubmitResponseData } from './topic-history-client'
import { readAuthorityRow } from './topic-history-client'
import { peekTopicFinalizeBoundary } from './topic-finalize-boundary'
import type { TopicHistoryReverseApply } from './topic-reader-reverse-result'

/** 结算载荷里的重建回显行（undo 后 inverse.undo 携带实回显——缺载荷=判读失败）。 */
function rebuiltRowOf(unit: TopicHistoryUnit): Annotation | null {
  const parsed = readerAnnotationCreateChangeSchema.safeParse(unit.inverse.undo)
  return parsed.success && parsed.data.annotation !== null ? parsed.data.annotation : null
}

/** 结算载荷里的删除目标（redo 严格期望的最新重建行——即本次实际删除的 id）。 */
function deletedChangeOf(unit: TopicHistoryUnit): { annotationId: string; paperId: string } | null {
  const parsed = readerAnnotationDeleteChangeSchema.safeParse(unit.forward)
  return parsed.success ? { annotationId: parsed.data.annotationId, paperId: parsed.data.paperId } : null
}

export async function annotationDeleteReverseApply(input: {
  unit: TopicHistoryUnit
  response: TopicHistorySubmitResponseData
  direction: 'undo' | 'redo'
  snapshot: TopicHistorySnapshot | null
  generation: string
}): Promise<TopicHistoryReverseApply> {
  const { unit, response, direction, snapshot, generation } = input
  if (direction === 'redo') {
    const deleted = deletedChangeOf(unit)
    if (deleted === null) return { type: 'none' }
    return { type: 'remove', id: deleted.annotationId }
  }
  const rebuilt = rebuiltRowOf(unit)
  if (rebuilt === null) return { type: 'none' }
  // 回执滞后窗：快照已越过本提交——按当前权威业务行判读（撤销后重删/改键的行
  // 不在库必须判 none，不复活已删实体；W5r1/R3-P1 判读同型）。
  const newer = snapshot !== null && snapshot.version > (response.committedVersion ?? response.currentVersion)
  if (newer) {
    const boundary = peekTopicFinalizeBoundary(generation)
    if (boundary !== null && (response.committedVersion ?? 0) <= boundary.sealedVersion) {
      const authorityRow = await readAuthorityRow(unit.scopeId[0] ?? '', rebuilt.id)
      if (authorityRow !== null) return { type: 'upsert', annotation: authorityRow }
    }
    return { type: 'none' }
  }
  return { type: 'upsert', annotation: rebuilt }
}

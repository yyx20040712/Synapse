/**
 * W12-E2 01 批中性拆件：纯回显件自 topic-history-client 迁出——回显时点的当前
 * 权威业务行读取（readAuthorityRow）与 create/remove 单元判读取锚
 * （annotationIdOfCreateUnit/createFromUnit/removeIdFromUnit）。无客户端会话
 * 状态的纯函数；行为与注释随迁原样，topic-history-client 原地再导出维持既有
 * import 面。
 */
import {
  readerAnnotationCreateChangeSchema,
  readerAnnotationDeleteChangeSchema
} from '../../../shared/history/reader-topic-contract'
import type { Annotation } from '../../../shared/models/annotation'
import type { TopicHistoryUnit } from '../../../shared/history/topic-contract'
import { verifyEchoRow } from './topic-echo-row-verify'

/**
 * W5r4（审核）：回显时点的当前权威业务行读取（main 权威行通道）——返回行=null
 * 行不存在或读取失败（消费面判空/none 不复活；需要区分读失败的判读面用
 * topic-echo-row-verify 的三态核实口）。旧回执仅用于定位 annotationId 与触发
 * 回显；回显内容必须取验证后的当前权威行（正文、锚等全部字段均为当前值）。
 */
export async function readAuthorityRow(
  paperId: string,
  annotationId: string | null
): Promise<Annotation | null> {
  if (annotationId === null) return null
  const verification = await verifyEchoRow(paperId, annotationId)
  return verification.kind === 'found' ? verification.row : null
}

/** create 单元的批注 id（回显行核对键；comment-save 单元无此语义返回 null）。 */
export function annotationIdOfCreateUnit(unit: TopicHistoryUnit | undefined): string | null {
  if (unit === undefined) return null
  const change = readerAnnotationCreateChangeSchema.safeParse(unit.forward)
  if (change.success && change.data.annotation !== null) return change.data.annotation.id
  const undo = readerAnnotationDeleteChangeSchema.safeParse(unit.inverse.undo)
  return undo.success ? undo.data.annotationId : null
}

export function createFromUnit(unit: TopicHistoryUnit | undefined): Annotation | null {
  if (unit === undefined) return null
  const parsed = readerAnnotationCreateChangeSchema.safeParse(unit.forward)
  return parsed.success && parsed.data.annotation !== null ? parsed.data.annotation : null
}

/** undo 删除改动的批注 id（W2 撤销 remove 判读取锚面；判读件
 *  topic-reader-reverse-result 函数级引用）。 */
export function removeIdFromUnit(unit: TopicHistoryUnit | undefined): string | null {
  if (unit === undefined) return null
  const parsed = readerAnnotationDeleteChangeSchema.safeParse(unit.inverse.undo)
  return parsed.success ? parsed.data.annotationId : null
}

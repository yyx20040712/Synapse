/**
 * W8/S4：reader 逆写判读件（自 topic-history-client 迁出 submitPreparedTopicHistory
 * Reverse 及随附注释——判读行为逐位一致；原导出在 client 做薄适配，既有 W2 的精
 * 确返回形态零改动）。仅新调用（reader 共享执行体的提交后成功通知）经 detailed
 * 出口取得真实 status、请求身份（response.requestId）、settledUnit/validated apply
 * 与定位资格——避免修改既有断言。
 * [W8/R11] 定位判读单源=isLocateEligibleCommit（W8 返工 r1 迁至无状态模块
 * topic-locate-eligibility——reader/lineage 两域共用）：committed 且 reason 无零
 * 写标记（TOPIC_HISTORY_COMMITTED_ZERO_WRITE，topic-contract 共享常量）；零写
 * committed、no_change、rejected、failed、cancelled、stale 一律零定位。
 */
import { isLocateEligibleCommit } from './topic-locate-eligibility'
import type { TopicHistoryUnit } from '../../../shared/history/topic-contract'
import { readerAnnotationCommentSaveChangeSchema, readerNoteSaveChangeSchema } from '../../../shared/history/reader-topic-contract'
import type { Annotation } from '../../../shared/models/annotation'
import type { Note } from '../../../shared/models/note'
import { unwrap } from '../../api/client'
import {
  acknowledgeReady,
  annotationIdOfCreateUnit,
  api,
  createFromUnit,
  failure,
  observeAndRefresh,
  readAuthorityRow,
  removeIdFromUnit,
  type TopicHistoryFailureReason,
  type TopicHistorySubmitResponseData
} from './topic-history-client'
import { peekTopicFinalizeBoundary } from './topic-finalize-boundary'
import { annotationDeleteReverseApply } from './topic-annotation-delete-reverse'
import type { PreparedTopicHistoryReverse } from './topic-reader-request'

export type TopicHistoryReverseApply =
  | { type: 'none' }
  | { type: 'remove'; id: string }
  | { type: 'upsert'; annotation: Annotation }
  /** W9①：总评单元回显行（不塞 tab.annotations——消费面经 Note 回显口）。 */
  | { type: 'note'; note: Note }

/** reader 逆向提交的完整事实（done:false 折叠形态与既有 failure 单源同形）。 */
export type TopicHistoryReverseDetailedResult =
  | {
      done: true
      /** main 权威终态响应（真实 status/reason/requestId——定位资格与载荷提取单源）。 */
      response: TopicHistorySubmitResponseData
      direction: 'undo' | 'redo'
      /** 结算单元（响应 settledUnit 优先、投影补稳——与既有判读共享的稳定匹配）。 */
      settled?: TopicHistoryUnit
      /** 回显 apply（既有 W2 判读同源：comment 单元 before/after、undo remove、redo upsert）。 */
      apply: TopicHistoryReverseApply
      /** [W8/S4/R11] 定位资格：committed 且 reason 无零写标记（真写）。 */
      locateEligible: boolean
    }
  | { done: false; reason: TopicHistoryFailureReason; detail?: string }

export async function submitPreparedTopicHistoryReverseDetailed(
  prepared: PreparedTopicHistoryReverse
): Promise<TopicHistoryReverseDetailedResult> {
  const response = await unwrap(api().submit(prepared.request))
  await observeAndRefresh(prepared.session, response).catch(() => undefined)
  if (response.currentGeneration !== prepared.session.generation) return failure('stale')
  const confirmationOk = await acknowledgeReady(prepared.session).catch(() => false)
  if (response.status !== 'committed') {
    const reason: TopicHistoryFailureReason =
      response.status === 'stale' || response.status === 'cancelled' ? 'stale' :
      response.status === 'rejected' || response.status === 'no_change' ? 'rejected' : 'failed'
    return failure(reason, response.reason)
  }
  const snapshot = prepared.session.projection.snapshot
  const request = prepared.request.request
  if (!('direction' in request)) return failure('stale')
  const direction = request.direction
  const settled = response.settledUnit ?? (
    direction === 'undo'
      ? snapshot?.future.find((candidate) => candidate.unitId === prepared.selected.unitId)
      : snapshot?.past.find((candidate) => candidate.unitId === prepared.selected.unitId))
  // W4：comment 保存单元的逆向按结算载荷更新原 tab（撤销回前值行、重做写后值
  // 行；重建重映射后的最新载荷优先），入口成功返回并可从实际顶继续推进。
  const commentUnit = settled !== undefined && settled.command === 'annotation-comment-save'
    ? settled
    : (direction === 'undo'
        ? snapshot?.future.find((candidate) => candidate.unitId === prepared.selected.unitId && candidate.command === 'annotation-comment-save')
        : snapshot?.past.find((candidate) => candidate.unitId === prepared.selected.unitId && candidate.command === 'annotation-comment-save'))
  const detailed = (apply: TopicHistoryReverseApply): TopicHistoryReverseDetailedResult => {
    void confirmationOk
    return { done: true, response, direction, ...(settled === undefined ? {} : { settled }), apply, locateEligible: isLocateEligibleCommit(response) }
  }
  if (commentUnit !== undefined) {
    const change = readerAnnotationCommentSaveChangeSchema.safeParse(commentUnit.forward)
    if (!change.success) return failure('stale')
    return detailed({ type: 'upsert', annotation: direction === 'undo' ? change.data.before : change.data.after })
  }
  // W9①：总评单元的逆向按结算载荷取回显行——undo 取前值侧（初始缺行单元的
  // before=null 以同 ID 空行承载＝首写撤销后的物理行语义；updatedAt 指纹不参与，
  // 占位值不参与任何端态比对）；redo 取提交后行（事务内实读回显）。
  const noteUnit = settled !== undefined && settled.command === 'paper-note-save'
    ? settled
    : (direction === 'undo'
        ? snapshot?.future.find((candidate) => candidate.unitId === prepared.selected.unitId && candidate.command === 'paper-note-save')
        : snapshot?.past.find((candidate) => candidate.unitId === prepared.selected.unitId && candidate.command === 'paper-note-save'))
  if (noteUnit !== undefined) {
    const noteChange = readerNoteSaveChangeSchema.safeParse(noteUnit.forward)
    if (!noteChange.success) return failure('stale')
    const note = direction === 'undo'
      ? noteChange.data.before ?? { ...noteChange.data.after, contentMd: '' }
      : noteChange.data.after
    return detailed({ type: 'note', note })
  }
  // W9③：独立删除单元的逆向判读（undo=重建真实新 id 回显行、redo=删除重建 id）
  // ——分件 topic-annotation-delete-reverse，非删除单元落回下方既有出口。
  if (settled !== undefined && settled.command === 'annotation-delete') {
    return detailed(await annotationDeleteReverseApply({
      unit: settled,
      response,
      direction,
      snapshot,
      generation: prepared.session.generation
    }))
  }
  if (direction === 'undo') {
    const id = removeIdFromUnit(prepared.selected)
    if (id === null) return failure('stale')
    return detailed({ type: 'remove', id })
  }
  const newer = snapshot !== null && snapshot.version > (response.committedVersion ?? response.currentVersion)
  const current = newer ? snapshot.past.find((candidate) => candidate.unitId === prepared.selected.unitId) : settled
  if (newer && current === undefined) {
    // W5r1（审核 #2）+W5r3（R3-P1 对照面）：redo 提交在定稿边界前——按**当前
    // 权威业务行**判读（撤销后重做的行仍在库必须回显）：行存在=settledUnit
    // 回显；行不存在=后续已撤销（判 none 不复活）；无边界=已撤销实体判 none。
    const boundary = peekTopicFinalizeBoundary(prepared.session.generation)
    if (
      boundary !== null &&
      (response.committedVersion ?? 0) <= boundary.sealedVersion &&
      settled !== undefined
    ) {
      // W5r4：upsert 内容取验证后的当前权威行（正文/锚等全部字段=当前值）——
      // 旧回执载荷仅用于定位 annotationId 与触发回显；实例或投影已更新时不得
      // 用旧载荷覆盖
      const authorityRow = await readAuthorityRow(
        settled.scopeId[0] ?? '',
        annotationIdOfCreateUnit(settled)
      )
      if (authorityRow !== null) return detailed({ type: 'upsert', annotation: authorityRow })
    }
    return detailed({ type: 'none' })
  }
  const annotation = createFromUnit(current)
  if (annotation === null) return failure('stale')
  return detailed({ type: 'upsert', annotation })
}

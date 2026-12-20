// b3: W2/W4 隔离档选区保存流（自 SelectionLayer.tsx 迁出——组件 ≤250 行预算，
// 注释随其描述的代码迁移；行为面零变化）
/**
 * [W2 冻结面→W4 失焦因果] 隔离档高亮保存域件。流程：等待同篇文字收口修订终态
 * →复核冻结选区意图→入链前冻结课题/tab 实例/请求号（unknownCreate 未知结果面
 * 同键复用）→篇链任务提交（派发前判废取消）。W4-RR4 主控裁决：选区意图复核仅
 * 限派发前——准备/等待期 Esc=零提交；已真实派发的提交不因派发后 Esc 丢弃，迟
 * 到回显按 W2 既有 tab 实例语义处理（原 tab 仍有效才应用，不覆写新 tab，收尾
 * 清选区由调用面按选区身份判定）。返回 aborted=等待失败/判废取消/换代/tab 更
 * 迭——调用面跳过收尾（不置 unfinalized、不清选区）；业务失败抛 ApiClientError
 * 由调用面既有 catch 呈现（保留文字/选区/既有错误呈现，高亮零派发已由等待面
 * 保证）。
 */
import { enqueueTabTask } from '../../../shared/tab-write-lane'
import { ApiClientError } from '../../../api/client'
import { useReaderStore } from '../state/reader.store'
import {
  cancelTopicHistoryRequest,
  prepareTopicAnnotationCreate,
  submitPreparedTopicAnnotationCreate,
  type PreparedTopicAnnotationCreate
} from '../../../shared/history/topic-history-client'
import { hasRegisteredPaperCloseoutWaits, waitForPaperCloseoutWaits } from '../../../shared/history/note-topic-ports'
import { waitForPaperCommentCloseouts } from './annotation-comment-isolation'
import type { Annotation, AnnotationInput } from '@shared/models/annotation'
import type { PendingSelection } from './selection-evaluate'

export interface SelectionIsolationSaveArgs {
  paperId: string
  /** 发起前冻结的课题（W2 冻结面）。 */
  workspaceId: string
  /** 发起前冻结的 tab 实例；undefined=实例已过期（业务失败路径）。 */
  instanceId: string | undefined
  frozenInput: AnnotationInput
  /** 冻结刻选区意图（W4 选区身份——收尾清理与派发前复核的单源）。 */
  selectionIntent: PendingSelection
  /** 选区意图镜像（组件 setPending 同步维护）。 */
  pendingRef: { current: PendingSelection | null }
  /** W2：仅结果未知时保留同一用户输入的冻结请求；终态后释放。 */
  unknownCreate: { current: { key: string; prepared: PreparedTopicAnnotationCreate } | null }
}

export type SelectionIsolationSaveOutcome =
  | { kind: 'saved'; annotation: Annotation | null }
  | { kind: 'aborted' }

import { observePreparingWrite } from '../../../shared/navigation-input'

export function saveSelectionViaTopicHistory(args: SelectionIsolationSaveArgs): Promise<SelectionIsolationSaveOutcome> {
  return observePreparingWrite(saveSelection(args))
}

async function saveSelection(args: SelectionIsolationSaveArgs): Promise<SelectionIsolationSaveOutcome> {
  const { paperId, workspaceId, instanceId, frozenInput, selectionIntent, pendingRef, unknownCreate } = args
  if (instanceId === undefined) throw new ApiClientError('CONFLICT', '标签页实例已过期')
  // [W4] 失焦因果：等待同篇文字收口修订终态——失败/取消保留文字与选区零派发
  const closeout = await waitForPaperCommentCloseouts({
    workspaceId,
    paperId,
    tabInstanceId: instanceId
  })
  if (closeout !== 'ok') return { kind: 'aborted' }
  // [W9①] 同篇总评收口句柄同待遇（notes 侧登记经共享等候口）：前驱失败保草稿
  // 与选区，高亮零派发；他篇收口不在本键等待面。零登记（notes 域未装配）=
  // 可等面为空——跳过且不新增微任务界（迟到回显链的原时序零变化）
  if (hasRegisteredPaperCloseoutWaits()) {
    const noteCloseout = await waitForPaperCloseoutWaits({
      workspaceId,
      paperId,
      tabInstanceId: instanceId
    })
    if (noteCloseout !== 'ok') return { kind: 'aborted' }
  }
  const selectionAbandoned = (): boolean => pendingRef.current !== selectionIntent ||
    useReaderStore.getState().tabs[paperId]?.instanceId !== instanceId
  if (selectionAbandoned()) return { kind: 'aborted' }
  // 入链前冻结代际和请求号；准备后与提交前复核选区意图——失效按原冻结载荷
  // 登记已取消终态（零提交、无确认缺口）。
  const key = JSON.stringify([workspaceId, instanceId, paperId, frozenInput])
  let preparedFlight = unknownCreate.current?.key === key ? unknownCreate.current.prepared : null
  if (preparedFlight === null) {
    // W7d/R3-补编：originInstance 在第一次异步等待前绑定（args.instanceId 即
    // 发起前冻结的 tab 实例），冻结载荷携带（同号同载荷规则不变）。
    const prepared = await prepareTopicAnnotationCreate({ workspaceId, paperId, annotation: frozenInput, originInstance: instanceId })
    if (!prepared.done) throw new ApiClientError('CONFLICT', prepared.detail ?? '批注历史准备失败')
    preparedFlight = prepared.prepared
    unknownCreate.current = { key, prepared: preparedFlight }
  }
  const flight = preparedFlight
  let cancelledBeforeSubmit = false
  const outcome = await enqueueTabTask(paperId, async () => {
    if (!selectionAbandoned()) return submitPreparedTopicAnnotationCreate(flight)
    cancelledBeforeSubmit = true
    await cancelTopicHistoryRequest(flight).catch(() => undefined)
    return { done: false as const, reason: 'stale' as const, detail: 'selection-cancelled' }
  })
  unknownCreate.current = null
  // [W4-RR4 主控裁决] 选区意图复核仅限派发前：准备/等待期 Esc=零提交（上方
  // 任务体判废取消）；已真实派发的提交不因派发后 Esc 丢弃——迟到回显按 W2
  // 既有 tab 实例语义处理（下方实例守卫：原 tab 仍有效才应用，不覆写新 tab）。
  if (cancelledBeforeSubmit) return { kind: 'aborted' }
  if (!outcome.done) throw new ApiClientError('CONFLICT', outcome.detail ?? '批注历史提交失败')
  if (useReaderStore.getState().tabs[paperId]?.instanceId !== instanceId) return { kind: 'aborted' }
  return { kind: 'saved', annotation: outcome.annotation }
}

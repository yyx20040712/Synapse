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
 *
 * [Task 8 / A] 只读面：SELECTION_CREATE_PENDING / selectionCreateAwaitingVerify（挂载
 * 中保留的原请求，按原篇原实例）。读口登记的是组件 ref 对象本身，不另存状态；
 * SelectionLayer 卸载经 releaseSelectionCreateRead 释放。在途只看写链深度（入链后
 * 与出链各发布一次通知），不另记流程计数。
 */
import { ANNOTATION_SAVE_UNKNOWN } from '../reader-write-copy'
import { enqueueTabTask } from '../../../shared/tab-write-lane'
import { ApiClientError } from '../../../api/client'
import { currentReaderHistoryWorkspaceId } from '../../../shared/history/reader-history-backend'
import { useReaderStore } from '../state/reader.store'
import {
  cancelTopicHistoryRequest,
  prepareTopicAnnotationCreate,
  submitPreparedTopicAnnotationCreate,
  type PreparedTopicAnnotationCreate
} from '../../../shared/history/topic-history-client'
import { hasRegisteredPaperCloseoutWaits, waitForPaperCloseoutWaits } from '../../../shared/history/note-topic-ports'
import { waitForPaperCommentCloseouts } from './annotation-comment-isolation'
import { notifyDraftIo } from './draft-io-state'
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

/** 冻结请求的复用键：流程内的复用与调用面判别「本次请求是否被保留」用同一算法 */
export function selectionCreateKey(
  args: Pick<SelectionIsolationSaveArgs, 'workspaceId' | 'instanceId' | 'paperId' | 'frozenInput'>
): string {
  return JSON.stringify([args.workspaceId, args.instanceId, args.paperId, args.frozenInput])
}

/** 篇 → 挂载中选区层保留请求的 ref（登记的是组件 ref 对象本身——同一份状态，不另存副本） */
const selectionCreateReads = new Map<string, SelectionIsolationSaveArgs['unknownCreate']>()

/** [Task 8 / A] 登记该篇选区层的保留请求 ref（每次保存刷新为当前挂载组件的 ref） */
function registerSelectionCreateRead(paperId: string, ref: SelectionIsolationSaveArgs['unknownCreate']): void {
  selectionCreateReads.set(paperId, ref)
}

/** [Task 8 / A] 选区层卸载即释放读口：不留已卸载组件的引用，此后不再呈报其保留请求 */
export function releaseSelectionCreateRead(paperId: string): void {
  selectionCreateReads.delete(paperId)
}

/** [Task 8 / A] 创建结果未知（原号保留待核账）：提示与文件夹写投影共用同一条文字 */
export const SELECTION_CREATE_PENDING = `${ANNOTATION_SAVE_UNKNOWN}，请在原选区用原颜色重试同一标注操作`

/**
 * [Task 8 / A] 该篇当前 tab 实例上留有结果未知的创建原请求（只读）：挂载中选区层
 * 保留了冻结请求，且与写路径的复用判据同一口径（课题、tab 实例、篇；给定 key 时
 * 还须是同一用户输入的那一份——kind 与颜色都在冻结输入里）。用户在原选区用原
 * 颜色重试同一标注操作即按原号核账；提交在途期间原请求同样在场，由调用方结合
 * 写链深度判在途。
 */
export function selectionCreateAwaitingVerify(paperId: string, instanceId: string | undefined, key?: string): boolean {
  if (instanceId === undefined) return false
  const retained = selectionCreateReads.get(paperId)?.current
  if (retained === null || retained === undefined) return false
  if (key !== undefined && retained.key !== key) return false
  const { session, request: frozen } = retained.prepared
  if (!('unit' in frozen.request)) return false
  return session.workspaceId === currentReaderHistoryWorkspaceId() &&
    frozen.request.originInstance === instanceId &&
    frozen.request.unit.scopeId[0] === paperId
}

export function saveSelectionViaTopicHistory(args: SelectionIsolationSaveArgs): Promise<SelectionIsolationSaveOutcome> {
  return observePreparingWrite(saveSelection(args))
}

async function saveSelection(args: SelectionIsolationSaveArgs): Promise<SelectionIsolationSaveOutcome> {
  const { paperId, workspaceId, instanceId, frozenInput, selectionIntent, pendingRef, unknownCreate } = args
  // [Task 8 / A] 读口登记当前挂载组件的保留请求 ref（每次保存刷新；卸载由组件释放）
  registerSelectionCreateRead(paperId, unknownCreate)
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
  const key = selectionCreateKey(args)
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
  const submission = enqueueTabTask(paperId, async () => {
    if (!selectionAbandoned()) return submitPreparedTopicAnnotationCreate(flight)
    cancelledBeforeSubmit = true
    await cancelTopicHistoryRequest(flight).catch(() => undefined)
    return { done: false as const, reason: 'stale' as const, detail: 'selection-cancelled' }
  })
  // [Task 8 / A] 入链后发布一次只读通知（入链前写链深度仍为 0，读不到在途）；出链通知
  // 放 finally——提交 reject（结果未知、原号保留）同样送达，订阅方不会停在在途档
  notifyDraftIo(paperId)
  let outcome!: Awaited<typeof submission>
  try {
    outcome = await submission
    // 已知结果（含已知取消——选区已 Esc 时此后没有 store 更新）：先释放保留请求
    // 再通知，快照不停在待确认
    unknownCreate.current = null
  } finally {
    notifyDraftIo(paperId)
  }
  // [W4-RR4 主控裁决] 选区意图复核仅限派发前：准备/等待期 Esc=零提交（上方
  // 任务体判废取消）；已真实派发的提交不因派发后 Esc 丢弃——迟到回显按 W2
  // 既有 tab 实例语义处理（下方实例守卫：原 tab 仍有效才应用，不覆写新 tab）。
  if (cancelledBeforeSubmit) return { kind: 'aborted' }
  if (!outcome.done) throw new ApiClientError('CONFLICT', outcome.detail ?? '批注历史提交失败')
  if (useReaderStore.getState().tabs[paperId]?.instanceId !== instanceId) return { kind: 'aborted' }
  return { kind: 'saved', annotation: outcome.annotation }
}

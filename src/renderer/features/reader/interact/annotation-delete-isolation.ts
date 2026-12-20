/**
 * [F-VISFB-15]③ 删除流程域件（W9③ 自 annotation-popups-actions 迁出——函数与
 * 注释随代码迁移；hook 只留薄委托）。
 *
 * ── 行为层 ──
 * - deleteAnnotationFlow（deleteAnnotation 用户命令入口主体）：全局 quit 门 +
 *   目标 tab 关闭在途门（tab-closing-gate，§2.5 #2「命令通过 gate」）+ busy/
 *   confirm → 出表前草稿快照 → delete 项载荷=删除前的标注现值 → 删除发起即收口
 *   （草稿出注册表+写代际自增——此后到达的在途写判废）→ 占原篇链。两分支：
 *   [W9③ 隔离档] strict 正向 reader/annotation-delete——边界段冻结原篇/实例/
 *   整行 expected 并分配请求号（无实例身份 fail-closed 零意图零分配，同 W4 口
 *   径），任务体提交前复核 tab 实例、同号同载荷重试一次（结果未知保原号不伪记
 *   终态）；成功面只停 B8 pushUndo(kind delete)（W1 单元单源），墓碑/移行/旧文
 *   本 target 失效/置 U/清 dirty 原样；明确失败走既有补偿（草稿回填+dirty+
 *   toast，留页可重试）。[常规档] 原条件写 IPC＋B8 push 逐位保留。
 * - storeAnnotationComment/beforeSnapshot：标注现值读面单源（hook 的 writeTask/
 *   commentHistoryContext 经 import 复用）。
 * - [Task 8 / A] 只读面：DELETE_SAVE_PENDING / annotationDeleteAwaitingVerify（原号
 *   保留且仍绑定原篇原实例时为真）。在途只看写链深度（入链后与出链各发布一次
 *   通知），不另记流程计数。
 */
import { ApiClientError } from '../../../api/client'
import { showToast } from '../../../shared/ui/Toast'
import { enqueueTabTask } from '../../../shared/tab-write-lane'
import { publishPaperFragmentInvalidation } from '../../../shared/paper-fragment-invalidation'
import { currentReaderAuthorityEpoch, currentReaderHistoryWorkspaceId } from '../../../shared/history/reader-history-backend'
import { COMMENT_SAVE_PENDING, hasPendingCommentSave, peekCommentReceipt, verifyReceiptNoChangeEchoRow } from './annotation-comment-receipt'
import { verifyCommentReceiptForDelete } from './annotation-comment-receipt-verify'
import { cancelTopicHistoryRequest } from '../../../shared/history/topic-history-client'
import { invalidateAnnotationText } from '../state/reader-history-commands'
import { useReaderStore } from '../state/reader.store'
import {
  discardAnnotationDraft,
  markAnnotationDeleted,
  saveAnnotationDraft,
  takeAnnotationDraft
} from './annotation-draft-registry'
import { abandonCommentCloseout } from './annotation-comment-isolation'
import { notifyDraftIo } from './draft-io-state'
import { quitWriteBlocked } from '../../../app/quit-closing-gate'
import { tabWriteBlocked } from '../state/tab-closing-gate'
import {
  peekRetainedTopicAnnotationDelete,
  prepareTopicAnnotationDelete,
  releaseRetainedTopicAnnotationDelete,
  retainUnknownTopicAnnotationDelete,
  submitPreparedTopicAnnotationDelete,
  type PreparedTopicAnnotationDelete
} from '../../../shared/history/topic-annotation-delete-client'
import { clearCommentAssociationsForAnnotation } from './annotation-comment-reconcile'
import type { Annotation } from '@shared/models/annotation'

const DELETE_FAILED = '标注删除失败'
const DELETE_CONFIRM = '删除这条标注？'
/** [Task 8 / A] 删除结果未知（原号保留待核账）：提示与文件夹写投影共用同一条文字 */
export const DELETE_SAVE_PENDING = '删除结果未知——按原请求核账，请重试删除以确认'

/**
 * [Task 8 / A] 该标注在本篇当前 tab 实例上留有结果未知的删除原请求（只读）：保留
 * 意图在场，且与下方写路径的复用判据同一口径（原篇、原实例、同课题）——用户重试
 * 删除即按原号核账；核账提交在途期间保留意图同样在场，由调用方结合写链深度判在途。
 */
export function annotationDeleteAwaitingVerify(paperId: string, annotationId: string, instanceId: string | undefined): boolean {
  if (instanceId === undefined) return false
  const retained = peekRetainedTopicAnnotationDelete(annotationId)
  if (retained === null || !('unit' in retained.request.request)) return false
  const request = retained.request.request
  return request.unit.scopeId[0] === paperId &&
    request.originInstance === instanceId &&
    currentReaderHistoryWorkspaceId() === retained.session.workspaceId
}

/** store 现值（undo 链=弹层族外第二写源——查无=不命中走真实写链） */
export function storeAnnotationComment(a: Annotation): string | null {
  const annotations = useReaderStore.getState().tabs?.[a.paperId]?.annotations
  return annotations?.find((x) => x.id === a.id)?.comment ?? null
}

/** 本次写前的标注现值（comment-edit 的 before——同标注多会话各取各的基线） */
export function beforeSnapshot(a: Annotation): Annotation {
  return { ...a, comment: storeAnnotationComment(a) ?? a.comment }
}

async function verifyDeletePredecessor(annotation: Annotation): Promise<Annotation | null> {
  const original = peekCommentReceipt(annotation.id)
  if (original === null) return null
  const result = await verifyCommentReceiptForDelete(annotation.id)
  if (result.kind === 'committed') return result.row
  if (result.kind === 'no-change') {
    const echo = await verifyReceiptNoChangeEchoRow(original)
    return echo.kind === 'found' ? echo.row : null
  }
  if (result.kind === 'uncommitted-cancelled' || result.kind === 'explicit-failure') return beforeSnapshot(annotation)
  return null
}

export interface AnnotationDeleteFlowArgs {
  /** 菜单/编辑器弹层目标（用户命令入口）。 */
  annotation: Annotation
  busy: boolean
  setBusy: (v: boolean) => void
  closeEditing: () => void
  closeMenu: () => void
  onChanged: () => void
}

import { observePreparingWrite } from '../../../shared/navigation-input'

/** 删除：confirm 确认 → 链任务 → store 同步 → 收起（菜单/编辑器一并）。 */
export function deleteAnnotationFlow(args: AnnotationDeleteFlowArgs): Promise<void> {
  return observePreparingWrite(deleteAnnotation(args))
}

async function deleteAnnotation(args: AnnotationDeleteFlowArgs): Promise<void> {
  const { annotation: a, busy, setBusy, closeEditing, closeMenu, onChanged } = args
  if (quitWriteBlocked() || tabWriteBlocked(a.paperId)) return
  if (busy || !window.confirm(DELETE_CONFIRM)) return
  // 删除不负责补交未达的草稿。已有未决请求时，先取得真实前值，再作废该目标。
  // 无原件的普通删除保持同步判废，不能让尚未起步的排队写抢先派发。
  const tab = useReaderStore.getState().tabs?.[a.paperId]
  // delete 项载荷=删除前的标注现值（含本编辑会话已落库的批注——undo 重建不丢）；
  // 须先于 store 移除取（移除后 store 现值查无，会回退到挂载时的陈旧对象）
  let deleted = beforeSnapshot(a)
  if (tab?.instanceId !== undefined && hasPendingCommentSave(a.paperId, a.id, tab.instanceId)) {
    const epoch = currentReaderAuthorityEpoch()
    const workspace = currentReaderHistoryWorkspaceId()
    setBusy(true)
    try {
      const verified = await verifyDeletePredecessor(a)
      const current = useReaderStore.getState().tabs[a.paperId]
      if (current?.instanceId !== tab.instanceId || current.editRevision !== tab.editRevision ||
          currentReaderAuthorityEpoch() !== epoch || currentReaderHistoryWorkspaceId() !== workspace ||
          quitWriteBlocked() || tabWriteBlocked(a.paperId)) return
      if (verified === null) {
        showToast(COMMENT_SAVE_PENDING, 'error')
        return
      }
      deleted = verified
    } finally {
      setBusy(false)
    }
  }
  // ③出表前快照：api 失败分支回填恢复面（编辑器挂载期草稿在控制器自持→null 零回填面）
  const snapshot = takeAnnotationDraft(a.id)
  // 删除发起即收口：草稿出注册表+写代际自增（此后到达的在途写判废）；
  // [W4] 隔离档同步清除修订终态记录（显式放弃释放高亮前置）
  // W12-E2 02b：选档门删除——删除发起一律收口（abandonCommentCloseout）
  discardAnnotationDraft(a.id)
  abandonCommentCloseout(a.id)
  // [Task 8 / A] 删除发起使该批注的离体失败身份失效——发布只读通知（注册表按批注
  // 寻址、不知篇归属，故在篇在场的调用点通知）
  notifyDraftIo(a.paperId)
  // [W9③] 隔离档边界段冻结原篇/实例/整行 expected 并分配请求号（占号即冻结，
  // 同 W2/W4 先例）；常规档零意图。无实例身份 fail-closed 零意图零分配。
  // [W9③-B3 返工] 结果未知的保留意图：同目标删除只重用原请求号核账（同号同
  // 载荷——已提交共享原终态，未到达则本次执行），不分配新号；tab 实例或工作区
  // 已换代=旧请求随边界失效——释放保留意图走全新冻结（boundary/W7d 面承接）。
  let prepared: PreparedTopicAnnotationDelete | null = null
  let frozenInstanceId: string | undefined
  // W12-E2 02b：选档门删除——删除一律冻结原实例并走 strict 正向
  // reader/annotation-delete（无实例身份 fail-closed 零意图零分配，语义不变）
  {
    frozenInstanceId = useReaderStore.getState().tabs[a.paperId]?.instanceId
    if (frozenInstanceId === undefined) return
    const retained = peekRetainedTopicAnnotationDelete(a.id)
    // 保留意图恒为正向 submit 信封（prepare 构造）——unit 成员判别后取来源实例
    const retainedOrigin =
      retained !== null && 'unit' in retained.request.request ? retained.request.request.originInstance : undefined
    const reusable =
      retained !== null &&
      frozenInstanceId === retainedOrigin &&
      currentReaderHistoryWorkspaceId() === retained.session.workspaceId
    if (!reusable && retained !== null) releaseRetainedTopicAnnotationDelete(a.id)
    if (reusable && retained !== null) {
      prepared = retained
    } else {
      const preparedResult = await prepareTopicAnnotationDelete({
        workspaceId: currentReaderHistoryWorkspaceId(),
        paperId: a.paperId,
        annotationId: a.id,
        row: deleted,
        originInstance: frozenInstanceId
      })
      if (!preparedResult.done) {
        if (snapshot !== null) saveAnnotationDraft(a.id, snapshot.comment, snapshot.failed)
        useReaderStore.getState().markTabDirty(a.paperId)
        showToast(DELETE_FAILED, 'error')
        return
      }
      prepared = preparedResult.prepared
    }
  }
  // [Task 8 / A] 写链任务句柄先取：入链后发布一次只读通知（入链前写链深度仍为 0，
  // 读不到在途）；出链通知放 finally——提交 reject（结果未知、原号保留）同样送达
  const deletion = enqueueTabTask(a.paperId, async () => {
    setBusy(true)
    try {
      if (prepared !== null) {
        // 提交前复核：排队期间 tab 已关闭重开（实例变）→按原冻结载荷登记已取消
        // 终态零写，明确失败走既有补偿（留页可重试）
        if (useReaderStore.getState().tabs[a.paperId]?.instanceId !== frozenInstanceId) {
          await cancelTopicHistoryRequest(prepared).catch(() => undefined)
          throw new ApiClientError('CONFLICT', '标签页实例已过期')
        }
        const outcome = await submitPreparedTopicAnnotationDelete(prepared)
        if (!outcome.done) {
          // [W9③-B3 返工] 结果未知单列终态：保留原号 prepared（同目标重试只原号
          // 核账），不走明确失败补偿（不回补草稿、不置 dirty、不释放）——统一状态
          // 机「已派发→传输丢失：保原号、冻结值、代际和 owner；确证终态后释放」
          if (outcome.reason === 'unknown') {
            retainUnknownTopicAnnotationDelete(a.id, prepared)
            showToast(DELETE_SAVE_PENDING, 'error')
            return
          }
          releaseRetainedTopicAnnotationDelete(a.id) // 明确终态：释放保留意图
          throw new ApiClientError('CONFLICT', outcome.detail ?? DELETE_FAILED)
        }
        releaseRetainedTopicAnnotationDelete(a.id) // committed：终态确证释放
        // R7：删除成功打墓碑——save 拒入/take 恒 null/写全判废
        markAnnotationDeleted(a.id)
        // 删除回显写标注归属的原 tab（不读 activeId——§2.5 #19；store 按 id 定位）
        useReaderStore.getState().removeAnnotation(a.id)
        // [W9③] 只停 pushUndo(kind delete)（W1 单元单源）；墓碑/草稿/操作层
        // 其它入口原样保留。W12-E2 02b：普通 IPC＋B8 push 分支删除（禁止落
        // 普通 delete+push——取消/拒绝保草稿与墓碑约束不变）
      }
      // [W10-F] 关旧 tab/离场在途删（w10-side-fragments 特殊格红证：删除已提交、
      // tab 已关、回显无处落→store 数组无变化、投影零发布）：同号结算/裸写成功
      // 出口按冻结篇补发片段失效（侧板仍读库对齐）。tab 在场且行已出表时投影已
      // 发布，此处零重复；结果未知（未承认）不发布。可选链＋「未能证实吸收即补发」
      // 保守语义（loading 形态 tab 无 annotations 数组不抛——CI 红 F-VISFB-12/13
      // 两例即裸链在 getState().tabs 缺键环境抛错吞掉收层，主控修刀）。
      const afterEcho = useReaderStore.getState().tabs?.[a.paperId]
      if (afterEcho?.annotations?.some((x) => x.id === a.id) !== false) {
        publishPaperFragmentInvalidation(a.paperId)
      }
      // [B4-A R2 §2.5 #2] 操作单元成功提交（delete）=新编辑事件：U=1
      useReaderStore.getState().markTabUnfinalized(a.paperId)
      // 删除使该标注文本 target 代际失效（§4.2——旧文本 past/future 不再可撤）
      invalidateAnnotationText(a.paperId, a.id)
      // [W9③] 旧文本目标删除后失效：局部和解关联/重挂资格随旧 id 清除——遗留
      // 关联/资格不得以旧 UUID 重挂（annotation-comment-reconcile 单源）
      clearCommentAssociationsForAnnotation(a.id)
      useReaderStore.getState().clearTabDirty(a.paperId)
      closeEditing()
      closeMenu()
      onChanged()
    } catch (e) {
      // ③删除失败补偿：快照回填（仅墓碑未打路径——恢复面不丢）
      if (snapshot !== null) {
        saveAnnotationDraft(a.id, snapshot.comment, snapshot.failed)
      }
      useReaderStore.getState().markTabDirty(a.paperId)
      showToast(e instanceof ApiClientError ? e.message : DELETE_FAILED, 'error')
    } finally {
      setBusy(false)
    }
  })
  notifyDraftIo(a.paperId)
  try {
    await deletion
  } finally {
    notifyDraftIo(a.paperId)
  }
}

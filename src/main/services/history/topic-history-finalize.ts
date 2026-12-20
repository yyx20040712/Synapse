/**
 * W5a-1 / T6.4 来源夹定稿结算（finalize-folder 条件双侧过期）。零领域/SQL 写：
 * 守卫全部通过后在同一同步段 stack.clear()（past 与 future 同时）、撤销 W4
 * 重挂资格、递增一次版本并登记成功边界；失败不回滚先前领域提交，拒绝也按
 * W1 真实终态登记。由协调器在 commandQueue 内调用。
 */
import { isFinalizeRequest, isTerminal, type TopicRequestRecord, type TopicSessionState } from './topic-history-state'
import { finishRecord, publishSession } from './topic-history-coordinator-internals'
import { assertStackOwnership, createFolderReadTable } from './folder-history-scope'
import type { EnqueueDeps } from './topic-history-enqueue'
import { submitSourceRejectionReason } from './topic-history-submit-gate'

/**
 * 条件双侧过期守卫与结算。守卫集（主控裁决 5，无结构门/workspace 单查——
 * finalize 零 SQL 写不新增 main 结构互斥）：generation 活跃、publishFault 无、
 * expectedHistoryVersion 匹配、acknowledgedRequestId 连续前缀（覆盖已分配/
 * 乱序未达/取消——取消是终态，缺口与未终态同样拒绝）、无本命令之外的未终态
 * 请求（含越界新请求）。同号重发复用与回收后 stale 由协调器 submit 入口处理，
 * 不进本件。
 */
export function runFinalizeSettlement(
  deps: EnqueueDeps,
  session: TopicSessionState,
  record: TopicRequestRecord
): void {
  const current = deps.getActive()
  const request = record.request
  if (!isFinalizeRequest(request)) return
  if ((record.status as TopicRequestRecord['status']) === 'cancelled') return
  if (!session.active) {
    finishRecord(current, session, record, 'stale', 'generation-stale')
    return
  }
  if (session.publishFault) {
    finishRecord(current, session, record, 'rejected', 'publish-fault')
    return
  }
  if (request.finalize.expectedHistoryVersion !== session.version) {
    finishRecord(current, session, record, 'rejected', 'history-version-conflict')
    return
  }
  // 本命令之外不得有任何未终态请求（含号大于本请求的越界新请求）——在途
  // 命令先行判定。
  for (const existing of session.requests.values()) {
    if (existing !== record && !isTerminal(existing.status)) {
      finishRecord(current, session, record, 'rejected', 'finalize-inflight-request')
      return
    }
  }
  // W5r1（审核 #1）：严格确认水位门——renderer 必须已把确认水位推进到 N−1
  //（或更早号连续确认）；仅「有终态记录」不算确认，未确认的已提交请求同样
  // 拒绝（迟到回执在 renderer 侧按定稿边界判读，不得被清史吞掉回显）。
  if (session.acknowledgedRequestId !== request.requestId - 1) {
    finishRecord(current, session, record, 'rejected', 'finalize-ack-gap')
    return
  }
  if (deps.isHistoryFaulted?.()) {
    finishRecord(current, session, record, 'rejected', 'history-fault')
    return
  }
  // 队列等待后再核一次实际来源。共用写前整栈检查，不把本次在途请求当作他笔。
  const table = createFolderReadTable()
  const reason = submitSourceRejectionReason(deps.requireCurrent, request, table)
  if (reason !== null || !deps.folderHistoryReads) {
    finishRecord(current, session, record, 'rejected', reason ?? 'source-missing')
    return
  }
  try {
    assertStackOwnership(session, request.source, deps.folderHistoryReads, table)
  } catch {
    finishRecord(current, session, record, 'rejected', 'source-scope-conflict')
    return
  }
  // 已证明全部有效工作属于来源夹，同一同步段清两侧、撤销重挂资格、递增版本、登记成功边界并发布。
  // 两侧已经空也发布一次成功边界，防止栈外旧锚复活。
  session.stack.clear()
  session.remountGrants.clear()
  session.version += 1
  session.lastFinalizedVersion = session.version
  finishRecord(current, session, record, 'committed', undefined, session.version)
  // 发布失败发生在清史后：按已提交处理（重读 snapshot/同号核账），publishFault
  // 只影响后续逆向命令准入。
  if (!publishSession(session)) session.publishFault = true
}

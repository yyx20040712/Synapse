/**
 * W1 协调器队列编排件。enqueue 职责与注释自 topic-history-coordinator 迁出
 * （行为逐位一致；协调器只留会话/账本/账面查询）。正向直接入领域队列；逆向、
 * 和解、定稿共用 commandQueue 序列化。[T6.3-B] 增补：和解分支在既有守卫后、
 * 结算前核实活动夹、原件实例、篇与目标 ID 归属；移栈、改指或重挂前核实实际
 * 端态。正向与逆向的三次准入写前来源核在 topic-history-domain-runner。
 */
import type {
  TextLocalReconcileJudge,
  TopicHistoryDomainAdapter,
  TopicHistoryRequestStatus,
  TopicHistoryTransactionPort,
  TopicHistoryUnit
} from '../../../shared/history/topic-contract'
import type { FolderContext } from '../../../shared/history/folder-context'
import type { FolderHistoryReads } from './folder-history-scope'
import { finishRecord, publishSession } from './topic-history-coordinator-internals'
import { runFinalizeSettlement } from './topic-history-finalize'
import { runTopicDomain } from './topic-history-domain-runner'
import { reconcileGateRejectionReason, verifyReconcileEndRow } from './topic-reconcile-gate'
import { runReconcileSettlement } from './topic-history-settlement'
import { topicUnitRejectionReason } from './topic-history-eviction'
import {
  isFinalizeRequest,
  isForwardRequest,
  isReconcileRequest,
  type TopicRequestRecord,
  type TopicSessionState
} from './topic-history-state'

export interface EnqueueDeps {
  getActive: () => TopicSessionState | undefined
  domainAdapters: ReadonlyMap<TopicHistoryUnit['domain'], TopicHistoryDomainAdapter>
  withTransaction: TopicHistoryTransactionPort['withTransaction']
  /** W7 返工 F3：historyFault 进程锁读口（bootstrap 注入 evict 一致性故障
   * latch）。锁置位后：新请求在 submit 入口未登记拒绝；已入队未提交的请求在
   * 领域执行面（runner 任务起步/admit 放行后/事务准入）与和解/重挂队列起步
   * （F3 残留 r2）登记拒绝终态（零 SQL）；已提交账本的同号核对不受锁影响。 */
  isHistoryFaulted?: () => boolean
  /** W4 局部文本和解的标准化判定端口（reader 域实现注入；缺省拒绝和解命令）。 */
  reconcileJudge?: TextLocalReconcileJudge
  /** [T6.3-B] 写前来源核端口（组合根注入同一 ActiveFolderScope 实例与活仓储）。 */
  requireCurrent?: (source: FolderContext) => void
  folderHistoryReads?: FolderHistoryReads
}

export function enqueueRequest(deps: EnqueueDeps, session: TopicSessionState, record: TopicRequestRecord): void {
  const request = record.request
  if (isForwardRequest(request)) {
    void runTopicDomain(deps, session, record, request.unit.domain, request.unit)
    return
  }
  // W4 和解命令（裁决 2）：与逆向命令同走 commandQueue 序列化；结算本体在
  // 协调器内执行（零 SQL 写），栈实际变化才递增版本并发布。
  if (isReconcileRequest(request)) {
    if (deps.reconcileJudge === undefined) {
      finishRecord(deps.getActive(), session, record, 'rejected', 'reconcile-judge-missing')
      return
    }
    const judge = deps.reconcileJudge
    const previous = session.commandQueue
    const task = previous.then(async () => {
      if ((record.status as TopicHistoryRequestStatus) === 'cancelled') return
      if (!session.active) {
        finishRecord(deps.getActive(), session, record, 'stale', 'generation-stale')
        return
      }
      if (session.publishFault) {
        finishRecord(deps.getActive(), session, record, 'rejected', 'publish-fault')
        return
      }
      // W7 返工 F3 残留（r2）：锁置位后已入队未提交的和解/重挂请求在队列起
      // 步处登记拒绝终态（零 SQL——不进和解结算/重挂插回；已提交账本的同号
      // 核对不受锁影响，与逆向分支 r1 F3 同口径）。
      if (deps.isHistoryFaulted?.() === true) {
        finishRecord(deps.getActive(), session, record, 'rejected', 'history-fault')
        return
      }
      // [T6.3-B] 同源门：C、原件实例、scope/课题/篇/目标类型和 ID 归属——
      // 只读核，不改结算状态；既有拒因在 settlement 内原序保留。
      const reads = deps.folderHistoryReads
      if (reads === undefined) {
        finishRecord(deps.getActive(), session, record, 'rejected', 'source-missing')
        return
      }
      const sourceReject = reconcileGateRejectionReason({
        requireCurrent: deps.requireCurrent,
        folderHistoryReads: reads,
        session,
        request
      })
      if (sourceReject !== null) {
        finishRecord(deps.getActive(), session, record, 'rejected', sourceReject)
        return
      }
      let outcome
      try {
        // 事务内仅读取和判定。事务返回后才允许改变内存栈与重挂资格。
        const verify = verifyReconcileEndRow(request.reconcile, reads, judge)
        outcome = runReconcileSettlement({
          session, record, judge: input => deps.withTransaction(() => verify(input))
        })
      } catch {
        finishRecord(deps.getActive(), session, record, 'failed', 'coordinator-error')
        return
      }
      // W5 重挂资格登记：removed 的真实锚与原载荷进入本代资格表（settlement
      // 核实消费；定稿成功清表、换代随会话废弃——主控裁决 3）。
      if (outcome.reconcile?.outcome === 'removed' && outcome.reconcile.removedUnit !== undefined) {
        session.remountGrants.set(outcome.reconcile.removedUnit.unitId, {
          anchor: outcome.reconcile.removedAnchor ?? { side: 'past', predecessorUnitId: null },
          unit: outcome.reconcile.removedUnit
        })
      }
      if (outcome.reconcile !== undefined) record.reconcile = outcome.reconcile
      if (outcome.status === 'committed' && !publishSession(session)) session.publishFault = true
      finishRecord(deps.getActive(), session, record, outcome.status, outcome.reason, outcome.committedVersion)
    })
    session.commandQueue = task.then(
      () => undefined,
      () => undefined
    )
    return
  }
  // W5 全局定稿（finalize-topic）：零领域写，与逆向/和解同走 commandQueue
  // 序列化；守卫与清史结算本体在 topic-history-finalize（同一同步段完成）。
  if (isFinalizeRequest(request)) {
    const previous = session.commandQueue
    const task = previous.then(async () => {
      runFinalizeSettlement(deps.getActive(), session, record)
    })
    session.commandQueue = task.then(
      () => undefined,
      () => undefined
    )
    return
  }
  const previous = session.commandQueue
  const task = previous.then(async () => {
    if ((record.status as TopicHistoryRequestStatus) === 'cancelled') return
    if (!session.active) {
      finishRecord(deps.getActive(), session, record, 'stale', 'generation-stale')
      return
    }
    if (session.publishFault) {
      finishRecord(deps.getActive(), session, record, 'rejected', 'publish-fault')
      return
    }
    // W7 返工 F3：锁置位后已入队未提交的逆向请求在队列起步处登记拒绝终态
    // （零 SQL——不进选顶/领域执行；已提交账本不受影响）。
    if (deps.isHistoryFaulted?.() === true) {
      finishRecord(deps.getActive(), session, record, 'rejected', 'history-fault')
      return
    }
    const selected =
      request.direction === 'undo' ? session.stack.top('undo') : session.stack.top('redo')
    if (!selected || selected.unitId !== request.expectedUnitId) {
      finishRecord(deps.getActive(), session, record, 'rejected', 'history-top-conflict')
      return
    }
    if (request.expectedHistoryVersion !== session.version) {
      finishRecord(deps.getActive(), session, record, 'rejected', 'history-version-conflict')
      return
    }
    // G 三次准入之选顶面：栈顶单元命中已删键/截止实例即终态拒绝（零 SQL，
    // 不把已摘顶交领域执行；已摘顶时由上方 top/version 检查按现有顶拒绝）。
    const topRejection = topicUnitRejectionReason(session, selected)
    if (topRejection !== null) {
      finishRecord(deps.getActive(), session, record, 'rejected', topRejection)
      return
    }
    await runTopicDomain(deps, session, record, selected.domain, selected)
  })
  session.commandQueue = task.then(
    () => undefined,
    () => undefined
  )
}

/**
 * W1 协调器领域执行件。自 topic-history-coordinator 迁出（原 runOnDomain，
 * 含注释；行为逐位一致），协调器只留薄转发。G 三次准入在此落地：adapter
 * admit 前后、最外层事务 execute 前、结算面可信 deps 装栈前共用同一匹配器
 * （topicUnitRejectionReason）；命中已删键或截止实例→终态 rejected 零 SQL，
 * 事务内命中→回滚零残留。W7 返工 F3：historyFault 锁在本执行面任务起步/
 * admit 放行后/事务准入三处复核（已入队未提交登记拒绝终态零 SQL；已提交账
 * 本同号核对不受锁影响）。W7 返工 F8：无副作用变换驻
 * topic-history-domain-admission（纯函数件）——本件只留编排（队列、锁面、
 * 事务边界与终态登记）。active 经 getter 注入（响应的 currentGeneration/
 * currentVersion 语义保持原值——可能是另一代）。[T6.3-B] 三次准入写前来源核
 * （任务起步/admit 放行后/最外事务 execute 前）走 topic-history-write-source
 * （C+实夹归属+逆向原顶 sourceInstance 等值），结算面 execute 后另核实际结算
 * 与替换项；失败 TopicTransactionAbort 零残留回滚。截止/锁序不变——expired
 * 判定（rejectIfAdmissionHits）先于来源核，history-instance-expired 不被遮蔽。
 */
import {
  TOPIC_HISTORY_COMMITTED_ZERO_WRITE,
  type TopicHistoryDomainAdapter,
  type TopicHistoryDomainInput,
  type TopicHistoryRequestStatus,
  type TopicHistoryTransactionPort,
  type TopicHistoryUnit
} from '../../../shared/history/topic-contract'
import { prepareSettlement, TopicTransactionAbort } from './topic-history-settlement'
import { releaseUnusableRemountGrants } from './topic-history-capacity'
import { topicUnitRejectionReason } from './topic-history-eviction'
import { finishRecord, publishSession } from './topic-history-coordinator-internals'
import {
  admissionUnitOf,
  missingTrustedDepsUnits,
  queueEntryRejection,
  relatedUnitsFor,
  reverseCursorConflict,
  settlementRejectionReason,
  withStampedOrigin
} from './topic-history-domain-admission'
import {
  isFinalizeRequest,
  isForwardRequest,
  isReconcileRequest,
  isTerminal,
  requestCommand,
  requestUnitId,
  type TopicRequestRecord,
  type TopicSessionState
} from './topic-history-state'
import type { FolderContext } from '../../../shared/history/folder-context'
import type { FolderHistoryReads } from './folder-history-scope'
import {
  settlementSourceRejectionReason,
  writeGateRejectionReason,
  type WriteSourcePorts
} from './topic-history-write-source'

export function runTopicDomain(deps: {
  getActive: () => TopicSessionState | undefined
  domainAdapters: ReadonlyMap<TopicHistoryUnit['domain'], TopicHistoryDomainAdapter>
  withTransaction: TopicHistoryTransactionPort['withTransaction']
  /** W7 返工 F3：historyFault 进程锁在领域执行面复核（协调器注入 bootstrap
   *  latch 读口）——锁置位后已入队未提交的请求登记拒绝终态（零 SQL）。 */
  isHistoryFaulted?: () => boolean
  /** [T6.3-B] 写前来源核端口（requireCurrent+活仓储读口；生产缺失必须拒）。 */
  requireCurrent?: (source: FolderContext) => void
  folderHistoryReads?: FolderHistoryReads
}, session: TopicSessionState, record: TopicRequestRecord, domain: TopicHistoryUnit['domain'], selectedUnit: TopicHistoryUnit): Promise<void> {
  const request = record.request
  // 和解/定稿命令不经领域路径（enqueue 已路由到 commandQueue）——本域执行面
  // 只收正向与逆向请求
  if (isReconcileRequest(request) || isFinalizeRequest(request)) {
    finishRecord(deps.getActive(), session, record, 'rejected', 'domain-scope-conflict')
    return Promise.resolve()
  }
  const adapter = deps.domainAdapters.get(domain)
  if (!adapter) {
    finishRecord(deps.getActive(), session, record, 'rejected', 'domain-missing')
    return Promise.resolve()
  }
  const rejectIfAdmissionHits = (): boolean => {
    const reason = topicUnitRejectionReason(session, admissionUnitOf(request, selectedUnit))
    if (reason !== null) {
      finishRecord(deps.getActive(), session, record, 'rejected', reason)
      return true
    }
    return false
  }
  // 守卫链终态登记（cancelled 已在取消路径登记终态——静默返回不重复登记）
  const guardReject = (phase: 'start' | 'post-admit'): boolean => {
    const rejection = queueEntryRejection(session, record, request, deps.isHistoryFaulted)
    if (rejection === null) return false
    if ((record.status as TopicHistoryRequestStatus) !== 'cancelled') {
      // W7 返工 F3：任务起步（正向不经 commandQueue）与 admit 放行后两相位复核
      // historyFault——锁置位后已入队未提交的请求在此登记拒绝终态，零 SQL
      finishRecord(deps.getActive(), session, record, rejection.status, rejection.reason)
    }
    void phase
    return true
  }
  const sourcePorts: WriteSourcePorts = {
    requireCurrent: deps.requireCurrent,
    folderHistoryReads: deps.folderHistoryReads
  }
  const previous = session.domainQueues.get(domain) ?? Promise.resolve()
  const task = previous.then(async () => {
    if (guardReject('start')) return
    if (rejectIfAdmissionHits()) return
    // [T6.3-B] 三次准入之任务起步：C+实夹归属+载荷一致性+逆向原顶实例等值
    const startSourceReject = writeGateRejectionReason(sourcePorts, session, request, selectedUnit)
    if (startSourceReject !== null) {
      finishRecord(deps.getActive(), session, record, 'rejected', startSourceReject)
      return
    }
    try {
      await adapter.admit(request)
    } catch {
      if (session.active) finishRecord(deps.getActive(), session, record, 'failed', 'admit-failed')
      else finishRecord(deps.getActive(), session, record, 'stale', 'generation-stale')
      return
    }
    if (guardReject('post-admit')) return
    // admit 等待期间清除已登记：尚持旧 selectedUnit/声明单元时按拒绝终态零执行
    if (rejectIfAdmissionHits()) return
    // [T6.3-B] admit 放行后复核来源（admit 期间夹变化在此拒绝，零 SQL）
    const postSourceReject = writeGateRejectionReason(sourcePorts, session, request, selectedUnit)
    if (postSourceReject !== null) {
      finishRecord(deps.getActive(), session, record, 'rejected', postSourceReject)
      return
    }

    const direction = isForwardRequest(request) ? 'forward' : request.direction
    const expectedId = isForwardRequest(request) ? request.unit.unitId : request.expectedUnitId
    const expectedVersion = isForwardRequest(request) ? session.version : request.expectedHistoryVersion

    record.status = 'executing'
    const domainInput: TopicHistoryDomainInput = {
      sessionGeneration: session.generation,
      requestId: request.requestId,
      direction,
      command: requestCommand(request),
      unitId: requestUnitId(request),
      selectedUnit,
      unit: isForwardRequest(request) ? request.unit.forward : null,
      expectedHistoryVersion: expectedVersion,
      relatedUnits: relatedUnitsFor(domain, selectedUnit, session.stack.snapshot())
    }
    let settlement
    try {
      settlement = deps.withTransaction(() => {
        if (!isForwardRequest(request)) {
          const cursorConflict = reverseCursorConflict(session, request.direction, expectedId, expectedVersion)
          if (cursorConflict !== null) throw new TopicTransactionAbort({ kind: 'rejected', reason: cursorConflict })
        }
        const preReject = topicUnitRejectionReason(session, admissionUnitOf(request, selectedUnit))
        if (preReject !== null) throw new TopicTransactionAbort({ kind: 'rejected', reason: preReject })
        // W7 返工 F3：事务准入复核 historyFault——最贴近 SQL 写的锁面；命中即
        // 零残留回滚（defense-in-depth：当前可达拒绝面=任务起步与 admit 放行后）。
        if (deps.isHistoryFaulted?.() === true) {
          throw new TopicTransactionAbort({ kind: 'rejected', reason: 'history-fault' })
        }
        // [T6.3-B] 最外事务 execute 前来源核（C/实夹/载荷/逆向实例等值）——
        // 命中即 abort，外层事务回滚零写。
        const txSourceReject = writeGateRejectionReason(sourcePorts, session, request, selectedUnit)
        if (txSourceReject !== null) {
          throw new TopicTransactionAbort({ kind: 'rejected', reason: txSourceReject })
        }
        const result = adapter.execute(domainInput)
        if (result.kind !== 'committed') throw new TopicTransactionAbort(result)
        // W7d/R3-补编＋W7 返工 F4（盖章）与 F6（可信 deps 完整性 fail-closed，
        // 豁免口=adapter.trustedDepsExempt——合成测试夹具显式标记）。
        if (isForwardRequest(request)) {
          if (request.originInstance !== undefined) {
            result.committedWrite = withStampedOrigin(result.committedWrite, request.originInstance)
          }
          if (adapter.trustedDepsExempt !== true && missingTrustedDepsUnits(result.committedWrite).length > 0) {
            throw new TopicTransactionAbort({ kind: 'rejected', reason: 'trusted-deps-missing' })
          }
        }
        const settled = prepareSettlement(domain, domainInput, result, session.stack)
        const settledReject = settlementRejectionReason(session, settled)
        if (settledReject !== null) throw new TopicTransactionAbort({ kind: 'rejected', reason: settledReject })
        // [T6.3-B] 结算面再核：实际结算单元与替换项按同一归属核复核（execute
        // 期间的结构变化在此拒绝，连同适配器写一并零残留回滚）。
        const settleSourceReject = settlementSourceRejectionReason(
          sourcePorts, request.source, settled
        )
        if (settleSourceReject !== null) {
          throw new TopicTransactionAbort({ kind: 'rejected', reason: settleSourceReject })
        }
        return settled
      })
    } catch (error) {
      const result = error instanceof TopicTransactionAbort ? error.result : undefined
      if (result?.kind === 'noop') finishRecord(deps.getActive(), session, record, 'no_change', result.reason)
      else if (result?.kind === 'rejected') finishRecord(deps.getActive(), session, record, 'rejected', result.reason)
      else finishRecord(deps.getActive(), session, record, 'failed', 'rolled-back')
      return
    }

    session.stack.replaceUnits(settlement.dependencyById)
    if (settlement.direction === 'forward') session.stack.pushForward(settlement.settlementUnit)
    else if (settlement.direction === 'undo') session.stack.settleUndo(settlement.settlementUnit)
    else session.stack.settleRedo(settlement.settlementUnit)
    // W11 片 K：正向是唯一增长点（undo/redo 只搬一次、总数恒定；替换/改指保
    // 原位置不计第二项），容量在同一同步段裁决；被截的最老业务身份确定性失效，
    // 其锚上不可再消费的重挂资格一并释放（缺锚不猜新位置）。单次版本/发布不变。
    releaseUnusableRemountGrants(session.remountGrants, session.stack.enforceCapacity())
    session.version += 1
    record.settledUnit = settlement.settlementUnit
    // [W8/R11] 零写移栈 committed 携带共享常量 reason 标记（TOPIC_HISTORY_COMMITTED_
    // ZERO_WRITE，topic-contract 单源）；真写维持缺省。标记读自事务成功返回的
    // settlement——通过最外层事务才登记（回滚零登记）。移栈/版本/载荷不变。
    finishRecord(
      deps.getActive(), session, record, 'committed',
      settlement.zeroWrite === true ? TOPIC_HISTORY_COMMITTED_ZERO_WRITE : undefined,
      session.version
    )
    if (!publishSession(session)) session.publishFault = true
  })
  session.domainQueues.set(
    domain,
    task.then(
      () => undefined,
      () => {
        if (!isTerminal(record.status)) {
          finishRecord(deps.getActive(), session, record, 'failed', 'coordinator-error')
        }
      }
    )
  )
  return task
}

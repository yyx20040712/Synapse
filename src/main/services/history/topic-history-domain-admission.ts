/**
 * W7 返工 F8：领域执行纯函数件（自 topic-history-domain-runner 迁出，注释随
 * 迁；行为逐位一致）。准入视图、关联单元过滤、结算拒绝扫描、逆向游标守卫、
 * 正向来源身份盖章与可信 deps 完整性判定——无副作用变换单源，runner 只留编
 * 排（队列、锁面、事务边界与终态登记）。
 */
import type {
  TopicHistoryDomainResult,
  TopicHistoryRequest,
  TopicHistoryUnit
} from '../../../shared/history/topic-contract'
import type { PreparedTopicSettlement } from './topic-history-settlement'
import { topicUnitRejectionReason } from './topic-history-eviction'
import { isFinalizeRequest, isForwardRequest, isReconcileRequest, isTerminal, type TopicRequestRecord, type TopicSessionState } from './topic-history-state'

type CommittedDomainResult = Extract<TopicHistoryDomainResult, { kind: 'committed' }>
type CommittedWrite = CommittedDomainResult['committedWrite']

/** G 三次准入之准入选顶面：正向取请求声明单元、逆向取原 selectedUnit。
 *  W7d/R3-补编：意图携带的 originInstance 映射为准入视图的来源实例身份——
 *  admit/事务终检对已截止实例的迟到意图 CONFLICT 零写（匹配器消费截止集）。 */
export function admissionUnitOf(request: TopicHistoryRequest, selectedUnit: TopicHistoryUnit): TopicHistoryUnit {
  const base = isForwardRequest(request) ? request.unit : selectedUnit
  // W7d/R3-补编：正向单元与逆向信封均携带来源实例身份（和解/定稿请求不经
  // 领域路径——保守视 undefined）
  const originInstance = isReconcileRequest(request) || isFinalizeRequest(request)
    ? undefined
    : request.originInstance
  if (originInstance === undefined) return base
  return { ...base, sourceInstance: originInstance }
}

/** W7 返工 F3/F8：领域队列条目起步/放行后的守卫链（cancelled→active→逆向
 *  publishFault→historyFault）——两相位判据一致，拒绝以终态记入账本（零
 *  SQL）；null=放行。 */
export function queueEntryRejection(
  session: TopicSessionState,
  record: TopicRequestRecord,
  request: TopicHistoryRequest,
  isHistoryFaulted: (() => boolean) | undefined
): { status: 'stale' | 'rejected' | 'cancelled'; reason: string } | null {
  if (isTerminal(record.status)) return { status: 'cancelled', reason: 'before-dispatch' }
  if (!session.active) return { status: 'stale', reason: 'generation-stale' }
  if (!isForwardRequest(request) && session.publishFault) return { status: 'rejected', reason: 'publish-fault' }
  if (isHistoryFaulted?.() === true) return { status: 'rejected', reason: 'history-fault' }
  return null
}

/** 领域输入的关联单元：同域同 scope 排除选中单元（W4 重建改指的候选面）。 */
export function relatedUnitsFor(
  domain: TopicHistoryUnit['domain'],
  selectedUnit: TopicHistoryUnit,
  snapshot: { past: readonly TopicHistoryUnit[]; future: readonly TopicHistoryUnit[] }
): TopicHistoryUnit[] {
  return [...snapshot.past, ...snapshot.future].filter((unit) =>
    unit.domain === domain &&
    unit.unitId !== (selectedUnit?.unitId ?? '') &&
    unit.scopeId.length === (selectedUnit?.scopeId.length ?? 0) &&
    unit.scopeId.every((value, index) => value === selectedUnit?.scopeId[index])
  )
}

/** 结算面可信复核（R1 防复活最后一道）：适配器事务内重建的 deps 在装入受控
 *  栈前对拒绝表终检，命中即 abort（外层 SQLite 事务回滚零残留）。 */
export function settlementRejectionReason(session: TopicSessionState, settled: PreparedTopicSettlement): string | null {
  for (const unit of [settled.settlementUnit, ...settled.dependencyById.values()]) {
    const reason = topicUnitRejectionReason(session, unit)
    if (reason !== null) return reason
  }
  return null
}

/** 逆向事务准入游标守卫（W1 原语义）：顶与版本不匹配=拒绝 reason（非 null）。 */
export function reverseCursorConflict(
  session: TopicSessionState,
  direction: 'undo' | 'redo',
  expectedId: string,
  expectedVersion: number
): string | null {
  const currentTop = session.stack.top(direction)
  if (currentTop?.unitId !== expectedId) return 'history-top-conflict'
  if (expectedVersion !== session.version) return 'history-version-conflict'
  return null
}

/** W7d/R3-补编＋W7 返工 F4：正向结算单元来源身份盖章——main **无条件**以已
 *  校验信封 originInstance 登记（strict schema 已排除请求携带第二
 *  sourceInstance 字段）；依赖替换单元保留各自既有身份。事务终检随后对该身份
 *  复核——清除后迟到提交零残留回滚。 */
export function withStampedOrigin(write: CommittedWrite, originInstance: string): CommittedWrite {
  return { ...write, settlementUnit: { ...write.settlementUnit, sourceInstance: originInstance } }
}

/** W7 返工 F6：生产已接命令完整性判定——非豁免适配器的正向结算单元与依赖
 *  替换单元必须携带事务内重建的可信 entityDeps；返回缺失清单（非空=漏清风险
 *  单元不装栈，rejected 零残留回滚）。合成测试夹具经 adapter.trustedDepsExempt
 *  显式豁免（契约注释=豁免口单源）。 */
export function missingTrustedDepsUnits(write: CommittedWrite): readonly TopicHistoryUnit[] {
  return [write.settlementUnit, ...(write.dependencyUnits ?? [])].filter((unit) => unit.entityDeps === undefined)
}

/**
 * G 按键清除与拒绝复活（R1 分型裁决）。delete-entities：冻结键只收 main 删除
 * 事务实读 keys，登记会话内永久拒绝键；expire-scope：按来源实例身份等值匹配，
 * 不登记任何永久实体键。生产提交口只有 reader 关页边界（closedInstance=已关
 * TabState.instanceId，经 topic-scope-boundary 服务）；本件的 expire-scope 算法
 * 按 domain 与类型化实体键处理 reader、lineage 两域，不随提交口收窄。两类共用
 * 同一匹配算法与双侧稳定过滤；请求号账本、已提交终态与确认水位不清；
 * lastFinalizedVersion 不动；finalize 不解禁；
 * 换代（newSession）随会话废弃拒绝表与截止集。完全在会话态上先纯读计算命中、
 * 实际变化才一次性安装（异常路径零半改）；实际变化才 version+1 并在同一同步
 * 段发布权威投影；仅首次登记拒绝键（无栈/资格变化）不推进投影版本。
 */
import { entityDepsHitSet, entityKeySet, type TopicEntityKey } from '../../../shared/history/topic-entity-deps'
import type { TopicHistoryDomain, TopicHistoryUnit } from '../../../shared/history/topic-contract'
import { publishSession } from './topic-history-coordinator-internals'
import type { TopicSessionState } from './topic-history-state'

/** 清除原因判别联合（R1）：两类授权边界固定，不提供自由实体键清除接口。 */
export type EvictionCause =
  | { kind: 'delete-entities'; keys: readonly TopicEntityKey[] }
  | {
      kind: 'expire-scope'
      domain: TopicHistoryDomain
      /** W7 返工 F6：作用域物化为类型化实体键（reader=paper、lineage=graph），
       *  与 delete-entities 共用 entityDeps 匹配——不另做裸 scopeId 序列比较。 */
      keys: readonly TopicEntityKey[]
      closedInstance: string
    }

export interface EvictionOutcome {
  status: 'evicted' | 'unchanged' | 'stale'
  removedPastUnitIds: readonly string[]
  removedFutureUnitIds: readonly string[]
  removedGrantIds: readonly string[]
  /** 实际变化时的权威版本（version+1）；零变化=原版本；stale=未定义。 */
  version: number
}

/**
 * 三次准入共用匹配器（R1）：命中已删键（entityDeps 并集相交）或截止实例
 * （来源实例身份等值）→稳定拒绝 reason（CONFLICT 语义）；否则 null。
 * entityDeps/sourceInstance 缺席保守不命中（不当空集参与另一类匹配）。
 */
export function topicUnitRejectionReason(session: TopicSessionState, unit: TopicHistoryUnit): string | null {
  if (unit.entityDeps !== undefined && entityDepsHitSet(unit.entityDeps, session.deletedKeys)) {
    return 'history-entity-missing'
  }
  if (unit.sourceInstance !== undefined) {
    const expired = session.expiredInstances.get(unit.domain)
    if (expired !== undefined && expired.has(unit.sourceInstance)) return 'history-instance-expired'
  }
  return null
}

/** 会话内按键清除入口（由协调器薄转发调用；同步、零 await）。 */
export function evictInSession(session: TopicSessionState, cause: EvictionCause): EvictionOutcome {
  return cause.kind === 'delete-entities'
    ? evictDeletedEntities(session, cause.keys)
    : evictExpiredScope(session, cause)
}

function zeroOutcome(session: TopicSessionState): EvictionOutcome {
  return { status: 'unchanged', removedPastUnitIds: [], removedFutureUnitIds: [], removedGrantIds: [], version: session.version }
}

function evictDeletedEntities(session: TopicSessionState, keys: readonly TopicEntityKey[]): EvictionOutcome {
  const deletedSet = entityKeySet(keys)
  const newKeys = [...deletedSet].filter((keyId) => !session.deletedKeys.has(keyId))
  // 命中判定只看本次新键（已登记键命中的单元在首次事件中已被清除）。
  const hits = (unit: TopicHistoryUnit): boolean =>
    unit.entityDeps !== undefined && entityDepsHitSet(unit.entityDeps, new Set(newKeys))
  const snapshot = session.stack.snapshot()
  const removedPastUnitIds = snapshot.past.filter(hits).map((unit) => unit.unitId)
  const removedFutureUnitIds = snapshot.future.filter(hits).map((unit) => unit.unitId)
  const removedGrantIds = [...session.remountGrants.entries()]
    .filter(([, grant]) => hits(grant.unit))
    .map(([grantId]) => grantId)
  const stackOrGrantChanged =
    removedPastUnitIds.length > 0 || removedFutureUnitIds.length > 0 || removedGrantIds.length > 0
  if (!stackOrGrantChanged && newKeys.length === 0) return zeroOutcome(session)
  // 同步段一次性安装：先登记拒绝键，再摘栈/资格，实际变化才推进并发布。
  for (const keyId of newKeys) session.deletedKeys.add(keyId)
  if (stackOrGrantChanged) {
    session.stack.removeUnitsWhere(hits)
    for (const grantId of removedGrantIds) session.remountGrants.delete(grantId)
    session.version += 1
    if (!publishSession(session)) session.publishFault = true
  }
  return {
    status: 'evicted',
    removedPastUnitIds,
    removedFutureUnitIds,
    removedGrantIds,
    version: session.version
  }
}

function evictExpiredScope(
  session: TopicSessionState,
  cause: Extract<EvictionCause, { kind: 'expire-scope' }>
): EvictionOutcome {
  // 等值匹配（R3）＋W7 返工 F6：作用域命中走类型化实体键（entityDeps 并集相
  // 交，键正规化/相等判定单源=topic-entity-deps），叠加 domain＋来源实例身份
  // 等值限定——废除裸 scopeId 字符串序列比较。单元缺可信 entityDeps 或缺来源
  // 实例身份保守不命中（不当空集参与匹配）。
  const keySet = entityKeySet(cause.keys)
  const matches = (unit: TopicHistoryUnit): boolean =>
    unit.domain === cause.domain &&
    unit.sourceInstance !== undefined &&
    unit.sourceInstance === cause.closedInstance &&
    unit.entityDeps !== undefined &&
    entityDepsHitSet(unit.entityDeps, keySet)
  const snapshot = session.stack.snapshot()
  const removedPastUnitIds = snapshot.past.filter(matches).map((unit) => unit.unitId)
  const removedFutureUnitIds = snapshot.future.filter(matches).map((unit) => unit.unitId)
  const removedGrantIds = [...session.remountGrants.entries()]
    .filter(([, grant]) => matches(grant.unit))
    .map(([grantId]) => grantId)
  const stackOrGrantChanged =
    removedPastUnitIds.length > 0 || removedFutureUnitIds.length > 0 || removedGrantIds.length > 0
  const expired = session.expiredInstances.get(cause.domain)
  const instanceIsNew = !(expired !== undefined && expired.has(cause.closedInstance))
  if (!stackOrGrantChanged && !instanceIsNew) return zeroOutcome(session)
  const instanceSet = expired ?? new Set<string>()
  instanceSet.add(cause.closedInstance)
  session.expiredInstances.set(cause.domain, instanceSet)
  if (stackOrGrantChanged) {
    session.stack.removeUnitsWhere(matches)
    for (const grantId of removedGrantIds) session.remountGrants.delete(grantId)
    session.version += 1
    if (!publishSession(session)) session.publishFault = true
  }
  return {
    status: 'evicted',
    removedPastUnitIds,
    removedFutureUnitIds,
    removedGrantIds,
    version: session.version
  }
}

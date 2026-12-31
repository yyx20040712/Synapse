/**
 * SQLite 提交回显的同步结算准备。校验必须发生在 withTransaction 回调内；
 * 校验失败抛回 SQLite 事务，成功返回后才允许安装已准备单元。
 * W4 局部文本和解结算同驻本件：零 SQL 写，栈移除/改指/重挂由协调器执行。
 */
import {
  freezeTopicHistoryUnit,
  isSameTopicHistoryUnit,
  type TopicHistoryDomainInput,
  type TopicHistoryDomainResult,
  type TopicHistoryReconcileOutcome,
  type TopicHistoryUnit,
  type TextLocalReconcileJudge
} from '../../../shared/history/topic-contract'
import type { TopicHistoryStack } from './topic-history-stack'
import { releaseUnusableRemountGrants } from './topic-history-capacity'
import { zeroWriteFactOf } from './topic-history-write-fact'
import { isReconcileRequest, type TopicRequestRecord, type TopicSessionState } from './topic-history-state'
import { reconcileTargetBindingConflict } from './topic-reconcile-gate'

export interface PreparedTopicSettlement {
  direction: TopicHistoryDomainInput['direction']
  settlementUnit: TopicHistoryUnit
  /** 事务内已校验唯一目标的完整替换单元，提交后按 ID 无失败安装。 */
  dependencyById: ReadonlyMap<string, TopicHistoryUnit>
  /**
   * [W8/R11] 零写移栈事实（仅 W4 逆向达端态分支携带；零 SQL 写、仅移栈记账）。
   * 事务成功返回后由 runner 据此以共享常量登记 committed reason；真写=缺席
   * （reason 维持缺省）。通用协调器不检查 comment/业务正文——标记来自领域
   * 结果的 main 内部附加字段（topic-history-write-fact 单源判读）。
   */
  zeroWrite?: true
}

export class TopicTransactionAbort extends Error {
  constructor(readonly result: Exclude<TopicHistoryDomainResult, { kind: 'committed' }>) {
    super(result.reason)
  }
}

export function prepareSettlement(
  domain: TopicHistoryUnit['domain'],
  domainInput: TopicHistoryDomainInput,
  domainResult: Extract<TopicHistoryDomainResult, { kind: 'committed' }>,
  stack: TopicHistoryStack
): PreparedTopicSettlement {
  const actual = domainResult.committedWrite.actualWrite
  const settlementUnit = domainResult.committedWrite.settlementUnit
  const expectedId = domainInput.unitId
  if (
    expectedId === null ||
    actual.unitId !== expectedId ||
    actual.domain !== domain ||
    settlementUnit.unitId !== expectedId ||
    settlementUnit.domain !== domain
  ) {
    throw new Error('actual-write-identity-conflict')
  }
  const relatedById = new Map(domainInput.relatedUnits.map((unit) => [unit.unitId, unit]))
  const dependencies = domainResult.committedWrite.dependencyUnits ?? []
  const dependencyById = new Map<string, TopicHistoryUnit>()
  for (const unit of dependencies) {
    if (dependencyById.has(unit.unitId)) throw new Error('dependency-unit-conflict')
    dependencyById.set(unit.unitId, unit)
    const original = relatedById.get(unit.unitId)
    if (
      original === undefined ||
      unit.domain !== original.domain ||
      unit.scopeId.length !== original.scopeId.length ||
      unit.scopeId.some((value, index) => value !== original.scopeId[index])
    ) {
      throw new Error('dependency-unit-scope-conflict')
    }
    const matches = [...stack.snapshot().past, ...stack.snapshot().future]
      .filter((candidate) => candidate.unitId === unit.unitId)
    if (matches.length !== 1) throw new Error('dependency-unit-cursor-conflict')
  }

  const direction = domainInput.direction
  if (direction !== 'forward') {
    const top = direction === 'undo' ? stack.top('undo') : stack.top('redo')
    if (!top || top.unitId !== expectedId || settlementUnit.unitId !== top.unitId) {
      throw new Error('actual-write-cursor-conflict')
    }
  }
  return {
    direction,
    settlementUnit: freezeTopicHistoryUnit(settlementUnit),
    ...(zeroWriteFactOf(domainResult) ? { zeroWrite: true as const } : {}),
    dependencyById: new Map(
      dependencies.map((unit) => [unit.unitId, freezeTopicHistoryUnit(unit)])
    )
  }
}

/** W4 和解命令的栈内结算结果；committed=栈实际变化（协调器随后递增发布）。 */
export interface TopicReconcileOutcome {
  status: 'committed' | 'no_change' | 'rejected'
  reason?: string
  committedVersion?: number
  reconcile?: TopicHistoryReconcileOutcome
}

/**
 * W4 局部文本和解结算（裁决 1/2/5 + 主控修正裁决）：判定端口三分类只结算局部
 * 撤销意图携带的关联单元。零写移除只认显式证据——仅当待移除单元=关联 unitId
 * 且事务内实际端态=该单元前值（完全抵消）时移除；不以「实际端态碰巧等于某
 * past 单元前值」移除任何其他单元（同值巧合不是抵消证据，可执行历史保留）；
 * 实际端态等于关联单元后值→栈不变；介于两者按 replaceUnits 语义改指实际端态。
 * future 侧与链式重做维持排除（拒绝零写兜底）。零 SQL 写；栈实际变化才递增版本。
 */
export function runReconcileSettlement(input: {
  session: TopicSessionState
  record: TopicRequestRecord
  judge: TextLocalReconcileJudge
}): TopicReconcileOutcome {
  const { session, record, judge } = input
  const request = record.request
  if (!isReconcileRequest(request)) {
    return { status: 'rejected', reason: 'reconcile-payload-conflict' }
  }
  const payload = request.reconcile
  if (payload.expectedHistoryVersion !== session.version) {
    return { status: 'rejected', reason: 'history-version-conflict' }
  }
  let judgedOutcome: TopicHistoryReconcileOutcome | null = null
  let stackChanged = false
  const located = session.stack.findUnit(payload.relatedUnitId)
  if (located === null && payload.source === 'local-redo' && payload.remount !== undefined) {
    if (payload.remount.unit.unitId !== payload.relatedUnitId) {
      return { status: 'rejected', reason: 'reconcile-unit-payload-conflict' }
    }
    // W5 清史守卫（主控裁决 3）：空栈/null 锚不再天然可插——重挂必须命中本代
    // removed 资格表（unitId+原锚+冻结载荷核实）。定稿成功清表后旧 remount 在此
    // 被拒（reconcile-remount-grant-missing），不能把 pre-clear 移除单元插回。
    const grant = session.remountGrants.get(payload.remount.unit.unitId)
    const grantUsable = grant !== undefined &&
      grant.anchor.predecessorUnitId === payload.remount.anchor.predecessorUnitId &&
      isSameTopicHistoryUnit(grant.unit, payload.remount.unit)
    if (!grantUsable) {
      return { status: 'rejected', reason: 'reconcile-remount-grant-missing' }
    }
    // [T6.3-B/b-fix] 资格全等通过后、插回前：以真实 grant.unit 核载荷
    // paperId/目标类型/ID——伪造外层目标不能借合法资格重挂（判定单源=
    // topic-reconcile-gate 的目标绑定）；grant-missing/state-conflict/原锚
    // 缺失与未命中 no_change 旧序不变。
    const bindingConflict = reconcileTargetBindingConflict(payload, grant.unit)
    if (bindingConflict !== null) {
      return { status: 'rejected', reason: bindingConflict }
    }
    const judgement = judge({
      relatedUnit: payload.remount.unit,
      actualEndRow: payload.actualEndRow,
      source: payload.source
    })
    if (judgement.kind !== 'unit-after') {
      return { status: 'rejected', reason: 'reconcile-remount-state-conflict' }
    }
    const inserted = session.stack.insertPastAfter(
      payload.remount.anchor.predecessorUnitId,
      payload.remount.unit
    )
    if (!inserted) return { status: 'rejected', reason: 'reconcile-remount-anchor-missing' }
    // W11 片 K：合法重挂也经同一容量裁决（保原锚/原提交位置、不清 future）；
    // 混合两侧按原时序保最近有效项——「插回者自己最老」被再截时净栈变化为零，
    // 登记 no_change（栈实际变化才递增版本/发布），资格已消费不再复活；已成功
    // 的局部文字逆写不回滚。
    const capacityDropped = session.stack.enforceCapacity()
    session.remountGrants.delete(payload.remount.unit.unitId)
    releaseUnusableRemountGrants(session.remountGrants, capacityDropped)
    const selfEvicted =
      capacityDropped.length === 1 && capacityDropped[0]?.unitId === payload.remount.unit.unitId
    if (selfEvicted) {
      return {
        status: 'no_change',
        reason: 'reconcile-remount-capacity-evicted',
        reconcile: { outcome: 'unchanged' }
      }
    }
    session.version += 1
    return {
      status: 'committed',
      committedVersion: session.version,
      reconcile: { outcome: 'remounted', remountedUnit: payload.remount.unit }
    }
  }
  if (located !== null && located.side === 'future') {
    return { status: 'rejected', reason: 'reconcile-future-side' }
  }
  if (located !== null) {
    const judgement = judge({
      relatedUnit: located.unit,
      actualEndRow: payload.actualEndRow,
      source: payload.source
    })
    if (judgement.kind === 'unrelated') {
      return { status: 'rejected', reason: 'reconcile-unit-payload-conflict' }
    }
    if (judgement.kind === 'unit-after') {
      judgedOutcome = { outcome: 'unchanged' }
    } else if (judgement.kind === 'unit-before') {
      const removed = session.stack.removePastUnit(located.unit.unitId)
      if (removed === null) return { status: 'rejected', reason: 'reconcile-unit-unknown' }
      stackChanged = true
      judgedOutcome = {
        outcome: 'removed',
        removedUnit: removed.unit,
        removedAnchor: { side: 'past', predecessorUnitId: removed.predecessorUnitId }
      }
    } else {
      session.stack.replaceUnits(new Map([[judgement.unit.unitId, judgement.unit]]))
      stackChanged = true
      judgedOutcome = { outcome: 'repointed', repointedUnit: judgement.unit }
    }
  }
  if (!stackChanged) {
    return { status: 'no_change', reason: 'unchanged', reconcile: { outcome: 'unchanged' } }
  }
  session.version += 1
  return {
    status: 'committed',
    committedVersion: session.version,
    reconcile: judgedOutcome ?? { outcome: 'unchanged' }
  }
}

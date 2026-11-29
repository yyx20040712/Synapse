/**
 * SQLite 提交回显的同步结算准备。校验必须发生在 withTransaction 回调内；
 * 校验失败抛回 SQLite 事务，成功返回后才允许安装已准备单元。
 */
import {
  freezeTopicHistoryUnit,
  type TopicHistoryDomainInput,
  type TopicHistoryDomainResult,
  type TopicHistoryUnit
} from '../../../shared/history/topic-contract'
import type { TopicHistoryStack } from './topic-history-stack'

export interface PreparedTopicSettlement {
  direction: TopicHistoryDomainInput['direction']
  settlementUnit: TopicHistoryUnit
  /** 事务内已校验唯一目标的完整替换单元，提交后按 ID 无失败安装。 */
  dependencyById: ReadonlyMap<string, TopicHistoryUnit>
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
    dependencyById: new Map(
      dependencies.map((unit) => [unit.unitId, freezeTopicHistoryUnit(unit)])
    )
  }
}

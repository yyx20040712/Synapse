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
  const direction = domainInput.direction
  if (direction !== 'forward') {
    const top = direction === 'undo' ? stack.top('undo') : stack.top('redo')
    if (!top || top.unitId !== expectedId || settlementUnit.unitId !== top.unitId) {
      throw new Error('actual-write-cursor-conflict')
    }
  }
  return { direction, settlementUnit: freezeTopicHistoryUnit(settlementUnit) }
}

/**
 * W5a-2 在途课题历史意图登记表（裁决 8 owner 件）：请求号分配登记、响应终态
 * 释放、同号幂等、换代清理、只读判定。全部课题历史请求（正向/逆向/和解/定稿）
 * 未观察终态都使全局定稿不放行；结果未知（丢回执未核账）保持 pending。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  clearTopicFinalizeIntents,
  hasUnsettledTopicFinalizeIntents,
  registerTopicFinalizeIntent,
  resetTopicFinalizeIntentsForTests,
  settleTopicFinalizeIntent
} from '../../../src/renderer/shared/history/topic-finalize-intent-registry'

beforeEach(() => {
  resetTopicFinalizeIntentsForTests()
})

afterEach(() => {
  resetTopicFinalizeIntentsForTests()
})

describe('W5 在途课题历史意图登记表', () => {
  it('登记后只读判定为真；settle 后为假；settle 幂等', () => {
    expect(hasUnsettledTopicFinalizeIntents()).toBe(false)
    const handle = registerTopicFinalizeIntent({ requestId: 1, generation: 'g:1' })
    expect(hasUnsettledTopicFinalizeIntents()).toBe(true)
    handle.settle()
    expect(hasUnsettledTopicFinalizeIntents()).toBe(false)
    expect(() => settleTopicFinalizeIntent(1)).not.toThrow()
    expect(hasUnsettledTopicFinalizeIntents()).toBe(false)
  })

  it('同号重复登记幂等（同号核账重试共享同一意图）；首次句柄释放有效', () => {
    const first = registerTopicFinalizeIntent({ requestId: 7, generation: 'g:1' })
    const second = registerTopicFinalizeIntent({ requestId: 7, generation: 'g:1' })
    // 幂等句柄 settle=no-op：意图由首次登记句柄释放（重试不提前释放共享意图）
    second.settle()
    expect(hasUnsettledTopicFinalizeIntents()).toBe(true)
    first.settle()
    expect(hasUnsettledTopicFinalizeIntents()).toBe(false)
    // 释放后同号再登记是登记面合法输入（号单调递增不复用；防御面）
    registerTopicFinalizeIntent({ requestId: 7, generation: 'g:1' })
    expect(hasUnsettledTopicFinalizeIntents()).toBe(true)
  })

  it('换代清理：指定代清、他代保留；无参清全部', () => {
    registerTopicFinalizeIntent({ requestId: 1, generation: 'g:1' })
    registerTopicFinalizeIntent({ requestId: 2, generation: 'g:1' })
    registerTopicFinalizeIntent({ requestId: 3, generation: 'g:2' })
    clearTopicFinalizeIntents('g:1')
    expect(hasUnsettledTopicFinalizeIntents()).toBe(true)
    clearTopicFinalizeIntents('g:2')
    expect(hasUnsettledTopicFinalizeIntents()).toBe(false)
    registerTopicFinalizeIntent({ requestId: 4, generation: 'g:3' })
    clearTopicFinalizeIntents()
    expect(hasUnsettledTopicFinalizeIntents()).toBe(false)
  })

  it('多意图任一未终态即不放行（OR 语义）', () => {
    const a = registerTopicFinalizeIntent({ requestId: 1, generation: 'g:1' })
    registerTopicFinalizeIntent({ requestId: 2, generation: 'g:1' })
    a.settle()
    expect(hasUnsettledTopicFinalizeIntents()).toBe(true)
    settleTopicFinalizeIntent(2)
    expect(hasUnsettledTopicFinalizeIntents()).toBe(false)
  })
})

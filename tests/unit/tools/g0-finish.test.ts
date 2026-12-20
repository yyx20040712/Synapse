import { describe, expect, it } from 'vitest'
import { decide, type Check } from '../../utils/g0-finish.mjs'

const verified: Check = {
  passed: true, complete: true, persisted: true, bound: true, idle: true, interrupted: false
}

describe('单轮收尾：原判读、证据保全与目录安全分开判断', () => {
  it('通过且完整才可回收，已保全的失败或缺账只能隔离', () => {
    expect(decide(verified)).toBe('reclaim')
    expect(decide({ ...verified, passed: false })).toBe('quarantine')
    expect(decide({ ...verified, complete: false })).toBe('quarantine')
    expect(decide({ ...verified, passed: false, complete: false })).toBe('quarantine')
  })

  it.each([
    ['证据未存妥', { persisted: false }],
    ['未绑定本轮', { bound: false }],
    ['仍在使用', { idle: false }],
    ['中断', { interrupted: true }]
  ] as const)('%s：成功和故障两路都从允许移存变为原位留置', (_, stop) => {
    const failed = { ...verified, passed: false }
    expect([decide(verified), decide({ ...verified, ...stop })]).toEqual(['reclaim', 'retain'])
    expect([decide(failed), decide({ ...failed, ...stop })]).toEqual(['quarantine', 'retain'])
  })
})

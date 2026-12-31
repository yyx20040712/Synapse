/**
 * L3b 总评核实/轮次两件共用的断言助手（私有夹具；非测试件）。
 *
 * 断言顺序约定：先业务事实（显示文字、物理写、业务历史、全局未决意图、确认
 * 水位、定稿结果），再注入命中，最后请求号序列——旧实现在未达与丢回执两格
 * 先在业务断言失败。
 */
import { expect } from 'vitest'
import { IDLE, notesSave, type NoteWorld } from './reader-note-reconcile-world'

/** 挂载并输入，停在空闲沿前一刻：输入期间零提交、待写。 */
export async function typeUntilIdle(world: NoteWorld, paperId: string, content: string): Promise<void> {
  const submitsBefore = world.log.noteSubmits.length
  world.open(paperId, `tab-${paperId}`)
  await world.pass(0)
  world.type(content)
  await world.pass(IDLE - 1)
  expect(world.sample(paperId).pending).toBe(true)
  expect(world.log.noteSubmits).toHaveLength(submitsBefore)
}

/** 工具栏保存点击后静置一个空闲期。 */
export async function settleAfterClick(world: NoteWorld): Promise<void> {
  await world.pass(0)
  await world.pass(IDLE + 1)
}

/** 已发出的定稿封口提交次数（零封口=0）。 */
export const sealCount = (world: NoteWorld): number =>
  world.log.otherSubmits.filter((command) => command.startsWith('finalize-')).length

/**
 * 本篇终态闭环（观测字段与 L3a 一致）：先采样本篇终态，再单独执行全局定稿。
 * 核实后只有一次实际写入、一条对应历史，旧请求不再阻断下一轮定稿。确认水位
 * 在定稿前断言（定稿请求本身另占一个请求号并随后被确认）。
 */
export async function expectClosed(world: NoteWorld, paperId: string, content: string): Promise<void> {
  const saved = world.sample(paperId)
  expect([saved.writeState, saved.display]).toEqual(['saved', ''])
  expect(saved.pending).toBe(false)
  expect(saved.failed).toBe(false)
  expect(saved.rendererUnsettled).toBe(false)
  expect(saved.writes).toBe(1)
  expect(saved.dbText).toBe(content)
  expect(saved.past).toBe(1)
  expect(saved.ack).toBe(saved.maxSent)
  expect(notesSave).not.toHaveBeenCalled()
  const sealsBefore = sealCount(world)
  const outcome = await world.finalize()
  expect(outcome.outcome).toBe('success')
  expect(sealCount(world)).toBe(sealsBefore + 1)
  const sealed = world.sample(paperId)
  expect(sealed.past).toBe(0)
  expect(sealed.writes).toBe(1)
}

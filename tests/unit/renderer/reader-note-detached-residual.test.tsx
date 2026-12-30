// @vitest-environment jsdom
/**
 * L3b-r3 总评卸载残留的结算（面板不在场的待写篇）。
 *
 * 总评面板卸载时「已尝试未落盘」的草稿入草稿注册表（键 note:<篇>，INV-141）。
 * 此后该篇只经 notes 收口面写库（课题定稿立存、显式保存）：写成功只更新 notes
 * 草稿、不结算该条目时，正文已落库而定稿仍判失败。本件锁定四件事：
 * - 同修订已确认落库的卸载残留随写成功出表，下一轮显式全局定稿成功；
 * - 写仍失败或核实未知：残留保留、零封口，失败原因可见；
 * - 后续修订（同字新修订、换打开实例后的新稿）的残留不被旧修订的回执清除，
 *   由本修订自己的确认落库结算；
 * - 残留正文未落库时，不因另一修订写成功而出表，定稿仍阻断。
 *
 * 末两格的「面板不在场时草稿另有新编辑」经 notes store 直接驱动：生产界面在
 * 面板不在场时不改稿，这两格只用于锁定结算口的修订与等值两道守卫。
 *
 * 世界与断言助手同 reader-note-request-reconcile（真实面板/工具栏/协调器/
 * SQLite；先业务事实，再注入命中）。
 */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  IDLE, beginNoteWorld, createNoteWorld, endNoteWorld, type NoteWorld
} from './reader-note-reconcile-world'
import { sealCount, settleAfterClick, typeUntilIdle } from './reader-note-reconcile-assert'
import {
  hasPendingAnnotationDrafts, peekAnnotationDraft
} from '../../../src/renderer/features/reader/interact/annotation-draft-registry'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'

let world: NoteWorld

beforeEach(async () => {
  await beginNoteWorld()
})

afterEach(async () => {
  await endNoteWorld()
})

/** 该篇总评卸载残留的正文（无条目=null）。 */
function residualOf(paperId: string): string | null {
  return peekAnnotationDraft(`note:${paperId}`)?.comment ?? null
}

/** 失败终态的消息（非失败终态返回空串，便于断言失败原因的归因）。 */
function failureMessage(outcome: { outcome: string; message?: string }): string {
  return outcome.outcome === 'failed' ? outcome.message ?? '' : ''
}

/** 同一文献换打开实例（重挂前的 tab 重建；总评 W1 信封的来源实例随之改变）。 */
function swapInstance(paperId: string, instanceId: string): void {
  const reader = useReaderStore.getState()
  const tab = reader.tabs[paperId]
  if (tab === undefined) throw new Error('tab 不在场')
  act(() => {
    useReaderStore.setState({ tabs: { ...reader.tabs, [paperId]: { ...tab, instanceId } } })
  })
}

/**
 * 甲的总评持续未达并停在失败态，面板随后切到乙（甲的面板卸载，卸载收口的写
 * 同样未达）。返回时草稿表留有甲的卸载残留，乙的面板在场。
 */
async function failedThenDetached(paperA: string, paperB: string, content: string): Promise<void> {
  world = createNoteWorld({ faults: { beforeMain: 20, papers: [paperA] } })
  await typeUntilIdle(world, paperA, content)
  await world.pass(IDLE + 1)
  world.open(paperB, `tab-${paperB}`)
  await world.pass(0)
}

/**
 * 修订 1 已在协调器提交但两次回执都丢（原请求未决）→ 面板卸载留下残留 → 同步
 * 重挂（消费该残留）并续写出后续修订 → 传输持续未达，期间该修订的写失败 →
 * 再次卸载。返回时：草稿表条目=后续修订的卸载残留（面板不在场，无挂载句柄），
 * 库值仍是修订 1，原请求未决。
 */
async function newerRevisionResidual(
  world: NoteWorld,
  paperId: string,
  input: { instanceId?: string; types: string[] }
): Promise<void> {
  await typeUntilIdle(world, paperId, '总评-修订一')
  await world.pass(IDLE + 1)
  expect(world.log.dropped).toBe(2)
  world.recover()
  world.closePanel()
  if (input.instanceId !== undefined) swapInstance(paperId, input.instanceId)
  world.remountPanel()
  for (const text of input.types) world.type(text)
  world.faults.beforeMain = 20
  await world.pass(IDLE + 1)
  world.closePanel()
}

describe('L3b 总评卸载残留的结算', () => {
  it('面板卸载后的失败总评：残留随该修订的确认落库出表，下一轮显式全局定稿成功；他篇不受牵动', async () => {
    const paperA = 'p-residual-a'
    const paperB = 'p-residual-b'
    await failedThenDetached(paperA, paperB, '总评-甲')
    world.type('总评-乙')
    await world.pass(IDLE + 1)
    const detached = world.sample(paperA)
    // 甲：草稿表留下「已尝试未落盘」的总评草稿，原请求意图未结，库内无行
    expect(residualOf(paperA)).toBe('总评-甲')
    expect(detached.pending).toBe(true)
    expect(detached.failed).toBe(true)
    expect(detached.dbText).toBeNull()
    expect(detached.rendererUnsettled).toBe(true)
    expect(world.log.blocked).toBe(6)
    // 乙：已保存，无残留
    const other = world.sample(paperB)
    expect([other.writeState, other.display]).toEqual(['saved', ''])
    expect(other.dbText).toBe('总评-乙')
    expect(residualOf(paperB)).toBeNull()
    world.recover()
    const outcome = await world.finalize()
    expect(outcome.outcome).toBe('success')
    expect(sealCount(world)).toBe(1)
    const sealed = world.sample(paperA)
    // 正文实际落库，未保存与失败标记清除，原请求意图了结
    expect(sealed.dbText).toBe('总评-甲')
    expect(sealed.draft).toBe('总评-甲')
    expect(sealed.pending).toBe(false)
    expect(sealed.failed).toBe(false)
    expect(sealed.rendererUnsettled).toBe(false)
    // 封口后历史两栈清空、历史版本推进；全库只有甲乙各一次物理写；确认水位追平
    expect(sealed.past).toBe(0)
    expect(sealed.future).toBe(0)
    expect(sealed.version).toBeGreaterThan(detached.version)
    expect(sealed.writes).toBe(2)
    expect(sealed.ack).toBe(sealed.maxSent)
    // 卸载残留随该修订的确认落库出表，草稿表清空；乙的正文不变
    expect(residualOf(paperA)).toBeNull()
    expect(hasPendingAnnotationDrafts()).toBe(false)
    expect(world.sample(paperB).dbText).toBe('总评-乙')
    // 甲的原请求三次核实均为已登记取消（卸载前后三次失败写），随后一次实际写入
    expect(world.log.cancelStatuses).toEqual(['cancelled', 'cancelled', 'cancelled'])
    expect(sealed.distinctSent).toBe(5)
  })

  it('残留对应的写仍失败或核实未知：残留保留、零封口、原因可见；环境恢复后的下一次显式定稿才成功', async () => {
    const paperA = 'p-residual-block-a'
    await failedThenDetached(paperA, 'p-residual-block-b', '总评-待落')
    // ① 环境未恢复：定稿立存仍失败
    const stillFailing = await world.finalize()
    expect(stillFailing.outcome).toBe('failed')
    expect(failureMessage(stillFailing)).toContain('笔记')
    expect(sealCount(world)).toBe(0)
    expect(world.sample(paperA).dbText).toBeNull()
    expect(residualOf(paperA)).toBe('总评-待落')
    world.recover()
    // ② 传输恢复但核实通信断线：原请求无法核实，不取新号重写
    world.faults.cancelDown = 2
    const unknown = await world.finalize()
    expect(unknown.outcome).toBe('failed')
    expect(failureMessage(unknown)).toContain('笔记')
    expect(failureMessage(unknown)).not.toContain('标注')
    expect(sealCount(world)).toBe(0)
    expect(world.log.cancelsDropped).toBe(2)
    const awaiting = world.sample(paperA)
    expect(awaiting.dbText).toBeNull()
    expect(awaiting.rendererUnsettled).toBe(true)
    expect(residualOf(paperA)).toBe('总评-待落')
    // ③ 环境恢复后的下一次显式全局定稿：写入、结算残留、封口
    world.recover()
    const outcome = await world.finalize()
    expect(outcome.outcome).toBe('success')
    expect(sealCount(world)).toBe(1)
    const sealed = world.sample(paperA)
    expect(sealed.dbText).toBe('总评-待落')
    expect(sealed.pending).toBe(false)
    expect(sealed.rendererUnsettled).toBe(false)
    expect(sealed.writes).toBe(1)
    expect(sealed.ack).toBe(sealed.maxSent)
    expect(residualOf(paperA)).toBeNull()
    expect(hasPendingAnnotationDrafts()).toBe(false)
  })

  it('在途旧修订的回执落定：不清新草稿的卸载残留，本修订自己的确认落库才出表', async () => {
    const paperId = 'p-residual-late'
    world = createNoteWorld()
    await typeUntilIdle(world, paperId, '总评-甲')
    world.hold(1)
    await world.pass(IDLE + 1)
    expect(world.log.held).toBe(1)
    // 修订 1 的写在途时面板卸载；重挂后续写出修订 2，再次卸载
    world.closePanel()
    world.remountPanel()
    world.type('总评-甲续')
    world.closePanel()
    expect(residualOf(paperId)).toBe('总评-甲续')
    // 旧修订落定：未保存标记保留，新草稿的残留不被旧回执清除；已卸载面板的
    // 续写在重挂合并后的结构门处被拦（不补写）
    world.releaseHeld()
    await world.pass(IDLE + 1)
    const echoed = world.sample(paperId)
    expect(echoed.dbText).toBe('总评-甲')
    expect(echoed.writes).toBe(1)
    expect(echoed.pending).toBe(true)
    expect(residualOf(paperId)).toBe('总评-甲续')
    expect(world.log.noteSubmits).toEqual([1])
    // 显式保存确认修订 2：未保存标记与残留一并结算
    world.saveClick()
    await settleAfterClick(world)
    const saved = world.sample(paperId)
    expect(saved.dbText).toBe('总评-甲续')
    expect(saved.pending).toBe(false)
    expect(saved.failed).toBe(false)
    expect(saved.writes).toBe(2)
    expect(saved.past).toBe(2)
    expect(saved.ack).toBe(saved.maxSent)
    expect(residualOf(paperId)).toBeNull()
    expect(hasPendingAnnotationDrafts()).toBe(false)
    const outcome = await world.finalize()
    expect(outcome.outcome).toBe('success')
    expect(sealCount(world)).toBe(1)
  })

  it('重挂后的同字新修订：旧修订的复领回执不清残留，本修订确认落库才出表', async () => {
    const paperId = 'p-residual-aba'
    world = createNoteWorld({ faults: { afterMain: 2 } })
    await newerRevisionResidual(world, paperId, { types: ['总评-修订一续', '总评-修订一'] })
    expect(residualOf(paperId)).toBe('总评-修订一')
    const before = world.sample(paperId)
    expect(before.dbText).toBe('总评-修订一')
    expect(before.pending).toBe(true)
    expect(before.failed).toBe(true)
    expect(before.writes).toBe(1)
    expect(world.log.blocked).toBe(2)
    world.recover()
    // 显式保存：先核实并复领修订 1 的原请求（旧回执），再写修订 3。两笔提交依次
    // 扣住：放行第一笔后复领回执已回显、修订 3 的提交在途，此刻取样
    world.hold(2)
    world.saveClick()
    await world.pass(0)
    expect(world.log.held).toBe(1)
    // 两次核实均为已提交：卸载收口那次（复领被拦），与这次
    expect(world.log.cancelStatuses).toEqual(['committed', 'committed'])
    world.releaseHeld()
    await world.pass(0)
    expect(world.log.held).toBe(2)
    // 旧回执只确认了修订 1：修订 3 尚未确认，残留与未保存标记都保留
    const echoed = world.sample(paperId)
    expect(echoed.dbText).toBe('总评-修订一')
    expect(echoed.pending).toBe(true)
    expect(residualOf(paperId)).toBe('总评-修订一')
    world.releaseHeld()
    await settleAfterClick(world)
    const saved = world.sample(paperId)
    // 修订 3 的写回执为无变化（同值不重复写）：未保存标记与残留一并结算
    expect(saved.pending).toBe(false)
    expect(saved.failed).toBe(false)
    expect(saved.writes).toBe(1)
    expect(saved.past).toBe(1)
    expect(saved.ack).toBe(saved.maxSent)
    expect(residualOf(paperId)).toBeNull()
    expect(hasPendingAnnotationDrafts()).toBe(false)
    const outcome = await world.finalize()
    expect(outcome.outcome).toBe('success')
    expect(sealCount(world)).toBe(1)
    expect(world.sample(paperId).writes).toBe(1)
  })

  it('换打开实例后的新草稿：旧实例的回执不清残留，新实例自己的落库才出表，历史含两个来源实例', async () => {
    const paperId = 'p-residual-instance'
    const firstInstance = `tab-${paperId}`
    world = createNoteWorld({ faults: { afterMain: 2 } })
    await newerRevisionResidual(world, paperId, { instanceId: 'tab-new', types: ['总评-新实例续写'] })
    expect(residualOf(paperId)).toBe('总评-新实例续写')
    const before = world.sample(paperId)
    expect(before.dbText).toBe('总评-修订一')
    expect(before.pending).toBe(true)
    expect(before.history).toContain(`paper-note-save:${paperId}:${firstInstance}:`)
    world.recover()
    // 同上：复领回执与新实例的提交依次扣住，放行第一笔后取样
    world.hold(2)
    world.saveClick()
    await world.pass(0)
    expect(world.log.held).toBe(1)
    expect(world.log.cancelStatuses).toEqual(['committed', 'committed'])
    world.releaseHeld()
    await world.pass(0)
    expect(world.log.held).toBe(2)
    // 旧实例修订 1 的回执不清新实例的草稿
    expect(world.sample(paperId).dbText).toBe('总评-修订一')
    expect(residualOf(paperId)).toBe('总评-新实例续写')
    world.releaseHeld()
    await settleAfterClick(world)
    const saved = world.sample(paperId)
    expect(saved.dbText).toBe('总评-新实例续写')
    expect(saved.pending).toBe(false)
    expect(saved.failed).toBe(false)
    expect(saved.writes).toBe(2)
    expect(saved.past).toBe(2)
    // 两条历史各带自己的来源实例
    expect(saved.history).toContain(`paper-note-save:${paperId}:${firstInstance}:`)
    expect(saved.history).toContain(`paper-note-save:${paperId}:tab-new:`)
    expect(saved.ack).toBe(saved.maxSent)
    expect(residualOf(paperId)).toBeNull()
    const outcome = await world.finalize()
    expect(outcome.outcome).toBe('success')
    expect(sealCount(world)).toBe(1)
  })

  it('旧修订的写回执（派发后又有同字新编辑）不清卸载残留；本修订确认落库才出表', async () => {
    const paperA = 'p-residual-aba-store-a'
    await failedThenDetached(paperA, 'p-residual-aba-store-b', '总评-原稿')
    // 面板不在场：以下直接驱动 notes store 构造「派发后又有同字新编辑」
    world.recover()
    act(() => {
      useNotesStore.getState().edit(paperA, { contentMd: '总评-原稿' })
    })
    world.hold(1)
    void useNotesStore.getState().saveNow(paperA)
    await world.pass(0)
    expect(world.log.held).toBe(1)
    act(() => {
      useNotesStore.getState().edit(paperA, { contentMd: '总评-原稿' })
    })
    world.releaseHeld()
    await world.pass(0)
    const echoed = world.sample(paperA)
    // 旧修订已落库，正文与残留相同；新修订尚未确认——未保存标记与残留都保留
    expect(echoed.dbText).toBe('总评-原稿')
    expect(echoed.pending).toBe(true)
    expect(residualOf(paperA)).toBe('总评-原稿')
    // 显式保存确认新修订：无变化回执，未保存标记与残留一并结算
    world.saveClick()
    await settleAfterClick(world)
    const saved = world.sample(paperA)
    expect(saved.pending).toBe(false)
    expect(saved.writes).toBe(1)
    expect(residualOf(paperA)).toBeNull()
    const outcome = await world.finalize()
    expect(outcome.outcome).toBe('success')
    expect(sealCount(world)).toBe(1)
  })

  it('残留正文未落库而草稿另有新修订：新修订写成功也不清残留，定稿仍阻断', async () => {
    const paperA = 'p-residual-other-a'
    await failedThenDetached(paperA, 'p-residual-other-b', '总评-原稿')
    // 面板不在场时该篇草稿另起新修订（直接驱动 notes store）
    act(() => {
      useNotesStore.getState().edit(paperA, { contentMd: '总评-另起' })
    })
    world.recover()
    const outcome = await world.finalize()
    // 新修订落库成功；残留的正文「总评-原稿」从未落库——条目保留，定稿不放行
    expect(outcome.outcome).toBe('failed')
    expect(sealCount(world)).toBe(0)
    const saved = world.sample(paperA)
    expect(saved.dbText).toBe('总评-另起')
    expect(saved.pending).toBe(false)
    expect(saved.rendererUnsettled).toBe(false)
    expect(residualOf(paperA)).toBe('总评-原稿')
    expect(hasPendingAnnotationDrafts()).toBe(true)
  })
})

// @vitest-environment jsdom
/**
 * L3b-r3 总评保存的未决请求与原号核实（R07、R15、V04）。
 *
 * 世界=reader-note-reconcile-world：真实面板、真实工具栏保存钮、真实协调器与
 * 迁移 SQLite。断言分三层并按此顺序排列：先业务事实（显示文字、物理写、业务
 * 历史、全局未决意图、确认水位、定稿结果），再注入命中，最后请求号序列——
 * 不把旧实现有缺陷的请求序列写成永久期望。
 *
 * 四格（normal/before/after/rollback）与仓外 L3a 探针同口径：停笔写 → 解除故障
 * 后静置一个空闲期（无隐式重试）→ 一次工具栏保存 → 再独立执行全局定稿。
 * 其余用例覆盖：取消也断线、复领回执再断、同字续写、旧实例迟到、跨篇、离体
 * 及重挂、局部关联可逆、预写、结构门、同修订并发共享。
 */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { toastSpy } from '../../utils/api-client-mock'
import {
  IDLE, beginNoteWorld, createNoteWorld, endNoteWorld, notesSave, type NoteWorld
} from './reader-note-reconcile-world'
import { expectClosed, settleAfterClick, typeUntilIdle } from './reader-note-reconcile-assert'
import { db, repos } from '../../utils/w4-isolation-fixture'
import { seedPaper } from '../../utils/lineage-history-db'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'

let world: NoteWorld

beforeEach(async () => {
  await beginNoteWorld()
})

afterEach(async () => {
  await endNoteWorld()
})

const REVERSE_WRITE_FAILED = '笔记保存失败，撤销/重做未生效'

describe('L3b 总评保存的未决请求与原号核实', () => {
  it.each(['normal', 'before', 'after', 'rollback'] as const)(
    '总评 %s：保存后请求结清、确认连续，全局定稿成功',
    async (mode) => {
      const paperId = `p-reconcile-${mode}`
      const content = `总评-${mode}`
      world = createNoteWorld({
        faults: { beforeMain: mode === 'before' ? 2 : 0, afterMain: mode === 'after' ? 2 : 0 },
        abortInsert: mode === 'rollback'
      })
      await typeUntilIdle(world, paperId, content)
      await world.pass(1)
      const idle = world.sample(paperId)
      const loss = mode === 'before' || mode === 'after'
      // 注入命中：未达=两次都在协调器前断；丢回执=协调器两次已提交
      expect(world.log.blocked).toBe(mode === 'before' ? 2 : 0)
      expect(world.log.dropped).toBe(mode === 'after' ? 2 : 0)
      expect(idle.abortHits).toBe(mode === 'rollback' ? 1 : 0)
      expect(idle.writeState).toBe(mode === 'normal' ? 'saved' : loss ? 'unknown' : 'failed')
      expect(idle.display).toBe(mode === 'normal' ? '' : loss ? '笔记保存结果待确认' : '保存失败')
      expect(idle.rendererUnsettled).toBe(loss)
      // 解除故障后静置整段空闲期：没有隐式重试
      world.recover()
      await world.pass(IDLE + 1)
      expect(world.log.noteSubmits).toHaveLength(mode === 'normal' || mode === 'rollback' ? 1 : 2)
      world.saveClick()
      await settleAfterClick(world)
      await expectClosed(world, paperId, content)
      // 请求号序列（最后断言）：未达=原号核实读到已登记取消后换号；丢回执=原号复领
      // 结算行、同修订不另取号；明确回滚=下一次独立保存换号
      expect(world.log.noteSubmits).toEqual({
        normal: [1], before: [1, 1, 2], after: [1, 1, 1], rollback: [1, 2]
      }[mode])
    }
  )

  it('取消也断线：核实未决时留原件与意图、不取新号；通信恢复后下次保存才成功', async () => {
    const paperId = 'p-cancel-down'
    const content = '总评-取消断线'
    world = createNoteWorld({ faults: { beforeMain: 2 } })
    await typeUntilIdle(world, paperId, content)
    await world.pass(IDLE + 1)
    expect(world.log.blocked).toBe(2)
    world.recover()
    world.faults.cancelDown = 2
    world.saveClick()
    await settleAfterClick(world)
    const denied = world.sample(paperId)
    expect(denied.display).toBe('笔记保存结果待确认')
    expect(denied.pending).toBe(true)
    expect(denied.rendererUnsettled).toBe(true)
    expect(denied.writes).toBe(0)
    expect(denied.distinctSent).toBe(1)
    expect(world.log.cancelsDropped).toBe(2)
    world.recover()
    world.saveClick()
    await settleAfterClick(world)
    await expectClosed(world, paperId, content)
    expect(world.log.cancelStatuses).toEqual(['cancelled'])
  })

  it('复领回执再断：已提交的原件保留到下次核实，期间不重复写', async () => {
    const paperId = 'p-reclaim-lost'
    const content = '总评-复领再断'
    world = createNoteWorld({ faults: { afterMain: 2 } })
    await typeUntilIdle(world, paperId, content)
    await world.pass(IDLE + 1)
    expect(world.log.dropped).toBe(2)
    world.recover()
    world.faults.afterMain = 2
    world.saveClick()
    await settleAfterClick(world)
    const pending = world.sample(paperId)
    expect(pending.display).toBe('笔记保存结果待确认')
    expect(pending.pending).toBe(true)
    expect(pending.rendererUnsettled).toBe(true)
    expect(pending.writes).toBe(1)
    expect(pending.dbText).toBe(content)
    world.recover()
    world.saveClick()
    await settleAfterClick(world)
    await expectClosed(world, paperId, content)
    // 核实命中：两次取消都读到「已提交」，第一次复领的两次回执再断
    expect(world.log.cancelStatuses).toEqual(['committed', 'committed'])
    expect(world.log.dropped).toBe(4)
  })

  it('同字续写：旧回执不清同字新修订，新修订独立落库且不重复写', async () => {
    const paperId = 'p-same-text'
    world = createNoteWorld({ faults: { afterMain: 2 } })
    await typeUntilIdle(world, paperId, '总评-甲')
    await world.pass(IDLE + 1)
    expect(world.log.dropped).toBe(2)
    world.recover()
    // 续写后改回同字：这是新修订，不由旧回执清除
    world.type('总评-甲乙')
    world.type('总评-甲')
    await world.pass(IDLE + 1)
    const settled = world.sample(paperId)
    expect([settled.writeState, settled.display]).toEqual(['saved', ''])
    expect(settled.pending).toBe(false)
    expect(settled.dbText).toBe('总评-甲')
    expect(settled.writes).toBe(1)
    expect(settled.past).toBe(1)
    await expectClosed(world, paperId, '总评-甲')
    expect(world.log.cancelStatuses).toEqual(['committed'])
    // 新修订另发一笔请求（回执为无变化），不是被旧回执清除
    expect(settled.distinctSent).toBe(2)
  })

  it('旧实例迟到：旧实例回执不回填新实例的后稿，后稿按新实例独立提交', async () => {
    const paperId = 'p-instance'
    world = createNoteWorld()
    world.open(paperId, 'tab-old')
    await world.pass(0)
    world.type('总评-旧实例')
    world.hold(1)
    await world.pass(IDLE + 1)
    expect(world.log.held).toBe(1)
    // 同一文献重新打开：实例身份更换，面板重挂
    const tabs = useReaderStore.getState().tabs
    const tab = tabs[paperId]
    if (tab === undefined) throw new Error('tab 不在场')
    act(() => {
      useReaderStore.setState({ tabs: { ...tabs, [paperId]: { ...tab, instanceId: 'tab-new' } } })
    })
    world.closePanel()
    world.remountPanel()
    await world.pass(0)
    world.type('总评-旧实例续写')
    world.releaseHeld()
    await world.pass(IDLE + 1)
    const late = world.sample(paperId)
    expect(late.dbText).toBe('总评-旧实例')
    expect(late.draft).toBe('总评-旧实例续写')
    expect(late.pending).toBe(true)
    expect(late.past).toBe(1)
    world.saveClick()
    await settleAfterClick(world)
    const saved = world.sample(paperId)
    expect([saved.writeState, saved.display]).toEqual(['saved', ''])
    expect(saved.pending).toBe(false)
    expect(saved.dbText).toBe('总评-旧实例续写')
    expect(saved.past).toBe(2)
    expect(saved.history).toContain(`paper-note-save:${paperId}:tab-old:`)
    expect(saved.history).toContain(`paper-note-save:${paperId}:tab-new:`)
    expect(saved.ack).toBe(saved.maxSent)
  })

  it('跨篇：他篇独立提交；本篇未决原件在全局收口时核实后换号落库', async () => {
    const paperA = 'p-cross-a'
    const paperB = 'p-cross-b'
    // 甲的开着的 tab 不在场（无挂载面板）：待写稿经 store 保存；故障只作用于甲
    world = createNoteWorld({ faults: { beforeMain: 20, papers: [paperA] } })
    world.open(paperB, `tab-${paperB}`)
    world.openDetached(paperA, `tab-${paperA}`)
    const store = useNotesStore.getState()
    await act(async () => { await store.load(paperA) })
    act(() => {
      store.edit(paperA, { contentMd: '总评-甲' })
      void store.saveNow(paperA)
    })
    await world.pass(0)
    expect(world.log.blocked).toBe(2)
    const stuck = world.sample(paperA)
    expect(stuck.pending).toBe(true)
    expect(stuck.rendererUnsettled).toBe(true)
    // 乙（活动篇，真实面板）独立提交，不受甲未决原件牵动；甲也没有隐式重试
    world.type('总评-乙')
    await world.pass(IDLE + 1)
    expect(world.log.blocked).toBe(2)
    const other = world.sample(paperB)
    expect(other.dbText).toBe('总评-乙')
    expect([other.writeState, other.display]).toEqual(['saved', ''])
    expect(other.past).toBe(1)
    expect(world.sample(paperA).rendererUnsettled).toBe(true)
    world.recover()
    const outcome = await world.finalize()
    expect(outcome.outcome).toBe('success')
    const sealed = world.sample(paperA)
    expect(sealed.dbText).toBe('总评-甲')
    expect(sealed.past).toBe(0)
    expect(sealed.writes).toBe(2)
    expect(sealed.rendererUnsettled).toBe(false)
    expect(sealed.ack).toBe(sealed.maxSent)
    // 核实命中：全局收口对甲的原请求核实一次，读到已登记取消后换号落库
    expect(world.log.cancelStatuses).toEqual(['cancelled'])
  })

  it('离体及重挂：卸载收口核实原号并复领，重挂读到已落库终态', async () => {
    const paperId = 'p-detached'
    const content = '总评-离体'
    world = createNoteWorld({ faults: { afterMain: 2 } })
    await typeUntilIdle(world, paperId, content)
    await world.pass(IDLE + 1)
    expect(world.log.dropped).toBe(2)
    world.recover()
    world.closePanel()
    await world.pass(IDLE + 1)
    const detached = world.sample(paperId)
    expect(detached.pending).toBe(false)
    expect(detached.failed).toBe(false)
    expect(detached.writes).toBe(1)
    expect(detached.dbText).toBe(content)
    expect(detached.past).toBe(1)
    expect(detached.residualDrafts).toBe(false)
    expect(detached.rendererUnsettled).toBe(false)
    expect(detached.ack).toBe(detached.maxSent)
    // 卸载收口用原号复领结算行：同修订不重复写、不另取号
    expect(world.log.noteSubmits).toEqual([1, 1, 1])
    world.remountPanel()
    await world.pass(0)
    const remounted = world.sample(paperId)
    expect(remounted.text).toBe(content)
    expect([remounted.writeState, remounted.display]).toEqual(['saved', ''])
    expect(remounted.danger).toBe(false)
    expect(remounted.writes).toBe(1)
    await expectClosed(world, paperId, content)
    expect(world.log.cancelStatuses).toEqual(['committed'])
  })

  it('局部关联可逆：复领按原路径登记关联，局部撤销完全抵消且零新增正向', async () => {
    const paperId = 'p-local-undo'
    const content = '总评-局部撤销'
    world = createNoteWorld({ faults: { afterMain: 2 } })
    await typeUntilIdle(world, paperId, content)
    await world.pass(IDLE + 1)
    expect(world.log.dropped).toBe(2)
    world.recover()
    world.saveClick()
    await settleAfterClick(world)
    expect(world.sample(paperId).past).toBe(1)
    world.pressKey('z')
    await world.pass(0)
    await world.pass(IDLE + 1)
    const undone = world.sample(paperId)
    expect(undone.text).toBe('')
    expect(undone.dbText).toBe('')
    expect(undone.past).toBe(0)
    expect(undone.writes).toBe(2)
    expect(undone.rendererUnsettled).toBe(false)
    expect(undone.ack).toBe(undone.maxSent)
    expect(notesSave).toHaveBeenCalledTimes(1)
    expect(toastSpy).not.toHaveBeenCalledWith(REVERSE_WRITE_FAILED, 'error')
    expect(world.log.cancelStatuses).toEqual(['committed'])
  })

  it('预写共用核实：命令前预写先结同篇未决原件，撤销按已结算基线落库', async () => {
    const paperId = 'p-preflush'
    world = createNoteWorld({ faults: { afterMain: 2 } })
    await typeUntilIdle(world, paperId, '总评-预写')
    await world.pass(IDLE + 1)
    expect(world.log.dropped).toBe(2)
    world.recover()
    world.type('总评-预写续')
    world.pressKey('z')
    await world.pass(0)
    await world.pass(IDLE + 1)
    const undone = world.sample(paperId)
    expect(undone.text).toBe('总评-预写')
    expect(undone.dbText).toBe('总评-预写')
    expect(undone.past).toBe(1)
    expect([undone.writeState, undone.display]).toEqual(['saved', ''])
    expect(undone.rendererUnsettled).toBe(false)
    expect(undone.ack).toBe(undone.maxSent)
    expect(notesSave).toHaveBeenCalledTimes(1)
    expect(toastSpy).not.toHaveBeenCalledWith(REVERSE_WRITE_FAILED, 'error')
    expect(world.log.cancelStatuses).toEqual(['committed'])
  })

  it('结构门：未尝试写的自动口拦截不计写失败，显式保存按既有入口落库', async () => {
    const paperId = 'p-structure'
    // 首载前已有本地草稿且库中有权威行：合并落地带结构冲突，自动口零尝试
    seedPaper(db, paperId)
    repos.notes.upsert({ paperId, contentMd: '权威行' })
    useNotesStore.getState().edit(paperId, { contentMd: '总评-本地' })
    world = createNoteWorld()
    world.open(paperId, `tab-${paperId}`)
    await world.pass(IDLE + 1)
    const gated = world.sample(paperId)
    expect(world.log.noteSubmits).toHaveLength(0)
    expect(gated.pending).toBe(true)
    expect(gated.draft).toBe('总评-本地')
    world.saveClick()
    await settleAfterClick(world)
    const saved = world.sample(paperId)
    expect([saved.writeState, saved.display]).toEqual(['saved', ''])
    expect(saved.pending).toBe(false)
    expect(saved.failed).toBe(false)
    expect(saved.dbText).toBe('总评-本地')
    expect(saved.writes).toBe(1)
    expect(saved.past).toBe(1)
    expect(saved.ack).toBe(saved.maxSent)
  })

  it('同修订并发共享：同篇同修订的两次接纳共用一笔请求，异篇各自独立', async () => {
    const paperA = 'p-share-a'
    const paperB = 'p-share-b'
    world = createNoteWorld({ ui: false })
    world.open(paperA, 'tab-share-a')
    world.open(paperB, 'tab-share-b')
    const store = useNotesStore.getState()
    await store.load(paperA)
    await store.load(paperB)
    store.edit(paperA, { contentMd: '甲' })
    void store.saveNow(paperA)
    await store.saveNow(paperA)
    store.edit(paperB, { contentMd: '乙' })
    await store.saveNow(paperB)
    const shared = world.sample(paperA)
    expect(shared.dbText).toBe('甲')
    expect(shared.pending).toBe(false)
    expect(world.sample(paperB).dbText).toBe('乙')
    expect(shared.past).toBe(2)
    expect(shared.ack).toBe(shared.maxSent)
    // 甲的同修订两次接纳只到一笔请求；乙另发一笔
    expect(world.log.noteSubmits).toEqual([1, 2])
  })
})

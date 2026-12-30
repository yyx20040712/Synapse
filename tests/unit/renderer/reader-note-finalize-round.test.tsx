// @vitest-environment jsdom
/**
 * L3b-r3 同轮失败判定（R15 第 2 条、V04）。
 *
 * 一次操作（课题定稿、本篇显式保存）内对同一参与者的多次检查，与后一次用户
 * 重试是两件事：本轮内某篇实际写失败后，同轮后续收口不再为该篇派发，也不因
 * 稍后状态转净而报成功——本轮零封口；环境恢复后，下一次独立操作才成功，且
 * 重试只有一次实际写入。显式保存分两格：挂载句柄等待在途写、无挂载句柄（面板
 * 不在场，只经 notes 收口面）。直接调用未传起点的收口（关页、退出、切换、卸载
 * 走的那一路）沿既有重试语义，另有一格保全。
 *
 * 世界与断言助手同 reader-note-request-reconcile（真实面板/工具栏/协调器/
 * SQLite；先业务事实，再注入命中与请求号序列）。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  IDLE, beginNoteWorld, createNoteWorld, endNoteWorld, notesSave, type NoteWorld
} from './reader-note-reconcile-world'
import { expectClosed, sealCount, settleAfterClick, typeUntilIdle } from './reader-note-reconcile-assert'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { finalizeTab } from '../../../src/renderer/features/reader/state/reader-save-coordinator'

let world: NoteWorld

beforeEach(async () => {
  await beginNoteWorld()
})

afterEach(async () => {
  await endNoteWorld()
})

/** 失败终态的消息（非失败终态返回空串，便于断言失败原因的归因）。 */
function failureMessage(outcome: { outcome: string; message?: string }): string {
  return outcome.outcome === 'failed' ? outcome.message ?? '' : ''
}

describe('L3b 同轮失败判定', () => {
  it('捕获期在途写失败后环境恢复：本轮零额外尝试、零封口；下一次显式保存才成功且唯一写', async () => {
    const paperId = 'p-round-capture'
    const content = '总评-捕获期'
    world = createNoteWorld()
    await typeUntilIdle(world, paperId, content)
    world.hold(1)
    await world.pass(IDLE + 1)
    expect(world.log.held).toBe(1)
    // 定稿已通过入口门并等待在途写：此刻放行，两次传输都未达；随后环境恢复
    const outcome = await world.finalizeInterleaved(() => {
      world.faults.beforeMain = 2
      world.releaseHeld()
    })
    world.recover()
    const failed = world.sample(paperId)
    expect(outcome.outcome).toBe('failed')
    expect(sealCount(world)).toBe(0)
    expect(failed.display).toBe('笔记保存结果待确认')
    expect(failed.pending).toBe(true)
    expect(failed.writes).toBe(0)
    expect(failed.dbText).toBeNull()
    expect(failed.past).toBe(0)
    expect(failed.rendererUnsettled).toBe(true)
    expect(world.log.blocked).toBe(2)
    // 本轮没有额外业务尝试：只有原请求的同号重交
    expect(world.log.noteSubmits).toEqual([1, 1])
    // 归因是总评结果待确认，不是「标注写失败」
    expect(failureMessage(outcome)).toContain('笔记')
    expect(failureMessage(outcome)).not.toContain('标注写失败')
    world.saveClick()
    await settleAfterClick(world)
    await expectClosed(world, paperId, content)
    expect(world.log.cancelStatuses).toEqual(['cancelled'])
  })

  it('全局首阶段失败后再次检查：环境已恢复也不在本轮补写、零封口', async () => {
    const paperId = 'p-round-first-stage'
    const content = '总评-首阶段'
    // 首阶段立存的两次传输未达；此后传输恢复
    world = createNoteWorld({ faults: { beforeMain: 2 } })
    await typeUntilIdle(world, paperId, content)
    const outcome = await world.finalize()
    world.recover()
    const failed = world.sample(paperId)
    expect(outcome.outcome).toBe('failed')
    expect(sealCount(world)).toBe(0)
    expect(failed.display).toBe('笔记保存结果待确认')
    expect(failed.pending).toBe(true)
    expect(failed.writes).toBe(0)
    expect(failed.dbText).toBeNull()
    expect(world.log.blocked).toBe(2)
    expect(world.log.noteSubmits).toEqual([1, 1])
    expect(failureMessage(outcome)).toContain('笔记')
    expect(failureMessage(outcome)).not.toContain('标注写失败')
    world.saveClick()
    await settleAfterClick(world)
    await expectClosed(world, paperId, content)
    expect(world.log.cancelStatuses).toEqual(['cancelled'])
  })

  it('显式保存同轮（挂载句柄等待在途写）：在途写失败即本轮失败，不补写、不清未确认标记', async () => {
    const paperId = 'p-round-explicit'
    const content = '总评-显式'
    world = createNoteWorld()
    await typeUntilIdle(world, paperId, content)
    world.hold(1)
    await world.pass(IDLE + 1)
    expect(world.log.held).toBe(1)
    let accepted = true
    // 显式保存取起点后，挂载句柄等待在途写：此刻放行，两次传输都未达
    await world.interleave(() => {
      void finalizeTab(paperId).then((ok) => { accepted = ok })
    }, () => {
      world.faults.beforeMain = 2
      world.releaseHeld()
    })
    world.recover()
    const first = world.sample(paperId)
    expect(accepted).toBe(false)
    expect(first.display).toBe('笔记保存结果待确认')
    expect(first.pending).toBe(true)
    expect(first.unfinalized).toBe(true)
    expect(first.writes).toBe(0)
    expect(first.dbText).toBeNull()
    expect(first.rendererUnsettled).toBe(true)
    expect(world.log.blocked).toBe(2)
    // 本轮没有额外业务尝试：只有原请求的同号重交
    expect(world.log.noteSubmits).toEqual([1, 1])
    // 再点一次才成功：恰一次实际写入、一条历史、确认连续、未确认标记与未定稿清除
    world.saveClick()
    await settleAfterClick(world)
    const saved = world.sample(paperId)
    expect([saved.writeState, saved.display]).toEqual(['saved', ''])
    expect(saved.pending).toBe(false)
    expect(saved.unfinalized).toBe(false)
    expect(saved.writes).toBe(1)
    expect(saved.dbText).toBe(content)
    expect(saved.past).toBe(1)
    expect(saved.rendererUnsettled).toBe(false)
    expect(saved.ack).toBe(saved.maxSent)
    expect(notesSave).not.toHaveBeenCalled()
    expect(world.log.cancelStatuses).toEqual(['cancelled'])
  })

  it('显式保存同轮（无挂载句柄）：notes 收口面等待的在途写失败后不补写、不清未确认标记', async () => {
    const paperId = 'p-round-explicit-detached'
    const content = '总评-显式离体'
    // 失败总评不在挂载句柄表：显式保存只经 notes 收口面等待在途写
    world = createNoteWorld({ ui: false })
    world.open(paperId, 'tab-explicit-detached')
    const store = useNotesStore.getState()
    await store.load(paperId)
    store.edit(paperId, { contentMd: content })
    useReaderStore.getState().markTabUnfinalized(paperId)
    world.hold(1)
    void store.saveNow(paperId)
    await world.pass(0)
    expect(world.log.held).toBe(1)
    let accepted = true
    await world.interleave(() => {
      void finalizeTab(paperId).then((ok) => { accepted = ok })
    }, () => {
      world.faults.beforeMain = 2
      world.releaseHeld()
    })
    world.recover()
    const first = world.sample(paperId)
    expect(accepted).toBe(false)
    expect(first.failed).toBe(true)
    expect(first.pending).toBe(true)
    expect(first.unfinalized).toBe(true)
    expect(first.writes).toBe(0)
    expect(first.dbText).toBeNull()
    expect(first.rendererUnsettled).toBe(true)
    expect(world.log.blocked).toBe(2)
    expect(world.log.noteSubmits).toEqual([1, 1])
    // 下一次独立保存才成功：恰一次实际写入、确认连续
    expect(await finalizeTab(paperId)).toBe(true)
    const saved = world.sample(paperId)
    expect(saved.pending).toBe(false)
    expect(saved.unfinalized).toBe(false)
    expect(saved.writes).toBe(1)
    expect(saved.dbText).toBe(content)
    expect(saved.past).toBe(1)
    expect(saved.rendererUnsettled).toBe(false)
    expect(saved.ack).toBe(saved.maxSent)
    expect(world.log.cancelStatuses).toEqual(['cancelled'])
  })

  it('后稿已入链：本轮前稿失败后，同轮后稿不再派发', async () => {
    const paperId = 'p-round-queued'
    world = createNoteWorld({ ui: false })
    world.open(paperId, 'tab-queued')
    const store = useNotesStore.getState()
    await store.load(paperId)
    store.edit(paperId, { contentMd: '总评-前稿' })
    world.hold(1)
    void store.saveNow(paperId)
    await world.pass(0)
    expect(world.log.held).toBe(1)
    store.edit(paperId, { contentMd: '总评-后稿' })
    void store.saveNow(paperId)
    let accepted = true
    await world.interleave(() => {
      void finalizeTab(paperId).then((ok) => { accepted = ok })
    }, () => {
      world.faults.beforeMain = 2
      world.releaseHeld()
    })
    world.recover()
    const failed = world.sample(paperId)
    expect(accepted).toBe(false)
    expect(failed.writes).toBe(0)
    expect(failed.dbText).toBeNull()
    expect(failed.pending).toBe(true)
    expect(failed.draft).toBe('总评-后稿')
    expect(failed.rendererUnsettled).toBe(true)
    expect(world.log.blocked).toBe(2)
    expect(world.log.noteSubmits).toEqual([1, 1])
    expect(await finalizeTab(paperId)).toBe(true)
    const saved = world.sample(paperId)
    expect(saved.pending).toBe(false)
    expect(saved.writes).toBe(1)
    expect(saved.dbText).toBe('总评-后稿')
    expect(saved.past).toBe(1)
    expect(saved.rendererUnsettled).toBe(false)
    expect(saved.ack).toBe(saved.maxSent)
    expect(world.log.cancelStatuses).toEqual(['cancelled'])
  })

  it('直接收口调用沿既有重试语义：同一次 flushNow 内首笔失败后仍立存', async () => {
    const paperId = 'p-round-direct'
    world = createNoteWorld({ ui: false, faults: { beforeMain: 4 } })
    world.open(paperId, 'tab-direct')
    const store = useNotesStore.getState()
    await store.load(paperId)
    store.edit(paperId, { contentMd: '总评-直接收口' })
    await store.saveNow(paperId)
    expect(useNotesStore.getState().noteByPaper[paperId]?.saveFailed).toBe(true)
    // 剩余两次未达：未传起点的 flushNow 在 error 重试失败后仍立存（不按轮拦截）
    await store.flushNow(paperId)
    const saved = world.sample(paperId)
    expect(saved.pending).toBe(false)
    expect(saved.failed).toBe(false)
    expect(saved.dbText).toBe('总评-直接收口')
    expect(saved.writes).toBe(1)
    expect(world.log.blocked).toBe(4)
  })
})

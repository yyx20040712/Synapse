// @vitest-environment jsdom
/**
 * Task 5 / B（V04）同篇离体批注失败与主动保存本篇。
 *
 * 真实 AnnotationPopups（挂载/切目标卸载收口/局部撤销）+ 真实 ReaderToolbarCommands
 * 保存钮 / 编辑器 Ctrl+S + 真实 W1 协调器、reader 适配器与内存 SQLite；故障只为
 * 实库标注行缺席造成的真实条件写拒绝（conditional-write-conflict，原身份回插恢复）。
 * 观察面：提交终态与失败原因字段、离体失败表/草稿表、实库正文、SQLite 实际写数、
 * 统一历史 P/F、U/r 与局部 redo。不手塞注册表、不依赖 toast 推断状态。
 */
import { expectCommentSettled } from './save-feedback-assert'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../../utils/api-client-mock'
vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))

import { finalizeTab } from '../../../src/renderer/features/reader/state/reader-save-coordinator'
import { runGlobalHistorySurface } from '../../../src/renderer/app/topic-history/global-history-surface'
import { beginDetachedSaveWorld, type DetachedSaveWorld } from './reader-save-detached-world'

const COND_TOAST = '标注保存失败（conditional-write-conflict）'
const COND_REPLY = 'rejected:conditional-write-conflict'
let world: DetachedSaveWorld
const settledReplies = (annotationId: string): string[] =>
  world.log.sent
    .filter((call) => call.command === 'annotation-comment-save' &&
      call.annotationId === annotationId && call.reply !== 'unknown')
    .map((call) => call.reason === null ? call.reply : `${call.reply}:${call.reason}`)
const attemptsSince = (since: number): Array<{ annotationId: string; comment: string }> =>
  world.log.commentSaves.slice(since)

beforeEach(() => {
  world = beginDetachedSaveWorld()
})
afterEach(async () => {
  await world.dispose()
})

describe('Task 5 / B 本篇显式保存收口离体失败批注草稿', () => {
  it('工具栏保存：x 失败离体 + y 成功清 dirty，保存重试失败保 U/r/局部 redo/P-F，恢复后 Ctrl+S 恰一写一单元', async () => {
    const A = 'p-t5-toolbar-a'
    const B = 'p-t5-toolbar-b'
    const x = world.insertAnnotation(A, 'x基线')
    const y = world.insertAnnotation(A, 'y基线')
    const b = world.insertAnnotation(B, 'b基线')
    world.seedTabs([
      { paperId: A, annotations: [x, y], instanceId: 'inst-a' },
      { paperId: B, annotations: [b], instanceId: 'inst-b' }
    ], A)
    // 异篇 B 残稿反例：暂移 B 原行制造真实条件写拒绝，卸载收口再次拒绝
    expect(world.removeRow(b.id)).toBe(true)
    world.activate(B)
    world.edit(b)
    world.type('b残稿')
    await world.idle()
    await world.until(() => world.savedFlagText().includes('保存失败'))
    expect(settledReplies(b.id)).toEqual([COND_REPLY])
    expect(world.toastMessages()).toEqual([COND_TOAST])
    expect(world.rowComment(b.id)).toBeNull()
    world.clearToast()
    world.edit(null)
    await world.until(() => settledReplies(b.id).length === 2)
    await world.until(() => world.toastMessages().includes(COND_TOAST))
    expect(settledReplies(b.id)).toEqual([COND_REPLY, COND_REPLY])
    expect(world.hasDraft(b.id)).toBe(true)
    expect(world.draft(b.id)?.comment).toBe('b残稿')
    expect(world.failures(B)).toEqual([
      { annotationId: b.id, comment: 'b残稿', reason: COND_TOAST }
    ])
    // A：x 暂移原行→首写失败；切到 y 使 x 卸载且收口仍失败
    expect(world.removeRow(x.id)).toBe(true)
    world.activate(A)
    world.clearToast()
    world.edit(x)
    world.type('x草稿')
    await world.idle()
    await world.until(() => world.savedFlagText().includes('保存失败'))
    expect(settledReplies(x.id)).toEqual([COND_REPLY])
    expect(world.toastMessages()).toEqual([COND_TOAST])
    expect(world.rowComment(x.id)).toBeNull()
    world.clearToast()
    world.edit(y)
    await world.until(() => settledReplies(x.id).length === 2)
    await world.until(() => world.toastMessages().includes(COND_TOAST))
    expect(settledReplies(x.id)).toEqual([COND_REPLY, COND_REPLY])
    expect(world.hasDraft(x.id)).toBe(true)
    expect(world.draft(x.id)?.comment).toBe('x草稿')
    expect(world.failures(A)).toEqual([
      { annotationId: x.id, comment: 'x草稿', reason: COND_TOAST }
    ])
    expect(world.storeComment(A, x.id)).toBe('x基线')
    // 前置：x 真实失败使 tab dirty=true、U/r 置位，且失败资格在表可执行
    expect(world.tab(A)).toMatchObject({ dirty: true, unfinalized: true, editRevision: 1 })
    // y 真写成功（applyCommentEcho 清篇 dirty）
    world.type('y初')
    await world.idle()
    await world.until(() => world.storeComment(A, y.id) === 'y初' && world.tab(A).dirty === false)
    expect(world.rowComment(y.id)).toBe('y初')
    expect(world.storeComment(A, y.id)).toBe('y初')
    expect(world.tab(A)).toEqual({ dirty: false, unfinalized: true, editRevision: 2 })
    // y 再写 + 局部严格逆写/和解：局部 redo 非空；统一 P 去掉被撤单元、F 空
    world.type('y二')
    await world.idle()
    await world.until(() => world.storeComment(A, y.id) === 'y二' && world.rowComment(y.id) === 'y二')
    expect(world.tab(A).dirty).toBe(false)
    await world.clickUndo()
    await world.until(() =>
      world.history().pastIds.length === 1 &&
      world.history().futureIds.length === 0 &&
      world.rowComment(y.id) === 'y初'
    )
    await world.drain(120)
    expect(world.storeComment(A, y.id)).toBe('y初')
    expect(world.canRedo(A, y.id)).toBe(true)
    expect(world.canUndo(A, y.id)).toBe(true)
    expect(world.tab(A)).toEqual({ dirty: false, unfinalized: true, editRevision: 4 })
    expect(world.history().version).toBe(3)
    const revBefore = world.tab(A).editRevision
    const histBefore = world.history()
    const savesBeforeFail = world.log.commentSaves.length
    const xWritesBefore = world.sqlWrites(x.id)
    const yWritesBefore = world.sqlWrites(y.id)
    // 故障仍在（x 原行仍缺席）：工具栏保存只重试本篇 x 一次（失败）——不报成功、不清账
    world.clearToast()
    await world.saveClick()
    const failedAttempts = attemptsSince(savesBeforeFail)
    expect(failedAttempts.filter((hit) => hit.annotationId === x.id)).toHaveLength(1)
    expect(failedAttempts.filter((hit) => hit.annotationId === y.id)).toHaveLength(0)
    expect(failedAttempts.filter((hit) => hit.annotationId === b.id)).toHaveLength(0)
    expect(settledReplies(x.id)).toEqual([COND_REPLY, COND_REPLY, COND_REPLY])
    expect(world.toastMessages()).toContain(COND_TOAST)
    expect(world.rowComment(x.id)).toBeNull()
    expect(world.sqlWrites(x.id)).toBe(xWritesBefore)
    expect(world.hasDraft(x.id)).toBe(true)
    expect(world.draft(x.id)?.comment).toBe('x草稿')
    expect(world.failures(A)).toEqual([
      { annotationId: x.id, comment: 'x草稿', reason: COND_TOAST }
    ])
    expect(world.tab(A).unfinalized).toBe(true)
    expect(world.tab(A).editRevision).toBe(revBefore)
    expect(world.canRedo(A, y.id)).toBe(true)
    expect(world.canUndo(A, y.id)).toBe(true)
    expect(world.history().pastIds).toEqual(histBefore.pastIds)
    expect(world.history().futureIds).toEqual(histBefore.futureIds)
    expect(world.history().version).toBe(histBefore.version)
    expect(world.hasDraft(b.id)).toBe(true)
    expect(world.failures(B)).toEqual([
      { annotationId: b.id, comment: 'b残稿', reason: COND_TOAST }
    ])
    // 恢复原身份 x 行后 Ctrl+S：x 恰一实际写/一新单元；y/B 零重写；清 U 与局部 redo、留 undo
    world.restoreRow(x)
    world.clearToast()
    const savesBeforeRecover = world.log.commentSaves.length
    await world.pressCtrlS()
    const recoveryAttempts = attemptsSince(savesBeforeRecover)
    expect(recoveryAttempts.filter((hit) => hit.annotationId === x.id)).toHaveLength(1)
    expect(recoveryAttempts.filter((hit) => hit.annotationId === y.id)).toHaveLength(0)
    expect(recoveryAttempts.filter((hit) => hit.annotationId === b.id)).toHaveLength(0)
    expect(settledReplies(x.id)).toEqual([COND_REPLY, COND_REPLY, COND_REPLY, 'committed'])
    expect(world.toastMessages()).toEqual([])
    expect(world.rowComment(x.id)).toBe('x草稿')
    expect(world.storeComment(A, x.id)).toBe('x草稿')
    expect(world.hasDraft(x.id)).toBe(false)
    expect(world.failures(A)).toEqual([])
    expect(world.rowComment(y.id)).toBe('y初')
    expect(world.storeComment(A, y.id)).toBe('y初')
    expect(world.sqlWrites(x.id) - xWritesBefore).toBe(1)
    expect(world.sqlWrites(y.id) - yWritesBefore).toBe(0)
    expect(world.tab(A)).toEqual({ dirty: false, unfinalized: false, editRevision: revBefore })
    expect(world.canRedo(A, y.id)).toBe(false)
    expect(world.canUndo(A, y.id)).toBe(true)
    const newUnits = world.history().pastIds.filter(
      (unitId) => !histBefore.pastIds.includes(unitId) && !histBefore.futureIds.includes(unitId)
    )
    expect(newUnits).toHaveLength(1)
    expect(world.history().pastIds).toHaveLength(histBefore.pastIds.length + 1)
    expect(world.history().futureIds).toEqual([])
    expect(world.history().version).toBe(histBefore.version + 1)
    expect(world.hasDraft(b.id)).toBe(true)
    expect(world.failures(B)).toEqual([
      { annotationId: b.id, comment: 'b残稿', reason: COND_TOAST }
    ])
    expect(world.rowComment(b.id)).toBeNull()
    expect(world.storeComment(B, b.id)).toBe('b基线')
    expect(world.tab(B).unfinalized).toBe(true)
    expect(world.tab(B).editRevision).toBe(1)
  })

  it('本轮才失败：Ctrl+S 的挂载写失败恰一尝试且不清账，恢复后下一次独立保存恰一写一单元', async () => {
    const A = 'p-t5-round-a'
    const y = world.insertAnnotation(A, '基线')
    world.seedTabs([{ paperId: A, annotations: [y], instanceId: 'inst-round' }], A)
    expect(world.removeRow(y.id)).toBe(true)
    world.edit(y)
    world.type('本轮稿')
    expect(world.tab(A)).toEqual({ dirty: false, unfinalized: true, editRevision: 1 })
    const beforeFail = world.log.commentSaves.length
    await world.pressCtrlS()
    const failedAttempts = attemptsSince(beforeFail)
    expect(failedAttempts).toHaveLength(1)
    expect(failedAttempts[0]?.annotationId).toBe(y.id)
    expect(failedAttempts[0]?.comment).toBe('本轮稿')
    expect(settledReplies(y.id)).toEqual([COND_REPLY])
    expect(world.rowComment(y.id)).toBeNull()
    expect(world.sqlWrites(y.id)).toBe(0)
    expect(world.toastMessages()).toContain(COND_TOAST)
    expect(world.tab(A)).toEqual({ dirty: true, unfinalized: true, editRevision: 1 })
    expect(world.textareaValue()).toBe('本轮稿')
    expect(world.savedFlagText()).toContain('保存失败')
    expect(world.history().pastIds).toEqual([])
    expect(world.history().futureIds).toEqual([])
    // 环境恢复（原身份回插）后是下一轮独立保存：重试恰一次并成功
    world.restoreRow(y)
    world.clearToast()
    const beforeOk = world.log.commentSaves.length
    await world.pressCtrlS()
    const okAttempts = attemptsSince(beforeOk)
    expect(okAttempts).toHaveLength(1)
    expect(okAttempts[0]?.annotationId).toBe(y.id)
    expect(okAttempts[0]?.comment).toBe('本轮稿')
    expect(settledReplies(y.id)).toEqual([COND_REPLY, 'committed'])
    expect(world.rowComment(y.id)).toBe('本轮稿')
    expect(world.storeComment(A, y.id)).toBe('本轮稿')
    expect(world.sqlWrites(y.id)).toBe(1)
    expect(world.history().pastIds).toHaveLength(1)
    expect(world.history().version).toBe(1)
    expect(world.tab(A)).toEqual({ dirty: false, unfinalized: false, editRevision: 1 })
    expectCommentSettled(document)
    expect(world.toastMessages()).toEqual([])
  })

  it('两条只修一条：整篇复查保留 x、z 落库；再次恢复 x 恰一写一单元且 z 零重写', async () => {
    const A = 'p-t5-two-a'
    const x = world.insertAnnotation(A, '')
    const z = world.insertAnnotation(A, '')
    world.seedTabs([{ paperId: A, annotations: [x, z], instanceId: 'inst-two' }], A)
    expect(world.removeRow(x.id)).toBe(true)
    expect(world.removeRow(z.id)).toBe(true)
    world.edit(x)
    world.type('x稿')
    await world.idle()
    await world.until(() => world.savedFlagText().includes('保存失败'))
    expect(settledReplies(x.id)).toEqual([COND_REPLY])
    expect(world.toastMessages()).toEqual([COND_TOAST])
    world.clearToast()
    world.edit(z)
    await world.until(() => settledReplies(x.id).length === 2)
    await world.until(() => world.toastMessages().includes(COND_TOAST))
    expect(settledReplies(x.id)).toEqual([COND_REPLY, COND_REPLY])
    world.type('z稿')
    await world.idle()
    await world.until(() => world.savedFlagText().includes('保存失败'))
    expect(settledReplies(z.id)).toEqual([COND_REPLY])
    world.clearToast()
    world.edit(null)
    await world.until(() => settledReplies(z.id).length === 2)
    await world.until(() => world.toastMessages().includes(COND_TOAST))
    expect(settledReplies(z.id)).toEqual([COND_REPLY, COND_REPLY])
    expect(world.hasDraft(x.id)).toBe(true)
    expect(world.hasDraft(z.id)).toBe(true)
    expect(world.rowComment(x.id)).toBeNull()
    expect(world.rowComment(z.id)).toBeNull()
    expect(world.storeComment(A, x.id)).toBe('')
    expect(world.storeComment(A, z.id)).toBe('')
    expect(world.tab(A)).toEqual({ dirty: true, unfinalized: true, editRevision: 2 })
    expect(world.failures(A)).toEqual([
      { annotationId: x.id, comment: 'x稿', reason: COND_TOAST },
      { annotationId: z.id, comment: 'z稿', reason: COND_TOAST }
    ])
    expect(world.history()).toMatchObject({ version: 0, pastIds: [], futureIds: [] })
    // 只恢复 z：保存须对 x/z 各尝试一次（各按其原身份，z 落库、x 保留）
    world.restoreRow(z)
    world.clearToast()
    const beforeFirstSave = world.log.commentSaves.length
    await act(async () => {
      await expect(finalizeTab(A)).resolves.toBe(false)
    })
    await world.drain(200)
    const firstAttempts = attemptsSince(beforeFirstSave)
    expect(firstAttempts).toHaveLength(2)
    expect(firstAttempts.filter((hit) => hit.annotationId === x.id)).toHaveLength(1)
    expect(firstAttempts.filter((hit) => hit.annotationId === z.id)).toHaveLength(1)
    expect(settledReplies(x.id)).toEqual([COND_REPLY, COND_REPLY, COND_REPLY])
    expect(settledReplies(z.id)).toEqual([COND_REPLY, COND_REPLY, 'committed'])
    expect(world.rowComment(z.id)).toBe('z稿')
    expect(world.storeComment(A, z.id)).toBe('z稿')
    expect(world.hasDraft(z.id)).toBe(false)
    expect(world.hasDraft(x.id)).toBe(true)
    expect(world.draft(x.id)?.comment).toBe('x稿')
    expect(world.rowComment(x.id)).toBeNull()
    expect(world.storeComment(A, x.id)).toBe('')
    expect(world.failures(A)).toEqual([
      { annotationId: x.id, comment: 'x稿', reason: COND_TOAST }
    ])
    expect(world.toastMessages()).toContain(COND_TOAST)
    expect(world.tab(A).unfinalized).toBe(true)
    expect(world.tab(A).editRevision).toBe(2)
    expect(world.history().pastIds).toHaveLength(1)
    expect(world.history().futureIds).toEqual([])
    expect(world.history().version).toBe(1)
    expect(world.sqlWrites(z.id)).toBe(1)
    expect(world.sqlWrites(x.id)).toBe(0)
    // 再恢复 x 后工具栏保存：只重试 x 一次，z 零重写
    world.restoreRow(x)
    world.clearToast()
    const beforeSecondSave = world.log.commentSaves.length
    await world.saveClick()
    const secondAttempts = attemptsSince(beforeSecondSave)
    expect(secondAttempts).toHaveLength(1)
    expect(secondAttempts[0]?.annotationId).toBe(x.id)
    expect(secondAttempts[0]?.comment).toBe('x稿')
    expect(settledReplies(x.id)).toEqual([COND_REPLY, COND_REPLY, COND_REPLY, 'committed'])
    expect(world.rowComment(x.id)).toBe('x稿')
    expect(world.storeComment(A, x.id)).toBe('x稿')
    expect(world.hasDraft(x.id)).toBe(false)
    expect(world.failures(A)).toEqual([])
    expect(world.toastMessages()).toEqual([])
    expect(world.tab(A)).toEqual({ dirty: false, unfinalized: false, editRevision: 2 })
    expect(world.history().pastIds).toHaveLength(2)
    expect(world.history().version).toBe(2)
    expect(world.sqlWrites(x.id)).toBe(1)
    expect(world.sqlWrites(z.id)).toBe(1)
  })

  it('重挂替换：旧 K 不重放，新 K 本轮失败一次，恢复后保存恰一写新稿', async () => {
    const A = 'p-t5-remount-a'
    const x = world.insertAnnotation(A, '基线')
    world.seedTabs([{ paperId: A, annotations: [x], instanceId: 'inst-remount' }], A)
    expect(world.removeRow(x.id)).toBe(true)
    world.edit(x)
    world.type('旧稿')
    await world.idle()
    await world.until(() => world.savedFlagText().includes('保存失败'))
    expect(settledReplies(x.id)).toEqual([COND_REPLY])
    expect(world.toastMessages()).toEqual([COND_TOAST])
    expect(world.rowComment(x.id)).toBeNull()
    world.clearToast()
    world.edit(null)
    await world.until(() => settledReplies(x.id).length === 2)
    await world.until(() => world.toastMessages().includes(COND_TOAST))
    expect(settledReplies(x.id)).toEqual([COND_REPLY, COND_REPLY])
    expect(world.hasDraft(x.id)).toBe(true)
    expect(world.draft(x.id)?.comment).toBe('旧稿')
    expect(world.failures(A)).toEqual([
      { annotationId: x.id, comment: '旧稿', reason: COND_TOAST }
    ])
    expect(world.rowComment(x.id)).toBeNull()
    expect(world.storeComment(A, x.id)).toBe('基线')
    expect(world.tab(A)).toEqual({ dirty: true, unfinalized: true, editRevision: 1 })
    // 重挂同一标注：恢复旧稿并绑定新身份 K2；输入新稿，旧 K 条目出表
    world.edit(x)
    expect(world.textareaValue()).toBe('旧稿')
    expect(world.failures(A)).toEqual([])
    world.type('新稿')
    expect(world.tab(A)).toEqual({ dirty: true, unfinalized: true, editRevision: 2 })
    // 本轮保存（原行仍缺席）：只尝试挂载新稿一次，不重放旧 K 旧稿
    world.clearToast()
    const beforeFail = world.log.commentSaves.length
    await world.saveClick()
    const failedAttempts = attemptsSince(beforeFail)
    expect(failedAttempts).toHaveLength(1)
    expect(failedAttempts[0]?.annotationId).toBe(x.id)
    expect(failedAttempts[0]?.comment).toBe('新稿')
    expect(failedAttempts.some((hit) => hit.comment === '旧稿')).toBe(false)
    expect(settledReplies(x.id)).toEqual([COND_REPLY, COND_REPLY, COND_REPLY])
    expect(world.rowComment(x.id)).toBeNull()
    expect(world.storeComment(A, x.id)).toBe('基线')
    expect(world.toastMessages()).toContain(COND_TOAST)
    expect(world.tab(A)).toEqual({ dirty: true, unfinalized: true, editRevision: 2 })
    expect(world.textareaValue()).toBe('新稿')
    expect(world.savedFlagText()).toContain('保存失败')
    // 恢复原行保存：只写新稿一次，清 U 与重做面
    world.restoreRow(x)
    world.clearToast()
    const beforeOk = world.log.commentSaves.length
    await world.saveClick()
    const okAttempts = attemptsSince(beforeOk)
    expect(okAttempts).toHaveLength(1)
    expect(okAttempts[0]?.annotationId).toBe(x.id)
    expect(okAttempts[0]?.comment).toBe('新稿')
    expect(settledReplies(x.id)).toEqual([COND_REPLY, COND_REPLY, COND_REPLY, 'committed'])
    expect(world.rowComment(x.id)).toBe('新稿')
    expect(world.storeComment(A, x.id)).toBe('新稿')
    expect(world.hasDraft(x.id)).toBe(false)
    expect(world.failures(A)).toEqual([])
    expect(world.tab(A)).toEqual({ dirty: false, unfinalized: false, editRevision: 2 })
    expect(world.history().pastIds).toHaveLength(1)
    expect(world.history().version).toBe(1)
    expect(world.sqlWrites(x.id)).toBe(1)
    expect(world.toastMessages()).toEqual([])
  })

  it('异篇 B 离体残稿不阻塞也不被 A 保存消费：A 成功清账，B 残稿与 U 原样', async () => {
    const A = 'p-t5-iso-a'
    const B = 'p-t5-iso-b'
    const a = world.insertAnnotation(A, 'a基线')
    const b = world.insertAnnotation(B, 'b基线')
    world.seedTabs([
      { paperId: A, annotations: [a], instanceId: 'inst-iso-a' },
      { paperId: B, annotations: [b], instanceId: 'inst-iso-b' }
    ], A)
    expect(world.removeRow(b.id)).toBe(true)
    world.activate(B)
    world.edit(b)
    world.type('b残稿')
    await world.idle()
    await world.until(() => world.savedFlagText().includes('保存失败'))
    expect(settledReplies(b.id)).toEqual([COND_REPLY])
    expect(world.toastMessages()).toEqual([COND_TOAST])
    world.clearToast()
    world.edit(null)
    await world.until(() => settledReplies(b.id).length === 2)
    await world.until(() => world.toastMessages().includes(COND_TOAST))
    expect(settledReplies(b.id)).toEqual([COND_REPLY, COND_REPLY])
    expect(world.hasDraft(b.id)).toBe(true)
    expect(world.failures(B)).toEqual([
      { annotationId: b.id, comment: 'b残稿', reason: COND_TOAST }
    ])
    expect(world.rowComment(b.id)).toBeNull()
    expect(world.storeComment(B, b.id)).toBe('b基线')
    expect(world.tab(B)).toEqual({ dirty: true, unfinalized: true, editRevision: 1 })
    // A 正常写成功清 dirty
    world.activate(A)
    world.clearToast()
    world.edit(a)
    world.type('a稿')
    await world.idle()
    await world.until(() => world.storeComment(A, a.id) === 'a稿' && world.tab(A).dirty === false)
    expect(world.rowComment(a.id)).toBe('a稿')
    expect(world.tab(A)).toEqual({ dirty: false, unfinalized: true, editRevision: 1 })
    expect(world.toastMessages()).toEqual([])
    const savesBefore = world.log.commentSaves.length
    const bWritesBefore = world.sqlWrites(b.id)
    const histBefore = world.history()
    await world.saveClick()
    const saveAttempts = attemptsSince(savesBefore)
    expect(saveAttempts.filter((hit) => hit.annotationId === a.id)).toHaveLength(0)
    expect(saveAttempts.filter((hit) => hit.annotationId === b.id)).toHaveLength(0)
    expect(world.toastMessages()).toEqual([])
    expect(world.tab(A)).toEqual({ dirty: false, unfinalized: false, editRevision: 1 })
    expect(world.hasDraft(b.id)).toBe(true)
    expect(world.draft(b.id)?.comment).toBe('b残稿')
    expect(world.failures(B)).toEqual([
      { annotationId: b.id, comment: 'b残稿', reason: COND_TOAST }
    ])
    expect(world.rowComment(b.id)).toBeNull()
    expect(world.storeComment(B, b.id)).toBe('b基线')
    expect(world.tab(B)).toEqual({ dirty: true, unfinalized: true, editRevision: 1 })
    expect(world.sqlWrites(b.id)).toBe(bWritesBefore)
    expect(world.hasPendingDrafts()).toBe(true)
    expect(world.history().pastIds).toEqual(histBefore.pastIds)
    expect(world.failures(A)).toEqual([])
    expect(settledReplies(b.id)).toEqual([COND_REPLY, COND_REPLY])
  })

  it('保存本身不清统一 F；实际新编辑按原规则清 F', async () => {
    const A = 'p-t5-future-a'
    const a = world.insertAnnotation(A, '')
    world.seedTabs([{ paperId: A, annotations: [a], instanceId: 'inst-future' }], A)
    world.edit(a)
    world.type('a初')
    await world.idle()
    await world.until(() => world.storeComment(A, a.id) === 'a初' && world.rowComment(a.id) === 'a初')
    expect(world.history().pastIds).toHaveLength(1)
    // 全局撤销：成功单元移入统一 F（非局部 redo）
    let undid = false
    await act(async () => {
      undid = await runGlobalHistorySurface('undo')
    })
    await world.drain(160)
    expect(undid).toBe(true)
    expect(world.rowComment(a.id)).toBe('')
    expect(world.storeComment(A, a.id)).toBe('')
    expect(world.tab(A).unfinalized).toBe(true)
    const beforeSave = world.history()
    expect(beforeSave.pastIds).toHaveLength(0)
    expect(beforeSave.futureIds).toHaveLength(1)
    const savesBefore = world.log.commentSaves.length
    // 清洁保存（无待写）：不清 F、零写
    await world.saveClick()
    const afterSave = world.history()
    expect(world.log.commentSaves.length).toBe(savesBefore)
    expect(afterSave.pastIds).toEqual(beforeSave.pastIds)
    expect(afterSave.futureIds).toEqual(beforeSave.futureIds)
    expect(afterSave.version).toBe(beforeSave.version)
    expect(world.rowComment(a.id)).toBe('')
    expect(world.tab(A).unfinalized).toBe(false)
    expect(world.canRedo(A, a.id)).toBe(false)
    // 实际新编辑：新提交按原规则清 F
    world.type('a新')
    await world.idle()
    await world.until(() => world.rowComment(a.id) === 'a新' && world.storeComment(A, a.id) === 'a新')
    expect(world.history().futureIds).toEqual([])
    expect(world.history().pastIds).toHaveLength(1)
    expect(world.tab(A).unfinalized).toBe(true)
  })
})

// @vitest-environment jsdom
/** F-UNDOHIST-02：区分离体原件核实和无依据的新号重写，不能用另一条成功释放原稿。 */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { beginReceiptWorld, type ReceiptWorld } from './reader-comment-receipt-world'
import { CloseTabDialogHost } from '../../../src/renderer/features/reader/view/CloseTabDialogHost'
import { requestCloseTab, chooseCloseTabDecision } from '../../../src/renderer/features/reader/state/reader-close-tab'
import type { Annotation } from '../../../src/shared/models/annotation'

const A = 'receipt-detached-a'
const B = 'receipt-detached-b'
let w: ReceiptWorld
let x: Annotation
let y: Annotation
let b: Annotation

beforeEach(() => {
  w = beginReceiptWorld()
  x = w.insertAnnotation(A, '原文')
  y = w.insertAnnotation(A, '同篇')
  b = w.insertAnnotation(B, '另一篇')
  w.seedTabs([
    { paperId: A, annotations: [x, y], instanceId: 'first' },
    { paperId: B, annotations: [b], instanceId: 'second' }
  ], A)
})
afterEach(async () => { await w.dispose() })

async function detachUnknown(mode: 'beforeMain' | 'afterMain', draft = '批注'): Promise<void> {
  w.edit(x)
  w.setFaults({ [mode]: 2, cancelDown: 10, annotationId: x.id })
  w.type(draft)
  await w.idle()
  w.edit(null)
  await w.drain()
}

async function rejectAndDetach(row: Annotation, draft: string): Promise<void> {
  expect(w.removeRow(row.id)).toBe(true)
  w.edit(row)
  w.type(draft)
  await w.idle()
  w.edit(null)
  await w.drain()
  expect(w.log.submits.filter((s) => s.annotationId === row.id).map((s) => s.reason)).toEqual([
    'conditional-write-conflict', 'conditional-write-conflict'
  ])
  expect(w.draft(row.id)?.comment).toBe(draft)
}

function pending(comment: string): void {
  expect(w.tab(A).unfinalized).toBe(true)
  expect(w.draft(x.id)?.comment).toBe(comment)
  expect(w.failures(A).find((f) => f.annotationId === x.id)?.comment).toBe(comment)
  expect(w.hasPendingDrafts()).toBe(true)
  expect(w.unsettledIntents()).toBe(true)
}

describe('批注离体待核实', () => {
  it.each(['beforeMain', 'afterMain'] as const)('%s 持续中断：不能越过原号。恢复后主动保存先核实，并且只落库一次', async (mode) => {
    await detachUnknown(mode, '')
    const before = w.history()
    const writes = mode === 'beforeMain' ? 0 : 1
    expect(w.sqlWrites(x.id)).toBe(writes)
    expect(w.rowComment(x.id)).toBe(writes === 0 ? '原文' : '')
    pending('')
    await w.saveClick()
    expect(w.log.events).toEqual(['submit:1', 'submit:1', 'cancel:1', 'cancel:1'])
    expect(w.log.cancels.map((r) => r.transport)).toEqual(['cancel-down', 'cancel-down'])
    expect(w.history()).toEqual(before)
    expect(w.history().acknowledged).toBe(0)
    expect(w.sqlWrites(x.id)).toBe(writes)
    expect(w.storeComment(A, x.id)).toBe('原文')
    pending('')
    w.recover()
    await w.saveClick()
    const committed = mode === 'afterMain'
    expect(w.log.cancels.at(-1)?.status).toBe(committed ? 'committed' : 'cancelled')
    expect(w.log.submits.map((r) => r.requestId)).toEqual([1, 1, committed ? 1 : 2])
    expect(w.history().acknowledged).toBe(committed ? 1 : 2)
    expect(w.history().pastIds).toEqual([w.log.submits.at(-1)!.unitId])
    expect(w.sqlWrites(x.id)).toBe(1)
    expect(w.rowComment(x.id)).toBe('')
    expect(w.storeComment(A, x.id)).toBe('')
    expect(w.tab(A).unfinalized).toBe(false)
    expect(w.draft(x.id)).toBeNull()
    expect(w.failures(A)).toEqual([])
    expect(w.unsettledIntents()).toBe(false)
    expect((await w.finalize()).outcome).toBe('success')
  })

  it('原请求未核清时改回基线再卸载：原稿仍有恢复入口', async () => {
    w.edit(x)
    w.setFaults({ afterMain: 2, cancelDown: 5, annotationId: x.id })
    w.type('修改')
    await w.idle()
    w.type('原文')
    w.edit(y)
    await w.drain()
    expect(w.rowComment(x.id)).toBe('修改')
    pending('原文')
    w.recover()
    await w.saveClick()
    expect(w.log.submits.map((r) => r.requestId)).toEqual([1, 1, 1, 2])
    expect(w.rowComment(x.id)).toBe('原文')
    expect(w.history().acknowledged).toBe(2)
    expect(w.sqlWrites(x.id)).toBe(2)
    expect(w.tab(A).unfinalized).toBe(false)
    expect(w.unsettledIntents()).toBe(false)
  })

  it.each([false, true])('核实仍中断时重输入（重挂=%s）：不向条件冲突的行发送后稿，恢复后只发送当前稿', async (remount) => {
    w.edit(x)
    w.setFaults({ beforeMain: 2, cancelDown: 10, annotationId: x.id })
    w.type('草稿')
    await w.idle()
    if (remount) {
      w.edit(y)
      await w.drain()
      w.edit(x)
      expect(w.textareaValue()).toBe('草稿')
    }
    expect(w.removeRow(x.id)).toBe(true)
    w.type('次稿')
    await w.idle()
    w.edit(y)
    await w.drain()
    await w.saveClick()
    expect(w.log.submits.map((s) => s.requestId)).toEqual([1, 1])
    expect(w.sqlWrites(x.id)).toBe(0)
    expect(w.rowComment(x.id)).toBeNull()
    pending('次稿')
    w.restoreRow(x)
    w.recover()
    await w.saveClick()
    expect(w.log.cancels.at(-1)?.status).toBe('cancelled')
    expect(w.log.submits.map((s) => [s.requestId, s.comment])).toEqual([[1, '草稿'], [1, '草稿'], [2, '次稿']])
    expect(w.sqlWrites(x.id)).toBe(1)
    expect(w.rowComment(x.id)).toBe('次稿')
    expect(w.history().acknowledged).toBe(2)
    expect(w.unsettledIntents()).toBe(false)
  })

  it('同篇明确失败独立重试，未决目标继续保稿，别篇不动', async () => {
    await rejectAndDetach(y, '同篇稿')
    await detachUnknown('beforeMain')
    w.activate(B)
    await rejectAndDetach(b, '别篇稿')
    w.restoreRow(y)
    w.restoreRow(b)
    w.activate(A)
    const oldB = { tab: w.tab(B), draft: w.draft(b.id), failures: w.failures(B) }
    const before = w.log.submits.length
    const cancels = w.log.cancels.length
    await w.saveClick()
    expect(w.log.submits.slice(before).map((s) => [s.annotationId, s.reply])).toEqual([[y.id, 'committed']])
    expect(w.log.cancels.slice(cancels).map((c) => [c.annotationId, c.transport])).toEqual([[x.id, 'cancel-down']])
    pending('批注')
    expect(w.history().pastIds).toHaveLength(1)
    expect(w.rowComment(y.id)).toBe('同篇稿')
    expect(w.storeComment(A, y.id)).toBe('同篇稿')
    expect(w.draft(y.id)).toBeNull()
    expect([w.sqlWrites(x.id), w.sqlWrites(y.id), w.sqlWrites(b.id)]).toEqual([0, 1, 0])
    w.recover()
    await w.saveClick()
    expect(w.unsettledIntents()).toBe(false)
    expect(w.rowComment(x.id)).toBe('批注')
    expect(w.rowComment(b.id)).toBe('另一篇')
    expect(w.tab(A).unfinalized).toBe(false)
    expect(w.history().pastIds).toHaveLength(2)
    expect([w.sqlWrites(x.id), w.sqlWrites(y.id), w.sqlWrites(b.id)]).toEqual([1, 1, 0])
    expect({ tab: w.tab(B), draft: w.draft(b.id), failures: w.failures(B) }).toEqual(oldB)
  })

  it('关闭对话框把结果不明与已确认的写失败分开，选择留下不丢稿', async () => {
    await detachUnknown('afterMain')
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    let decision!: Promise<boolean>
    try {
      act(() => { decision = requestCloseTab(A) })
      await w.drain()
      act(() => { root.render(<CloseTabDialogHost />) })
      const dialog = document.querySelector('[role="dialog"]')
      const text = dialog?.textContent ?? ''
      expect(text).toContain('标注保存结果待确认')
      expect(text).not.toContain('未能落库')
      expect(text).not.toContain('修改已自动保存')
      const stay = Array.from(dialog!.querySelectorAll('button')).find((btn) => btn.textContent === '留在当前 tab')
      if (stay === undefined) throw new Error('留在当前 tab 按钮缺席')
      await act(async () => { stay.click(); expect(await decision).toBe(false) })
      pending('批注')
    } finally {
      await act(async () => { chooseCloseTabDecision(A, false); await decision; root.unmount() })
      host.remove()
    }
  })
})

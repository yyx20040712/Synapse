// @vitest-environment jsdom
/** F-UNDOHIST-02：后稿已取号，轮到它时才查明前一笔失败，不能在同轮用后稿覆盖失败。 */
import { act } from 'react'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { db } from '../../utils/w4-isolation-fixture'
import { beginReceiptWorld, type ReceiptWorld } from './reader-comment-receipt-world'
import { waitForPaperCommentCloseouts } from '../../../src/renderer/features/reader/interact/annotation-comment-isolation'
import { peekTopicHistorySession } from '../../../src/renderer/shared/history/topic-history-client'
import type { Annotation } from '../../../src/shared/models/annotation'

const paperId = 'queued-after-unknown'
const scope = { workspaceId: 'default', paperId, tabInstanceId: 'i' }
let w: ReceiptWorld
let x: Annotation
beforeEach(() => {
  w = beginReceiptWorld()
  x = w.insertAnnotation(paperId, 'A')
  w.seedTabs([{ paperId, annotations: [x], instanceId: 'i' }], paperId)
  w.edit(x)
  w.type('B')
  w.setFaults({ afterMain: 2, annotationId: x.id })
})
afterEach(async () => { await w.dispose() })

// 先扣住首发，使失焦的 C 在 B 双断暴露前已冻结并取号。两次均委托真实主端。
async function queueNextDraft(): Promise<void> {
  const bridge = window.apiHistoryIsolation!
  const submit = bridge.submit.bind(bridge)
  let entered = false
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  bridge.submit = async req => {
    entered = true
    await gate
    return submit(req)
  }
  try {
    await w.idle()
    expect(entered).toBe(true)
    w.type('C')
    const field = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="批注内容"]')
    if (field === null) throw new Error('找不到批注编辑器')
    act(() => { field.dispatchEvent(new FocusEvent('focusout', { bubbles: true })) })
    await w.drain()
    expect(peekTopicHistorySession()?.nextRequestId).toBe(3)
    expect(w.log.events).toEqual([])
  } finally {
    bridge.submit = submit
    release()
  }
  await w.drain(400)
}

it.each([
  { status: 'rejected', reason: 'conditional-write-conflict', cancelDown: false },
  { status: 'failed', reason: 'rolled-back', cancelDown: false },
  { status: 'no_change', reason: 'unchanged', cancelDown: false },
  { status: 'failed', reason: 'rolled-back', cancelDown: true }
])('前驱 $status 未能确认保存：取消已排后稿，取消再断=$cancelDown', async ({ status, reason, cancelDown }) => {
  if (status === 'failed') {
    db.prepare(`CREATE TEMP TRIGGER fail_first_comment BEFORE UPDATE OF comment ON annotations
      WHEN NEW.comment = 'B' BEGIN SELECT RAISE(ABORT, 'comment rollback'); END`).run()
  } else {
    expect(w.removeRow(x.id)).toBe(true)
    if (status === 'no_change') w.restoreRow({ ...x, comment: 'B' })
  }
  const bridge = window.apiHistoryIsolation!
  const cancel = bridge.cancel.bind(bridge)
  bridge.cancel = async req => {
    const result = await cancel(req)
    if (req.request.requestId === 1) {
      // 拒绝后恢复行，使误发 C 真能落库；no_change 则让后续权威重读查不到行。
      if (status === 'rejected') w.restoreRow(x)
      if (status === 'no_change') w.removeRow(x.id)
      if (cancelDown) w.setFaults({ cancelDown: 1 })
    }
    return result
  }
  try { await queueNextDraft() } finally { bridge.cancel = cancel }

  expect(w.log.cancels[0]?.status).toBe(status)
  expect(w.log.cancels[0]?.reason).toBe(reason)
  expect(w.log.submits.map(s => [s.requestId, s.reply])).toEqual([[1, status], [1, status]])
  expect(w.log.cancels.map(c => [c.requestId, c.comment, c.status])).toEqual([
    [1, 'B', status], [2, 'C', cancelDown ? 'error' : 'cancelled']
  ])
  expect(await waitForPaperCommentCloseouts(scope)).toBe('failed')
  expect(w.rowComment(x.id)).toBe(status === 'no_change' ? null : 'A')
  expect(w.storeComment(paperId, x.id)).toBe('A')
  expect(w.sqlWrites(x.id)).toBe(0)
  expect(w.history().pastIds).toEqual([])
  expect(w.history().acknowledged).toBe(cancelDown ? 1 : 2)
  expect(w.unsettledIntents()).toBe(cancelDown)
  expect(w.textareaValue()).toBe('C')
  expect(w.tab(paperId).unfinalized).toBe(true)
  expect(w.savedFlagText()).toBe('保存失败')
  if (status !== 'no_change') expect(w.toastMessages()).toContain(`标注保存失败（${reason}）`)

  if (status === 'no_change') w.restoreRow({ ...x, comment: 'B' })
  w.recover()
  await w.pressCtrlS()
  expect(w.log.cancels.map(c => c.requestId)).toEqual(cancelDown ? [1, 2, 2] : [1, 2])
  if (cancelDown) expect(w.log.cancels[2]?.request).toEqual(w.log.cancels[1]?.request)
  expect(w.log.submits.map(s => s.requestId)).toEqual([1, 1, 3])
  expect(w.rowComment(x.id)).toBe('C')
  expect(w.storeComment(paperId, x.id)).toBe('C')
  expect(w.sqlWrites(x.id)).toBe(1)
  expect(w.history().pastIds).toEqual([w.log.submits[2]!.unitId])
  expect(w.history().acknowledged).toBe(3)
  expect(w.unsettledIntents()).toBe(false)
  expect(w.tab(paperId).unfinalized).toBe(false)
  expect(await waitForPaperCommentCloseouts(scope)).toBe('ok')
})

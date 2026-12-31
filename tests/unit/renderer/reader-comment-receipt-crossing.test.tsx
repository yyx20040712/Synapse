// @vitest-environment jsdom
/** F-UNDOHIST-02：核实期间的输入、卸载和会话切换，以及局部预写的收口凭据。 */
import { act } from 'react'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { beginReceiptWorld, type ReceiptWorld } from './reader-comment-receipt-world'
import { coordinator } from '../../utils/w4-isolation-fixture'
import { topicHistorySnapshotSchema } from '../../../src/shared/history/topic-isolation-surface'
import type { Annotation } from '../../../src/shared/models/annotation'
import { waitForPaperCommentCloseouts } from '../../../src/renderer/features/reader/interact/annotation-comment-isolation'
import { finalizeTab } from '../../../src/renderer/features/reader/state/reader-save-coordinator'
import {
  allocateTopicHistoryRequestId,
  ensureTopicHistorySession,
  resetTopicHistoryClientForTests
} from '../../../src/renderer/shared/history/topic-history-client'

const target = { workspaceId: 'default', paperId: 'receipt-crossing', tabInstanceId: 'first' }
const paper = target.paperId
let w: ReceiptWorld
let x: Annotation

beforeEach(() => {
  w = beginReceiptWorld()
  x = w.insertAnnotation(paper, 'A')
  w.seedTabs([{ paperId: paper, annotations: [x], instanceId: target.tabInstanceId }], paper)
  w.edit(x)
  w.type('B')
})
afterEach(async () => { await w.dispose() })

function editorEvent(event: Event): void {
  const el = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="批注内容"]')
  if (el === null) throw new Error('批注编辑器不在场')
  act(() => { el.dispatchEvent(event) })
}

async function undo(): Promise<void> {
  editorEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }))
  await w.drain()
}

async function lose(): Promise<void> {
  w.setFaults({ annotationId: x.id, afterMain: 2 })
  await w.idle()
  expect(w.log.events).toEqual(['submit:1', 'submit:1'])
  expect(w.history().acknowledged).toBe(0)
  expect(w.sqlWrites(x.id)).toBe(1)
}

function latch() {
  let release!: () => void
  const wait = new Promise<void>((resolve) => { release = resolve })
  return { wait, release }
}

it('先核明原号未达，后稿另遭真实拒绝：恢复后可主动重试该明确失败稿', async () => {
  w.setFaults({ beforeMain: 2, annotationId: x.id })
  await w.idle()
  expect(w.removeRow(x.id)).toBe(true)
  w.type('C')
  await w.idle()
  w.edit(null)
  await w.drain()
  expect(w.log.cancels.map((c) => c.status)).toEqual(['cancelled'])
  expect(w.log.submits.map((s) => s.reply)).toEqual(['not-delivered', 'not-delivered', 'rejected', 'rejected'])
  expect(w.log.submits.slice(2).map((s) => s.reason)).toEqual(['conditional-write-conflict', 'conditional-write-conflict'])
  expect(w.history().acknowledged).toBe(3)
  expect(w.draft(x.id)?.comment).toBe('C')
  expect(w.tab(paper).unfinalized).toBe(true)
  w.restoreRow(x)
  await w.saveClick()
  expect(w.rowComment(x.id)).toBe('C')
  expect(w.sqlWrites(x.id)).toBe(1)
  expect(w.history().acknowledged).toBe(4)
  expect(w.draft(x.id)).toBeNull()
  expect(w.tab(paper).unfinalized).toBe(false)
})

it.each(['新值失焦', '同字回改失焦', '新值卸载'] as const)('已入链的后稿不会被核实原件的前驱吞掉：%s', async (change) => {
  await lose()
  const bridge = window.apiHistoryIsolation!
  const cancel = bridge.cancel.bind(bridge)
  const gate = latch()
  let entered = 0
  bridge.cancel = async (req) => {
    const result = await cancel(req)
    entered += 1
    await gate.wait
    return result
  }
  const same = change === '同字回改失焦'
  let saving!: Promise<boolean>
  try {
    act(() => { saving = finalizeTab(paper) })
    await w.until(() => entered === 1)
    w.type('C')
    if (same) w.type('B')
    editorEvent(new FocusEvent('focusout', { bubbles: true }))
    if (change === '新值卸载') w.edit(null)
    await w.drain()
    expect(w.log.events).toEqual(['submit:1', 'submit:1', 'cancel:1'])
  } finally {
    bridge.cancel = cancel
    gate.release()
  }
  await act(async () => { await saving })
  await w.drain()
  expect(w.log.submits.map((r) => r.requestId)).toEqual([1, 1, 1, 2])
  expect(w.log.submits[3]?.reply).toBe(same ? 'no_change' : 'committed')
  expect(w.rowComment(x.id)).toBe(same ? 'B' : 'C')
  expect(w.storeComment(paper, x.id)).toBe(same ? 'B' : 'C')
  expect(w.sqlWrites(x.id)).toBe(same ? 1 : 2)
  expect(w.history().acknowledged).toBe(2)
  expect(w.draft(x.id)).toBeNull()
  expect(w.tab(paper).unfinalized).toBe(true)
  await w.saveClick()
  expect(w.tab(paper).unfinalized).toBe(false)
  expect(w.sqlWrites(x.id)).toBe(same ? 1 : 2)
})

it('已复领但刷新投影时改绑：不对旧代确认，不释放新代同号或回显原行', async () => {
  await lose()
  const bridge = window.apiHistoryIsolation!
  const snapshot = bridge.snapshot.bind(bridge)
  const gate = latch()
  let held = false
  bridge.snapshot = async (req) => {
    const result = await snapshot(req)
    held = true
    await gate.wait
    return result
  }
  let saving!: Promise<boolean>
  try {
    act(() => { saving = finalizeTab(paper) })
    await w.until(() => held)
    expect(w.log.events).toEqual(['submit:1', 'submit:1', 'cancel:1', 'submit:1'])
    const next = coordinator.newSession('default').sessionGeneration
    bridge.start = async () => ({ ok: true, data: {
      workspaceId: 'default', acknowledgedRequestId: 0,
      snapshot: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(next))
    } })
    resetTopicHistoryClientForTests()
    await act(async () => { expect(allocateTopicHistoryRequestId(await ensureTopicHistorySession())).toBe(1) })
    expect(w.unsettledIntents()).toBe(true)
  } finally {
    bridge.snapshot = snapshot
    gate.release()
  }
  await act(async () => { expect(await saving).toBe(false) })
  expect(w.unsettledIntents()).toBe(true)
  expect(w.log.acks).toEqual([])
  expect(w.storeComment(paper, x.id)).toBe('A')
  expect(w.tab(paper).unfinalized).toBe(true)
})

it('在局部撤销的裸预写上双断：等待表应阻止高亮，不能借等待补写', async () => {
  w.setFaults({ afterMain: 2, annotationId: x.id })
  await undo()
  expect(w.sqlWrites(x.id)).toBe(1)
  expect(w.unsettledIntents()).toBe(true)
  expect(await waitForPaperCommentCloseouts(target)).toBe('failed')
  expect(w.log.events).toEqual(['submit:1', 'submit:1'])
  expect(w.textareaValue()).toBe('B')
  expect(w.canUndo(paper, x.id)).toBe(true)
})

it('局部预写已核实并完成和解：撤销后保存不再被旧的未决标记阻断', async () => {
  await lose()
  expect(await waitForPaperCommentCloseouts(target)).toBe('failed')
  await undo()
  expect(w.rowComment(x.id)).toBe('A')
  expect(w.history().pastIds).toEqual([])
  expect(w.unsettledIntents()).toBe(false)
  expect(await waitForPaperCommentCloseouts(target)).toBe('ok')
  await w.saveClick()
  expect(w.tab(paper).unfinalized).toBe(false)
  expect(w.sqlWrites(x.id)).toBe(2)
})

// @vitest-environment jsdom
/** F-UNDOHIST-02：原件的业务结果与确认水位互不替代；后稿只属于捕获时的会话。 */
import { act } from 'react'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { topicHistorySnapshotSchema } from '../../../src/shared/history/topic-isolation-surface'
import { beginReceiptWorld, type ReceiptWorld } from './reader-comment-receipt-world'
import { coordinator, repos } from '../../utils/w4-isolation-fixture'
import { finalizeTab } from '../../../src/renderer/features/reader/state/reader-save-coordinator'
import { ensureTopicHistorySession, resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import type { Annotation } from '../../../src/shared/models/annotation'

const paper = 'verify-session'
let w: ReceiptWorld
let x: Annotation
beforeEach(() => {
  w = beginReceiptWorld()
  x = w.insertAnnotation(paper, 'A')
  w.seedTabs([{ paperId: paper, annotations: [x], instanceId: 'i' }], paper)
  w.edit(x)
  w.type('B')
  w.setFaults({ afterMain: 2, annotationId: x.id })
})
afterEach(async () => { await w.dispose() })

function blur(): void {
  const field = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="批注内容"]')
  if (field === null) throw new Error('批注编辑器不在场')
  act(() => { field.dispatchEvent(new FocusEvent('focusout', { bubbles: true })) })
}

it('核实期间后稿已排队，轮到前切换会话：不能在新代分配号码或提交旧稿', async () => {
  await w.idle()
  const bridge = window.apiHistoryIsolation!
  const cancel = bridge.cancel.bind(bridge)
  let release!: () => void
  let held = false
  const gate = new Promise<void>((resolve) => { release = resolve })
  bridge.cancel = async (req) => {
    const result = await cancel(req)
    held = true
    await gate
    return result
  }
  let saving!: Promise<boolean>
  try {
    act(() => { saving = finalizeTab(paper) })
    await w.until(() => held)
    w.type('C')
    blur()
    await w.drain()
    expect(w.log.events).toEqual(['submit:1', 'submit:1', 'cancel:1'])
    const next = coordinator.newSession('default').sessionGeneration
    bridge.start = async () => ({ ok: true, data: {
      workspaceId: 'default', acknowledgedRequestId: 0,
      snapshot: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(next))
    } })
    resetTopicHistoryClientForTests()
    await act(async () => { await ensureTopicHistorySession() })
  } finally { bridge.cancel = cancel; release() }
  await act(async () => { await saving })
  await w.drain()
  expect((await ensureTopicHistorySession()).nextRequestId).toBe(1)
  expect(w.log.events).toEqual(['submit:1', 'submit:1', 'cancel:1'])
  expect(repos.annotations.findById(x.id)?.comment).toBe('B')
  expect(w.sqlWrites(x.id)).toBe(1)
  expect(w.storeComment(paper, x.id)).toBe('A')
  expect(w.textareaValue()).toBe('C')
  expect(w.tab(paper).unfinalized).toBe(true)
})

it.each(['普通写', '局部预写'])('查明原号已拒绝但确认请求中断：%s不能把补确认当成保存成功', async (path) => {
  expect(w.removeRow(x.id)).toBe(true)
  await w.idle()
  expect(w.log.submits.map((s) => s.reply)).toEqual(['rejected', 'rejected'])
  const bridge = window.apiHistoryIsolation!
  const ack = bridge.acknowledge.bind(bridge)
  const attempts: number[] = []
  bridge.acknowledge = async ({ requestId }) => { attempts.push(requestId); throw new Error('ack dropped') }
  try { await w.saveClick() } finally { bridge.acknowledge = ack }
  expect(attempts).toEqual([1])
  expect(w.log.cancels.map((c) => c.status)).toEqual(['rejected'])
  expect(w.tab(paper).unfinalized).toBe(true)
  expect(w.history().acknowledged).toBe(0)
  w.restoreRow(x)
  if (path === '普通写') blur()
  else await w.clickUndo()
  await w.drain()
  expect(w.log.submits.filter((s) => s.command === 'annotation-comment-save').map((s) => s.requestId)).toEqual([1, 1, 2])
  expect(w.log.submits[2]?.reply).toBe('committed')
  expect(w.rowComment(x.id)).toBe(path === '普通写' ? 'B' : 'A')
  expect(w.sqlWrites(x.id)).toBe(path === '普通写' ? 1 : 2)
  expect(w.unsettledIntents()).toBe(false)
})

it('原修订已提交但确认消息丢失，同值新修订仍需独立核对', async () => {
  await w.idle()
  const bridge = window.apiHistoryIsolation!
  const ack = bridge.acknowledge.bind(bridge)
  bridge.acknowledge = async () => { throw new Error('ack dropped') }
  try { await w.saveClick() } finally { bridge.acknowledge = ack }
  expect(w.history().acknowledged).toBe(0)
  expect(w.sqlWrites(x.id)).toBe(1)
  w.type('C')
  w.type('B')
  blur()
  await w.drain()
  expect(w.log.submits.map((s) => s.requestId)).toEqual([1, 1, 1, 2])
  expect(w.log.submits.at(-1)?.reply).toBe('no_change')
  expect(w.history().acknowledged).toBe(2)
  expect(w.history().pastIds).toHaveLength(1)
  expect(w.sqlWrites(x.id)).toBe(1)
})

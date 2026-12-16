// @vitest-environment jsdom
/** F-UNDOHIST-02：前驱双断、已排队的后稿和迟到的复领回执。 */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { beginReceiptWorld, type ReceiptWorld } from './reader-comment-receipt-world'
import { finalizeTab } from '../../../src/renderer/features/reader/state/reader-save-coordinator'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { allocateTopicHistoryRequestId, ensureTopicHistorySession, peekTopicHistorySession, resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { coordinator, generation } from '../../utils/w4-isolation-fixture'
import { topicHistorySnapshotSchema } from '../../../src/shared/history/topic-isolation-surface'
import type { Annotation } from '../../../src/shared/models/annotation'

const p = 'p-order'
let w: ReceiptWorld
let x: Annotation
beforeEach(() => {
  w = beginReceiptWorld()
  x = w.insertAnnotation(p, 'A')
  w.seedTabs([{ paperId: p, annotations: [x], instanceId: 'old' }], p)
  w.edit(x)
  w.type('B')
  w.setFaults({ afterMain: 2, annotationId: x.id })
})
afterEach(async () => { await w.dispose() })

/** 在第一次实际 submit 前，或原件复领已有终态后，分别按请求阻塞单次传输。 */
function holdSubmit(where: 'first' | 'receipt') {
  const bridge = window.apiHistoryIsolation!
  const original = bridge.submit.bind(bridge)
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  let entered = false
  bridge.submit = async (request) => {
    if (request.request.requestId !== 1 || entered) return original(request)
    if (where === 'first') {
      entered = true
      await gate
      return original(request)
    }
    const response = await original(request)
    entered = true
    await gate
    return response
  }
  return {
    entered: () => entered,
    release: () => { bridge.submit = original; release() }
  }
}

function blur(): void {
  const textarea = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="批注内容"]')
  if (textarea === null) throw new Error('没有找到批注编辑器')
  act(() => { textarea.dispatchEvent(new FocusEvent('focusout', { bubbles: true })) })
}

async function finish(flight: Promise<boolean>): Promise<boolean> {
  let ok = false
  await act(async () => { ok = await flight })
  return ok
}

describe('批注原件与后稿的顺序', () => {
  it.each([false, true])('后稿已取号，前驱必须先核实；取消也断线=%s', async (down) => {
    const hold = holdSubmit('first')
    try {
      await w.idle()
      expect(hold.entered()).toBe(true)
      w.type('C')
      blur()
      await w.drain()
      expect(peekTopicHistorySession()?.nextRequestId).toBe(3)
      expect(w.log.events).toEqual([])
      if (down) w.setFaults({ cancelDown: 2 })
    } finally { hold.release() }
    await w.drain(400)
    if (down) {
      expect(w.log.events).toEqual(['submit:1', 'submit:1', 'cancel:1', 'cancel:2'])
      expect(w.rowComment(x.id)).toBe('B')
      expect(w.textareaValue()).toBe('C')
      expect(w.tab(p).unfinalized).toBe(true)
      expect(w.sqlWrites(x.id)).toBe(1)
      expect(w.history().acknowledged).toBe(0)
      expect(w.unsettledIntents()).toBe(true)
      w.recover()
      await w.saveClick()
      expect(w.log.cancels.filter((c) => c.requestId === 2).map((c) => c.status)).toEqual(['error', 'cancelled'])
      expect(w.log.submits.map((s) => s.requestId)).toEqual([1, 1, 1, 3])
    } else {
      expect(w.log.events).toEqual(['submit:1', 'submit:1', 'cancel:1', 'submit:1', 'ack:1', 'submit:2', 'ack:2'])
      expect(w.log.submits[3]?.beforeComment).toBe('A')
    }
    expect(w.history().acknowledged).toBe(down ? 3 : 2)
    expect(w.history().pastIds).toEqual([w.log.submits[0]!.unitId, w.log.submits[3]!.unitId])
    const past = coordinator.getSnapshot(generation).past
    expect(past.map((u) => {
      const f = u.forward as { before: Annotation; after: Annotation }
      return [f.before.comment, f.after.comment]
    })).toEqual([['A', 'B'], ['B', 'C']])
    expect(w.rowComment(x.id)).toBe('C')
    expect(w.storeComment(p, x.id)).toBe('C')
    expect(w.sqlWrites(x.id)).toBe(2)
    expect(w.unsettledIntents()).toBe(false)
  })

  it('严格轮等待到本轮新失败：不补传清账，只有下一次保存才核实', async () => {
    const hold = holdSubmit('first')
    let flight!: Promise<boolean>
    try {
      await w.idle()
      expect(hold.entered()).toBe(true)
      act(() => { flight = finalizeTab(p) })
      await w.drain()
    } finally { hold.release() }
    expect(await finish(flight)).toBe(false)
    expect(w.log.events).toEqual(['submit:1', 'submit:1'])
    expect(w.unsettledIntents()).toBe(true)
    expect(w.tab(p).unfinalized).toBe(true)
    await w.pressCtrlS()
    expect(w.log.events).toEqual(['submit:1', 'submit:1', 'cancel:1', 'submit:1', 'ack:1'])
    expect(w.history().acknowledged).toBe(1)
    expect(w.tab(p).unfinalized).toBe(false)
    expect(w.sqlWrites(x.id)).toBe(1)
  })

  it('重新输入相同文字也是新修订；按新号核对同值，不新增单元', async () => {
    await w.idle()
    w.type('C')
    w.type('B')
    await w.saveClick()
    expect(w.log.submits.map((s) => s.requestId)).toEqual([1, 1, 1, 2])
    expect(w.log.submits.at(-1)?.reply).toBe('no_change')
    expect(w.history().pastIds).toEqual([w.log.submits[0]!.unitId])
    expect(w.history().acknowledged).toBe(2)
    expect(w.sqlWrites(x.id)).toBe(1)
    expect(w.tab(p).unfinalized).toBe(false)
    expect(w.unsettledIntents()).toBe(false)
  })

  it.each(['新输入', '重开', '新会话'] as const)('复领回执等待中发生%s：旧结果不确认新修订、旧目标不回填', async (change) => {
    await w.idle()
    const hold = holdSubmit('receipt')
    let flight!: Promise<boolean>
    try {
      act(() => { flight = finalizeTab(p) })
      await w.drain()
      expect(hold.entered()).toBe(true)
      expect(w.log.events).toEqual(['submit:1', 'submit:1', 'cancel:1', 'submit:1'])
      if (change === '新输入') w.type('C')
      else if (change === '重开') {
        w.seedTabs([{ paperId: p, annotations: [{ ...x, comment: '重开值' }], instanceId: 'new' }], p)
        act(() => { useReaderStore.getState().markTabUnfinalized(p) })
      } else {
        const next = coordinator.newSession('default').sessionGeneration
        const bridge = window.apiHistoryIsolation!
        bridge.start = async () => ({ ok: true, data: {
          workspaceId: 'default', acknowledgedRequestId: 0,
          snapshot: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(next))
        } })
        resetTopicHistoryClientForTests()
        await act(async () => { expect(allocateTopicHistoryRequestId(await ensureTopicHistorySession())).toBe(1) })
      }
    } finally { hold.release() }
    await finish(flight)
    expect(w.tab(p).unfinalized).toBe(true)
    expect(w.sqlWrites(x.id)).toBe(1)
    if (change === '重开') expect(w.storeComment(p, x.id)).toBe('重开值')
    if (change === '新会话') {
      expect(w.storeComment(p, x.id)).toBe('A')
      expect(w.unsettledIntents()).toBe(true)
      expect(w.log.acks).toEqual([])
    }
    if (change === '新输入') {
      expect(w.textareaValue()).toBe('C')
      await w.saveClick()
      expect(w.rowComment(x.id)).toBe('C')
      expect(w.history().acknowledged).toBe(2)
      expect(w.sqlWrites(x.id)).toBe(2)
      expect(w.tab(p).unfinalized).toBe(false)
    }
  })
})

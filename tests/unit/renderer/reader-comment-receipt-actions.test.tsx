// @vitest-environment jsdom
/** F-UNDOHIST-02：批注结果未确认时的关闭、逆向及删除。观察真实 SQLite 与课题两侧。 */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runGlobalHistorySurface } from '../../../src/renderer/app/topic-history/global-history-surface'
import { syncSnapshot } from '../../../src/renderer/shared/history/topic-history-client'
import { chooseCloseTabDecision, requestCloseTab } from '../../../src/renderer/features/reader/state/reader-close-tab'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { coordinator, generation } from '../../utils/w4-isolation-fixture'
import { beginReceiptWorld, type ReceiptWorld } from './reader-comment-receipt-world'
import type { Annotation } from '../../../src/shared/models/annotation'

const p = 'receipt-actions'
let w: ReceiptWorld
let x: Annotation
let closing: Promise<boolean> | undefined
const phase = () => useReaderStore.getState().tabs[p]?.closing

beforeEach(() => {
  w = beginReceiptWorld()
  x = w.insertAnnotation(p, '原文')
  w.seedTabs([{ paperId: p, annotations: [x], instanceId: 'actions' }], p)
})
afterEach(async () => {
  if (closing !== undefined) {
    await act(async () => { chooseCloseTabDecision(p, false); await closing })
    closing = undefined
  }
  vi.restoreAllMocks()
  await w.dispose()
})

async function lose(mode: 'beforeMain' | 'afterMain'): Promise<void> {
  w.edit(x)
  w.setFaults({ [mode]: 2, annotationId: x.id, cancelDown: 6 })
  w.type('批注')
  await w.idle()
  expect(w.log.events).toEqual(['submit:1', 'submit:1'])
  expect(w.unsettledIntents()).toBe(true)
  expect(w.sqlWrites(x.id)).toBe(mode === 'afterMain' ? 1 : 0)
}

function textarea(): HTMLTextAreaElement {
  const el = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="批注内容"]')
  if (el === null) throw new Error('没有找到批注编辑器')
  return el
}

async function localKey(key: string): Promise<void> {
  act(() => { textarea().dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true, cancelable: true })) })
  await w.drain()
}

async function deleteWithButton(blur: boolean): Promise<void> {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
  try {
    const button = document.querySelector<HTMLButtonElement>('button[aria-label="删除"]')
    if (button === null || button.disabled) throw new Error('删除按钮不可用')
    if (blur) act(() => { textarea().dispatchEvent(new FocusEvent('focusout', { bubbles: true })) })
    act(() => { button.click() })
    await w.drain()
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(confirm).toHaveBeenCalledWith('删除这条标注？')
  } finally { confirm.mockRestore() }
}

describe('结果仍待确认时不冒充已保存', () => {
  it.each(['beforeMain', 'afterMain'] as const)('关页 %s：核不清则留页，重试确认后才显示自动保存后果，取消保留历史', async (mode) => {
    await lose(mode)
    act(() => { closing = requestCloseTab(p) })
    await w.drain()
    expect(phase()?.phase).toBe('error')
    expect(phase()?.error).toContain('标注保存结果待确认')
    expect(w.log.submits.map((r) => r.requestId)).toEqual([1, 1])
    expect(w.log.cancels.map((r) => r.requestId)).toEqual([1])
    expect(w.textareaValue()).toBe('批注')
    expect(w.tab(p).unfinalized).toBe(true)
    w.recover()
    act(() => { chooseCloseTabDecision(p, 'retry') })
    await w.drain()
    expect(phase()?.phase).toBe('confirm')
    expect(w.sqlWrites(x.id)).toBe(1)
    expect(w.unsettledIntents()).toBe(false)
    expect(w.history().acknowledged).toBe(mode === 'afterMain' ? 1 : 2)
    expect(w.history().pastCommands).toEqual(['annotation-comment-save'])
    const before = w.history()
    await act(async () => { chooseCloseTabDecision(p, false); expect(await closing).toBe(false) })
    closing = undefined
    expect(w.history()).toEqual(before)
    expect(w.tab(p).unfinalized).toBe(true)
    expect(w.storeComment(p, x.id)).toBe('批注')
  })

  it('已离体：首次关页只呈报，用户选择重试才核实', async () => {
    await lose('afterMain')
    w.edit(null)
    await w.drain()
    expect(w.draft(x.id)?.comment).toBe('批注')
    w.recover()
    const previous = [...w.log.events]
    act(() => { closing = requestCloseTab(p) })
    await w.drain()
    expect(phase()?.phase).toBe('error')
    expect(phase()?.error).toContain('标注保存结果待确认')
    expect(w.log.events).toEqual(previous)
    act(() => { chooseCloseTabDecision(p, 'retry') })
    await w.drain()
    expect(phase()?.phase).toBe('confirm')
    expect(w.log.events.slice(previous.length)).toEqual(['cancel:1', 'submit:1', 'ack:1'])
    expect(w.history().pastIds).toEqual([w.log.submits[0]!.unitId])
    expect(w.sqlWrites(x.id)).toBe(1)
    expect(w.draft(x.id)).toBeNull()
  })

  it('局部 Ctrl+Z 核实失败不逆写；恢复后原单元完全抵消，Ctrl+Y 原位重挂', async () => {
    await lose('afterMain')
    const id = w.log.submits[0]!.unitId
    await localKey('z')
    expect(w.rowComment(x.id)).toBe('批注')
    expect(w.sqlWrites(x.id)).toBe(1)
    expect(w.textareaValue()).toBe('批注')
    expect(w.history().pastIds).toEqual([id])
    expect(w.canRedo(p, x.id)).toBe(false)
    expect(w.unsettledIntents()).toBe(true)
    w.recover()
    await localKey('z')
    expect(w.rowComment(x.id)).toBe('原文')
    expect(w.textareaValue()).toBe('原文')
    expect(w.history().pastIds).toEqual([])
    expect(w.history().futureIds).toEqual([])
    expect(w.unsettledIntents()).toBe(false)
    await localKey('y')
    expect(w.rowComment(x.id)).toBe('批注')
    expect(w.history().pastIds).toEqual([id])
    expect(w.history().futureIds).toEqual([])
    expect(w.log.submits.filter((r) => r.command === 'annotation-comment-save').map((r) => r.requestId)).toEqual([1, 1, 1])
  })

  it('框外批注顶已在主端提交但本篇未核清：不提前移栈，主动保存后可撤回', async () => {
    await lose('afterMain')
    const id = w.log.submits[0]!.unitId
    await act(async () => { await syncSnapshot() })
    expect(w.rendererVersion()).toBe(1)
    await act(async () => { expect(await runGlobalHistorySurface('undo')).toBe(false) })
    expect(w.rowComment(x.id)).toBe('批注')
    expect(w.history().pastIds).toEqual([id])
    expect(w.history().futureIds).toEqual([])
    expect(w.log.submits.map((r) => r.requestId)).toEqual([1, 1])
    w.recover()
    await w.pressCtrlS()
    expect(w.unsettledIntents()).toBe(false)
    expect(w.tab(p).unfinalized).toBe(false)
    await act(async () => { expect(await runGlobalHistorySurface('undo')).toBe(true) })
    expect(w.rowComment(x.id)).toBe('原文')
    expect(w.history().futureIds).toEqual([id])
  })

  it.each(['afterMain', 'beforeMain'] as const)('先失焦再删除 %s：无法核实不能删，保留原文和用户输入', async (mode) => {
    await lose(mode)
    await deleteWithButton(true)
    expect(w.log.submits.map((r) => r.requestId)).toEqual([1, 1])
    expect(w.rowComment(x.id)).toBe(mode === 'afterMain' ? '批注' : '原文')
    expect(w.textareaValue()).toBe('批注')
    expect(w.tab(p).unfinalized).toBe(true)
    expect(w.unsettledIntents()).toBe(true)
    expect(w.toastMessages()).toContain('标注保存结果待确认')
    w.recover()
    await w.saveClick()
    expect(w.sqlWrites(x.id)).toBe(1)
    expect(w.rowComment(x.id)).toBe('批注')
    expect(w.unsettledIntents()).toBe(false)
  })

  it.each(['afterMain', 'beforeMain'] as const)('直接删除 %s：先核原结果，不补交未达旧稿，删除单元保留真实前值', async (mode) => {
    await lose(mode)
    w.recover()
    await deleteWithButton(false)
    expect(w.log.cancels.map((record) => record.status)).toEqual([mode === 'afterMain' ? 'committed' : 'cancelled'])
    expect(w.log.submits.filter((r) => r.command === 'annotation-delete').map((r) => r.requestId)).toEqual([2])
    expect(w.sqlWrites(x.id)).toBe(mode === 'afterMain' ? 1 : 0)
    expect(w.rowComment(x.id)).toBeNull()
    expect(w.storeComment(p, x.id)).toBeNull()
    expect(w.unsettledIntents()).toBe(false)
    expect(w.history().acknowledged).toBe(2)
    const top = coordinator.getSnapshot(generation).past.at(-1)
    expect(top?.command).toBe('annotation-delete')
    const change = top?.forward as { annotation: Annotation }
    expect([change.annotation.id, change.annotation.comment]).toEqual([x.id, mode === 'afterMain' ? '批注' : '原文'])
  })
})

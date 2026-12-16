// @vitest-environment jsdom
/** F-UNDOHIST-02：核实中的原目标不能执行逆写，其他标注仍按真实栈顶操作。 */
import { act } from 'react'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { runGlobalHistorySurface } from '../../../src/renderer/app/topic-history/global-history-surface'
import { syncSnapshot } from '../../../src/renderer/shared/history/topic-history-client'
import { flushAnnotationDraft } from '../../../src/renderer/features/reader/interact/annotation-draft-registry'
import { beginReceiptWorld, type ReceiptWorld } from './reader-comment-receipt-world'
import type { Annotation } from '../../../src/shared/models/annotation'

let w: ReceiptWorld
let x: Annotation
let y: Annotation
const p = 'receipt-admission'

function undoDisabled(): boolean {
  const button = document.querySelector<HTMLButtonElement>('[data-testid="reader-toolbar-undo"]')
  if (button === null) throw new Error('阅读器工具栏撤销按钮缺席')
  return button.disabled
}

beforeEach(async () => {
  w = beginReceiptWorld()
  x = w.insertAnnotation(p, '甲')
  y = w.insertAnnotation(p, '乙')
  w.seedTabs([{ paperId: p, annotations: [x, y], instanceId: 'two' }], p)
  w.edit(x)
  w.setFaults({ afterMain: 2, annotationId: x.id, cancelDown: 5 })
  w.type('甲一')
  await w.idle()
  await act(async () => { await syncSnapshot() })
  expect(w.history().pastIds).toEqual([w.log.submits[0]!.unitId])
  expect(w.history().acknowledged).toBe(0)
})
afterEach(async () => { await w.dispose() })

it('主端已有单元仍需核实：同目标撤销按钮禁用，原号复领成功才启用', async () => {
  expect(undoDisabled()).toBe(true)
  expect(w.log.events).toEqual(['submit:1', 'submit:1'])
  w.recover()
  await w.saveClick()
  expect(w.history().acknowledged).toBe(1)
  expect(undoDisabled()).toBe(false)
  expect(w.sqlWrites(x.id)).toBe(1)
})

it('切目标先触发真实注册表立存再卸载：共享一次核实，不挡同篇另一标注的顶', async () => {
  let pending: Promise<unknown> | null = null
  act(() => { pending = flushAnnotationDraft(x.id) })
  w.edit(y)
  await act(async () => { await pending })
  await w.drain()
  expect(w.log.events).toEqual(['submit:1', 'submit:1', 'cancel:1'])
  expect(w.draft(x.id)?.comment).toBe('甲一')
  w.type('乙一')
  await w.idle()
  expect(w.history().pastIds).toHaveLength(2)
  expect(w.rowComment(y.id)).toBe('乙一')
  expect(undoDisabled()).toBe(false)
  await act(async () => { expect(await runGlobalHistorySurface('undo')).toBe(true) })
  expect(w.rowComment(y.id)).toBe('乙')
  expect(w.rowComment(x.id)).toBe('甲一')
  expect(w.history().pastIds).toEqual([w.log.submits[0]!.unitId])
  expect(undoDisabled()).toBe(true)
  expect(w.unsettledIntents()).toBe(true)
  expect(w.draft(x.id)?.comment).toBe('甲一')
  expect(w.tab(p).unfinalized).toBe(true)
})

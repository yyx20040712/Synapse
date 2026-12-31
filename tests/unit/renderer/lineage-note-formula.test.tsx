// @vitest-environment jsdom
/** [F-FOLDERFLOW-01 RW6.5] 选区只随原编辑交接；真实替换和框内撤销见同名真窗。 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  dbNote, failNextSubmit, forwardSubmits, holdMain, releaseMain, seedNote, setupEdgeScope,
  show, snap, teardownEdgeScope
} from './w9-edge-scope-fixture'
import { setQuitClosing } from '../../../src/renderer/app/quit-closing-gate'
import { LineageFloatingNotes } from '../../../src/renderer/features/lineage/LineageFloatingNotes'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { fireLineageNoteIdleCommit, noteDraftSnapshot, setNoteDraftSnapshot } from '../../../src/renderer/features/lineage/lineage-note-draft'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
const source = '水💧\\(x_1\\)\r\n再看\\(x_1\\)尾注'
const visibleSource = source.replace('\r\n', '\n')
const start = visibleSource.lastIndexOf('x_1')
const next = String.raw`甲稿\[Q=A v\]`
let host: HTMLDivElement
let root: Root
const row = (id: string) => host.querySelector<HTMLElement>(`.tl-note[data-note-id="${id}"]`)!
const editor = () => host.querySelector<HTMLTextAreaElement>('.tl-note-input')
const commands = () => forwardSubmits().map(s => s.command)

beforeEach(async () => {
  await setupEdgeScope()
  seedNote('a', '原文')
  seedNote('b', source, 310, 40)
  show()
  host = document.createElement('div')
  host.className = 'tl-content'
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => root.render(<LineageFloatingNotes contentRef={{ current: host }} />))
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  setNoteDraftSnapshot(null)
  teardownEdgeScope()
})

function second(): HTMLButtonElement {
  const formulas = row('b').querySelectorAll<HTMLButtonElement>('.note-formula-edit')
  expect(formulas.length, '同一正文的两处同式').toBe(2)
  return formulas[1]!
}

async function press(target: Element): Promise<void> {
  await act(async () => {
    target.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }))
  })
}

async function input(text: string): Promise<void> {
  const field = editor()!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, text)
    field.dispatchEvent(new InputEvent('input', { bubbles: true }))
  })
}

function expectSecond(): void {
  const field = editor()!
  expect(field?.value).toBe(visibleSource)
  expect(document.activeElement === field).toBe(true)
  expect([field.selectionStart, field.selectionEnd]).toEqual([start, start + 3])
}

it('按下第二式只选中对应内串；真正离开后按正文仍在末尾续写，不改原串', async () => {
  const target = second()
  await press(target.closest('.note-formula-scroll')!)
  expect(editor() === null).toBe(true)
  await press(target)
  expectSecond()
  await act(async () => editor()!.blur())
  await press(row('b').querySelector('.tl-note-text')!)
  expect([editor()!.selectionStart, editor()!.selectionEnd]).toEqual([visibleSource.length, visibleSource.length])
  expect(dbNote('b')?.content).toBe(source)
  expect(commands()).toEqual([])
})

it.each(['接纳', '另选', '正文已变'] as const)('甲写入后再处理乙公式：%s', async outcome => {
  await press(row('a'))
  await input(next)
  const target = second()
  holdMain()
  await press(target)
  await vi.waitFor(() => expect(commands()).toEqual(['floating-note-edit']))
  expect(editor() === null).toBe(true)
  const other = document.createElement('button')
  host.appendChild(other)
  await act(async () => {
    if (outcome === '另选') other.focus()
    if (outcome === '正文已变') {
      useLineageStore.setState(s => ({ floatingNotes: s.floatingNotes.map(n => n.id === 'b' ? { ...n, content: '新正文' } : n) }))
    }
    releaseMain()
    expect(await useLineageStore.getState().awaitForwardWrite()).toBe(true)
  })
  if (outcome === '接纳') expectSecond()
  else expect(editor() === null).toBe(true)
  if (outcome === '另选') expect(document.activeElement === other).toBe(true)
  expect(dbNote('a')?.content).toBe(next)
  expect(snap().past.map(u => u.command)).toEqual(['floating-note-edit'])
})

it('按乙公式时甲失败：甲保留可复制原文，不派发第二写或开放乙', async () => {
  await press(row('a'))
  await input(next)
  failNextSubmit()
  await press(second())
  await vi.waitFor(() => expect(useLineageStore.getState().lastWriteError).toBe('Error: transport down'))
  const retained = row('a').querySelector<HTMLElement>('.tl-note-text')!
  expect(retained.textContent).toBe(next)
  expect(retained.style.userSelect).toBe('text')
  expect(host.querySelectorAll('.note-formula-edit, .tl-note-input').length).toBe(0)
  expect(dbNote('a')?.content).toBe('原文')
  expect(commands()).toEqual(['floating-note-edit'])
})

it('工具间切焦不清空原文；从工具真正离开才产生一次可撤销删除', async () => {
  await press(row('a'))
  await input('')
  const buttons = host.querySelectorAll<HTMLButtonElement>('.note-formula-tools button')
  expect(buttons.length).toBeGreaterThan(1)
  await act(async () => buttons[0]!.focus())
  await act(async () => buttons[1]!.focus())
  expect(editor()?.value).toBe('')
  expect(commands()).toEqual([])
  await act(async () => buttons[1]!.blur())
  expect(commands()).toEqual(['floating-note-remove'])
  expect(dbNote('a') === null).toBe(true)
  expect(snap().past.map(u => u.command)).toEqual(['floating-note-remove'])
})

it('组词和退出冻结时不执行插入；命令未接收时保留原选区', async () => {
  await press(second())
  const field = editor()!
  const fraction = host.querySelectorAll<HTMLButtonElement>('.note-formula-tools button')[2]!
  const insert = vi.fn(() => false)
  const original = Object.getOwnPropertyDescriptor(document, 'execCommand')
  Object.defineProperty(document, 'execCommand', { configurable: true, value: insert })
  try {
    act(() => { field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })) })
    act(() => fraction.click())
    act(() => { field.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })) })
    act(() => setQuitClosing(true))
    act(() => fraction.click())
    expect(insert).not.toHaveBeenCalled()
    act(() => setQuitClosing(false))
    act(() => fraction.click())
    expect(insert).toHaveBeenCalledTimes(1)
    expectSecond()
    expect(commands()).toEqual([])
  } finally {
    act(() => setQuitClosing(false))
    if (original) Object.defineProperty(document, 'execCommand', original)
    else Reflect.deleteProperty(document, 'execCommand')
  }
})

it('自身空闲写不重挂编辑框，后续新选区不被旧公式范围覆盖', async () => {
  await press(second())
  const field = editor()!
  await input(next)
  field.setSelectionRange(0, 1)
  holdMain()
  act(() => { expect(fireLineageNoteIdleCommit()).toBe(true) })
  await vi.waitFor(() => expect(commands()).toEqual(['floating-note-edit']))
  expect(editor() === field).toBe(true)
  await input(`${next}续`)
  field.setSelectionRange(1, 2)
  await act(async () => { releaseMain(); await useLineageStore.getState().awaitForwardWrite() })
  expect(editor() === field).toBe(true)
  expect([field.selectionStart, field.selectionEnd]).toEqual([1, 2])
  expect(noteDraftSnapshot()?.text).toBe(`${next}续`)
  expect(dbNote('b')?.content).toBe(next)
})

// @vitest-environment jsdom
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeAnnotation } from '../../utils/factories'
import { FragmentNotesList } from '../../../src/renderer/features/reader/panels/FragmentNotesList'
import { AnnotationPopups, type PopupTarget } from '../../../src/renderer/features/reader/view/AnnotationPopups'
import {
  clickUndo, idle, RECT, renderEditor, setupWorld, settle, teardownWorld, textarea, typeInto
} from './annotation-editor-units-world'

const source = '水💧\\(Q\\)\r\n另一次 \\(Q\\)'
const row = { ...makeAnnotation(source), quoteText: String.raw`所引原文 \(Q\)` }
const start = source.lastIndexOf('Q')
const target = { annotationId: row.id, source, inner: { start, end: start + 1 } }
let container: HTMLDivElement
let root: Root

beforeEach(() => {
  setupWorld()
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  teardownWorld()
})

function show(node: ReactNode): void {
  act(() => root.render(node))
}

function buttons(name: string): HTMLButtonElement[] {
  return [...document.querySelectorAll('button')].filter(button =>
    (button.getAttribute('aria-label') ?? button.textContent) === name)
}

function tool(label: string): HTMLButtonElement {
  const matches = buttons(label)
  expect(matches.length).toBe(1)
  return matches[0]!
}

function escape(input: HTMLTextAreaElement): void {
  act(() => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
}

describe('RW6.3 批注原编辑器', () => {
  it('弹层只在匹配标注和原文时选中指定的第二式，不重放，不将旧选区带到另一条', () => {
    const open = (editing: PopupTarget) => show(<AnnotationPopups
      menu={null} editing={editing} busy={false} setBusy={vi.fn()} setEditing={vi.fn()}
      setMenu={vi.fn()} onChanged={vi.fn()}
    />)
    const first = { annotation: row, rect: RECT, formulaTarget: target }
    open(first)
    const box = container.querySelector('textarea')!
    expect(document.activeElement === box).toBe(true)
    expect(box.value).toBe(source.replace('\r\n', '\n'))
    expect(box.selectionStart).toBe(box.value.lastIndexOf('Q'))
    expect(box.selectionEnd).toBe(box.selectionStart + 1)
    box.setSelectionRange(1, 1)
    open(first)
    expect(box.selectionStart).toBe(1)
    expect(box.selectionEnd).toBe(1)
    open({ ...first, annotation: { ...row, id: 'anno-2' } })
    const second = container.querySelector('textarea')!
    expect(second !== box).toBe(true)
    expect(second.selectionStart).toBe(second.selectionEnd)
    open({ ...first, annotation: { ...row, comment: `新${source}` } })
    const changed = container.querySelector('textarea')!
    expect(changed.value.startsWith('新')).toBe(true)
    expect(changed.selectionStart).toBe(changed.selectionEnd)
  })

  it('批注与工具之间移动不交稿，插入只改批注，Escape 失败保留原稿，重试才关闭', async () => {
    const cancel = vi.fn()
    const writes: string[] = []
    renderEditor({
      annotation: row, onCancel: cancel,
      onAutosave: async text => { writes.push(text); return writes.length > 1 }
    })
    const box = textarea()
    typeInto(box, '流量 Q')
    box.setSelectionRange(3, 4)
    const insert = tool('插入分式')
    act(() => insert.focus())
    await settle()
    expect(writes.length).toBe(0)
    act(() => insert.click())
    const next = String.raw`流量 \(\frac{Q}{}\)`
    expect(box.value).toBe(next)
    expect(box.selectionStart).toBe(next.indexOf('{}') + 1)
    expect(document.activeElement === box).toBe(true)
    expect(writes.length).toBe(0)
    escape(box)
    await settle()
    expect(writes).toEqual([next])
    expect(cancel.mock.calls.length).toBe(0)
    expect(textarea().value).toBe(next)
    expect(document.querySelector('[data-testid="annotation-editor"]')?.getAttribute('data-save-state')).toBe('failed')
    escape(box)
    await settle()
    expect(writes).toEqual([next, next])
    expect(cancel.mock.calls.length).toBe(1)
  })

  it('组词时点工具不替换，结束后插入、空闲写、框内撤销沿用原正文', async () => {
    const { onAutosave } = renderEditor({ annotation: makeAnnotation('甲') })
    const box = textarea()
    box.setSelectionRange(0, 1)
    const insert = tool('插入独立公式')
    act(() => { box.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })) })
    act(() => insert.click())
    expect(box.value).toBe('甲')
    act(() => { box.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })) })
    act(() => insert.click())
    expect(box.value).toBe(String.raw`\[甲\]`)
    await idle()
    expect(onAutosave.mock.calls.map(call => call[0])).toEqual([String.raw`\[甲\]`])
    await clickUndo()
    expect(box.value).toBe('甲')
  })
})

describe('RW6.3 片段摘要', () => {
  it('引文用 Ctrl＋左键定位，相同界符只排批注，公式操作给出完整原串范围且不触发第二次定位', () => {
    const locate = vi.fn()
    const edit = vi.fn()
    show(<FragmentNotesList annotations={[row]} onLocate={locate} onEditFormula={edit} />)
    const link = container.querySelector('button')!
    expect(link.textContent).toContain(row.quoteText)
    expect(container.querySelector('button button') === null).toBe(true)
    act(() => { link.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true })) })
    expect(locate.mock.calls).toEqual([[row.id]])
    const parts = buttons('编辑公式：\\(Q\\)')
    expect(parts.length).toBe(2)
    act(() => parts[1]!.click())
    expect(edit.mock.calls).toEqual([[target]])
    expect(locate.mock.calls.length).toBe(1)
    show(<FragmentNotesList annotations={[row]} onLocate={locate} />)
    expect(buttons('编辑公式：\\(Q\\)').length).toBe(0)
    expect(container.querySelectorAll('.note-formula-scroll').length).toBe(2)
  })

  it('未接编辑请求时，Ctrl＋左键点击只读公式及排版失败的原串都定位原片段', async () => {
    const locate = vi.fn()
    const item = { ...row, comment: String.raw`\(Q\) 以及 \(\unknown{Q}\)` }
    show(<FragmentNotesList annotations={[item]} onLocate={locate} />)
    await act(async () => { await vi.dynamicImportSettled() })
    const math = container.querySelector('.note-formula-math .katex-html')
    const raw = container.querySelectorAll('.note-formula-scroll')[1]?.firstElementChild
    expect(math?.textContent).toContain('Q')
    expect(raw?.textContent).toBe(String.raw`\(\unknown{Q}\)`)
    for (const part of [math, raw]) {
      locate.mockClear()
      act(() => { part!.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true })) })
      expect(locate.mock.calls).toEqual([[row.id]])
    }
  })

  it('截断前先识别完整公式，摘要不留半式，展开再折叠不定位；普通文仍按原长度截断', () => {
    const before = '测'.repeat(56)
    const formula = String.raw`\[\frac{Q}{A}\]`
    const long = { ...row, comment: `${before}${formula}尾注` }
    const locate = vi.fn()
    show(<FragmentNotesList annotations={[long]} onLocate={locate} />)
    expect(container.textContent).toContain(`${before}…`)
    expect(container.querySelectorAll('.note-formula-scroll').length).toBe(0)
    act(() => tool('展开批注').click())
    expect(container.textContent).toContain('尾注')
    expect(container.querySelectorAll('.note-formula-block').length).toBe(1)
    act(() => tool('收起批注').click())
    expect(container.textContent?.includes('尾注')).toBe(false)
    expect(locate.mock.calls.length).toBe(0)
    show(<FragmentNotesList annotations={[{ ...row, comment: `${before}\r\nabcdef` }]} onLocate={locate} />)
    expect(container.textContent).toContain(`${before} abc…`)
    expect(buttons('展开批注').length).toBe(0)
  })
})

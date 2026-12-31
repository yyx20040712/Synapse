// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeAnnotation } from '../../utils/factories'
import { FragmentNotesList } from '../../../src/renderer/features/reader/panels/FragmentNotesList'
import { LineageSideFragments } from '../../../src/renderer/features/lineage/LineageSideFragments'

const stub = makeApiStub({ reader: { listAnnotations: vi.fn() } })
const source = String.raw`水量 \(Q\) 和 \(Q\) 以及 \(\unknown{Q}\)`
const row = { ...makeAnnotation(source), quoteText: String.raw`流速 \(v\)` }
let host: HTMLDivElement
let root: Root

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

function mouse(node: Element, ctrlKey = false, button = 0, type = 'click'): void {
  act(() => { node.dispatchEvent(new MouseEvent(type, { button, ctrlKey, bubbles: true, detail: 1 })) })
}

function key(node: EventTarget, value: string, repeat = false): void {
  act(() => { node.dispatchEvent(new KeyboardEvent('keydown', { key: value, bubbles: true, repeat })) })
}

for (const surface of ['阅读器', '图侧']) {
  async function render(comment = source) {
    const locate = vi.fn()
    const edit = vi.fn()
    const annotation = { ...row, comment }
    stub.reader.listAnnotations.mockResolvedValue({ ok: true, data: [annotation] })
    await act(async () => root.render(surface === '阅读器'
      ? <FragmentNotesList annotations={[annotation]} onLocate={locate} onEditFormula={edit} />
      : <LineageSideFragments paperId={row.paperId} onLocate={a => locate(a.id)} onEditFormula={(target, origin) => {
        expect(origin).toEqual(annotation)
        edit(target)
      }} />))
    await act(async () => { await vi.dynamicImportSettled() })
    const item = host.querySelector(`[data-fragment-id="${row.id}"]`)!
    const button = item.querySelector('button')!
    expect(button.textContent).toContain(row.quoteText)
    return { locate, edit, item, button }
  }

  describe(`UI04 ${surface}片段`, () => {
    it('普通单击、双击、非左键都不跳；页码、引文、正文和条目留白各用 Ctrl＋左键定位一次', async () => {
      const { locate, edit, item, button } = await render('普通判断')
      mouse(button)
      mouse(button, false, 0, 'dblclick')
      mouse(button, true, 1)
      expect(locate.mock.calls.length).toBe(0)
      for (const text of ['p.1 · 高亮', row.quoteText, '普通判断']) {
        const part = Array.from(button.querySelectorAll('span')).find(el => el.textContent === text)
        mouse(part!, true)
      }
      mouse(item, true)
      expect(locate.mock.calls).toEqual([[row.id], [row.id], [row.id], [row.id]])
      expect(edit.mock.calls.length).toBe(0)
    })

    it('Ctrl＋左键覆盖排版和回显原文；普通点第二式只选它，不触发条目 Enter 或二次跳转', async () => {
      const { locate, edit, item, button } = await render()
      expect(item.querySelector('button button') === null).toBe(true)
      const parts = item.querySelectorAll('button[aria-label^="编辑公式"]')
      expect(parts.length).toBe(3)
      const math = parts[1]!.querySelector('.katex-html')!
      expect(math.textContent).toContain('Q')
      expect(parts[2]!.textContent).toBe(String.raw`\(\unknown{Q}\)`)
      mouse(math, true)
      mouse(parts[2]!, true)
      mouse(item.querySelector('.note-formula-preview')!, true)
      expect(locate.mock.calls).toEqual([[row.id], [row.id], [row.id]])
      expect(edit.mock.calls.length).toBe(0)
      mouse(math)
      const start = source.indexOf('Q', source.indexOf('Q') + 1)
      expect(edit.mock.calls).toEqual([[{ annotationId: row.id, source, inner: { start, end: start + 1 } }]])
      key(parts[1]!, 'Enter')
      key(button, ' ')
      key(button, 'Enter', true)
      expect(locate.mock.calls.length).toBe(3)
      key(button, 'Enter')
      expect(locate.mock.calls.length).toBe(4)
    })

    it('独立展开控件不回查，选中文字后松手不编辑或跳转，展开后的公式仍按完整原串定位', async () => {
      const comment = '甲'.repeat(58) + String.raw`\(ABC\)尾注`
      const { locate, edit, item } = await render(comment)
      const expand = item.querySelector('button[aria-expanded]')!
      expect(expand?.textContent).toBe('展开批注')
      mouse(expand, true)
      expect(item.textContent).toContain('尾注')
      const formula = item.querySelector('button[aria-label^="编辑公式"]')!
      const selection = window.getSelection()!
      selection.selectAllChildren(formula)
      mouse(formula)
      mouse(formula, true)
      selection.removeAllRanges()
      expect(locate.mock.calls.length).toBe(0)
      expect(edit.mock.calls.length).toBe(0)
      mouse(formula, true)
      expect(locate.mock.calls).toEqual([[row.id]])
      mouse(formula)
      expect(edit.mock.calls).toEqual([[{ annotationId: row.id, source: comment, inner: { start: 60, end: 63 } }]])
      mouse(expand)
      expect(item.textContent?.includes('尾注')).toBe(false)
      expect(locate.mock.calls.length).toBe(1)
    })
  })

  // RW3 引文摘要与全文（UI04/V08j）：长引文收起显示原始前 60 码元单行化摘要加省略号，
  // 短引文直接输出原文；展开按钮以 aria-controls 关联原文 span。与批注开合和条目
  // 定位互不影响，重挂默认收起。DOM 断言只取标量，先存在性断言再操作。
  describe(`RW3 ${surface}引文摘要与全文`, () => {
    const OVER = '乙'.repeat(61)

    async function mount(items: Array<{ id: string; quoteText: string; comment: string; startOffset: number }>) {
      const locate = vi.fn()
      const annotations = items.map(part => ({ ...makeAnnotation(), ...part }))
      stub.reader.listAnnotations.mockResolvedValue({ ok: true, data: annotations })
      await act(async () => root.render(surface === '阅读器'
        ? <FragmentNotesList annotations={annotations} onLocate={id => locate(id)} />
        : <LineageSideFragments paperId={annotations[0]!.paperId} onLocate={a => locate(a.id)} />))
      await act(async () => { await vi.dynamicImportSettled() })
      const rows = new Map(annotations.map(a => [a.id, host.querySelector(`[data-fragment-id="${a.id}"]`)!]))
      return { locate, annotations, rows }
    }

    function control(row: Element, name: string): HTMLButtonElement | undefined {
      return Array.from(row.querySelectorAll<HTMLButtonElement>('button[aria-expanded]')).find(b => b.textContent === name)
    }

    /** 存在性断言后再操作：缺控件时给出清晰的断言失败，不落到 TypeError。 */
    function needControl(row: Element, name: string): HTMLButtonElement {
      const found = control(row, name)
      expect(found === undefined).toBe(false)
      return found!
    }

    function spanOf(main: Element, text: string): Element | undefined {
      return Array.from(main.querySelectorAll('span')).find(el => el.textContent === text)
    }

    function locateButton(row: Element): HTMLButtonElement {
      return row.querySelector(':scope > button[aria-keyshortcuts]')!
    }

    it('60 边界：60 码元按原文直出且无控件，61 码元摘要有省略号，控件与定位按钮平级', async () => {
      const { locate, rows } = await mount([
        { id: 'rw3-fit', quoteText: '乙'.repeat(60), comment: '整条批注', startOffset: 1 },
        { id: 'rw3-over', quoteText: OVER, comment: '超长批注', startOffset: 2 }
      ])
      const fit = rows.get('rw3-fit')!
      expect(control(fit, '展开引文') === undefined).toBe(true)
      const fitSpan = spanOf(locateButton(fit), '乙'.repeat(60))
      expect(fitSpan === undefined).toBe(false)
      expect(fitSpan!.className.includes('truncate')).toBe(false)
      expect(fitSpan!.className.includes('break-words')).toBe(true)
      expect(fitSpan!.className.includes('whitespace-pre-wrap')).toBe(true)

      const over = rows.get('rw3-over')!
      const main = locateButton(over)
      const expand = needControl(over, '展开引文')
      expect(expand.getAttribute('aria-expanded')).toBe('false')
      expect(main.contains(expand)).toBe(false)
      expect(expand.parentElement === over).toBe(true)
      expect(expand.className.includes('fragment-expand')).toBe(true)
      const summary = spanOf(main, '乙'.repeat(60) + '…')
      expect(summary === undefined).toBe(false)
      expect(summary!.className.includes('truncate')).toBe(false)

      mouse(expand)
      expect(expand.getAttribute('aria-expanded')).toBe('true')
      expect(control(over, '展开引文') === undefined).toBe(true)
      const full = spanOf(main, OVER)
      expect(full === undefined).toBe(false)
      expect(full!.className.includes('whitespace-pre-wrap')).toBe(true)
      expect(full!.className.includes('break-words')).toBe(true)
      mouse(needControl(over, '收起引文'))
      expect(spanOf(main, OVER) === undefined).toBe(true)
      expect(spanOf(main, '乙'.repeat(60) + '…') === undefined).toBe(false)
      expect(locate.mock.calls.length).toBe(0)
    })

    it('空白与公式原文：折叠摘要单行化加省略号，展开逐字等于原文且不排公式', async () => {
      const raw = '甲'.repeat(70) + '\n乙行  ' + String.raw`\(Q\)` + ' 不排版'
      const { locate, rows } = await mount([{ id: 'rw3-ws', quoteText: raw, comment: '自己的批注', startOffset: 3 }])
      const row = rows.get('rw3-ws')!
      const main = locateButton(row)
      expect(row.querySelectorAll('.katex').length).toBe(0)
      expect(row.querySelectorAll('button[aria-label^="编辑公式"]').length).toBe(0)
      expect(spanOf(main, '甲'.repeat(60) + '…') === undefined).toBe(false)

      mouse(needControl(row, '展开引文'))
      const full = spanOf(main, raw)
      expect(full === undefined).toBe(false)
      expect(full!.textContent).toBe(raw)
      expect(row.querySelectorAll('.katex').length).toBe(0)
      mouse(needControl(row, '收起引文'))
      expect(spanOf(main, raw) === undefined).toBe(true)
      expect(locate.mock.calls.length).toBe(0)
    })

    it('双条目互不影响，批注开合独立；Ctrl 按控件不回查，按展开全文仍定位', async () => {
      const quoteA = '丙'.repeat(61)
      const commentA = '甲'.repeat(58) + String.raw`\(ABC\)尾注`
      const { locate, rows } = await mount([
        { id: 'rw3-a', quoteText: quoteA, comment: commentA, startOffset: 4 },
        { id: 'rw3-b', quoteText: '短引文', comment: '短批注', startOffset: 5 }
      ])
      const a = rows.get('rw3-a')!
      const b = rows.get('rw3-b')!
      const note = needControl(a, '展开批注')
      expect(note.getAttribute('aria-expanded')).toBe('false')
      expect(control(b, '展开引文') === undefined).toBe(true)

      mouse(needControl(a, '展开引文'), true)
      const quoteCtl = needControl(a, '收起引文')
      expect(quoteCtl.getAttribute('aria-expanded')).toBe('true')
      expect(locate.mock.calls.length).toBe(0)

      const main = locateButton(a)
      const fullSpan = spanOf(main, quoteA)
      expect(fullSpan === undefined).toBe(false)
      mouse(fullSpan!, true)
      expect(locate.mock.calls).toEqual([['rw3-a']])
      expect(quoteCtl.getAttribute('aria-expanded')).toBe('true')

      mouse(note)
      expect(note.getAttribute('aria-expanded')).toBe('true')
      expect(a.textContent!.includes('尾注')).toBe(true)
      expect(quoteCtl.getAttribute('aria-expanded')).toBe('true')

      mouse(quoteCtl)
      expect(needControl(a, '展开引文').getAttribute('aria-expanded')).toBe('false')
      expect(note.getAttribute('aria-expanded')).toBe('true')
      expect(a.textContent!.includes('尾注')).toBe(true)

      mouse(note, true)
      expect(locate.mock.calls.length).toBe(1)
      expect(note.getAttribute('aria-expanded')).toBe('false')
      expect(a.textContent!.includes('尾注')).toBe(false)
      expect(needControl(a, '展开引文').getAttribute('aria-expanded')).toBe('false')

      mouse(locateButton(b), true)
      expect(locate.mock.calls).toEqual([['rw3-a'], ['rw3-b']])
    })

    it('重挂后引文默认收起', async () => {
      const item = { id: 'rw3-rm', quoteText: '丁'.repeat(61), comment: '重挂批注', startOffset: 6 }
      const { rows } = await mount([item])
      mouse(needControl(rows.get('rw3-rm')!, '展开引文'))
      expect(needControl(rows.get('rw3-rm')!, '收起引文').getAttribute('aria-expanded')).toBe('true')

      stub.reader.listAnnotations.mockResolvedValue({ ok: true, data: [] })
      await act(async () => root.render(surface === '阅读器'
        ? <FragmentNotesList annotations={[]} onLocate={() => {}} />
        : <LineageSideFragments paperId="paper-1-empty" onLocate={() => {}} />))
      await act(async () => { await vi.dynamicImportSettled() })

      const again = [{ ...makeAnnotation(), ...item }]
      stub.reader.listAnnotations.mockResolvedValue({ ok: true, data: again })
      await act(async () => root.render(surface === '阅读器'
        ? <FragmentNotesList annotations={again} onLocate={() => {}} />
        : <LineageSideFragments paperId="paper-1" onLocate={() => {}} />))
      await act(async () => { await vi.dynamicImportSettled() })

      const row = host.querySelector(`[data-fragment-id="${item.id}"]`)!
      const ctl = needControl(row, '展开引文')
      expect(ctl.getAttribute('aria-expanded')).toBe('false')
      expect(spanOf(locateButton(row), '丁'.repeat(60) + '…') === undefined).toBe(false)
      expect(spanOf(locateButton(row), '丁'.repeat(61)) === undefined).toBe(true)
    })

    it('短引文直接输出原文并保留换行空白，没有展开控件和省略号', async () => {
      const raw = '甲行\n乙行  丙行'
      const { locate, rows } = await mount([{ id: 'rw3-sn', quoteText: raw, comment: '自己的短批注', startOffset: 7 }])
      const row = rows.get('rw3-sn')!
      expect(control(row, '展开引文') === undefined).toBe(true)
      expect(control(row, '收起引文') === undefined).toBe(true)
      const span = spanOf(locateButton(row), raw)
      expect(span === undefined).toBe(false)
      expect(span!.textContent).toBe(raw)
      expect(span!.className.includes('whitespace-pre-wrap')).toBe(true)
      expect(span!.className.includes('break-words')).toBe(true)
      expect(locate.mock.calls.length).toBe(0)
    })

    it('aria-controls 指向当前显示的摘要或全文；同一列表两条长引文各自独立', async () => {
      const qa = '甲'.repeat(61)
      const qb = '乙'.repeat(61)
      const { locate, rows } = await mount([
        { id: 'rw3-id-a', quoteText: qa, comment: '甲批注', startOffset: 8 },
        { id: 'rw3-id-b', quoteText: qb, comment: '乙批注', startOffset: 9 }
      ])
      const a = rows.get('rw3-id-a')!
      const b = rows.get('rw3-id-b')!
      const ea = needControl(a, '展开引文')
      const eb = needControl(b, '展开引文')
      const idA = ea.getAttribute('aria-controls') ?? ''
      const idB = eb.getAttribute('aria-controls') ?? ''
      expect(idA.length > 0).toBe(true)
      expect(idB.length > 0).toBe(true)
      const sa = document.getElementById(idA)
      const sb = document.getElementById(idB)
      expect(sa === null).toBe(false)
      expect(sb === null).toBe(false)
      expect(a.contains(sa!)).toBe(true)
      expect(b.contains(sb!)).toBe(true)
      expect(sa === sb).toBe(false)
      expect(sa!.textContent).toBe('甲'.repeat(60) + '…')
      expect(sb!.textContent).toBe('乙'.repeat(60) + '…')
      expect(eb.getAttribute('aria-expanded')).toBe('false')

      mouse(ea)
      expect(document.getElementById(idA) === sa).toBe(true)
      expect(sa!.textContent).toBe(qa)
      expect(ea.getAttribute('aria-expanded')).toBe('true')
      expect(eb.getAttribute('aria-expanded')).toBe('false')
      expect(sb!.textContent).toBe('乙'.repeat(60) + '…')

      mouse(needControl(a, '收起引文'))
      expect(sa!.textContent).toBe('甲'.repeat(60) + '…')
      expect(eb.getAttribute('aria-expanded')).toBe('false')
      expect(locate.mock.calls.length).toBe(0)
    })
  })
}

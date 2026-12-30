// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeAnnotation, makeTab, mkItem } from '../../utils/factories'
import { stubRectOf } from '../../utils/geometry'
import { clearInterleavedPages, makePage, type PageSlot } from './selection-interleaved-fixture'
import { selectionText } from '../../../src/renderer/features/reader/interact/selection-effective-range'
import { beginPageText } from '../../../src/renderer/features/reader/interact/selection-page-context'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { AnnotationLayer } from '../../../src/renderer/features/reader/view/AnnotationLayer'

makeApiStub({ reader: {} })
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

afterEach(() => {
  useReaderStore.setState({ tabs: {}, activeId: null, order: [] })
  clearInterleavedPages()
})

/** 字高 10，行距 14。页项不带 hasEOL；行首、行尾只看这次选择中的相邻文字。 */
function line(text: string, top: number, left = 40, width = 100): PageSlot {
  return {
    text, item: { ...mkItem(text, left, 784 - top), width },
    box: { top, bottom: top + 10, left, right: left + width }
  }
}

function select(slots: PageSlot[]) {
  const page = makePage(false, { slots })
  const sel = window.getSelection()!
  const last = slots.at(-1)!.text
  sel.setBaseAndExtent(page.spans.get(slots[0]!.text)!, 0, page.spans.get(last)!, last.length)
  return { ...page, sel }
}

it('D7 同一个原段内按行处理词界、既有空白和连字符，只在自然折行去掉软连字符', () => {
  const { sel, paint, pending } = select([
    line('River flow', 40), line('increases  ', 54), line('in well-', 68), line('known distri\u00ad', 82),
    line('bution.', 96), line('Soft\u00adhyphen', 120), line('stays.', 134)
  ])
  expect(selectionText(sel)).toBe('River flowincreases  in well-known distri\u00adbution.Soft\u00adhyphenstays.')
  expect(selectionText(sel, 'clipboard')).toBe('River flow increases  in well-known distribution.\nSoft\u00adhyphen stays.')
  expect(paint).not.toHaveBeenCalled()
  expect(pending).not.toHaveBeenCalled()
})

it('D7 中文连写、开闭标点旁不添空格，同一行多个文字项不拆词', () => {
  const { sel } = select([
    line('水位', 40), line('上升。', 54), line('The (', 78), line('mea', 92, 40, 20),
    line('sure', 92, 60, 20), line(') result,', 106), line('however', 120)
  ])
  expect(selectionText(sel, 'clipboard')).toBe('水位上升。\nThe (measure) result, however')
})

it('D7 行内公式的括号和零宽组合符升高，仍保留公式前的分段和后面的英文词界', () => {
  // 字形属于第二行，文字层却把括号和组合符单列在其上方。组合符贴住前一个字。
  const mark = '\u20d2\u20d2'
  const { sel, spans } = select([
    line('Model', 40), line('Let A = ', 66, 40, 38), line('[', 55, 79, 4),
    line('q', 66, 85, 8), line(mark, 54, 92, 0), line(' ', 66, 93, 3),
    line('v', 66, 96, 8), line(']', 55, 103, 4), line(' for each', 66, 109, 43), line('sample.', 80)
  ])
  spans.get(mark)!.parentElement!.dir = 'ltr'
  expect(selectionText(sel)).toBe('ModelLet A = [q\u20d2\u20d2 v] for eachsample.')
  expect(selectionText(sel, 'clipboard')).toBe('Model\nLet A = [q\u20d2\u20d2 v] for each sample.')
})

it('D7 只归并夹在同行实字间的附属符号，错位括号和普通逆行仍整笔退回原串', () => {
  function copy(text: string, x: number) {
    const { sel } = select([
      line('Compute f', 54, 40, 50), line(text, 43, x, 4), line('x) before', 54, 96, 50), line('use.', 68)
    ])
    return selectionText(sel, 'clipboard')
  }
  expect([copy('(', 91), copy('(', 130), copy('t', 91)]).toEqual([
    'Compute f(x) before use.', 'Compute f(x) beforeuse.', 'Compute ftx) beforeuse.'
  ])
})

it('D7 缺少中间文字的版面时完整保留原串，换层后只按新行界复制', () => {
  const slots = [line('first', 40), line('second', 54), line('third', 68), line('last', 82)]
  const old = select(slots)
  stubRectOf(old.spans.get('third')!.parentElement!, { left: 0, right: 0, top: 0, bottom: 0 })
  expect(selectionText(old.sel, 'clipboard')).toBe('firstsecondthirdlast')
  old.root.remove()
  const next = select(slots)
  expect(selectionText(next.sel, 'clipboard')).toBe('first second third last')
})

it('D7 菜单点击时核实页层和保存的上下文；未就绪或失配不重新搜索也不借用上次排版', async () => {
  const { root, layer } = makePage(false, { slots: [line('River flow', 40), line('increases.', 54)] })
  const row = { ...makeAnnotation(), quoteText: 'flowincreases', startOffset: 6, endOffset: 19, prefixText: 'River ', suffixText: '.' }
  const id = row.paperId
  const tab = makeTab(id, { instanceId: 'current', annotations: [row] })
  useReaderStore.setState({ tabs: { [id]: tab }, activeId: id, order: [id] })
  const host = document.createElement('div')
  document.body.appendChild(host)
  const view = createRoot(host)
  const writeText = vi.fn(async (_text: string) => {})
  const old = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
  async function copy(prefixText: string) {
    await act(async () => {
      view.render(<AnnotationLayer annotations={[{ ...row, prefixText }]} page={0} pageRoot={root} onChanged={() => {}} />)
    })
    act(() => host.querySelector<HTMLElement>('[data-testid="annotation-rect"]')!.click())
    const button = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-testid="annotation-menu"] button'))
      .find(b => b.textContent === '复制引文')!
    act(() => button.click())
  }
  try {
    await copy(row.prefixText)
    const ready = beginPageText(layer)
    await copy(row.prefixText)
    act(ready)
    await copy('Other ')
    expect(writeText.mock.calls.map(([text]) => text)).toEqual(['flow increases', 'flowincreases', 'flowincreases'])
  } finally {
    act(() => view.unmount())
    if (old) Object.defineProperty(navigator, 'clipboard', old)
    else Reflect.deleteProperty(navigator, 'clipboard')
  }
})

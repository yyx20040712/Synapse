// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NoteFormulaPreview } from '../../../src/renderer/shared/NoteFormulaPreview'
import type { Span } from '../../../src/renderer/shared/note-formula'

let host: HTMLDivElement
let root: Root
const fonts = Object.getOwnPropertyDescriptor(document, 'fonts')

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  if (fonts) Object.defineProperty(document, 'fonts', fonts)
  else Reflect.deleteProperty(document, 'fonts')
  vi.unstubAllGlobals()
})

function show(source: string, onEdit?: (inner: Span) => void) {
  act(() => root.render(<NoteFormulaPreview source={source} onEdit={onEdit} />))
}

async function settle() {
  await act(async () => { await vi.dynamicImportSettled() })
}

function delayFonts() {
  let release!: () => void
  const ready = new Promise<void>(resolve => { release = resolve })
  const read = vi.fn(() => ready)
  Object.defineProperty(document, 'fonts', { configurable: true, value: { get ready() { return read() } } })
  return { release, read }
}

describe('D9 笔记公式共享预览', () => {
  it('先显示当前原串，再排版行内和独立公式；只读面不生成编辑按钮', async () => {
    const source = String.raw`流量 \(Q=A v\)，单位 \(\mathrm{m^3/s}\)。
\[Q=\frac{1}{n} A R^{2/3} S^{1/2}\]`
    show(source)
    expect(host.textContent).toBe(source)
    await settle()
    expect(host.querySelectorAll('math').length).toBe(3)
    expect(host.querySelector('.katex-display math annotation')?.textContent).toBe(String.raw`Q=\frac{1}{n} A R^{2/3} S^{1/2}`)
    expect(host.querySelectorAll('button').length).toBe(0)
    expect(host.textContent).toContain('，单位 ')
  })

  it('普通正文只解码界符，不加载排版字体、不解释金额、裸命令或 HTML', async () => {
    const { read } = delayFonts()
    show(String.raw`\\(x\\) 和 \\[x\\]；$5、$x$、\alpha、A\\B <img src=x>。`)
    await settle()
    expect(host.textContent).toBe(String.raw`\(x\) 和 \[x\]；$5、$x$、\alpha、A\\B <img src=x>。`)
    expect(host.querySelectorAll('img, math').length).toBe(0)
    expect(read).not.toHaveBeenCalled()
  })

  it('拒绝、超限和残式逐字保留，后文独立排版，不创建外链或错误标记', async () => {
    const first = String.raw`\(50%+x\)\[\href{https://example.invalid}{x}\]\(\unknown{x}\)\(\frac{a}{b\)`
      + `\\(${'{'.repeat(33)}x${'}'.repeat(33)}\\)` + String.raw`后文 \(残式：`
    show(first + String.raw`\(h_0\)。`)
    await settle()
    expect(host.textContent?.startsWith(first)).toBe(true)
    expect(host.querySelectorAll('a, img, .katex-error, [href]').length).toBe(0)
    expect(host.querySelectorAll('math').length).toBe(1)
    expect(host.querySelector('math annotation')?.textContent).toBe('h_0')
    expect(host.textContent?.endsWith('。')).toBe(true)
  })

  it('同式按实际点中的原串定位，失败式也可编辑；不把点击送给外层', async () => {
    const edit = vi.fn()
    const outer = vi.fn()
    host.parentElement!.addEventListener('click', outer, { once: true })
    try {
      show(String.raw`水💧\(Q\)与\(Q\)\[50%+x\]`, edit)
      await settle()
      const buttons = host.querySelectorAll('button')
      expect(buttons.length).toBe(3)
      expect(buttons[1]?.getAttribute('aria-label')).toContain('Q')
      buttons[1]!.querySelector('.katex-html')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      buttons[2]!.click()
      expect(edit.mock.calls).toEqual([[{ start: 11, end: 12 }], [{ start: 16, end: 21 }]])
      expect(outer).not.toHaveBeenCalled()
    } finally {
      host.parentElement!.removeEventListener('click', outer)
    }
  })

  it('字体在途仍能按源码进入编辑；替换同一位置的正文后不发布旧式、不抢焦', async () => {
    const { read, release } = delayFonts()
    const edit = vi.fn()
    const input = document.createElement('textarea')
    document.body.appendChild(input)
    try {
      input.focus()
      show(String.raw`\(Q\)`, edit)
      await settle()
      expect(read).toHaveBeenCalled()
      host.querySelector('button')!.click()
      expect(edit.mock.calls).toEqual([[{ start: 2, end: 3 }]])
      show(String.raw`\(v\)`, edit)
      expect(host.textContent).toBe(String.raw`\(v\)`)
      await settle()
      release()
      await settle()
      expect(host.querySelector('math annotation')?.textContent).toBe('v')
      expect(host.textContent?.includes('Q')).toBe(false)
      expect(document.activeElement === input).toBe(true)
    } finally {
      input.remove()
    }
  })

  it('卸载后迟到的字体不再替换旧节点', async () => {
    const { release, read } = delayFonts()
    show(String.raw`\(Q\)`, vi.fn())
    await settle()
    expect(read).toHaveBeenCalled()
    const old = host.querySelector('button')!
    act(() => root.render(null))
    const before = old.textContent
    release()
    await settle()
    expect(old.textContent).toBe(before)
    expect(host.textContent).toBe('')
  })

  it('字体加载失败时不发布字形，整式仍可读可改', async () => {
    const ready = vi.fn(() => Promise.reject(new Error('font')))
    Object.defineProperty(document, 'fonts', { configurable: true, value: { get ready() { return ready() } } })
    const edit = vi.fn()
    show(String.raw`单位 \[h_0\]。`, edit)
    await settle()
    expect(ready).toHaveBeenCalled()
    expect(host.textContent).toBe(String.raw`单位 \[h_0\]。`)
    expect(host.querySelectorAll('math').length).toBe(0)
    host.querySelector('button')!.click()
    expect(edit.mock.calls).toEqual([[{ start: 5, end: 8 }]])
  })
})

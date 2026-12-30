// @vitest-environment jsdom
/**
 * [F-FOLDERFLOW-01 RW6.2] NoteFormulaTools 工具栏纯件单测。锁定契约：
 * - 只发插入与复制意图：onInsert 三类各发一次；缺失即只读面，无插入按钮，
 *   复制按钮保留（只读面仍能复制可见原文，不获得写权）。
 * - 复制公式：selection（调用方已换算到原串坐标）能唯一指认某一完整式时，
 *   写该式带界符的完整原串切片（复用 note-formula 切分，不经预览偏移）；
 *   式间文字、无选区、残式与空式都指认不到，按钮禁用，不误取相邻式。
 * - 复制全文原样写当前正文原串；不接管原生 copy 事件。
 * - mousedown preventDefault 不抢编辑器焦点（夹具五钮全部可操作——禁用
 *   控件在浏览器与 react-dom 委派层都不接收鼠标事件，无可抢焦点路径）；
 *   按钮原生可聚焦、中文可读名、全部 type=button。
 * - 失败沿用 ui-constants 的 CLIP_FAILED（同步异常与写入拒绝同路），不误报
 *   成功；成功静默（沿承 AnnotationPopups.copyQuote 双路径形态）。
 * React act 环境与挂载形态对齐 note-formula-preview.test.tsx 既有约定；
 * 提示出口经 vi.mock 截获，断言只传布尔或字符串标量。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NoteFormulaTools as Tools } from '../../../src/renderer/shared/NoteFormulaTools'
import { splitFormula } from '../../../src/renderer/shared/note-formula'
import { CLIP_FAILED } from '../../../src/renderer/shared/ui-constants'

const { toastCalls } = vi.hoisted(() => ({
  toastCalls: [] as Array<{ message: string; kind: string }>
}))

// 只截获提示出口（组件经 toast-store 弹现有错误文案），不碰真实队列
vi.mock('../../../src/renderer/shared/ui/toast-store', () => ({
  showToast: (message: string, kind?: string) => {
    toastCalls.push({ message, kind: kind ?? 'info' })
  }
}))

let root: Root | null = null
let host: HTMLDivElement | null = null

function mount(element: JSX.Element): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root?.render(element)
  })
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  toastCalls.length = 0
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
  Reflect.deleteProperty(navigator, 'clipboard')
  vi.unstubAllGlobals()
})

function stubClipboard(writeText: (text: string) => Promise<void>): void {
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
}

function buttons(): HTMLButtonElement[] {
  return Array.from(host?.querySelectorAll('button') ?? [])
}

function findButton(label: string): HTMLButtonElement | null {
  return buttons().find(
    (b) => (b.getAttribute('aria-label') ?? b.textContent ?? '').trim() === label
  ) ?? null
}

function click(label: string): void {
  const b = findButton(label)
  if (b === null) throw Error(`找不到按钮「${label}」`)
  act(() => {
    b.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  })
}

/** 排空微任务队列（clipboard 承诺结算、toast 分支已走完） */
async function flush(): Promise<void> {
  await act(async () => {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0)
    })
  })
}

describe('NoteFormulaTools 结构、可达与焦点', () => {
  it('外层容器 note-formula-tools，按钮全为 type=button 且带可读中文名称', () => {
    mount(<Tools source="正文" onInsert={() => {}} />)
    const outer = host?.firstElementChild
    expect(outer?.classList.contains('note-formula-tools')).toBe(true)
    const types = buttons().map((b) => b.getAttribute('type'))
    expect(types.length).toBe(5)
    expect(new Set(types)).toEqual(new Set(['button']))
    const labels = buttons().map((b) => (b.getAttribute('aria-label') ?? b.textContent ?? '').trim())
    expect(labels).toEqual(['插入行内公式', '插入独立公式', '插入分式', '复制公式', '复制全文'])
  })

  it('按钮 mousedown preventDefault，鼠标按下不抢编辑器焦点', () => {
    mount(<Tools source={String.raw`\(Q\)`} selection={{ start: 2, end: 3 }} onInsert={() => {}} />)
    const prevented = buttons().map((b) => {
      const ev = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
      act(() => {
        b.dispatchEvent(ev)
      })
      return ev.defaultPrevented
    })
    expect(prevented.length).toBe(5)
    expect(prevented).toEqual([true, true, true, true, true])
  })

  it('按钮原生可聚焦，键盘可达', () => {
    mount(<Tools source={String.raw`\(Q\)`} selection={{ start: 2, end: 3 }} onInsert={() => {}} />)
    const reachable = buttons().map((b) => {
      b.focus()
      return document.activeElement === b
    })
    expect(reachable.length).toBe(5)
    expect(reachable.every(Boolean)).toBe(true)
  })
})

describe('NoteFormulaTools 插入意图', () => {
  it('三个插入按钮分别发出 inline、block、fraction，一次点击一次', () => {
    const onInsert = vi.fn()
    mount(<Tools source="正文" onInsert={onInsert} />)
    click('插入行内公式')
    click('插入独立公式')
    click('插入分式')
    expect(onInsert.mock.calls).toEqual([['inline'], ['block'], ['fraction']])
  })

  it('onInsert 缺失为只读面：无插入按钮，复制按钮保留', () => {
    mount(<Tools source="正文" />)
    const insertCount = buttons().filter((b) =>
      (b.getAttribute('aria-label') ?? b.textContent ?? '').includes('插入')
    ).length
    expect(insertCount).toBe(0)
    expect(findButton('复制公式') !== null).toBe(true)
    expect(findButton('复制全文') !== null).toBe(true)
  })
})

describe('NoteFormulaTools 复制所选公式', () => {
  it('选中第二个同式的内串，复制带界符的完整原串', async () => {
    const source = String.raw`水💧\(Q\) 与 \(Q\)`
    const last = splitFormula(source).at(-1)
    if (last?.kind !== 'inline') throw Error('缺少第二式')
    const writeText = vi.fn(() => Promise.resolve())
    stubClipboard(writeText)
    mount(<Tools source={source} selection={last.inner} />)
    expect(findButton('复制公式')?.disabled).toBe(false)
    click('复制公式')
    await flush()
    expect(source.slice(last.start, last.end)).toBe(String.raw`\(Q\)`)
    expect(writeText).toHaveBeenCalledTimes(1)
    expect(writeText).toHaveBeenCalledWith(String.raw`\(Q\)`)
    expect(toastCalls).toEqual([])
  })

  it('跨行 CRLF 公式按原串切片复制，不经预览文本换算', async () => {
    const source = 'a\r\n水\\[\\alpha\r\n+b\\]\rZ'
    const part = splitFormula(source).find((p) => p.kind === 'block')
    if (part?.kind !== 'block') throw Error('缺少跨行独立公式')
    const writeText = vi.fn(() => Promise.resolve())
    stubClipboard(writeText)
    mount(<Tools source={source} selection={part.inner} />)
    click('复制公式')
    await flush()
    expect(writeText).toHaveBeenCalledTimes(1)
    expect(writeText).toHaveBeenCalledWith('\\[\\alpha\r\n+b\\]')
  })

  it('选区落在两式之间的文字或无选区：复制公式禁用，不误取相邻式', () => {
    const source = String.raw`\(a\) x \(b\)`
    stubClipboard(() => Promise.resolve())
    mount(<Tools source={source} selection={{ start: 5, end: 8 }} />)
    expect(findButton('复制公式')?.disabled).toBe(true)
    act(() => {
      root?.unmount()
    })
    host?.remove()
    mount(<Tools source={source} />)
    expect(findButton('复制公式')?.disabled).toBe(true)
  })

  it('残式与空式指认不到公式：复制公式禁用', () => {
    const source = String.raw`\(\frac{A 前 \(\)`
    stubClipboard(() => Promise.resolve())
    mount(<Tools source={source} selection={{ start: 2, end: 5 }} />)
    expect(findButton('复制公式')?.disabled).toBe(true)
    act(() => {
      root?.unmount()
    })
    host?.remove()
    mount(<Tools source={source} selection={{ start: 13, end: 14 }} />)
    expect(findButton('复制公式')?.disabled).toBe(true)
  })
})

describe('NoteFormulaTools 复制整条正文', () => {
  it('复制全文原样写当前正文原串（含公式与换行）', async () => {
    const source = '第 3 行 \\(x_1\\)\r\n后文 \\[y\\] 末'
    const writeText = vi.fn(() => Promise.resolve())
    stubClipboard(writeText)
    mount(<Tools source={source} selection={{ start: 7, end: 10 }} onInsert={() => {}} />)
    click('复制全文')
    await flush()
    expect(writeText).toHaveBeenCalledTimes(1)
    expect(writeText).toHaveBeenCalledWith(source)
  })

  it('原生 copy 事件不被接管：不写剪贴板也不阻止默认', async () => {
    const writeText = vi.fn(() => Promise.resolve())
    stubClipboard(writeText)
    mount(<Tools source={String.raw`\(Q\)`} selection={{ start: 2, end: 3 }} />)
    const outer = host?.firstElementChild ?? null
    if (outer === null) throw Error('缺少工具栏容器')
    const ev = new Event('copy', { bubbles: true, cancelable: true })
    act(() => {
      outer.dispatchEvent(ev)
    })
    await flush()
    expect(writeText).not.toHaveBeenCalled()
    expect(ev.defaultPrevented).toBe(false)
  })
})

describe('NoteFormulaTools 失败与成功提示', () => {
  it('writeText 拒绝：沿用现有错误提示，不误报成功', async () => {
    stubClipboard(() => Promise.reject(new Error('写入被拒')))
    mount(<Tools source={String.raw`\(Q\)`} />)
    click('复制全文')
    await vi.waitFor(() => expect(toastCalls).toEqual([{ message: CLIP_FAILED, kind: 'error' }]))
  })

  it('writeText 同步抛出：同样提示且异常不冒泡', async () => {
    stubClipboard(() => {
      throw new TypeError('同步异常')
    })
    mount(<Tools source={String.raw`\(Q\)`} />)
    click('复制全文')
    await vi.waitFor(() => expect(toastCalls).toEqual([{ message: CLIP_FAILED, kind: 'error' }]))
  })

  it('写入成功不弹错误提示', async () => {
    stubClipboard(() => Promise.resolve())
    mount(<Tools source="正文" />)
    click('复制全文')
    await flush()
    expect(toastCalls).toEqual([])
  })
})

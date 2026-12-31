// @vitest-environment jsdom
/**
 * [P5③] reader-shortcuts-flow —— ReaderShortcuts Ctrl+C × wireSelectionEvents
 * 真实浏览器事件接线下的复制面。需求=docs/superpowers/plans/2026-12-28-pdf-
 * selection.md §3（松手/Escape 后按当前范围复制、跨页撤销旧解释）、§4.1
 * （Ctrl+C 核当前选择取原段；跨页与非 PDF 原生文字可用，同页过滤为空与接续
 * 缺证不得回退）与 P5③（区分跨页与非 PDF 的原生文字、同页过滤为空、同页
 * 接续缺证和已核实的当前原段）。
 *
 * 页面与事件=共享夹具 selection-flow-events-fixture：按 PDF.js 页内原序挂载
 * 交错文字层（textContent=page.raw 已在夹具内核对），指针、页项注册表与原生
 * 范围共用同一批节点；端点用 P0 手标 flowPoints，不另复制行文字界。Ctrl+C
 * 经共享 keymap 走 useReaderShortcuts 实际复制路径，原段与剪贴板分别对照
 * flowCases 和 flowClipboard；非 PDF 原生文字沿用 reader-shortcuts.test.tsx 既有题。正例
 * 和中段缺证负例均经指针事件，不直接调 intent.bind 或替换选区求解；同页
 * 滤空用无手势的原块选择作对照。jsdom 以 Range 写模拟浏览器扩选，真实拖选
 * 另由私有显示真窗验证（P5④）。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { makeApiStub } from '../../utils/api-client-mock'
import { flowCases, flowClipboard, flowPoints } from '../../utils/pdf-flow-reference'
import { disposeFlowEvents, mountFlowEvents } from './selection-flow-events-fixture'
import { readPageLayout } from '../../../src/renderer/features/reader/interact/selection-page-layout'
import { useReaderShortcuts, type ReaderShortcutActions } from '../../../src/renderer/features/reader/view/ReaderShortcuts'

makeApiStub({})

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

/** P0 手标 S2 正拖引用（c1→d2，换栏两端；quote=交错阅读序接续原段） */
const S2 = flowCases.find((c) => c.name === 'S2')!
/** S2 接续的中段成员：滤空对照的右端点与缺证负例的删除对象（同一行） */
const MID_LINE = 'Water passes the lock.'
const MID_AT = { line: MID_LINE, offset: 0 } as const
/** 滤空对照左端点=C1 行尾（同栏相邻端点，中间只有对栏图注） */
const C1_END = { line: flowPoints.c1.line, offset: flowPoints.c1.line.length } as const

/** 剪贴板桩（jsdom 无 navigator.clipboard 实现）；afterEach 还原属性 */
const writeText = vi.fn<(t: string) => Promise<void>>()
let clipboardRestore: (() => void) | null = null
function installClipboard(): void {
  const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  clipboardRestore = () => {
    if (original === undefined) delete (navigator as { clipboard?: unknown }).clipboard
    else Object.defineProperty(navigator, 'clipboard', original)
  }
}

/** 挂只调用本 hook 的探针组件；Ctrl+C 经共享 keymap 走实际复制路径 */
let unmountProbe: (() => void) | null = null
function mountProbe(): void {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const actions: ReaderShortcutActions = {
    prevPage: vi.fn(),
    nextPage: vi.fn(),
    spaceScroll: vi.fn(),
    zoomStep: vi.fn(),
    save: vi.fn()
  }
  function Probe(): null {
    useReaderShortcuts(actions)
    return null
  }
  act(() => {
    root.render(<Probe />)
  })
  unmountProbe = () => {
    act(() => {
      root.unmount()
    })
    host.remove()
    unmountProbe = null
  }
}

function key(init: KeyboardEventInit): KeyboardEvent {
  const ev = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
  document.dispatchEvent(ev)
  return ev
}

afterEach(() => {
  unmountProbe?.()
  disposeFlowEvents()
  clipboardRestore?.()
  clipboardRestore = null
  writeText.mockReset()
})

describe('P5③ ReaderShortcuts Ctrl+C × wireSelectionEvents 真实手势（selection-events 接线）', () => {
  it('S2 交错：实字手势扫入同板块另一栏，Escape 后 Ctrl+C 按 D7 复制接续原段；同页滤空对照不再写、跨页改选写原生文字', async () => {
    const p = await mountFlowEvents()
    mountProbe()
    installClipboard()
    writeText.mockResolvedValue(undefined)
    try {
      p.drag(flowPoints.c1, flowPoints.d2)
      p.up(flowPoints.d2)
      key({ key: 'Escape' })
      key({ key: 'c', ctrlKey: true })
      // 已核实的当前原段：左栏 C1 余文、C2 与右栏 D1、D2 前文（§4.1 取原段）
      expect(writeText).toHaveBeenCalledTimes(1)
      expect(p.text()).toBe(S2.quote)
      expect(writeText.mock.calls[0]?.[0], 'Ctrl+C 应区分自然折行、换段与换栏').toBe(flowClipboard.S2)
      // 同页滤空对照（旧原块过滤路径，故意无手势）：同栏相邻端点的原生改选，
      // 两端之间只有对栏图注——原生含图注字，滤空后 Ctrl+C 不得再写
      p.native(C1_END, MID_AT)
      expect(p.sel.toString()).toContain('Fig. 2 Basin level')
      key({ key: 'c', ctrlKey: true })
      expect(writeText, '同页过滤为空不得回退原生文字').toHaveBeenCalledTimes(1)
      // 跨页改选：撤销旧解释，按现行 selectionText 读两根间原生文字（接续
      // 原段不得泄漏为另一根的复制结果）
      const page2 = document.createElement('div')
      page2.dataset.pageRoot = '2'
      const layer2 = document.createElement('div')
      layer2.className = 'textLayer'
      const sent = document.createTextNode('PAGE2 SENTINEL')
      const span2 = document.createElement('span')
      span2.appendChild(sent)
      layer2.appendChild(span2)
      page2.appendChild(layer2)
      document.body.appendChild(page2)
      const anchor = p.node({ line: 'A Spring water enters.', offset: 0 })
      const native = document.createRange()
      native.setStart(anchor, 0)
      native.setEnd(sent, 4)
      p.sel.setBaseAndExtent(anchor, 0, sent, 4)
      key({ key: 'c', ctrlKey: true })
      expect(writeText).toHaveBeenCalledTimes(2)
      expect(writeText.mock.calls[1]?.[0]).toBe(native.toString())
      expect(writeText.mock.calls[1]?.[0]).not.toBe(S2.quote)
    } finally {
      unmountProbe?.()
    }
  })

  it('S2 交错：同页接续中段缺原框材料——同手势 Ctrl+C 不写剪贴板（缺证不得回退原生文字或部分正文）', async () => {
    const p = await mountFlowEvents()
    mountProbe()
    installClipboard()
    writeText.mockResolvedValue(undefined)
    try {
      // 单独控制材料缺失：删除中段成员的原框跨度（与手势、复制同源同对象的
      // 生产读取缓存）
      const reading = readPageLayout(p.gp.layer)
      expect(reading).not.toBeNull()
      const mid = reading!.items.find((it) => it.text.data === MID_LINE)
      expect(mid).toBeDefined()
      reading!.offsets.delete(mid!.box)
      p.drag(flowPoints.c1, flowPoints.d2)
      p.up(flowPoints.d2)
      key({ key: 'Escape' })
      key({ key: 'c', ctrlKey: true })
      // 接线后为 unresolved——不复制部分正文、不回退原生范围文字
      expect(writeText, '同页接续缺证时不得回退复制').not.toHaveBeenCalled()
    } finally {
      unmountProbe?.()
    }
  })
})

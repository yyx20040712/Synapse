// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import '../../utils/api-client-mock'
import {
  useReaderShortcuts,
  SCROLL_STEP_RATIO,
  type ReaderShortcutActions
} from '../../../src/renderer/features/reader/view/ReaderShortcuts'
import { guardedDescribe } from '../../utils/guard'
import { stubRectOf } from '../../utils/geometry'

import { showToast } from '../../../src/renderer/shared/ui/Toast'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

/** 挂载只调用本 hook 的探针组件；返回卸载句柄 */
function mountShortcuts(actions: ReaderShortcutActions): () => void {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  function Probe(): null {
    useReaderShortcuts(actions)
    return null
  }
  act(() => {
    root.render(<Probe />)
  })
  return () => {
    act(() => {
      root.unmount()
    })
    host.remove()
  }
}

function key(target: EventTarget, init: KeyboardEventInit): KeyboardEvent {
  const ev = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
  target.dispatchEvent(ev)
  return ev
}

function wheel(init: WheelEventInit): WheelEvent {
  const ev = new WheelEvent('wheel', { bubbles: true, cancelable: true, ...init })
  document.dispatchEvent(ev)
  return ev
}

/** 剪贴板桩（jsdom 无 navigator.clipboard 实现） */
const writeText = vi.fn<(t: string) => Promise<void>>()
function installClipboard(): void {
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText },
    configurable: true
  })
}

/** 在 body 放一段选中文本（非 editable 目标选区） */
function selectText(text: string): void {
  const node = document.createTextNode(text)
  document.body.appendChild(node)
  const range = document.createRange()
  range.selectNodeContents(node)
  const sel = window.getSelection()
  sel?.removeAllRanges()
  sel?.addRange(range)
}

function makeActions() {
  return {
    prevPage: vi.fn(),
    nextPage: vi.fn(),
    spaceScroll: vi.fn(),
    zoomStep: vi.fn(),
    undo: vi.fn(),
    // [B4-A R1] 动作夹具加 redo/save（§12.2 reader-shortcuts 行）
    redo: vi.fn(),
    save: vi.fn()
  }
}

afterEach(() => {
  window.getSelection()?.removeAllRanges()
  document.body.textContent = ''
  writeText.mockReset()
  vi.mocked(showToast).mockClear()
})

guardedDescribe('SR2-KEY-02', 'ReaderShortcuts —— 阅读器快捷键与滚轮缩放', () => {
  it('翻页键位映射：PageDown/ArrowRight→next，PageUp/ArrowLeft→prev，均阻断原生滚动（防双移动）', () => {
    const a = makeActions()
    const unmount = mountShortcuts(a)
    const pd = key(document, { key: 'PageDown' })
    expect(a.nextPage).toHaveBeenCalledTimes(1)
    expect(pd.defaultPrevented).toBe(true)
    key(document, { key: 'ArrowRight' })
    expect(a.nextPage).toHaveBeenCalledTimes(2)
    const pu = key(document, { key: 'PageUp' })
    expect(a.prevPage).toHaveBeenCalledTimes(1)
    expect(pu.defaultPrevented).toBe(true)
    key(document, { key: 'ArrowLeft' })
    expect(a.prevPage).toHaveBeenCalledTimes(2)
    unmount()
  })

  it('[W12-E2 02d] ctrl+z：本表零注册（App keymap topic-history-global 唯一拥有者）——真实键零派发零拦截（无第二拥有者反证）', () => {
    const a = makeActions()
    const unmount = mountShortcuts(a)
    const z = key(document, { key: 'z', ctrlKey: true })
    expect(a.undo).toHaveBeenCalledTimes(0)
    expect(a.redo).not.toHaveBeenCalled()
    expect(z.defaultPrevented).toBe(false)
    unmount()
  })

  it('[W12-E2 02d] ctrl+y 与 ctrl+shift+z：本表零注册——真实键零派发零拦截', () => {
    const a = makeActions()
    const unmount = mountShortcuts(a)
    const y = key(document, { key: 'y', ctrlKey: true })
    expect(a.redo).toHaveBeenCalledTimes(0)
    expect(y.defaultPrevented).toBe(false)
    const shiftZ = key(document, { key: 'Z', ctrlKey: true, shiftKey: true })
    expect(a.redo).toHaveBeenCalledTimes(0)
    expect(shiftZ.defaultPrevented).toBe(false)
    expect(a.undo).not.toHaveBeenCalled()
    unmount()
  })

  it('R15 非编辑区 Ctrl+S：组词和已消费事件让行，夹定稿时不另接本篇保存', async () => {
    const gate = await import('../../../src/renderer/app/topic-finalize/finalize-coordinator')
    const busy = vi.spyOn(gate, 'topicFinalizeBusy').mockReturnValue(false)
    const a = makeActions()
    const unmount = mountShortcuts(a)
    try {
      const s = { key: 's', ctrlKey: true, cancelable: true }
      const composing = key(document, { ...s, isComposing: true })
      const consumed = new KeyboardEvent('keydown', s)
      consumed.preventDefault()
      document.dispatchEvent(consumed)
      busy.mockReturnValue(true)
      key(document, s)
      busy.mockReturnValue(false)
      expect([composing.defaultPrevented, a.save.mock.calls.length]).toEqual([false, 0])
      key(document, s)
      expect(a.save).toHaveBeenCalledTimes(1)
    } finally {
      unmount()
      busy.mockRestore()
    }
  })

  it('[B4-A R1] ctrl+s：显式保存=当前 tab finalize（非 editable 面）', () => {
    const a = makeActions()
    const unmount = mountShortcuts(a)
    const ev = key(document, { key: 's', ctrlKey: true })
    expect(a.save).toHaveBeenCalledTimes(1)
    expect(ev.defaultPrevented).toBe(true)
    unmount()
  })

  it('[B4-A R1/W12-E2 02d] editable 避让：textarea 内 ctrl+z/y/s 不经页面级操作层（z/y 零注册、s 避让保留）', () => {
    const a = makeActions()
    const unmount = mountShortcuts(a)
    const ta = document.createElement('textarea')
    document.body.appendChild(ta)
    for (const init of [
      { key: 'z', ctrlKey: true },
      { key: 'y', ctrlKey: true },
      { key: 'Z', ctrlKey: true, shiftKey: true },
      { key: 's', ctrlKey: true }
    ]) {
      const ev = key(ta, init)
      expect(ev.defaultPrevented).toBe(false)
    }
    expect(a.undo).not.toHaveBeenCalled()
    expect(a.redo).not.toHaveBeenCalled()
    expect(a.save).not.toHaveBeenCalled()
    unmount()
  })

  it('[B4-A R1] 卸载成对清理：unmount 后 save 键位不再触发（INV-14）；z/y 零注册零派发', () => {
    const a = makeActions()
    const unmount = mountShortcuts(a)
    unmount()
    key(document, { key: 'y', ctrlKey: true })
    key(document, { key: 'Z', ctrlKey: true, shiftKey: true })
    key(document, { key: 's', ctrlKey: true })
    expect(a.redo).not.toHaveBeenCalled()
    expect(a.save).not.toHaveBeenCalled()
    expect(a.undo).not.toHaveBeenCalled()
  })

  it('ctrl+c：非 editable 选区写入剪贴板', () => {
    installClipboard()
    writeText.mockResolvedValue(undefined)
    const a = makeActions()
    const unmount = mountShortcuts(a)
    selectText('被选中的阅读器文本')
    key(document, { key: 'c', ctrlKey: true })
    expect(writeText).toHaveBeenCalledTimes(1)
    expect(writeText).toHaveBeenCalledWith('被选中的阅读器文本')
    unmount()
  })

  it('UI04 同页 Ctrl+C 使用标注的有效边界，反拖及 Esc 后不依赖工具条', () => {
    installClipboard()
    writeText.mockResolvedValue(undefined)
    const unmount = mountShortcuts(makeActions())
    try {
      const page = document.createElement('div')
      page.dataset.pageRoot = '2'
      const layer = document.createElement('div')
      layer.className = 'textLayer'
      page.append(layer)
      document.body.append(page)
      const nodes = [' ', ' ', 'bb'].map((text, index) => {
        const span = document.createElement('span')
        span.textContent = text
        layer.append(span)
        const left = 10 + index * 8
        stubRectOf(span, { left, right: left + 8, top: 40, bottom: 50 })
        return span.firstChild!
      })
      // 与 selection-evaluate A1/A4 相同：两枚独立空白中只有第二枚属于引文。
      const sel = window.getSelection()!
      sel.setBaseAndExtent(nodes[2]!, 2, nodes[0]!, 0)
      key(document, { key: 'Escape' })
      key(document, { key: 'c', ctrlKey: true })
      expect(writeText.mock.calls[0]?.[0]).toBe(' bb')
      expect(sel.toString()).toBe('  bb')
      const input = document.createElement('textarea')
      page.append(input)
      expect(key(input, { key: 'c', ctrlKey: true }).defaultPrevented).toBe(false)
      expect(writeText).toHaveBeenCalledTimes(1)
    } finally {
      unmount()
    }
  })

  it('ctrl+c：无选区不写剪贴板（preventDefault 已发但原生空复制为 no-op——等价无害）', () => {
    installClipboard()
    const a = makeActions()
    const unmount = mountShortcuts(a)
    const ev = key(document, { key: 'c', ctrlKey: true })
    expect(writeText).not.toHaveBeenCalled()
    expect(ev.defaultPrevented).toBe(true)
    unmount()
  })

  it('ctrl+c：clipboard 不可用同步抛错时动作型失败 toast（INV-02）', () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: undefined,
      configurable: true
    })
    const a = makeActions()
    const unmount = mountShortcuts(a)
    selectText('同步异常路径文本')
    key(document, { key: 'c', ctrlKey: true })
    expect(showToast).toHaveBeenCalledWith('复制到剪贴板失败')
    unmount()
  })

  it('ctrl+c：剪贴板拒绝写入时动作型失败 toast（INV-02）', async () => {
    installClipboard()
    writeText.mockRejectedValue(new Error('denied'))
    const a = makeActions()
    const unmount = mountShortcuts(a)
    selectText('将失败复制的文本')
    key(document, { key: 'c', ctrlKey: true })
    await vi.waitFor(() => {
      expect(showToast).toHaveBeenCalledWith('复制到剪贴板失败')
    })
    unmount()
  })

  it('ctrl+滚轮：上滚放大下滚缩小并 preventDefault；无 ctrl 透传', () => {
    const a = makeActions()
    const unmount = mountShortcuts(a)
    const up = wheel({ ctrlKey: true, deltaY: -120 })
    expect(a.zoomStep).toHaveBeenCalledWith(1)
    expect(up.defaultPrevented).toBe(true)
    const down = wheel({ ctrlKey: true, deltaY: 120 })
    expect(a.zoomStep).toHaveBeenCalledWith(-1)
    expect(down.defaultPrevented).toBe(true)
    a.zoomStep.mockClear()
    const plain = wheel({ deltaY: 120 })
    expect(a.zoomStep).not.toHaveBeenCalled()
    expect(plain.defaultPrevented).toBe(false)
    const zero = wheel({ ctrlKey: true, deltaY: 0 })
    expect(a.zoomStep).not.toHaveBeenCalled()
    expect(zero.defaultPrevented).toBe(true)
    unmount()
  })

  it('卸载清理（INV-14 消费方级）：unmount 后键位与滚轮均不再触发', () => {
    const a = makeActions()
    const unmount = mountShortcuts(a)
    unmount()
    key(document, { key: 'PageDown' })
    wheel({ ctrlKey: true, deltaY: -120 })
    expect(a.nextPage).not.toHaveBeenCalled()
    expect(a.zoomStep).not.toHaveBeenCalled()
  })

  it('滚轮监听 add/remove 同函数成对（INV-14 配对面）', () => {
    const added: Array<{ type: string; l: EventListener }> = []
    const removed: Array<{ type: string; l: EventListener }> = []
    const addSpy = vi
      .spyOn(document, 'addEventListener')
      .mockImplementation((t, l) => {
        added.push({ type: t, l: l as EventListener })
      })
    const rmSpy = vi
      .spyOn(document, 'removeEventListener')
      .mockImplementation((t, l) => {
        removed.push({ type: t, l: l as EventListener })
      })
    try {
      const unmount = mountShortcuts(makeActions())
      const wheelAdded = added.filter((x) => x.type === 'wheel')
      expect(wheelAdded).toHaveLength(1)
      unmount()
      const wheelRemoved = removed.filter((x) => x.type === 'wheel')
      expect(wheelRemoved).toHaveLength(1)
      expect(wheelRemoved[0]?.l).toBe(wheelAdded[0]?.l)
    } finally {
      addSpy.mockRestore()
      rmSpy.mockRestore()
    }
  })
})

// ── F-03 键位迁移（滚动步+空格；always-active——ADR-0017 裁决 3）──

describe('ReaderShortcuts F-03 键位迁移（滚动步+空格下滚一屏）', () => {
  it('空格：触发下滚一屏动作+preventDefault（统一滚动步长，阻断原生空格滚动）', () => {
    const a = makeActions()
    const unmount = mountShortcuts(a)
    const ev = key(document, { key: ' ' })
    expect(a.spaceScroll).toHaveBeenCalledTimes(1)
    expect(ev.defaultPrevented).toBe(true)
    unmount()
  })

  it('空格 editable 避让（既有 keymap 层保障）：textarea 内不接管，原生输入透传', () => {
    const a = makeActions()
    const unmount = mountShortcuts(a)
    const ta = document.createElement('textarea')
    document.body.appendChild(ta)
    const ev = key(ta, { key: ' ' })
    expect(a.spaceScroll).not.toHaveBeenCalled()
    expect(ev.defaultPrevented).toBe(false)
    unmount()
  })

  it('滚动步常量：SCROLL_STEP_RATIO=0.9（一屏−一行重叠，票面定值）', () => {
    expect(SCROLL_STEP_RATIO).toBe(0.9)
  })
})

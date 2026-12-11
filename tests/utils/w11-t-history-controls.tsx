/**
 * [W11-T] W2 测试消费者迁移共用控件（unit 侧；实控件/观察，非算法）。
 * H=真实 ReaderToolbarCommands 按钮＋已注册 useGlobalHistoryShortcuts 键面，两者
 * 都派发到 runGlobalHistorySurface 同一生产入场槽（与键面/两工具栏同参同槽）。
 * 本件只提供真实挂载、真实点击、真实 keydown 与在途排空，不 mock 生产入口、
 * 不复制命令逻辑；需要布尔 promise 的用例经同一生产入口 runGlobalHistorySurface
 * 透明观察（§4 前言口径），接线本身由真实钮＋真实键组合证明。
 * 顺序契约：测试文件先完成自身 vi.mock/夹具装配后调用 mountTopicHistoryControls。
 */
import { act, createElement, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { ReaderToolbarCommands } from '../../src/renderer/features/reader/view/ReaderToolbarCommands'
import { useGlobalHistoryShortcuts } from '../../src/renderer/app/topic-history/global-history-shortcuts'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

function KeymapProbe(): null {
  useGlobalHistoryShortcuts()
  return null
}

export interface TopicHistoryControls {
  /** 卸载真实控件（成对——act 语义）。 */
  unmount(): void
  undoButton(): HTMLButtonElement
  redoButton(): HTMLButtonElement
  /** 真实按钮点击（disabled 时抛错——不静默无操作）。 */
  clickUndo(): void
  clickRedo(): void
  /** 非编辑区真实 keydown（document.body 派发——keymap 真实消费路径）。 */
  pressUndoKey(): KeyboardEvent
  pressRedoKey(): KeyboardEvent
}

let root: Root | null = null
let host: HTMLDivElement | null = null

function button(testId: string): HTMLButtonElement {
  const b = host?.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`)
  if (b === null || b === undefined) throw new Error(`${testId} 不在场（未挂载或已卸载）`)
  return b
}

function pressKey(init: KeyboardEventInit): KeyboardEvent {
  const ev = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
  document.body.dispatchEvent(ev)
  return ev
}

/**
 * 挂载真实 reader 工具栏命令组＋全局键面探针（单 root——按钮与键面同场证明接线）。
 * 会话未绑定时按钮态为如实禁用；用例先完成正向提交再断言可点。
 */
export function mountTopicHistoryControls(): TopicHistoryControls {
  if (root !== null) throw new Error('控件已挂载（先 unmount 再重挂）')
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  const tree: ReactElement = createElement(
    'div',
    null,
    createElement(ReaderToolbarCommands),
    createElement(KeymapProbe)
  )
  act(() => { root!.render(tree) })
  return {
    unmount(): void {
      act(() => { root?.unmount() })
      root = null
      host?.remove()
      host = null
    },
    undoButton: () => button('reader-toolbar-undo'),
    redoButton: () => button('reader-toolbar-redo'),
    clickUndo(): void {
      const b = button('reader-toolbar-undo')
      if (b.disabled) throw new Error('撤销钮禁用——不可点击')
      act(() => { b.click() })
    },
    clickRedo(): void {
      const b = button('reader-toolbar-redo')
      if (b.disabled) throw new Error('重做钮禁用——不可点击')
      act(() => { b.click() })
    },
    pressUndoKey: () => pressKey({ key: 'z', ctrlKey: true }),
    pressRedoKey: () => pressKey({ key: 'z', ctrlKey: true, shiftKey: true })
  }
}

/** 键面/按钮 fire-and-forget 异步链排空（桥桩微任务经一个宏任务落定）。 */
export const settleSurfaceDispatch = (): Promise<void> =>
  new Promise((resolve) => { setTimeout(resolve, 0) })

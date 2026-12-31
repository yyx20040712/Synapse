// @vitest-environment jsdom
/**
 * [Task 8 / V08] workspace-command-tips 的挂载与取元素夹具（自该测试件抽出，注释随迁）。
 * 顺序契约（tests/utils/api-client-mock）：测试文件先 import 本件、后 import 被测模块——
 * 本件顶层登记 api 桩，写反则被测模块拿到真 api。
 * 提供：三个现有入口的挂载（阅读器命令栏／脉络图工具栏／标签条）、图页 Ctrl+S 宿主、
 * 取元素与提示读数、指针停驻与按键的派发、每个用例前后的世界复位。
 * [RW4/D8] 图页挂载按原会话发布真实图修改工作（savedOutsideHistory——
 * folder-finalize-work-fixture 单源）：本件的 saveStatus:'dirty' 字样不构成工作；
 * 初空原生禁用的负向观察点在 v08h-finalize-toolbar-empty.test.tsx。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { expect, vi } from 'vitest'
import { makeApiStub, stubApiEvents } from '../../utils/api-client-mock'

makeApiStub({
  tags: { list: vi.fn(), upsert: vi.fn(), attach: vi.fn(), detach: vi.fn() },
  lineage: { graph: vi.fn(), upsertLineTypes: vi.fn() },
  folders: { list: vi.fn() },
  notes: { get: vi.fn(), save: vi.fn() },
  reader: {}
})
stubApiEvents({ onFoldersChanged: () => () => undefined })

import { LINE_TYPE_COLORS } from '../../../src/shared/models/lineage'
import { setQuitClosing } from '../../../src/renderer/app/quit-closing-gate'
import { resetTopicFinalizeViewForTests } from '../../../src/renderer/app/topic-finalize/result-store'
import { ReaderToolbar } from '../../../src/renderer/features/reader/view/ReaderToolbar'
import { toolbarProps } from './reader-toolbar-props'
import { TabBar } from '../../../src/renderer/features/reader/view/TabBar'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { LineageToolbar } from '../../../src/renderer/features/lineage/LineageToolbar'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { useLineageHistoryShortcuts } from '../../../src/renderer/features/lineage/use-lineage-history-shortcuts'
import { useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { useLineagePaneControls } from '../../../src/renderer/features/lineage/use-lineage-pane-controls'
import { installCommandFolder } from './folder-command-fixture'
import { publishGraphWork } from './folder-finalize-work-fixture'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
import { bindReaderEntryFixture } from './reader-entry-fixture'
import { makeTab } from '../../utils/factories'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const TIPS_FOLDER = 'f-tips'

let root: Root | null = null
let host: HTMLDivElement | null = null
let unbindReaderNav: (() => void) | null = null

function ShortcutHost(): JSX.Element | null {
  useLineageHistoryShortcuts()
  return null
}

/** 页面组合层同构：左右栏控制经 useLineagePaneControls 注入工具栏。 */
function ToolbarHarness(): JSX.Element {
  const panes = useLineagePaneControls()
  return <LineageToolbar graphName="主图" panes={panes} />
}

async function render(ui: JSX.Element): Promise<void> {
  await act(async () => {
    root?.render(ui)
  })
}

function freshHost(): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
}

/** 每个用例前的世界复位：清 spy 与定稿结果、清阅读器、总评与脉络会话、补标签激活的核准端口。 */
export function resetTipsWorld(): void {
  vi.restoreAllMocks()
  resetLineageSessionsForTests()
  resetTopicFinalizeViewForTests()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  useNotesStore.setState({ noteByPaper: {} })
  unbindReaderNav = bindReaderEntryFixture({ activeFolderId: TIPS_FOLDER, owns: (_paperId, target) => target === TIPS_FOLDER })
}

/** 每个用例后的清理：卸载、解核、复位退出门与文件夹范围，并确认没有提示残留在文档里。 */
export async function cleanupTipsWorld(): Promise<void> {
  await act(async () => {
    root?.unmount()
  })
  host?.remove()
  host = null
  root = null
  unbindReaderNav?.()
  unbindReaderNav = null
  setQuitClosing(false)
  useLibraryStore.setState({ pendingFolderId: null, ctxError: null })
  resetTopicFinalizeViewForTests()
  expect(tips().length, '卸载后不残留提示').toBe(0)
}

export async function mountReader(): Promise<void> {
  useReaderStore.setState({
    tabs: { 'p-tips': makeTab('p-tips', { title: '提示用例篇', folderId: TIPS_FOLDER, instanceId: 'inst-tips' }) },
    order: ['p-tips'],
    activeId: 'p-tips'
  })
  freshHost()
  await render(
    <ReaderToolbar {...toolbarProps({ totalPages: 1, outlineOpen: true, researchOpen: true })} />
  )
}

export async function mountLineage(extra?: JSX.Element): Promise<void> {
  useLineageStore.setState({
    nodes: [], edges: [], lineTypeNames: ['', '', '', '', '', ''],
    status: 'ready', error: null, saveStatus: 'dirty', lastWriteError: null,
    queue: [], flushing: false, undoStack: [], redoStack: [], folderId: '__main__'
  })
  useLineageViewStore.setState({
    focusSet: [], navCollapsed: false, navWidth: 208, tool: 'select',
    currentLineColor: { solid: LINE_TYPE_COLORS[0], dashed: LINE_TYPE_COLORS[0] },
    paletteFor: null
  })
  // [RW4] 真实工作正控：图页可点/点击类用例的前提由图修改事实承载（dirty 字样不够）
  publishGraphWork('__main__')
  freshHost()
  await render(<>{extra ?? null}<ToolbarHarness /></>)
}

export async function mountTabs(): Promise<void> {
  useReaderStore.setState({
    tabs: {
      'p-dot': makeTab('p-dot', { title: '有灰点篇', folderId: TIPS_FOLDER }),
      'p-clean': makeTab('p-clean', { title: '无灰点篇', folderId: TIPS_FOLDER })
    },
    order: ['p-dot', 'p-clean'],
    activeId: 'p-dot'
  })
  useReaderStore.getState().markTabUnfinalized('p-dot')
  freshHost()
  await render(<TabBar />)
}

/** 图页 Ctrl+S 宿主：只挂快捷键，不挂工具栏；文件夹范围已公布（命令可达协调器）。
 *  [RW4] 同样按原会话发布真实图修改工作——Ctrl+S 触发定稿的正控前提。 */
export async function mountShortcut(): Promise<void> {
  installCommandFolder('default', 'tips:1', '__main__')
  publishGraphWork('__main__')
  freshHost()
  await render(<ShortcutHost />)
}

/** 当前挂载根（取元素的查找范围）。 */
export function view(): HTMLDivElement {
  if (host === null) throw new Error('尚未挂载')
  return host
}

/** 取挂载根内元素；按钮按 HTMLButtonElement 取（读 disabled）。 */
export function el<T extends HTMLElement = HTMLElement>(selector: string): T {
  const found = view().querySelector<T>(selector)
  if (found === null) throw new Error(`元素不在场：${selector}`)
  return found
}

/** 文档中全部提示元素（本夹具各入口不渲染其他 tooltip）。 */
export function tips(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[role="tooltip"]')]
}

/** 唯一提示的文本；零个或多个都判失败。 */
export function onlyTipText(): string {
  const all = tips()
  expect(all.length, '同一时刻恰一个提示').toBe(1)
  return all[0]?.textContent ?? ''
}

/** 指针停驻与离开（原生 pointerenter／pointerleave——提示的触发事件）。 */
export function enter(target: HTMLElement): void { act(() => { target.dispatchEvent(new Event('pointerenter')) }) }
export function leave(target: HTMLElement): void { act(() => { target.dispatchEvent(new Event('pointerleave')) }) }

/** 在文档上按 Ctrl+S（图页快捷键的监听位置），返回事件以核对其是否被拦截。 */
export function ctrlS(init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true, ...init })
  act(() => { document.body.dispatchEvent(event) })
  return event
}

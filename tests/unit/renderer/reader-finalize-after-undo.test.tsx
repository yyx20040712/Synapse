// @vitest-environment jsdom
/**
 * [F-UNDOTEST-01 ②] U2 保存→undo→再次定稿闭环（finalizeTab 复用路径）。
 * tab-dirty.test 锁了半程（末步 redo 不等价）；本件锁「undo 后第二次 finalizeTab
 * 仍干净收口」：U 清、对应层 redo 清而 undo 保留（u1 身份/可撤仍在）、真实 DB/UI=
 * 撤销值、零重复写（写序 B,C,B）。文本/操作两层清 redo 分格——被验方向在第二次
 * 定稿前确实非空，不以「两侧从头就空」过关。reader 档（交付默认档）真实接线，
 * 写端=createReaderUndoWorld 生产 service 直连（成功失败由真实条件写守卫裁决），
 * 实库终值经 repos 回读断言。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'
import { createReaderUndoWorld, type ReaderUndoWorld } from '../../utils/reader-undo-real-world'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'

const mocks = vi.hoisted(() => ({
  notesGet: vi.fn(),
  notesSave: vi.fn()
}))
const apiStub = makeApiStub({
  reader: {},
  notes: { get: mocks.notesGet, save: mocks.notesSave }
})

import {
  configureReaderHistoryBackend,
  resetReaderHistoryBackendForTests,
  setReaderHistoryWorkspaceId
} from '../../../src/renderer/shared/history/reader-history-backend'
import { finalizeTab, undoActiveTab } from '../../../src/renderer/features/reader/state/reader-save-coordinator'
import {
  clearReaderOpHistory,
  openReaderOpHistory,
  peekUndo,
  redoDepth,
  stackDepth
} from '../../../src/renderer/features/reader/state/annotation-undo'
import { canRedoText, canUndoText, clearAllTextHistory } from '../../../src/renderer/features/reader/state/reader-text-history'
import { resetReaderTextSharedHistoryForTests } from '../../../src/renderer/features/reader/state/reader-text-shared-history'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { AnnotationPopups } from '../../../src/renderer/features/reader/view/AnnotationPopups'
import type { Annotation, AnnotationRect } from '../../../src/shared/models/annotation'

const P = 'p-u2-closure'
const RECT: AnnotationRect = { page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.05 }
const TARGET: { paperId: string; kind: 'annotation-comment'; annotationId: string } = {
  paperId: P, kind: 'annotation-comment', annotationId: ''
}

let world: ReaderUndoWorld
let A: Annotation // 实库预置行（服务端 id/时间戳；store/弹层/操作项同源 spread）

beforeEach(() => {
  vi.useFakeTimers()
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('ws-u2')
  world = createReaderUndoWorld(P, 'ws-u2')
  A = world.seedAnnotation({
    page: 0,
    kind: 'highlight',
    color: 'yellow',
    quoteText: 'U2 引文',
    prefixText: '前',
    suffixText: '后',
    startOffset: 1,
    endOffset: 10,
    rects: [RECT],
    comment: 'A'
  })
  TARGET.annotationId = A.id
  ;(apiStub.reader as { updateAnnotation: unknown }).updateAnnotation = (req: Parameters<ReaderUndoWorld['updateAnnotation']>[0]) =>
    world.updateAnnotation(req)
  openReaderOpHistory(P)
  useReaderStore.setState({
    tabs: { [P]: makeTab(P, { annotations: [A] }) },
    order: [P],
    activeId: P
  })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root?.render(
      <AnnotationPopups
        menu={null}
        editing={{ annotation: A, rect: RECT }}
        busy={false}
        setMenu={vi.fn()}
        setEditing={vi.fn()}
        setBusy={vi.fn()}
        onChanged={vi.fn()}
      />
    )
  })
})

let root: Root | null = null
let host: HTMLDivElement | null = null

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
  document.body.innerHTML = ''
  world.close()
  clearReaderOpHistory(P)
  clearAllTextHistory()
  resetReaderTextSharedHistoryForTests()
  resetReaderHistoryBackendForTests()
  resetTabLanes()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  vi.useRealTimers()
  vi.clearAllMocks()
})

/** textarea 输入（native setter + input 事件） */
function typeInto(el: HTMLTextAreaElement, text: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
  act(() => {
    setter?.call(el, text)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

function textarea(): HTMLTextAreaElement {
  return host!.querySelector('textarea') as HTMLTextAreaElement
}

async function idle(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS)
  })
}

const revision = (): number => useReaderStore.getState().tabs[P]?.editRevision ?? 0

// ── U2 主例（操作层 redo 方向）：undo 后二次定稿清 U+操作 redo，u1 身份/可撤仍在 ──
it('保存→undo→再次定稿：U 清、操作 redo 清而 u1 可撤仍在、实库写序 B,C,B 零重复写', async () => {
  // 两项 u1=A→B、u2=B→C：写 B（空闲落库）→显式保存结算 u1（§4.2 显式保存结束合并
  // 会话）→输入 C 由首次 finalizeTab 真正提交（开启新操作项 u2）
  typeInto(textarea(), 'B')
  await idle()
  expect(world.committed).toEqual(['B'])
  await act(async () => {
    await expect(finalizeTab(P)).resolves.toBe(true)
  })
  expect(world.committed).toEqual(['B'])
  const u1 = peekUndo(P)!
  typeInto(textarea(), 'C')
  expect(useReaderStore.getState().tabs[P]?.unfinalized).toBe(true)
  await act(async () => {
    await expect(finalizeTab(P)).resolves.toBe(true)
  })
  expect(world.committed).toEqual(['B', 'C'])
  expect(useReaderStore.getState().tabs[P]?.unfinalized).toBe(false)
  expect(stackDepth(P)).toBe(2)
  expect(redoDepth(P)).toBe(0)
  const u2 = peekUndo(P)!
  expect(u2.id).not.toBe(u1.id)
  // 成功 undo C→B：U=1、修订增加、R 有对应 u2、H 顶仍 u1
  const revAfterFinalize = revision()
  await act(async () => {
    await expect(undoActiveTab()).resolves.toBe(true)
  })
  expect(world.committed).toEqual(['B', 'C', 'B'])
  expect(world.rowComment(A.id)).toBe('B') // 实库终值（真实条件写守卫裁决）
  expect(useReaderStore.getState().tabs[P]?.unfinalized).toBe(true)
  expect(revision()).toBe(revAfterFinalize + 1)
  expect(redoDepth(P)).toBe(1)
  expect(stackDepth(P)).toBe(1)
  expect(peekUndo(P)?.id).toBe(u1.id)
  // 二次 finalizeTab：U=0、R 清、u1 身份仍在；真实 DB=B、UI=B、零重复写
  await act(async () => {
    await expect(finalizeTab(P)).resolves.toBe(true)
  })
  expect(world.committed).toEqual(['B', 'C', 'B'])
  expect(world.rowComment(A.id)).toBe('B')
  expect(useReaderStore.getState().tabs[P]?.unfinalized).toBe(false)
  expect(redoDepth(P)).toBe(0)
  expect(peekUndo(P)?.id).toBe(u1.id)
  expect(textarea().value).toBe('B')
  // 可撤仍在：第三次 undo 走通 u1（B→A）
  await act(async () => {
    await expect(undoActiveTab()).resolves.toBe(true)
  })
  expect(world.committed).toEqual(['B', 'C', 'B', 'A'])
  expect(world.rowComment(A.id)).toBe('A')
  expect(stackDepth(P)).toBe(0)
})

// ── U2 文本层分格：undo 后文本 redo 非空，二次定稿清文本 redo、保留文本 undo ──
it('文本层分格：undo 后文本 redo 非空，再次定稿清文本 redo、保留文本 undo 且零重复写', async () => {
  typeInto(textarea(), 'B')
  await idle()
  await act(async () => {
    await expect(finalizeTab(P)).resolves.toBe(true)
  })
  typeInto(textarea(), 'C')
  await idle()
  expect(world.committed).toEqual(['B', 'C'])
  expect(canRedoText(TARGET)).toBe(false)
  // 文本 undo（编辑器撤销钮=textarea Ctrl+Z 同一控制器入口）
  const undoBtn = host!.querySelector<HTMLButtonElement>('[data-testid="annotation-editor-undo"]')!
  await act(async () => {
    undoBtn.click()
    await vi.advanceTimersByTimeAsync(0)
  })
  expect(world.committed).toEqual(['B', 'C', 'B'])
  expect(canRedoText(TARGET)).toBe(true) // 二次定稿前文本 redo 确实非空
  expect(canUndoText(TARGET)).toBe(true)
  expect(useReaderStore.getState().tabs[P]?.unfinalized).toBe(true)
  // 二次定稿：文本 redo 清、文本 undo 保留、U 清、零重复写、UI=DB=B
  await act(async () => {
    await expect(finalizeTab(P)).resolves.toBe(true)
  })
  expect(canRedoText(TARGET)).toBe(false)
  expect(canUndoText(TARGET)).toBe(true)
  expect(world.committed).toEqual(['B', 'C', 'B'])
  expect(world.rowComment(A.id)).toBe('B')
  expect(useReaderStore.getState().tabs[P]?.unfinalized).toBe(false)
  expect(textarea().value).toBe('B')
})

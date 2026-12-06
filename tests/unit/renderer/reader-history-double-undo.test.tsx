// @vitest-environment jsdom
/**
 * [F-UNDOTEST-01 ③] U3 连按两次 history 命令的排队（reader 常规档主例＋文本层
 * Ctrl+Z＋off 回退对照）。reader-op-history-run.test:137-164 原是分别 await——
 * 本件锁「不 await 命令①即发 undo②」的排队语义：回执扣住时只有首笔请求、
 * 首笔未移栈；放行后②携前笔落库值为确证端态（reader 档必发 expected，无条件断
 * 言；off 档按档位分列允许无 expected）、目标前一项；两笔各成功、写序 B,A、
 * 实库终值 A、不是同一项执行两遍；R 顶序 u1→u2（逐项 redo 验身份＋实库终值 C）。
 * 场景前提经真实写建立（A→B→C 两次实写、blur 结束会话得两个独立操作项、DB 真实
 * 到 C）；文本层另格验 controller historyTail 非并发与 opposite 端态（按该层实际
 * 映射，不硬套操作项 id）。写端=createReaderUndoWorld 生产 service 直连（真实条
 * 件写守卫裁决），实库终值经 repos 回读断言。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'
import {
  advanceIdle, blurComment, createReaderUndoWorld, flushMicrotasks, queryTextarea, textUndoKey,
  typeComment, type ReaderUndoWorld
} from '../../utils/reader-undo-real-world'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'
const apiStub = makeApiStub({ reader: {} })

import { configureReaderHistoryBackend, resetReaderHistoryBackendForTests, setReaderHistoryWorkspaceId } from '../../../src/renderer/shared/history/reader-history-backend'
import { undoActiveTab, redoActiveTab } from '../../../src/renderer/features/reader/state/reader-save-coordinator'
import { clearStack, openReaderOpHistory, peekRedo, peekUndo, redoDepth, stackDepth, type ReaderOperationEntry } from '../../../src/renderer/features/reader/state/annotation-undo'
import { canRedoText, canUndoText, clearAllTextHistory } from '../../../src/renderer/features/reader/state/reader-text-history'
import { resetReaderTextSharedHistoryForTests } from '../../../src/renderer/features/reader/state/reader-text-shared-history'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { AnnotationPopups } from '../../../src/renderer/features/reader/view/AnnotationPopups'
import type { Annotation, AnnotationRect } from '../../../src/shared/models/annotation'

const P = 'p-u3-double'
const RECT: AnnotationRect = { page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.05 }
const TARGET: { paperId: string; kind: 'annotation-comment'; annotationId: string } = {
  paperId: P, kind: 'annotation-comment', annotationId: ''
}

let world: ReaderUndoWorld
let dbRow: Annotation // 实库预置行（服务端 id/时间戳；操作项 before/after 由真实写回显建链）
let root: Root | null = null
let host: HTMLDivElement | null = null

beforeEach(() => {
  vi.useFakeTimers()
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
  document.body.innerHTML = ''
  world.close()
  clearStack(P)
  clearAllTextHistory()
  resetReaderTextSharedHistoryForTests()
  resetReaderHistoryBackendForTests()
  resetTabLanes()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  vi.useRealTimers()
  vi.clearAllMocks()
})

/** 档位装配：建真实链 world＋预置实库行＋挂运输层＋开操作历史 scope */
function setupMode(backend: 'reader' | 'off', workspaceId: string): void {
  configureReaderHistoryBackend(backend)
  setReaderHistoryWorkspaceId(workspaceId)
  world = createReaderUndoWorld(P, workspaceId)
  dbRow = world.seedAnnotation({
    page: 0, kind: 'highlight', color: 'yellow', quoteText: 'U3 连按引文', prefixText: '前',
    suffixText: '后', startOffset: 1, endOffset: 10, rects: [RECT], comment: 'A'
  })
  TARGET.annotationId = dbRow.id
  ;(apiStub.reader as { updateAnnotation: unknown }).updateAnnotation = (req: Parameters<ReaderUndoWorld['updateAnnotation']>[0]) =>
    world.updateAnnotation(req)
  if (backend === 'reader') openReaderOpHistory(P)
}

/** 挂真实编辑器（A 已就绪 tab）；返回后 textarea 可输入 */
function mountEditor(): void {
  useReaderStore.setState({ tabs: { [P]: makeTab(P, { annotations: [dbRow] }) }, order: [P], activeId: P })
  act(() => {
    root?.render(
      <AnnotationPopups
        menu={null} editing={{ annotation: dbRow, rect: RECT }} busy={false}
        setMenu={vi.fn()} setEditing={vi.fn()} setBusy={vi.fn()} onChanged={vi.fn()}
      />
    )
  })
}

const dispatched = (): string[] => world.calls.map((call) => call.comment)

/** 前提经真实写建立＋回执扣住的连按两键全流程；返回两个独立操作项身份 */
async function doubleUndoHeldReceipt(strictExpected: boolean): Promise<{ u1: ReaderOperationEntry; u2: ReaderOperationEntry }> {
  mountEditor()
  typeComment(host!, 'B')
  await advanceIdle(IDLE_FLUSH_MS)
  const u1 = peekUndo(P)!
  expect(world.committed).toEqual(['B'])
  blurComment(host!) // 两次独立 comment-edit 的真实会话边界（零额外写）
  typeComment(host!, 'C')
  await advanceIdle(IDLE_FLUSH_MS)
  const u2 = peekUndo(P)!
  expect(u2.id).not.toBe(u1.id)
  expect(stackDepth(P)).toBe(2)
  expect(world.committed).toEqual(['B', 'C'])
  expect(world.rowComment(dbRow.id)).toBe('C') // 前提：两项均已真实落库
  world.holdFrom = world.calls.length + 2 // 扣住接下来两笔（undo①②）回执（已提交、回执在途）
  let first: Promise<boolean> = Promise.resolve(false)
  act(() => {
    first = undoActiveTab() // 命令起步同步段（预 flush 捕获）收进 act
  })
  await vi.waitFor(() => expect(dispatched()).toEqual(['B', 'C', 'B'])) // ①已派发且回执扣住
  let second: Promise<boolean> = Promise.resolve(false)
  act(() => {
    second = undoActiveTab() // 不 await 命令①即发 undo②
  })
  expect(dispatched()).toEqual(['B', 'C', 'B']) // 此时只有 B 请求、没有 A
  expect(stackDepth(P)).toBe(2) // 首笔未移栈
  expect(redoDepth(P)).toBe(0)
  world.release(0) // 放①（gates 按扣住顺序：恰只扣住两笔，0=①、1=②）
  await flushMicrotasks()
  expect(await first).toBe(true)
  await flushMicrotasks() // ②排队派发收进 act
  await vi.waitFor(() => expect(dispatched()).toEqual(['B', 'C', 'B', 'A'])) // ②服务入口观察点
  const secondCall = world.calls[3]!
  if (strictExpected) {
    // reader 生产路径（reader-op-run executeEntry）本就必发 expected——无条件断言
    expect(secondCall.expectedComment).toBe('B') // ②携 B 确证端态（缺席=null 即红）
  }
  expect(secondCall.comment).toBe('A') // ②目标 A
  expect(peekRedo(P)?.id).toBe(u2.id) // 首项已进 R
  expect(peekUndo(P)?.id).toBe(u1.id) // H 顶是 u1
  world.release(1) // 再放②
  await flushMicrotasks()
  expect(await second).toBe(true)
  expect(world.committed).toEqual(['B', 'C', 'B', 'A']) // 实库写序 B,A、各成功一笔
  expect(world.rowComment(dbRow.id)).toBe('A') // 实库终值 A
  expect(stackDepth(P)).toBe(0)
  expect(redoDepth(P)).toBe(2)
  expect(peekRedo(P)?.id).toBe(u1.id) // R 从顶为 u1
  return { u1, u2 }
}

it('U3 主例：undo① 扣回执时发 undo②——排队不并发，写序 B,A，逐项 redo 验身份', async () => {
  setupMode('reader', 'ws-u3')
  const { u1, u2 } = await doubleUndoHeldReceipt(true)
  expect(peekRedo(P)?.id).not.toBe(u2.id) // R 顶是 u1 而非已撤过的 u2
  // 逐项 redo 验身份：R 顶序 u1→u2，实库写序 B,C，不是同一项执行两遍
  await act(async () => {
    await expect(redoActiveTab()).resolves.toBe(true)
    await expect(redoActiveTab()).resolves.toBe(true)
  })
  expect(world.committed).toEqual(['B', 'C', 'B', 'A', 'B', 'C'])
  expect(world.rowComment(dbRow.id)).toBe('C') // 实库终值 C（两次 redo 各落一笔）
  expect(redoDepth(P)).toBe(0)
  expect(stackDepth(P)).toBe(2)
  expect(peekUndo(P)?.id).toBe(u2.id)
  expect(u1.id).not.toBe(u2.id)
})

it('U3 文本层：两次 Ctrl+Z 连按——historyTail 排队非并发，端态回 A；redo 按该层映射回 C', async () => {
  setupMode('reader', 'ws-u3-text')
  mountEditor()
  typeComment(host!, 'B')
  await advanceIdle(IDLE_FLUSH_MS)
  typeComment(host!, 'C')
  await advanceIdle(IDLE_FLUSH_MS)
  expect(world.committed).toEqual(['B', 'C'])
  // 两次 textarea Ctrl+Z 连按（matchTextLayerKey 识别路径；不等首笔回执）
  await act(async () => {
    textUndoKey(host!, false)
    textUndoKey(host!, false)
    await vi.advanceTimersByTimeAsync(0)
  })
  await vi.waitFor(() => expect(world.committed).toEqual(['B', 'C', 'B', 'A']))
  await flushMicrotasks()
  expect(queryTextarea(host!).value).toBe('A')
  expect(world.rowComment(dbRow.id)).toBe('A')
  expect(canUndoText(TARGET)).toBe(false) // 文本层两笔各撤一笔（非并发同顶）
  expect(canRedoText(TARGET)).toBe(true)
  // opposite 身份按文本层实际映射：Ctrl+Shift+Z 正向重放（首格回 B、再格回 C），不硬套操作项 id
  await act(async () => {
    textUndoKey(host!, true)
    await vi.advanceTimersByTimeAsync(0)
  })
  await vi.waitFor(() => expect(world.committed).toEqual(['B', 'C', 'B', 'A', 'B']))
  await flushMicrotasks()
  expect(queryTextarea(host!).value).toBe('B')
  expect(canUndoText(TARGET)).toBe(true)
  expect(canRedoText(TARGET)).toBe(true)
  await act(async () => {
    textUndoKey(host!, true)
    await vi.advanceTimersByTimeAsync(0)
  })
  await vi.waitFor(() => expect(world.committed).toEqual(['B', 'C', 'B', 'A', 'B', 'C']))
  await flushMicrotasks()
  expect(queryTextarea(host!).value).toBe('C')
  expect(world.rowComment(dbRow.id)).toBe('C')
  expect(canRedoText(TARGET)).toBe(false)
})

it('U3 off 对照：off 档同场景排队仍成立（回退路径，不以 off 代替常规 reader）', async () => {
  setupMode('off', 'ws-u3-off')
  const { u1, u2 } = await doubleUndoHeldReceipt(false)
  expect(u1.id).not.toBe(u2.id)
})

// @vitest-environment jsdom
/**
 * [F-UNDOTEST-01 ④] U4 切目标/卸载结束 comment-edit 编辑会话（onSessionEnd 真实
 * 接线：AnnotationPopups→AnnotationEditor→use-annotation-draft→注册表绑定 dispose
 * →endCommentEditSession）。reader-annotation-session-history 与 annotation-draft-
 * flush 均为手工/旁路面，不能替代。两独立 UI 例：①编辑目标 A→B→A；②整棵编辑器
 * 卸载→同 A 重挂。前置=在 A 等原编辑实写成功并保留旧 comment-edit 身份；不手工
 * blur/finalize/endSession/先写 B。断言随后写 A 第二值开启新操作项（新 id、深度
 * 增一、旧项 after 不变、新项 before=第一次实写值、实库终值 C）；同挂载同 A 对照
 * 确实合并。写端=createReaderUndoWorld 生产 service 直连（真实条件写守卫裁决）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'
import {
  advanceIdle, createReaderUndoWorld, typeComment, type ReaderUndoWorld
} from '../../utils/reader-undo-real-world'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'
const apiStub = makeApiStub({ reader: {} })

import { configureReaderHistoryBackend, resetReaderHistoryBackendForTests, setReaderHistoryWorkspaceId } from '../../../src/renderer/shared/history/reader-history-backend'
import {
  clearReaderOpHistory, lookupReaderOpHistory, openReaderOpHistory, peekUndo, stackDepth
} from '../../../src/renderer/features/reader/state/annotation-undo'
import { clearAllTextHistory } from '../../../src/renderer/features/reader/state/reader-text-history'
import { resetReaderTextSharedHistoryForTests } from '../../../src/renderer/features/reader/state/reader-text-shared-history'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { AnnotationPopups } from '../../../src/renderer/features/reader/view/AnnotationPopups'
import type { Annotation, AnnotationRect } from '../../../src/shared/models/annotation'

const P = 'p-u4-boundary'
const RECT: AnnotationRect = { page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.05 }

let world: ReaderUndoWorld
/** 实库预置行模板（服务端 id/时间戳；其他标注沿用其业务字段形） */
let makeRow: () => Annotation
let root: Root | null = null
let host: HTMLDivElement | null = null

beforeEach(() => {
  vi.useFakeTimers()
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('ws-u4')
  world = createReaderUndoWorld(P, 'ws-u4')
  makeRow = (): Annotation => world.rowOf(
    world.seedAnnotation({
      page: 0, kind: 'highlight', color: 'yellow', quoteText: 'U4 引文', prefixText: '前',
      suffixText: '后', startOffset: 1, endOffset: 10, rects: [RECT], comment: 'A'
    }).id
  )
  ;(apiStub.reader as { updateAnnotation: unknown }).updateAnnotation = (req: Parameters<ReaderUndoWorld['updateAnnotation']>[0]) =>
    world.updateAnnotation(req)
  openReaderOpHistory(P)
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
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
  clearReaderOpHistory(P)
  clearAllTextHistory()
  resetReaderTextSharedHistoryForTests()
  resetReaderHistoryBackendForTests()
  resetTabLanes()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  vi.useRealTimers()
  vi.clearAllMocks()
})

/** 渲染编辑目标（换 annotation=换 key=卸载重挂；tab 标注数组与该行合并） */
function renderPopups(annotation: Annotation): void {
  const current = useReaderStore.getState().tabs[P]?.annotations ?? []
  const exists = current.some((x) => x.id === annotation.id)
  const annotations = exists ? current.map((x) => (x.id === annotation.id ? annotation : x)) : [...current, annotation]
  useReaderStore.setState({ tabs: { ...useReaderStore.getState().tabs, [P]: makeTab(P, { annotations }) }, order: [P], activeId: P })
  act(() => {
    root?.render(
      <AnnotationPopups
        menu={null} editing={{ annotation, rect: RECT }} busy={false}
        setMenu={vi.fn()} setEditing={vi.fn()} setBusy={vi.fn()} onChanged={vi.fn()}
      />
    )
  })
}

/** 整棵编辑器卸载（同 root 换渲染空树——dispose 通知经绑定 cleanup 触发） */
function unrenderPopups(): void {
  act(() => {
    root?.render(<div />)
  })
}

/** store 现行（断言在场后返回——避免可选链后非空断言） */
function tabRow(id: string): Annotation {
  const row = useReaderStore.getState().tabs[P]?.annotations.find((x) => x.id === id)
  expect(row).toBeDefined()
  return row as Annotation
}

/** 首次实写（等原编辑落库成功）并返回旧 comment-edit 身份与实写值 */
async function writeFirst(target: Annotation, value: string): Promise<{ firstId: string; storeRow: Annotation }> {
  renderPopups(target)
  typeComment(host!, value)
  await advanceIdle(IDLE_FLUSH_MS)
  expect(world.committed).toEqual([value])
  const first = peekUndo(P)!
  expect(first.kind === 'comment-edit' ? first.before.comment : undefined).toBe('A')
  expect(first.kind === 'comment-edit' ? first.after.comment : undefined).toBe(value)
  expect(stackDepth(P)).toBe(1)
  const storeRow = tabRow(target.id)
  expect(storeRow.comment).toBe(value)
  return { firstId: first.id, storeRow }
}

/** 第二值开启新操作项的共同事实：新 id、深度增一、旧项 after 不变、新项 before=首次实写值 */
function expectSecondItemDistinct(firstId: string, firstValue: string): void {
  expect(stackDepth(P)).toBe(2)
  const top = peekUndo(P)!
  expect(top.id).not.toBe(firstId)
  expect(top.kind === 'comment-edit' ? top.before.comment : undefined).toBe(firstValue)
  const oldEntry = lookupReaderOpHistory(P)!
    .orderedUnits()
    .map((unit) => unit.changes)
    .find((c) => c.kind === 'comment-edit' && c.id === firstId)
  expect(oldEntry !== undefined && oldEntry.kind === 'comment-edit' ? oldEntry.after.comment : undefined).toBe(firstValue)
}

it('①切目标 A→B→A：会话终止，随后写 A 第二值开启新操作项', async () => {
  const a = makeRow()
  const { firstId } = await writeFirst(a, 'B')
  renderPopups({ ...a, id: 'anno-u4-other', comment: '' }) // 切到 B（不编辑——不写 B）
  unrenderPopups()
  renderPopups(tabRow(a.id)) // 切回 A（携已落库行）
  typeComment(host!, 'C')
  await advanceIdle(IDLE_FLUSH_MS)
  expect(world.committed).toEqual(['B', 'C'])
  expectSecondItemDistinct(firstId, 'B')
  expect(world.rowComment(a.id)).toBe('C') // 实库终值（真实写端裁决）
})

it('②整棵编辑器卸载→同 A 重挂：dispose 通知终止会话，第二值开启新操作项', async () => {
  const a = makeRow()
  const { firstId } = await writeFirst(a, 'B')
  unrenderPopups() // 整棵卸载（不经 blur/finalize/endSession）
  renderPopups(tabRow(a.id)) // 同 A 重挂
  typeComment(host!, 'C')
  await advanceIdle(IDLE_FLUSH_MS)
  expect(world.committed).toEqual(['B', 'C'])
  expectSecondItemDistinct(firstId, 'B')
  expect(world.rowComment(a.id)).toBe('C')
})

it('对照：同挂载同 A 续写合并为同一项（深度增一确由会话终止造成）', async () => {
  const a = makeRow()
  const { firstId } = await writeFirst(a, 'B')
  typeComment(host!, 'C') // 同挂载续写，无任何会话终止边界
  await advanceIdle(IDLE_FLUSH_MS)
  expect(world.committed).toEqual(['B', 'C'])
  expect(stackDepth(P)).toBe(1) // 不增一
  const top = peekUndo(P)!
  expect(top.id).toBe(firstId) // 同一操作项
  expect(top.kind === 'comment-edit' ? top.after.comment : undefined).toBe('C') // 只推进 after
})

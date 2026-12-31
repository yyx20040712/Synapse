/**
 * [W12-E2 01 批中性拆件] AnnotationEditor 单元语义世界件——原
 * annotation-editor-units.test.ts 的共享夹具迁驻（常量、前后钩子体、编辑器
 * 渲染与交互助手）。断言与行为零改动：原件（单元边界＋操作层代际失效）与
 * 拆出的 blur/flush-then-undo 件共用本世界，beforeEach/afterEach 语义逐行
 * 保留，注释随迁。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { expect, vi } from 'vitest'
import { makeAnnotation } from '../../utils/factories'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'
import type { AnnotationRect } from '../../../src/shared/models/annotation'
import { clearAllTextHistory } from '../../../src/renderer/features/reader/state/reader-text-history'
import { resetReaderTextSharedHistoryForTests } from '../../../src/renderer/features/reader/state/reader-text-shared-history'
import {
  configureReaderHistoryBackend,
  currentReaderHistoryBackend,
  resetReaderHistoryBackendForTests,
  setReaderHistoryWorkspaceId
} from '../../../src/renderer/shared/history/reader-history-backend'
import { AnnotationEditor } from '../../../src/renderer/features/reader/view/AnnotationEditor'
import type { TextHistoryCommandContext, TextRawWriteResult } from '../../../src/renderer/shared/history/text-history-command-context'
import type { TextTargetKey } from '../../../src/renderer/features/reader/state/reader-text-history'
import { textHistoryEchoLedger } from '../../../src/renderer/shared/history/text-history-echo'

export const RECT: AnnotationRect = { page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.05 }
export const TARGET = { paperId: 'paper-1', kind: 'annotation-comment', annotationId: 'anno-1' } as const
export const EMPTY_TARGET = { paperId: 'paper-1', kind: 'annotation-comment', annotationId: 'anno-empty' } as const

let root: Root | null = null
let host: HTMLDivElement | null = null

/** 原 annotation-editor-units.test.ts beforeEach 体（逐行保留）。 */
export function setupWorld(): void {
  // W12-E2 02b：唯一路由——env 条件档位退役，恒 reader（非空 workspace，scope 可开）
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('ws-annotation-editor-units')
  expect(currentReaderHistoryBackend()).toBe('reader')
  vi.useFakeTimers()
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
}

/** 原 afterEach 体（逐行保留）。 */
export function teardownWorld(): void {
  act(() => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
  document.body.innerHTML = ''
  vi.useRealTimers()
  vi.clearAllMocks()
  clearAllTextHistory()
  resetReaderTextSharedHistoryForTests()
  resetReaderHistoryBackendForTests()
}

/** describe 内显式卸载（原用例体 `act(unmount)→root=null` 直读写位点收口，行为同序）。 */
export function unmountEditorHost(): void {
  act(() => {
    root?.unmount()
  })
  root = null
}

/** describe 内显式重挂（原用例体 `root = createRoot(host!)` 位点收口）。 */
export function remountEditorHost(): void {
  root = createRoot(host!)
}

export function typeInto(el: HTMLTextAreaElement, text: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
  act(() => {
    setter?.call(el, text)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

export function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void } {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

/** 模拟真实普通写回执：reader 档把 Annotation 行登记到精确 unit 台账。 */
export function recordOrdinaryEcho(
  comment: string,
  key: TextTargetKey,
  context?: TextHistoryCommandContext
): void {
  if (
    currentReaderHistoryBackend() === 'off' ||
    context?.historyScope === undefined ||
    context.unitIds === undefined
  ) return
  textHistoryEchoLedger.echoUnits(
    context.historyScope,
    context.unitIds,
    { id: `ordinary-${comment}`, paperId: key.paperId },
    comment
  )
}

export function renderEditor(
  props: Partial<Parameters<typeof AnnotationEditor>[0]> = {}
): { onAutosave: ReturnType<typeof vi.fn>; onHistoryWrite: ReturnType<typeof vi.fn>; reader: boolean } {
  const plainAutosave = vi.fn((_comment: string) => Promise.resolve(true))
  const reader = currentReaderHistoryBackend() !== 'off'
  const onAutosave = vi.fn(async (comment: string, key: TextTargetKey, context?: TextHistoryCommandContext): Promise<boolean> => {
    const ok = await plainAutosave(comment)
    if (ok) recordOrdinaryEcho(comment, key, context)
    return ok
  })
  const rawBase = (props.onAutosave ?? onAutosave) as (
    comment: string,
    key: TextTargetKey,
    context?: TextHistoryCommandContext
  ) => Promise<boolean | TextRawWriteResult>
  const onAutosaveRaw = vi.fn(async (comment: string, key: TextTargetKey, context?: TextHistoryCommandContext): Promise<TextRawWriteResult> => {
    const result = await rawBase(comment, key, context)
    const ok = typeof result === 'boolean' ? result : result.ok
    return reader
      ? { ok, row: { id: `raw-${comment}` }, echoUnits: context?.unitIds?.map((unit) => ({ unitId: unit.unitId })) }
      : result
  })
  const historyBase = (props.onHistoryWriteRaw ?? vi.fn((_comment: string) => Promise.resolve(true))) as (
    comment: string,
    key: TextTargetKey,
    context?: TextHistoryCommandContext
  ) => Promise<boolean | TextRawWriteResult>
  const onHistoryWrite = vi.fn(async (comment: string, key: TextTargetKey, context?: TextHistoryCommandContext): Promise<TextRawWriteResult> => {
    const result = await historyBase(comment, key, context)
    const ok = typeof result === 'boolean' ? result : result.ok
    return reader ? { ok, row: { id: `history-${comment}` } } : result
  })
  // [B4-A 回炉 R5 fixture migration] 裸写体端口必选：夹具写体本就不入链，同一桩兼作裸通道
  act(() => {
    root!.render(
      <AnnotationEditor
        annotation={makeAnnotation()}
        rect={RECT}
        busy={false}
        onCancel={vi.fn()}
        onDelete={vi.fn()}
        {...props}
        onAutosave={props.onAutosave ?? onAutosave}
        onAutosaveRaw={onAutosaveRaw}
        onHistoryWriteRaw={onHistoryWrite}
      />
    )
  })
  return { onAutosave, onHistoryWrite, reader }
}

export function textarea(): HTMLTextAreaElement {
  return host!.querySelector('textarea') as HTMLTextAreaElement
}

export function undoBtn(): HTMLButtonElement {
  return host!.querySelector<HTMLButtonElement>('[data-testid="annotation-editor-undo"]')!
}

export function redoBtn(): HTMLButtonElement {
  return host!.querySelector<HTMLButtonElement>('[data-testid="annotation-editor-redo"]')!
}

/** 冲微任务到链终态（undo/redo 异步真实链） */
export async function settle(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0)
  })
}

export async function clickUndo(): Promise<void> {
  act(() => {
    undoBtn().click()
  })
  await settle()
}

export async function clickRedo(): Promise<void> {
  act(() => {
    redoBtn().click()
  })
  await settle()
}

/** 空闲到期（单元提交+落库） */
export async function idle(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS)
  })
}

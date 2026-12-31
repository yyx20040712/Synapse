// @vitest-environment jsdom
/**
 * [F-RDR-02] AnnotationEditor IME 守卫 + 点击重聚焦（annotation-editor-ux.test.tsx
 * 拆件——母件超存量行数锁，本 describe 整段迁出，夹具与断言不变）。
 * 组词期按键不消费（IME 守卫）：Escape 不关弹层、ctrl+z 不打断组词；容器
 * pointerdown 重聚焦输入框、按钮不抢焦。自动保存反馈与撤销/重做值栈语义仍在母件。
 * 输入模拟对齐 lineage-tag-edit.test.tsx（native value setter + input 事件）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeAnnotation } from '../../utils/factories'
import type { AnnotationRect } from '../../../src/shared/models/annotation'
import { clearAllTextHistory, type TextTargetKey } from '../../../src/renderer/features/reader/state/reader-text-history'
import { AnnotationEditor } from '../../../src/renderer/features/reader/view/AnnotationEditor'
import { recordOrdinaryEcho } from './annotation-editor-units-world'
import type { TextHistoryCommandContext, TextRawWriteResult } from '../../../src/renderer/features/reader/state/reader-text-controller-model'
import { setReaderHistoryWorkspaceId, configureReaderHistoryBackend } from '../../../src/renderer/shared/history/reader-history-backend'
// 本件无 resetModules——静态钉即模块终态（reader 档＋非空 workspace，scope 可开）
configureReaderHistoryBackend('reader')
setReaderHistoryWorkspaceId('ws-02b-unpin')

/** 完整形态最小标注（comment 可覆写——lastSaved 语义用例需非空初值） */
const RECT: AnnotationRect = { page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.05 }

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
  vi.useRealTimers()
  vi.clearAllMocks()
  // [B4-A R1] 文本值历史注册表模块态隔离（跨视图驻留语义——用例间按 target 清）
  clearAllTextHistory()
})

/** textarea 输入（lineage-tag-edit 同款：native setter + input 事件） */
function typeInto(el: HTMLTextAreaElement, text: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
  act(() => {
    setter?.call(el, text)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

/** textarea 上派发 keydown（cancelable——断言 defaultPrevented 用） */
function pressKey(el: Element, init: KeyboardEventInit): void {
  act(() => {
    el.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }))
  })
}

function renderEditor(
  props: Partial<Parameters<typeof AnnotationEditor>[0]> = {}
): { onAutosave: ReturnType<typeof vi.fn>; onCancel: ReturnType<typeof vi.fn> } {
  const onAutosave = vi.fn(async (_comment: string): Promise<boolean> => true)
  const onCancel = vi.fn()
  // [W12-E2 02b] 三通道写体分离（units-world 同形）：普通写=布尔+真实回显登记
  // （recordOrdinaryEcho——后续 undo 的 endpoint 行判据）；裸写/反向写=结构化回执
  // （row+echoUnits——runSharedTextHistory execute 的「缺少真实回显」失败面）。
  // base=注入桩或默认桩：注入桩照常承接计数断言（三通道同源委托）。
  const base = (props.onAutosave ?? onAutosave) as (
    comment: string,
    key?: TextTargetKey,
    context?: TextHistoryCommandContext
  ) => Promise<boolean | TextRawWriteResult>
  const asOk = (result: boolean | TextRawWriteResult): boolean =>
    typeof result === 'boolean' ? result : result.ok
  const ordinaryWrap = vi.fn(async (comment: string, key: TextTargetKey, context?: TextHistoryCommandContext): Promise<boolean> => {
    const ok = asOk(await base(comment, key, context))
    if (ok) recordOrdinaryEcho(comment, key, context)
    return ok
  })
  const rawWrap = vi.fn(async (comment: string, key: TextTargetKey, context?: TextHistoryCommandContext): Promise<TextRawWriteResult> => {
    const ok = asOk(await base(comment, key, context))
    return { ok, row: { id: `raw-${comment}` }, echoUnits: context?.unitIds?.map((unit) => ({ unitId: unit.unitId })) }
  })
  const historyWrap = vi.fn(async (comment: string, key: TextTargetKey, context?: TextHistoryCommandContext): Promise<TextRawWriteResult> => {
    const ok = asOk(await base(comment, key, context))
    return { ok, row: { id: `history-${comment}` } }
  })
  act(() => {
    root!.render(
      <AnnotationEditor
        annotation={makeAnnotation()}
        rect={RECT}
        busy={false}
        onCancel={onCancel}
        onDelete={vi.fn()}
        {...props}
        onAutosave={ordinaryWrap}
        onAutosaveRaw={rawWrap}
        onHistoryWriteRaw={historyWrap}
      />
    )
  })
  return { onAutosave, onCancel }
}

function textarea(): HTMLTextAreaElement {
  const el = host!.querySelector('textarea')
  expect(el).not.toBeNull()
  return el as HTMLTextAreaElement
}

function undoBtn(): HTMLButtonElement {
  return host!.querySelector<HTMLButtonElement>('[data-testid="annotation-editor-undo"]')!
}

/** 容器/按钮上派发 pointerdown（jsdom 无 PointerEvent 构造器——MouseEvent 同名
 *  形态，split-pane.test ptrAct 先例；React 按事件类型名委托） */
function ptrDown(target: Element): void {
  act(() => {
    target.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }))
  })
}

describe('F-RDR-02 IME 守卫 + 点击重聚焦 —— AnnotationEditor', () => {
  it('组词期按键不消费（IME 守卫）：Escape 不关弹层、ctrl+z 不打断组词', () => {
    const { onCancel } = renderEditor()
    const ta = textarea()
    // 组词前入栈 'a'（无守卫时 ctrl+z 会回退——红绿判别点）
    typeInto(ta, 'a')
    act(() => {
      ta.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    })
    pressKey(ta, { key: 'Escape', isComposing: true })
    expect(onCancel).not.toHaveBeenCalled()
    const zEvt = new KeyboardEvent('keydown', {
      key: 'z',
      ctrlKey: true,
      isComposing: true,
      bubbles: true,
      cancelable: true
    })
    act(() => {
      ta.dispatchEvent(zEvt)
    })
    expect(zEvt.defaultPrevented).toBe(false)
    expect(ta.value).toBe('a')
  })
  it('D6 点击弹层空白重聚焦输入框；点击按钮不抢焦', () => {
    renderEditor()
    const ta = textarea()
    const editor = host!.querySelector('[data-testid="annotation-editor"]')!
    act(() => {
      ta.blur()
    })
    expect(document.activeElement).not.toBe(ta)
    ptrDown(editor)
    expect(document.activeElement).toBe(ta)
    // 按钮有自己的交互：pointerdown 冒泡到容器也不抢焦（撤销钮先输一字使能）
    typeInto(ta, 'a')
    act(() => {
      ta.blur()
    })
    ptrDown(undoBtn())
    expect(document.activeElement).not.toBe(ta)
  })
})

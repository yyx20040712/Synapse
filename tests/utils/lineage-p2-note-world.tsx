/**
 * [F-NOTECLICK-01] P2 笔记单测共用世界件（提交① NOTECLICK 先建本波所需部分；
 * 提交② NOTEFOCUS 再扩展）。真实 LineageFloatingNotes+真 store+api 桩；
 * 挂载/复位/事件派发/清场单源（挂载桩口径=lineage-floating-note-ui 的 own 域
 * rect/offset 量测桩）。被测组件的加载顺序契约由本件首条 import 承载：
 * api-client-mock 先求值注册 vi.mock，随后才求值被测模块。
 */
import { makeApiStub } from './api-client-mock'

const stubApi = makeApiStub({
  lineage: {
    graph: vi.fn(),
    upsertFloatingNote: vi.fn(),
    removeFloatingNote: vi.fn()
  }
})

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { vi } from 'vitest'
import type { FloatingNote } from '../../src/shared/models/lineage'
import { useLineageStore } from '../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore } from '../../src/renderer/features/lineage/lineage-view.store'
import { LineageFloatingNotes } from '../../src/renderer/features/lineage/LineageFloatingNotes'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

/** 笔记夹具（own 域坐标；缺省 id=fn-1） */
export function makeNote(over: Partial<FloatingNote> = {}): FloatingNote {
  return {
    id: over.id ?? 'fn-1',
    folderId: '__main__',
    x: 100,
    y: 100,
    content: '内容甲',
    createdAt: 't0',
    updatedAt: 't0',
    ...over
  }
}

/** store 复位（两 store 夹具+api 桩 reset；graph 常备空图应答） */
export function resetNoteStores(notes: FloatingNote[]): void {
  useLineageStore.setState({
    nodes: [],
    edges: [],
    floatingNotes: notes,
    status: 'ready',
    error: null,
    saveStatus: 'clean',
    lastWriteError: null,
    queue: [],
    flushing: false,
    inflight: null,
    undoStack: [],
    redoStack: [],
    folderId: '__main__'
  })
  useLineageViewStore.setState({ mode: 'edit', tool: 'select', zoom: 1 })
  document.documentElement.style.removeProperty('--ui-scale')
  for (const fn of Object.values(stubApi.lineage)) fn.mockReset()
  stubApi.lineage.graph.mockResolvedValue({ ok: true, data: { nodes: [], edges: [], floatingNotes: [] } })
}

export interface MountedNotes {
  /** 量测桩载体（.tl-content） */
  contentEl: HTMLDivElement
  unmount(): Promise<void>
}

/** 挂载真实组件（复位→建壳→render；返回卸载清场句柄） */
export async function mountFloatingNotes(notes: FloatingNote[]): Promise<MountedNotes> {
  resetNoteStores(notes)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const contentEl = document.createElement('div')
  contentEl.className = 'tl-content'
  host.appendChild(contentEl)
  contentEl.getBoundingClientRect = () =>
    ({ left: 40, top: 20, right: 1040, bottom: 820, width: 1000, height: 800, x: 40, y: 20 }) as DOMRect
  Object.defineProperty(contentEl, 'offsetWidth', { value: 1000, configurable: true })
  Object.defineProperty(contentEl, 'offsetHeight', { value: 800, configurable: true })
  let root: Root | null = null
  await act(async () => {
    root = createRoot(host)
    root.render(<LineageFloatingNotes contentRef={{ current: contentEl }} />)
  })
  return {
    contentEl,
    unmount: async () => {
      await act(async () => {
        root?.unmount()
      })
      host.remove()
    }
  }
}

/** 鼠标/指针事件派发（jsdom 无 PointerEvent——MouseEvent+pointerId 注入；
 * 返回=!preventDefault 被调用（cancelable 派发的取消判别） */
function fire(type: string, el: Element, opts: { button?: number; pointerId?: number } = {}): boolean {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, button: opts.button ?? 0 })
  if (opts.pointerId !== undefined) Object.defineProperty(e, 'pointerId', { value: opts.pointerId })
  return el.dispatchEvent(e)
}
/** 正文/壳体 pointerdown（主键） */
export const pdown = (el: Element, pointerId = 1): boolean => fire('pointerdown', el, { pointerId })
/** 壳体 mousedown（button 缺省主键；返回=!被取消） */
export const mdown = (el: Element, button = 0): boolean => fire('mousedown', el, { button })
/** 主键 pointerup/pointercancel（settle 清理面） */
export const pup = (el: Element, pointerId = 1): void => void fire('pointerup', el, { pointerId })
export const pcancel = (el: Element, pointerId = 1): void => void fire('pointercancel', el, { pointerId })

/** 受控输入写入（React 受控 setter 直写+input 派发） */
export function typeInto(ta: HTMLTextAreaElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
  setter.call(ta, value)
  ta.dispatchEvent(new Event('input', { bubbles: true }))
}

/** 真实 blur（focusout 冒泡——React onBlur 委托源） */
export function blurTa(ta: HTMLElement): void {
  ta.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
}

export const storeState = (): ReturnType<typeof useLineageStore.getState> => useLineageStore.getState()
export const noteElOf = (id: string): HTMLElement | null =>
  document.querySelector(`.tl-note[data-note-id="${id}"]`)
export const textElOf = (note: HTMLElement): Element => note.querySelector('.tl-note-text')!
/** 该笔记当前在场的编辑器 textarea（不在场=null） */
export const taOf = (id: string): HTMLTextAreaElement | null =>
  document.querySelector(`.tl-note[data-note-id="${id}"] textarea`)

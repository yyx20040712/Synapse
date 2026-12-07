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
export { stubApi } // [F-NOTEFOCUS-01] R 组后件失败注入用（mockReset 随 mount 复位承担）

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
  return { id: over.id ?? 'fn-1', folderId: '__main__', x: 100, y: 100, content: '内容甲', createdAt: 't0', updatedAt: 't0', ...over }
}

/** store 复位（两 store 夹具+api 桩 reset；graph 常备空图应答）。
 *  [F-NOTEFOCUS-01] 提交②补写链默认应答：upsert/remove 桩给出成功回显（未经门闩
 *  扣住的 IPC 透传成功——F/B 组无关写派发不炸；提交①用例不达 IPC，行为不变） */
export function resetNoteStores(notes: FloatingNote[]): void {
  useLineageStore.setState({
    nodes: [], edges: [], floatingNotes: notes, status: 'ready', error: null, saveStatus: 'clean',
    lastWriteError: null, queue: [], flushing: false, inflight: null, undoStack: [], redoStack: [], folderId: '__main__'
  })
  useLineageViewStore.setState({ mode: 'edit', tool: 'select', zoom: 1 })
  document.documentElement.style.removeProperty('--ui-scale')
  for (const fn of Object.values(stubApi.lineage)) fn.mockReset()
  stubApi.lineage.graph.mockResolvedValue({ ok: true, data: { nodes: [], edges: [], floatingNotes: [] } })
  stubApi.lineage.upsertFloatingNote.mockImplementation(
    (req: { id?: string; folderId: string; x: number; y: number; content: string }) =>
      Promise.resolve({ ok: true, data: noteRowOf(req, 't0') })
  )
  stubApi.lineage.removeFloatingNote.mockResolvedValue({ ok: true, data: { ok: true } })
}

/** upsert 请求→回显行（缺省 id 补齐——服务器采纳 provided id，同 id 回填） */
function noteRowOf(req: { id?: string; folderId: string; x: number; y: number; content: string }, stamp: string): FloatingNote {
  return { id: req.id ?? 'fn-x', folderId: req.folderId, x: req.x, y: req.y, content: req.content, createdAt: stamp, updatedAt: stamp }
}

export interface MountedNotes {
  /** 量测桩载体（.tl-content） */
  contentEl: HTMLDivElement
  unmount(): Promise<void>
}

/** 挂载真实组件（复位→建壳→render；返回卸载清场句柄）。
 *  [F-NOTEFOCUS-01] 量测桩在 render **之后**挂进宿主：React 19 createRoot 清空容器
 *  会把先挂的 .tl-content 移出树——事件派发/捕获路径依赖连通性（F4 滚动格实证） */
export async function mountFloatingNotes(notes: FloatingNote[]): Promise<MountedNotes> {
  resetNoteStores(notes)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const contentEl = document.createElement('div')
  contentEl.className = 'tl-content'
  contentEl.getBoundingClientRect = () =>
    ({ left: 40, top: 20, right: 1040, bottom: 820, width: 1000, height: 800, x: 40, y: 20 }) as DOMRect
  Object.defineProperty(contentEl, 'offsetWidth', { value: 1000, configurable: true })
  Object.defineProperty(contentEl, 'offsetHeight', { value: 800, configurable: true })
  let root: Root | null = null
  await act(async () => {
    root = createRoot(host)
    root.render(<LineageFloatingNotes contentRef={{ current: contentEl }} />)
  })
  host.appendChild(contentEl) // render 后挂载（React 容器清空行为——见头注）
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

/** 右键内容层空白弹创建菜单（事件目标=内容层自身——不过卡片/笔记/边命中让路判据） */
export function openCreateMenu(contentEl: HTMLElement): void {
  contentEl.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 700, clientY: 600 }))
}

/** 点锚定菜单项（React onClick 冒泡面）；菜单未开或项不存在即抛 */
export function clickMenuItem(label: string): void {
  const menu = document.body.querySelector('[data-testid="note-anchor-menu"]')
  if (menu === null) throw new Error('笔记锚定菜单未打开')
  const item = [...menu.querySelectorAll('[role="menuitem"]')].find((el) => el.textContent === label)
  if (item === undefined) throw new Error(`菜单项不存在：${label}`)
  item.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
}

/** 菜单创建（真实菜单动作路径——门拒格返回 null：floatingNotes 未前进）。
 *  弹菜单与点项分两段 act：setMenu 是 React 态——同段点击查不到菜单 DOM */
export async function createViaMenu(contentEl: HTMLElement): Promise<string | null> {
  const before = new Set(storeState().floatingNotes.map((n) => n.id))
  await act(async () => {
    openCreateMenu(contentEl)
  })
  await act(async () => {
    clickMenuItem('新建悬浮笔记')
  })
  const fresh = storeState().floatingNotes.filter((n) => !before.has(n.id))
  return fresh.length === 0 ? null : fresh[fresh.length - 1]!.id
}

/** document 捕获 focusin 迹（消费次数/对象断言用；stop 解除监听） */
export function trackFocusin(): { targets: Array<EventTarget | null>; stop(): void } {
  const targets: Array<EventTarget | null> = []
  const onFi = (e: FocusEvent): void => {
    targets.push(e.target)
  }
  document.addEventListener('focusin', onFi, true)
  return { targets, stop: () => document.removeEventListener('focusin', onFi, true) }
}

/** 结算窗原样放行（非 act）：F=0 的 useSyncExternalStore 同步重渲染经 queueMicrotask
 *  先于 result.then(settle,settle) 微任务运行——复现 P2-0 探针的相同 tick 偏序；act
 *  会把渲染推迟到检查点，令消费点先于重挂运行（jsdom 环境差异，非产品行为差异）。
 *  期间关闭 IS_REACT_ACT_ENVIRONMENT：act 外更新不告警，微任务级联保持真实顺序 */
export async function releaseSettleWindow(run: () => Promise<unknown>): Promise<void> {
  const g = globalThis as unknown as Record<string, unknown>
  const prev = g.IS_REACT_ACT_ENVIRONMENT
  g.IS_REACT_ACT_ENVIRONMENT = false
  try {
    await run()
  } finally {
    g.IS_REACT_ACT_ENVIRONMENT = prev
  }
}

// ── [F-NOTEFOCUS-01] 提交② NOTEFOCUS 扩展（计划 §4：菜单创建/transport 门闩/focus 迹）──
export interface UpsertGate {
  /** 被扣调用的请求 id（未捕获=null） */
  id(): string | null
  /** 放行：以捕获请求回显同 id 行（over 覆盖字段——错回显格改 id） */
  release(over?: Partial<FloatingNote>): void
  /** 拒绝：系统型失败一次（队首保留语义） */
  fail(message: string): void
  /** 拒绝：注入结构化错误（CONFLICT/ghost remap 格） */
  failWith(e: Error): void
}

/** transport 单次门闩：扣住首个匹配的 upsert-floating-note IPC（matchId 缺省=首次调用；
 *  不匹配的调用透传默认成功应答——F4 无关写格共用）直到 release/fail */
export function gateUpsertNoteOnce(matchId?: string): UpsertGate {
  type Req = { id: string; folderId: string; x: number; y: number; content: string }
  let captured: Req | null = null
  let done = false
  let settleGate: ((row: FloatingNote) => void) | null = null
  let breakGate: ((e: Error) => void) | null = null
  const held = new Promise<FloatingNote>((res, rej) => { settleGate = res; breakGate = rej })
  stubApi.lineage.upsertFloatingNote.mockImplementation((input: Req) => {
    if (done || (matchId !== undefined && input.id !== matchId)) {
      return Promise.resolve({ ok: true, data: noteRowOf(input, 't0') }) // 非门闩调用透传
    }
    done = true
    captured = input
    return held.then((row) => ({ ok: true, data: row }))
  })
  const reqOf = (): { id?: string; folderId: string; x: number; y: number; content: string } =>
    captured ?? { folderId: '__main__', x: 0, y: 0, content: '' }
  return {
    id: () => captured?.id ?? null,
    release: (over) => settleGate?.({ ...noteRowOf(reqOf(), 't1'), ...over }),
    fail: (message) => breakGate?.(new Error(message)),
    failWith: (e) => breakGate?.(e) // 结构化拒因（CONFLICT/GHOST_FOLDER 格）
  }
}

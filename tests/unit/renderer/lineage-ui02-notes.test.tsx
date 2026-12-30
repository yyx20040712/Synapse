// @vitest-environment jsdom
/**
 * [UI02 计划第 4 项·悬浮笔记面；F-FOLDERFLOW-01 未结项] 已选实线或虚线
 * （view.tool ∈ {draw-solid, draw-dashed}）时，悬浮笔记的显示与事件入口保持可用。
 * 需求=docs/design/2026-12-14_folder-workflow-requirements.md「UI02 脉络图直接操作」
 * （线型只选样式，两笔之间可直接修改笔记）；计划=docs/superpowers/plans/
 * 2026-12-14-folder-workflow.md「整体界面改造与专项验收」第 4 项。
 *
 * 只锁本次改动的面，不复制 select 工具下的既有格（lineage-floating-note-ui、
 * lineage-note-create-focus、lineage-note-handoff、lineage-note-idle-commit、
 * lineage-note-ime-composition 仍是各自合约的锚）：
 * - 改动=笔记交互门去掉 tool 判据（LineageFloatingNotes 的 sessionOpen、
 *   lineage-note-geom 的 notesInteractive）与创建复焦、甲→乙交接两处 tool 判据
 *   （use-note-create-focus、use-note-write-handoff）；use-note-drag 新增拖动中 Esc 中止。
 *   N1–N6 在实线（draw-solid）下跑，每格组合原先只被 tool 闸挡住的入口。
 * - 保留的保护以虚线（draw-dashed）核对（R1–R4）：saving 窗新交互闸、外控件得焦与
 *   退出冻结只撤焦不取消开框、输入框内 Esc 原生优先。两种线型在代码里走同一个判据，
 *   各有一组代表，不做全量双矩阵。
 * - 先红后绿：旧实现下各格都在入口红（菜单不开、编辑器或拖柄不在场）；N5 的「不收
 *   色板」与 N6 的组词期格同时约束 use-note-drag 的 Esc 消费口径（一次 Esc 只中止
 *   在手的拖动，色板等其他层不受影响；非画布 Esc 不中止）。
 *
 * 世界=w9-edge-scope-fixture 桥世界（真库/真协调器/桥桩；上述既有件同款装配）。
 * 观察点=桥 submit 记录、真实 DB 行与 DOM 标量（失败报告不展开 DOM 或 store 对象）。
 * 全局 Esc 单口探针（useLineageEscapeKey）与被测组件同根挂载。N4 以 fake timer 驱动
 * 真实 idle 计时（IDLE_FLUSH_MS 单源），其余格真计时：写链落定一律经 settleUntil
 * 在 act 作用域内等到落定，组件更新不出 act 警告。先 import 夹具、后 import 被测
 * 模块（api-client-mock 顺序契约）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setQuitClosing } from '../../../src/renderer/app/quit-closing-gate'
import { IDLE_FLUSH_MS } from '@shared/constants'
import {
  dbNote,
  forwardSubmits,
  holdMain,
  releaseMain,
  seedNote,
  setupEdgeScope,
  show,
  teardownEdgeScope
} from './w9-edge-scope-fixture'
import { LineageFloatingNotes } from '../../../src/renderer/features/lineage/LineageFloatingNotes'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore, type LineageTool } from '../../../src/renderer/features/lineage/lineage-view.store'
import {
  noteDraftPending,
  noteDraftSnapshot,
  setNoteDraftSnapshot
} from '../../../src/renderer/features/lineage/lineage-note-draft'
import { useLineageEscapeKey } from '../../../src/renderer/features/lineage/use-lineage-esc'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | null = null
let host: HTMLDivElement | null = null

/** 全局 Esc 单口探针（lineage-c1-esc / lineage-drawline-esc 同型） */
function EscProbe(): JSX.Element {
  useLineageEscapeKey()
  return <div />
}

/** 根容器即 .tl-content（lineage-note-create-focus 同款）；量测桩=own 域
 *  （原点 left=40/top=20，1000×800——lineage-floating-note-ui 同口径） */
async function mount(tool: LineageTool): Promise<void> {
  host = document.createElement('div')
  host.className = 'tl-content'
  document.body.appendChild(host)
  host.getBoundingClientRect = () =>
    ({ left: 40, top: 20, right: 1040, bottom: 820, width: 1000, height: 800, x: 40, y: 20 }) as DOMRect
  Object.defineProperty(host, 'offsetWidth', { value: 1000, configurable: true })
  Object.defineProperty(host, 'offsetHeight', { value: 800, configurable: true })
  document.documentElement.style.removeProperty('--ui-scale')
  const mounted = createRoot(host)
  root = mounted
  await act(async () => {
    mounted.render(
      <>
        <EscProbe />
        <LineageFloatingNotes contentRef={{ current: host }} />
      </>
    )
    useLineageViewStore.setState({ tool, paletteFor: null, zoom: 1 })
  })
}

beforeEach(async () => {
  await setupEdgeScope()
  show()
})

afterEach(async () => {
  await act(async () => { root?.unmount() })
  root = null
  host?.remove()
  host = null
  setNoteDraftSnapshot(null) // 测试复位：跨格不携带未收口草稿
  teardownEdgeScope()
  vi.useRealTimers()
})

const state = () => useLineageStore.getState()
const noteElOf = (id: string): HTMLElement | null => host!.querySelector<HTMLElement>(`.tl-note[data-note-id="${id}"]`)
const taOf = (id: string): HTMLTextAreaElement | null => noteElOf(id)?.querySelector('textarea') ?? null
const gripOf = (id: string): HTMLElement | null => noteElOf(id)?.querySelector<HTMLElement>('.tl-note-grip') ?? null
const leftOf = (id: string): string => noteElOf(id)?.style.left ?? ''
const menuItemLabels = (): Array<string | null> => [...document.querySelectorAll('[role="menuitem"]')].map((el) => el.textContent)
const commands = (): Array<string | undefined> => forwardSubmits().map((c) => c.command)
/** 笔记写提交的 (id, content) 投影（载荷=unit.forward——add/edit 单元） */
const noteSubmits = (): Array<{ id: string; content: string }> =>
  forwardSubmits()
    .filter((c) => c.command === 'floating-note-edit' || c.command === 'floating-note-add')
    .map((c) => {
      const f = c.forward as { noteId: string; content: string }
      return { id: f.noteId, content: f.content }
    })
const noteXY = (id: string): { x: number; y: number } | null => {
  const n = state().floatingNotes.find((f) => f.id === id)
  return n === undefined ? null : { x: n.x, y: n.y }
}

/** 编辑器在场前提；返回 textarea（旧态线型闸下不在场=本族红点） */
const taReady = (id: string): HTMLTextAreaElement => {
  const ta = taOf(id)
  expect(ta !== null, '线型选中态笔记编辑器在场').toBe(true)
  return ta!
}
/** 拖柄在场前提；返回柄元素（旧态线型闸下不在场=本族红点） */
const gripReady = (id: string): HTMLElement => {
  const grip = gripOf(id)
  expect(grip !== null, '线型选中态笔记拖柄在场').toBe(true)
  return grip!
}

/** 种子笔记入库并重植读图投影（act 包裹——订阅面同帧重渲染） */
async function seedShown(id: string, content: string, x = 100, y = 100): Promise<void> {
  seedNote(id, content, x, y)
  await act(async () => { show() })
}
/** 首按：主键 pointerdown 落正文（lineage-note-open-press C3 同型） */
async function press(id: string): Promise<void> {
  await act(async () => {
    const target: Element = noteElOf(id)!.querySelector('.tl-note-text') ?? noteElOf(id)!
    target.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX: 150, clientY: 150 }))
  })
}
/** 壳体 mousedown；返回=默认动作是否被消费（preventDefault） */
async function shellMouseDown(id: string): Promise<boolean> {
  const box = { cancelled: true }
  await act(async () => {
    box.cancelled = !noteElOf(id)!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }))
  })
  return box.cancelled
}
async function typeInto(ta: HTMLTextAreaElement, value: string): Promise<void> {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(ta, value)
    ta.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
function pointer(target: EventTarget, kind: string, clientX: number, clientY: number): void {
  act(() => { target.dispatchEvent(new MouseEvent(kind, { bubbles: true, cancelable: true, button: 0, clientX, clientY })) })
}
const docPointer = (kind: string, clientX: number, clientY: number): void => { pointer(document, kind, clientX, clientY) }
/** 键盘 Esc（默认落 body——拖动与画布操作期焦点不在输入框） */
function esc(target: EventTarget = document.body, isComposing = false): void {
  act(() => { target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, isComposing })) })
}
/** contextmenu（blank=内容层空白；否则落笔记壳体） */
async function contextMenu(clientX: number, clientY: number, blank = true): Promise<void> {
  await act(async () => {
    const target: Element = blank ? host! : noteElOf('fn-a')!
    target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX, clientY }))
  })
}
/** 空白右键（client(240,220)→own(200,200)）→「新建悬浮笔记」（真实菜单路径）；返回创建 id */
async function createViaMenu(): Promise<string> {
  await contextMenu(240, 220)
  expect(menuItemLabels(), '线型选中态空白右键仍开创建菜单').toEqual(['新建悬浮笔记'])
  await act(async () => {
    document.querySelector<HTMLButtonElement>('[data-testid="note-anchor-menu"] [role="menuitem"]')!.click()
  })
  return state().floatingNotes.at(-1)!.id
}
/** 扣住写链回执；返回放行句柄，至多生效一次（releaseMain 重复调用=同一请求二次派发），
 *  断言失败也不占链。未有提交被扣时不调 releaseMain（夹具的 releaseSubmit 为空，调用即抛，
 *  会盖掉本格真实红因；holdSubmit 由下一格 setupEdgeScope 复位）。 */
function holdChain(): () => void {
  const before = forwardSubmits().length
  holdMain()
  let released = false
  return () => {
    if (released) return
    released = true
    if (forwardSubmits().length > before) releaseMain()
  }
}
/** act 作用域内等到条件成立（真计时轮询；条件以断言书写）：期间到达的组件更新留在
 *  act 内，不出「not wrapped in act」警告。被扣住的写链尚未落定时用本件 */
async function waitFor(cond: () => void): Promise<void> {
  await act(async () => { await vi.waitFor(cond) })
}
/** 写链空闲：无在途、无未决正向写、队列空、非 flushing、保存态 clean */
const chainIdle = (): boolean => {
  const s = state()
  return s.inflight === null && s.forwardWrite === null && s.queue.length === 0 && !s.flushing && s.saveStatus === 'clean'
}
/** 触发（放行被扣的回执等）并等条件成立，再等写链空闲与一拍宏任务：落定及尾随的
 *  组件更新同样留在 act 内。N4（fake timer）不用本件 */
async function settleUntil(trigger: () => void, cond: () => void): Promise<void> {
  await act(async () => {
    trigger()
    await vi.waitFor(cond)
    await vi.waitFor(() => expect(chainIdle(), '写链落定').toBe(true))
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
  })
}
/** 创建落库并开框（真实 DB 行与编辑器都在场才成立） */
const createdAndOpen = (id: string): void => {
  expect(dbNote(id) !== null).toBe(true)
  expect(taOf(id) !== null).toBe(true)
}
const advance = async (ms: number): Promise<void> => {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms) })
}
const microtasks = async (turns = 12): Promise<void> => {
  await act(async () => {
    for (let i = 0; i < turns; i++) await Promise.resolve()
  })
}
/** 合成事件（compositionstart/update/end）；value 给出时随后写终值并发 input[isComposing=true]（Chromium 事件序） */
async function compose(ta: HTMLTextAreaElement, kind: 'compositionstart' | 'compositionupdate' | 'compositionend', data: string, value?: string): Promise<void> {
  await act(async () => {
    ta.dispatchEvent(new CompositionEvent(kind, { bubbles: true, data }))
    if (value !== undefined) {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(ta, value)
      ta.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }))
    }
  })
}

describe('UI02 笔记面：已选实线（draw-solid）', () => {
  beforeEach(async () => { await mount('draw-solid') })

  it('N1 入口不让位：pointer-events 不设 none、拖柄在场；首按开编辑；空白与笔记右键各自开菜单', async () => {
    await seedShown('fn-a', '原文')
    const note = noteElOf('fn-a')!
    expect(note.style.pointerEvents).not.toBe('none')
    expect(gripOf('fn-a') !== null).toBe(true)
    expect(note.querySelector('.tl-note-text')?.textContent).toBe('原文')
    await press('fn-a')
    const ta = taReady('fn-a')
    expect(ta.value).toBe('原文')
    expect(ta.selectionStart, '续写语义：首按 caret=内容末尾').toBe('原文'.length)
    expect(await shellMouseDown('fn-a'), '紧随首按的壳体 mousedown 默认移焦被消费').toBe(true)
    expect(await shellMouseDown('fn-a'), '手势已消费：后续 mousedown 保留默认').toBe(false)
    await contextMenu(240, 220)
    expect(menuItemLabels(), '线型选中态空白右键开创建菜单').toEqual(['新建悬浮笔记'])
    await act(async () => { document.querySelector('[data-testid="note-menu-veil"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    expect(menuItemLabels(), '遮罩点击关菜单').toEqual([])
    await contextMenu(150, 150, false)
    expect(menuItemLabels(), '线型选中态笔记右键开删除菜单').toEqual(['删除笔记'])
    expect(commands(), '以上入口未产生写').toEqual([])
  })

  it('N2 空白右键新建：创建写落库后按原动作开框，并对本人复焦恰一次', async () => {
    const release = holdChain()
    const focused: Array<string | null> = []
    const original = HTMLTextAreaElement.prototype.focus
    const focus = vi.spyOn(HTMLTextAreaElement.prototype, 'focus').mockImplementation(function (this: HTMLTextAreaElement, options?: FocusOptions): void {
      focused.push(this.closest('.tl-note')?.getAttribute('data-note-id') ?? null)
      original.call(this, options)
    })
    try {
      const id = await createViaMenu()
      expect(commands()).toEqual(['floating-note-add'])
      expect(noteXY(id)).toEqual({ x: 200, y: 200 }) // 右键点 own 坐标
      await settleUntil(release, () => createdAndOpen(id))
      expect(focused.filter((noteId) => noteId === id), '创建写后对本笔记复焦恰一次').toHaveLength(1)
      expect(document.activeElement === taOf(id)).toBe(true)
      expect(commands(), '零二次创建提交').toEqual(['floating-note-add'])
    } finally {
      focus.mockRestore()
      release()
    }
  })

  it('N3 甲→乙交接：甲稿沿原写链成功且交接意图仍在，才打开乙', async () => {
    await seedShown('note-a', '甲旧', 30, 40)
    await seedShown('note-b', '乙旧', 300, 40)
    await press('note-a')
    await typeInto(taReady('note-a'), '甲新')
    const release = holdChain()
    try {
      await press('note-b')
      await waitFor(() => expect(commands(), '甲稿已派发、回执被扣').toEqual(['floating-note-edit']))
      await act(async () => {
        release()
        await state().awaitForwardWrite()
      })
    } finally {
      release()
    }
    await settleUntil(() => undefined, () => {
      expect(dbNote('note-a')?.content).toBe('甲新')
      expect(taOf('note-b') !== null).toBe(true)
    })
    expect(taOf('note-b')?.value).toBe('乙旧')
    expect(taOf('note-a') === null).toBe(true)
  })

  it('N4 空闲提交续写与组词：到期提交不关编辑器、续写为新单元；合成中不提交，结束后提交终值', async () => {
    vi.useFakeTimers()
    await seedShown('fn-e', '旧稿')
    await press('fn-e')
    const ta = taReady('fn-e')
    await typeInto(ta, '第一段')
    await advance(IDLE_FLUSH_MS)
    await microtasks()
    expect(noteSubmits().map((c) => c.content)).toEqual(['第一段'])
    expect(dbNote('fn-e')?.content).toBe('第一段')
    expect(taOf('fn-e') === ta, '到期提交不关编辑器（同一 DOM 节点）').toBe(true)
    expect(document.activeElement === ta).toBe(true)
    await typeInto(ta, '第一段续写')
    await compose(ta, 'compositionstart', '')
    await compose(ta, 'compositionupdate', 'n', '第一段续写n')
    await advance(IDLE_FLUSH_MS)
    expect(noteSubmits().map((c) => c.content), '合成中到期不提交').toEqual(['第一段'])
    expect(noteDraftSnapshot()?.text, '片段不进快照').toBe('第一段续写')
    await compose(ta, 'compositionend', 'n')
    await advance(IDLE_FLUSH_MS)
    await microtasks()
    expect(noteSubmits().map((c) => c.content)).toEqual(['第一段', '第一段续写n'])
    expect(dbNote('fn-e')?.content).toBe('第一段续写n')
    expect(taOf('fn-e') === ta).toBe(true)
    expect(noteDraftPending()).toBe(false)
  })

  it('N5 拖柄拖动 Esc＝主动中止：回弹原位零写、迟到 pointerup 不写；这次 Esc 已由会话消费，不收色板', async () => {
    await seedShown('fn-d', '内容甲')
    await act(async () => { useLineageViewStore.setState({ paletteFor: 'solid' }) })
    pointer(gripReady('fn-d'), 'pointerdown', 140, 120)
    docPointer('pointermove', 190, 195)
    expect(leftOf('fn-d')).toBe('150px')
    esc()
    expect(leftOf('fn-d'), '中止=丢弃 live 回弹 store 现值').toBe('100px')
    expect(useLineageViewStore.getState().paletteFor, '在手手势先于色板：一次 Esc 只中止拖动').toBe('solid')
    expect(useLineageViewStore.getState().tool).toBe('draw-solid')
    docPointer('pointerup', 190, 195)
    expect(commands(), '迟到 pointerup 零写').toEqual([])
    expect(noteXY('fn-d')).toEqual({ x: 100, y: 100 })
    // 中止后会话不残留：再次拖动照常落定提交
    pointer(gripReady('fn-d'), 'pointerdown', 140, 120)
    docPointer('pointermove', 190, 195)
    docPointer('pointerup', 190, 195)
    expect(noteXY('fn-d')).toEqual({ x: 150, y: 175 })
    await settleUntil(() => undefined, () => expect(dbNote('fn-d')?.x).toBe(150))
    expect(commands()).toEqual(['floating-note-edit'])
  })

  it('N6 拖柄拖动原合约：pointercancel 与 pointerup 同径（零位移不写、位移才提交）；组词期 Esc 不中止', async () => {
    await seedShown('fn-c', '内容甲')
    pointer(gripReady('fn-c'), 'pointerdown', 140, 120)
    docPointer('pointercancel', 140, 120)
    expect(commands(), '零位移取消不提交').toEqual([])
    pointer(gripReady('fn-c'), 'pointerdown', 140, 120)
    docPointer('pointermove', 190, 195)
    docPointer('pointercancel', 190, 195)
    expect(noteXY('fn-c'), '位移后取消照常落定').toEqual({ x: 150, y: 175 })
    await settleUntil(() => undefined, () => expect(dbNote('fn-c')?.x).toBe(150))
    expect(gripOf('fn-c') !== null, '首笔落定、交互闸重开').toBe(true)
    // 第二笔从落定位 (150,175) 起拖：own 位移 (100,50) → live (250,225)
    pointer(gripReady('fn-c'), 'pointerdown', 190, 195)
    docPointer('pointermove', 290, 245)
    expect(leftOf('fn-c')).toBe('250px')
    esc(document.body, true)
    expect(leftOf('fn-c'), 'isComposing 期 Esc 不取消会话').toBe('250px')
    docPointer('pointerup', 290, 245)
    expect(noteXY('fn-c')).toEqual({ x: 250, y: 225 })
    await settleUntil(() => undefined, () => expect(dbNote('fn-c')?.x).toBe(250)) // 第二笔落定
    expect(commands()).toEqual(['floating-note-edit', 'floating-note-edit'])
  })
})

describe('UI02 笔记面保留的保护（已选虚线 draw-dashed）', () => {
  beforeEach(async () => { await mount('draw-dashed') })

  it('R1 saving 窗新交互闸不变：空白右键不开菜单、他笔记不开编辑、未确认创建不开框', async () => {
    await seedShown('fn-o', '他笔记', 500, 100)
    const release = holdChain()
    try {
      const id = await createViaMenu()
      expect(commands(), '前提：创建已派发、回执被扣（在途）').toEqual(['floating-note-add'])
      expect(state().flushing).toBe(true)
      await contextMenu(700, 600)
      expect(menuItemLabels(), 'saving 窗空白右键不开创建菜单').toEqual([])
      await press('fn-o')
      expect(taOf('fn-o') === null, 'saving 窗他笔记不开编辑').toBe(true)
      expect(taOf(id) === null, '创建未确认不开框').toBe(true)
      expect(commands()).toEqual(['floating-note-add'])
      await settleUntil(release, () => createdAndOpen(id)) // 迟到成功照常开框
    } finally {
      release()
    }
  })

  it('R2 创建在途时外控件得焦再回 body：迟到成功仍开框，但不夺焦', async () => {
    const release = holdChain()
    const external = document.createElement('button')
    document.body.appendChild(external)
    try {
      const id = await createViaMenu()
      expect(commands()).toEqual(['floating-note-add'])
      await act(async () => { external.focus() })
      await act(async () => { external.blur() })
      await settleUntil(release, () => createdAndOpen(id))
      expect(document.activeElement === taOf(id), '外移焦点只取消自动聚焦：编辑器照常开，不夺焦').toBe(false)
      expect(commands(), '零二次创建提交').toEqual(['floating-note-add'])
    } finally {
      release()
      external.remove()
    }
  })

  it('R3 退出冻结撤销复焦许可：解冻后迟到成功仍开框，但不持焦', async () => {
    const release = holdChain()
    try {
      const id = await createViaMenu()
      await act(async () => { setQuitClosing(true) })
      await act(async () => { setQuitClosing(false) })
      await settleUntil(release, () => createdAndOpen(id))
      expect(document.activeElement === taOf(id), '冻结时已撤焦：解冻不复活').toBe(false)
      expect(commands()).toEqual(['floating-note-add'])
    } finally {
      release()
      await act(async () => { setQuitClosing(false) })
    }
  })

  it('R4 输入框内 Esc＝原生优先：不收口、不提交、不退线型', async () => {
    await seedShown('fn-e', '旧稿')
    await press('fn-e')
    const ta = taReady('fn-e')
    await typeInto(ta, '草稿')
    esc(ta)
    expect(taOf('fn-e') === ta, '编辑器仍在场').toBe(true)
    expect(noteDraftSnapshot()?.text, '草稿保留').toBe('草稿')
    expect(commands(), 'Esc 不提交').toEqual([])
    expect(useLineageViewStore.getState().tool).toBe('draw-dashed')
  })
})

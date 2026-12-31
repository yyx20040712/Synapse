// @vitest-environment jsdom
/**
 * [F-VISFB-63] 悬浮笔记编辑草稿收口面测试（always-active——不经
 * guardedDescribe）。62 号 d1 复审 W2 缺陷链：未 blur 草稿驻组件态
 * （editingId/draft）不入暂存队列——编辑中关窗/切图/saving 窗静默丢稿；
 * saving 进入 textarea 卸载无 blur 同链（React 不对已卸载节点派发
 * onBlur）。修法=lineage-note-draft 注册族裁剪版（F-VISFB-15 先例形态）
 * 三收口（quit ②.5/视图离场/切图打断）+一聚合（App quitDirty）。
 * 切图打断族与回炉轮 1 面（R1/R3/R4/R6）拆驻
 * lineage-note-draft-flush-r1.test.tsx（500 行红线——F-VISFB-44 拆件先例）。
 *
 * 状态机跨格序列（票面 T1-T10）：
 * - T1/T2/T3 信号面：进编辑 pending=draft≠note.content；打字翻真恰一次
 *   （等值 no-op 零 emit）；打字回原值翻假；blur 收口清+store 收口；
 * - T7 quit 主轴：runQuitFlush ②.5 fire commit→③ save 正道落库→
 *   stillDirty=false（改稿 upsert/空稿 remove/未变零写三态）；
 * - T4/T5 saving 两序：saving 进入 pending 不清+textarea 卸载（无 blur 同链
 *   零丢稿）；结束 textarea 回挂 draft 保留+pending 仍真（本票靶心）；
 * - T6 视图离场：switchViewWithFlush('lineage'→他) fire-first 不阻路由
 *   （三态同 T7）；unmount 注销后 fire 零触达。
 * 模块态隔离：lineage-note-draft 模块级单例逐用例复位（unregister+pending
 * 清）；lineage store 逐用例 reset；量测桩口径同 rework 件（own 域）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  dbNote,
  forwardSubmits,
  seedNote,
  setupEdgeScope,
  show,
  teardownEdgeScope
} from './w9-edge-scope-fixture'
import { runQuitFlush } from '../../../src/renderer/app/quit-flush'
import { switchViewWithFlush } from '../../../src/renderer/app/view-flush'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import {
  fireLineageNoteCommit,
  noteDraftPending,
  registerNoteDraftFlush,
  setNoteDraftSnapshot,
  subscribeNoteDraft,
  unregisterNoteDraftFlush
} from '../../../src/renderer/features/lineage/lineage-note-draft'
import { LineageFloatingNotes } from '../../../src/renderer/features/lineage/LineageFloatingNotes'
// [W12-E2 02c-tail] 世界迁移：草稿收口提交=用户语境→课题链（02c 翻转后唯一路由，
// B8 笔记 IPC 零入项）——整件迁 w9-edge-scope-fixture 桥世界。观察点换轨（语义不变）：
// B8 upsert/remove IPC spy→桥 submit 记录（载荷=unit.forward）＋dbNote 实读；队列
// 投影→forwardSubmits 指令序。挂载组件先于 show 的读图投影面无依赖（量测桩同口径）。

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

/** 真库种子+读图投影重植（act 包裹——组件订阅面同帧重渲染） */
async function seedAndShow(id: string, content: string): Promise<void> {
  seedNote(id, content, 100, 100)
  await act(async () => { show() })
}

let root: Root | null = null
let host: HTMLDivElement | null = null
let contentEl: HTMLDivElement | null = null

/** 直挂组件面（rework 件同型量测桩：rect/offset 全 own 域，1000×800） */
function mountNotes(): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  contentEl = document.createElement('div')
  contentEl.className = 'tl-content'
  host.appendChild(contentEl)
  contentEl.getBoundingClientRect = () =>
    ({ left: 40, top: 20, right: 1040, bottom: 820, width: 1000, height: 800, x: 40, y: 20 }) as DOMRect
  Object.defineProperty(contentEl, 'offsetWidth', { value: 1000, configurable: true })
  Object.defineProperty(contentEl, 'offsetHeight', { value: 800, configurable: true })
  root = createRoot(host)
  act(() => {
    root?.render(<LineageFloatingNotes contentRef={{ current: contentEl }} />)
  })
}

const state = () => useLineageStore.getState()
/** 注册族单元组的未收口草稿快照（直写注册族——不经组件桥；原行不在会话） */
const DRAFT = { noteId: 'fn-registry', text: '注册族草稿' }
const noteElOf = (id: string): HTMLElement | null => document.querySelector(`.tl-note[data-note-id="${id}"]`)
const pdown = (el: Element, clientX: number, clientY: number): void => {
  el.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX, clientY }))
}
const openBlankMenu = (clientX: number, clientY: number): void => {
  contentEl!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX, clientY }))
}
const clickMenuItem = (label: string): void => {
  const btn = Array.from(document.querySelectorAll('[role="menuitem"]')).find((b) => b.textContent === label)
  btn?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
}
const typeInto = (ta: HTMLTextAreaElement, value: string): void => {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
  setter.call(ta, value)
  ta.dispatchEvent(new Event('input', { bubbles: true }))
}
const blurTa = (ta: HTMLElement): void => {
  ta.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
}
/** 进编辑态并输入草稿（pdown 笔记本体 → textarea 打字） */
const editDraft = (id: string, text: string): void => {
  act(() => {
    pdown(noteElOf(id)!, 150, 150)
  })
  act(() => {
    typeInto(noteElOf(id)!.querySelector('textarea')! as HTMLTextAreaElement, text)
  })
}
const upsQueue = () => forwardSubmits().filter((c) => c.command === 'floating-note-add' || c.command === 'floating-note-edit')
const rmQueue = () => forwardSubmits().filter((c) => c.command === 'floating-note-remove')
/** 课题链航段结算排水（提交派发→IO 收口的微任务级联——旧 B8 同步入队面换轨后所需） */
const settle = async (turns = 12): Promise<void> => {
  await act(async () => {
    for (let i = 0; i < turns; i++) await Promise.resolve()
  })
}

beforeEach(async () => {
  vi.clearAllMocks()
  await setupEdgeScope()
  show()
  useLineageViewStore.setState({ tool: 'select', zoom: 1 })
  // 模块级单例复位（annotation-draft-flush 先例——防跨用例泄漏）
  unregisterNoteDraftFlush()
  setNoteDraftSnapshot(null)
  document.documentElement.style.removeProperty('--ui-scale')
})

afterEach(async () => {
  await act(async () => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
  contentEl = null
  unregisterNoteDraftFlush()
  setNoteDraftSnapshot(null)
  teardownEdgeScope()
})

describe('注册族单元（模块级单例——set/clear/订阅/等值 no-op/fire 守卫）', () => {
  it('pending set/clear 沿订阅推送+等值 no-op（零 emit）+退订零推送', () => {
    let emits = 0
    const unsub = subscribeNoteDraft(() => {
      emits += 1
    })
    expect(noteDraftPending()).toBe(false)
    setNoteDraftSnapshot(DRAFT)
    expect(emits).toBe(1)
    expect(noteDraftPending()).toBe(true)
    setNoteDraftSnapshot({ ...DRAFT }) // 等值置位：零 emit
    expect(emits).toBe(1)
    setNoteDraftSnapshot(null)
    expect(emits).toBe(2)
    unsub()
    setNoteDraftSnapshot(DRAFT)
    expect(emits).toBe(2)
    expect(noteDraftPending()).toBe(true)
  })

  it('register/fire 消费句柄+unregister 后零触达+flushing 守卫（真 store set state 驱动）', () => {
    const handle = vi.fn()
    registerNoteDraftFlush(handle)
    act(() => {
      fireLineageNoteCommit()
    })
    expect(handle).toHaveBeenCalledTimes(1)
    act(() => {
      useLineageStore.setState({ flushing: true })
    })
    setNoteDraftSnapshot(DRAFT)
    act(() => {
      fireLineageNoteCommit()
    })
    expect(handle).toHaveBeenCalledTimes(1)
    expect(noteDraftPending()).toBe(true)
    act(() => {
      useLineageStore.setState({ flushing: false, inflight: null })
    })
    unregisterNoteDraftFlush()
    act(() => {
      fireLineageNoteCommit()
    })
    expect(handle).toHaveBeenCalledTimes(1)
  })
})

describe('T1/T2/T3 信号面（组件桥——draft≠note.content 求值）', () => {
  it('进编辑 pending 假→打字翻真恰一次→续键零 emit→回原值翻假→blur 收口清+store 收口', async () => {
    let emits = 0
    // [R5] 用例毕退订（模块级订阅集不跨用例泄漏）
    const unsub = subscribeNoteDraft(() => {
      emits += 1
    })
    await seedAndShow('fn-s', '基线')
    mountNotes()
    act(() => {
      pdown(noteElOf('fn-s')!, 150, 150)
    })
    expect(noteDraftPending()).toBe(false)
    const ta = noteElOf('fn-s')!.querySelector('textarea')! as HTMLTextAreaElement
    act(() => {
      typeInto(ta, '改稿')
    })
    expect(noteDraftPending()).toBe(true)
    expect(emits).toBe(1)
    act(() => {
      typeInto(ta, '改稿更长')
    })
    expect(noteDraftPending()).toBe(true)
    expect(emits).toBe(1)
    act(() => {
      typeInto(ta, '基线')
    })
    expect(noteDraftPending()).toBe(false)
    expect(emits).toBe(2)
    act(() => {
      blurTa(ta)
    })
    expect(noteDraftPending()).toBe(false)
    expect(state().queue).toHaveLength(0)
    expect(state().floatingNotes[0]!.content).toBe('基线')
    unsub()
  })
})

describe('T7 quit 握手主轴（runQuitFlush ②.5 fire→③ save→④ 查态）', () => {
  it('改稿收口：fire commit 提交→落库载荷=草稿真值→stillDirty=false 零确认退出', async () => {
    await seedAndShow('fn-q1', '基线')
    mountNotes()
    editDraft('fn-q1', '退出前草稿')
    expect(noteDraftPending()).toBe(true)
    let stillDirty = true
    await act(async () => {
      stillDirty = await runQuitFlush()
    })
    await settle()
    expect(stillDirty).toBe(false)
    expect(upsQueue()).toHaveLength(1)
    const f = upsQueue()[0]!.forward as { content: string }
    expect(f.content).toBe('退出前草稿') // 载荷=草稿真值
    expect(dbNote('fn-q1')).toMatchObject({ content: '退出前草稿' }) // 真实落库
    await settle()
    expect(state().saveStatus).toBe('clean')
    expect(noteDraftPending()).toBe(false)
  })

  it('T8 空稿收口（quit 轴）：新建零输入→runQuitFlush→remove 提交+stillDirty=false', async () => {
    mountNotes()
    await act(async () => {
      openBlankMenu(240, 220)
    })
    await act(async () => {
      clickMenuItem('新建悬浮笔记')
    })
    await settle()
    const created = state().floatingNotes.at(-1)!
    let stillDirty = true
    await act(async () => {
      stillDirty = await runQuitFlush()
    })
    await settle()
    expect(stillDirty).toBe(false)
    expect(rmQueue()).toHaveLength(1)
    const f = rmQueue()[0]!.forward as { noteId: string }
    expect(f.noteId).toBe(created.id)
    expect(dbNote(created.id)).toBeNull() // 真库行删
    expect(state().floatingNotes).toHaveLength(0)
  })

  it('未变稿：零写收口——quit 后无提交派发+stillDirty=false+会话收口（textarea 消失）', async () => {
    await seedAndShow('fn-q3', '基线')
    mountNotes()
    act(() => {
      pdown(noteElOf('fn-q3')!, 150, 150)
    })
    expect(noteElOf('fn-q3')!.querySelector('textarea')).not.toBeNull()
    let stillDirty = true
    await act(async () => {
      stillDirty = await runQuitFlush()
    })
    expect(stillDirty).toBe(false)
    expect(forwardSubmits()).toHaveLength(0)
    expect(noteElOf('fn-q3')!.querySelector('textarea')).toBeNull()
  })

  it('T10 flushing 窗：fire no-op——pending 保真→stillDirty=true（main confirm 降级不静默丢）', async () => {
    await seedAndShow('fn-q4', '基线')
    mountNotes()
    editDraft('fn-q4', '保存窗草稿')
    act(() => {
      useLineageStore.setState({ flushing: true, saveStatus: 'saving', inflight: { kind: 'write' }, queue: [{ kind: 'remove-edge', id: 'e-x' }] })
    })
    let stillDirty = false
    await act(async () => {
      stillDirty = await runQuitFlush()
    })
    expect(stillDirty).toBe(true)
    expect(forwardSubmits()).toHaveLength(0)
    expect(noteDraftPending()).toBe(true)
  })

  it('T9 他径已删：quit 收口静默出会话——零写+pending 清+stillDirty=false', async () => {
    await seedAndShow('fn-q5', '基线')
    mountNotes()
    editDraft('fn-q5', '幽灵前草稿')
    expect(noteDraftPending()).toBe(true)
    act(() => {
      useLineageStore.setState({ floatingNotes: [] })
    })
    expect(noteDraftPending()).toBe(false)
    let stillDirty = true
    await act(async () => {
      stillDirty = await runQuitFlush()
    })
    expect(stillDirty).toBe(false)
    expect(forwardSubmits()).toHaveLength(0)
    expect(noteDraftPending()).toBe(false)
  })
})

describe('T4/T5 saving 两序（靶心——clean+驻组件=静默丢稿面）', () => {
  it('saving 进入：pending 不清+textarea 卸载；结束：回挂 draft 保留+pending 仍真', async () => {
    await seedAndShow('fn-w', '基线')
    mountNotes()
    editDraft('fn-w', '跨保存草稿')
    expect(noteDraftPending()).toBe(true)
    act(() => {
      useLineageStore.setState({ flushing: true, saveStatus: 'saving', inflight: { kind: 'write' } })
    })
    expect(noteElOf('fn-w')!.querySelector('textarea')).toBeNull()
    expect(noteDraftPending()).toBe(true)
    act(() => {
      useLineageStore.setState({ flushing: false, saveStatus: 'clean', inflight: null })
    })
    const ta = noteElOf('fn-w')!.querySelector('textarea')! as HTMLTextAreaElement
    expect(ta.value).toBe('跨保存草稿')
    expect(noteDraftPending()).toBe(true)
    expect(state().queue).toHaveLength(0)
  })
})

describe('T6 视图离场（switchViewWithFlush fire-first 不阻路由）', () => {
  it('改稿：切走→commit 提交（载荷=草稿真值）+setView 照调+pending 清', async () => {
    await seedAndShow('fn-v1', '基线')
    mountNotes()
    editDraft('fn-v1', '切走草稿')
    const setView = vi.fn()
    act(() => {
      switchViewWithFlush('lineage', 'library', setView)
    })
    await settle()
    expect(setView).toHaveBeenCalledWith('library')
    expect(upsQueue()).toHaveLength(1)
    const f = upsQueue()[0]!.forward as { noteId: string; content: string }
    expect(f.noteId).toBe('fn-v1')
    expect(f.content).toBe('切走草稿')
    expect(dbNote('fn-v1')).toMatchObject({ content: '切走草稿' }) // 真实落库
    expect(state().floatingNotes[0]!.content).toBe('切走草稿')
    expect(noteDraftPending()).toBe(false)
  })

  it('T8 空稿（视图轴）：切走→remove 提交', async () => {
    mountNotes()
    await act(async () => {
      openBlankMenu(240, 220)
    })
    await act(async () => {
      clickMenuItem('新建悬浮笔记')
    })
    await settle()
    act(() => {
      switchViewWithFlush('lineage', 'library', vi.fn())
    })
    await settle()
    expect(rmQueue()).toHaveLength(1)
    expect(state().floatingNotes).toHaveLength(0)
  })

  it('未变稿：切走→零写（无提交）+会话收口（textarea 消失）', async () => {
    await seedAndShow('fn-v3', '基线')
    mountNotes()
    act(() => {
      pdown(noteElOf('fn-v3')!, 150, 150)
    })
    expect(noteElOf('fn-v3')!.querySelector('textarea')).not.toBeNull()
    act(() => {
      switchViewWithFlush('lineage', 'library', vi.fn())
    })
    await settle()
    expect(forwardSubmits()).toHaveLength(0)
    expect(state().floatingNotes[0]!.content).toBe('基线')
    expect(noteElOf('fn-v3')!.querySelector('textarea')).toBeNull()
  })

  it('unmount 注销：卸载后 fire 零触达 store+pending 随卸载清', async () => {
    // 边界声明：无 fire 的卸载（ErrorBoundary 捕获族窄面）=组件态弃稿——登记
    // 边界不修（本用例锁的是 fire 注销面，非卸载兜底承诺）
    await seedAndShow('fn-v4', '基线')
    mountNotes()
    editDraft('fn-v4', '卸载前草稿')
    expect(noteDraftPending()).toBe(true)
    await act(async () => {
      root?.unmount()
    })
    root = null
    expect(noteDraftPending()).toBe(false)
    act(() => {
      switchViewWithFlush('lineage', 'library', vi.fn())
    })
    expect(state().queue).toHaveLength(0)
    expect(state().floatingNotes[0]!.content).toBe('基线')
  })
})

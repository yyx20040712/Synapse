// @vitest-environment jsdom
/**
 * [回炉 W-B4·R1（用户裁决 2026-11-24）] 悬浮笔记草稿的 idle 到期提交在输入法合成期不提交，
 * compositionend 后重新计时 1.5s；合成片段不进编辑单元、不写库、不进草稿快照（快照字段直读
 * noteDraftSnapshot——注册族内容快照，编辑会话与内存重挂共用）。
 *
 * 锁链（真实 LineageFloatingNotes 组件；fake timer 真实计时 1_499/1_500——IDLE_FLUSH_MS 单源）：
 * - T1/T3/T3b 合成中到期不提交（E7 有未收口草稿／E8 无）：按既有「提交被拒＝重排」承接；
 *   合成期的其他写照常落库且不打断合成（textarea 不让位）；快照＝组词前值（T4 片段不进快照）；
 * - T2 compositionend 后重新计时（E3）：1_499 零写、1_500 恰一次、载荷＝终值；快照＝终值；
 * - T5 compositionend 漏发自愈（E4：isComposing=false 的输入复位标记）；
 * - T6a/T6b/T6c blur 与打断收口（E5）：正常收口提交 draft 实际值、编辑器不以组词前值复活
 *   （收口帧先把快照对齐到提交值——残留再水化效应的判等前提）；被拒不收口的 blur 同样复位；
 * - T8 合成期编辑器让位（E6b：编辑器节点不在场=合成已被浏览器终止）复位。
 * - T7 对照＝lineage-note-idle-commit.test.tsx 既有 12 例与 lineage-note-draft-flush.test.tsx
 *   全量零修改（无合成事件的输入路径行为不变）。
 * 事件序按 Chromium（reader-text-unit 头注同源）：compositionstart →（compositionupdate、
 * input[isComposing=true]）× n → compositionend。
 * always-active 裸 describe（K3）。
 * [W12-E2 02c-tail] 世界迁移：笔记 idle/blur 收口提交=用户语境→课题链（02c 翻转后唯一
 * 路由，B8 笔记 IPC 零入项）——整件迁 w9-edge-scope-fixture 桥世界（真库/真协调器/桥桩
 * ；fake timer 与真桥共存——advanceTimersByTimeAsync 排微任务，桥链落定随轮）。
 * 观察点换轨（语义不变）：B8 笔记 IPC 桩→桥 submit 记录（载荷=unit.forward，夹具新增
 * 透传）；挂起窗 holdNoteIpc→桥桩 holdMain；落库面→dbNote 实读。moveNode=节点 B8 图
 * 事务保留面（低层直测），patchNode 桩挂起窗保留。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IDLE_FLUSH_MS } from '@shared/constants'
import type { LineageNode } from '../../../src/shared/models/lineage'

import {
  api,
  dbNote,
  FOLDER,
  forwardSubmits,
  holdMain,
  releaseMain,
  seedFrameNode,
  seedFramePaper,
  seedNote,
  setupEdgeScope,
  snap,
  show,
  teardownEdgeScope
} from './w9-edge-scope-fixture'
import { LineageFloatingNotes } from '../../../src/renderer/features/lineage/LineageFloatingNotes'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { noteDraftSnapshot } from '../../../src/renderer/features/lineage/lineage-note-draft'
import { setQuitClosing } from '../../../src/renderer/app/quit-closing-gate'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

function node(id: string): LineageNode {
  return { id, paperId: `paper-${id}`, title: `节点${id}`, year: 2022, x: 1, y: 1, month: 9, slot: 0, folderId: FOLDER, createdAt: 't', updatedAt: 't' }
}
const patchEcho = (req: Partial<LineageNode>): { ok: true; data: LineageNode } =>
  ({ ok: true as const, data: { ...node(String(req.id)), ...req, updatedAt: 'server' } })

let root: Root | null = null
let host: HTMLDivElement | null = null
let contentEl: HTMLDivElement | null = null

function mountNotes(): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  contentEl = document.createElement('div')
  contentEl.className = 'tl-content'
  host.appendChild(contentEl)
  contentEl.getBoundingClientRect = () => ({ left: 40, top: 20, right: 1040, bottom: 820, width: 1000, height: 800, x: 40, y: 20 }) as DOMRect
  Object.defineProperty(contentEl, 'offsetWidth', { value: 1000, configurable: true })
  Object.defineProperty(contentEl, 'offsetHeight', { value: 800, configurable: true })
  root = createRoot(host)
  act(() => {
    root?.render(<LineageFloatingNotes contentRef={{ current: contentEl }} />)
  })
}
const state = () => useLineageStore.getState()
const entry = () => lineageRegistry.entry(FOLDER)!
const noteContent = (id: string): string | undefined => state().floatingNotes.find((n) => n.id === id)?.content
const taOf = (id: string): HTMLTextAreaElement | null =>
  document.querySelector(`.tl-note[data-note-id="${id}"] textarea`)
/** 笔记写提交记录的 (id, content) 投影（载荷=unit.forward——add/edit 单元；remove 无 content 另按 command 计） */
const noteSubmits = (): Array<{ id: string; content: string }> =>
  forwardSubmits()
    .filter((c) => c.command === 'floating-note-edit' || c.command === 'floating-note-add')
    .map((c) => {
      const f = c.forward as { noteId: string; content: string }
      return { id: f.noteId, content: f.content }
    })
const removeSubmitCount = (): number => forwardSubmits().filter((c) => c.command === 'floating-note-remove').length
const undoCommands = (): string[] => entry().data.undoStack.map((h) => h.command)

const openEditor = (id: string): void => {
  act(() => {
    document.querySelector(`.tl-note[data-note-id="${id}"]`)!.dispatchEvent(
      new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX: 150, clientY: 150 })
    )
  })
}
/** 普通输入（不带 isComposing——非 InputEvent；lineage-note-idle-commit 同型） */
const type = async (ta: HTMLTextAreaElement, value: string): Promise<void> => {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
  await act(async () => {
    setter.call(ta, value)
    ta.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
/** 指定 isComposing 的 input 事件（InputEvent）驱动受控值 */
const inputWith = (ta: HTMLTextAreaElement, value: string, isComposing: boolean): void => {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
  act(() => {
    setter.call(ta, value)
    ta.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing }))
  })
}
/** compositionstart（组词开始） */
const composeStart = (ta: HTMLTextAreaElement): void => {
  act(() => {
    ta.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }))
  })
}
/** 合成期片段：compositionupdate → 终值为 value 的 input[isComposing=true] */
const composeInput = (ta: HTMLTextAreaElement, composing: string, value: string): void => {
  act(() => {
    ta.dispatchEvent(new CompositionEvent('compositionupdate', { bubbles: true, data: composing }))
  })
  inputWith(ta, value, true)
}
/** compositionend（组词结束；final=定案文本） */
const composeEnd = (ta: HTMLTextAreaElement, final: string): void => {
  act(() => {
    ta.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: final }))
  })
}
/** textarea blur（React onBlur 监听 focusout——lineage-note-idle-commit 同型） */
const blurTa = (ta: HTMLTextAreaElement): void => {
  act(() => {
    ta.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
  })
}
const advance = async (ms: number): Promise<void> => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}
/** 写链落定所需的微任务轮（包在 act 内——落定写回 store 触发的组件重渲染不外泄为 act 警告） */
const microtasks = async (turns = 12): Promise<void> => {
  await act(async () => {
    for (let i = 0; i < turns; i++) await Promise.resolve()
  })
}
/** 挂起节点写 IPC（moveNode 的落库）——合成期「其他写的 saving 窗」夹具；放行语义同旧件 */
const holdPatchIpc = (): (() => void) => {
  let release: (() => void) | null = null
  api.lineage.patchNode.mockImplementation(
    (req: Partial<LineageNode>) => new Promise((r) => { release = () => r(patchEcho(req)) })
  )
  return () => {
    release?.()
    api.lineage.patchNode.mockImplementation((req: Partial<LineageNode>) => Promise.resolve(patchEcho(req)))
  }
}

beforeEach(async () => {
  vi.useFakeTimers()
  vi.clearAllMocks() // 清跨用例调用计数（实现随后逐桩重设——mockReset 会连实现一起清）
  await setupEdgeScope()
  seedFramePaper('pA') // 一文献一节点守卫——pa/pb 已属 setupEdgeScope 预置节点
  seedFrameNode('A', 'pA', '节点A', 0)
  seedNote('fn-e', '旧稿', 100, 100)
  api.lineage.patchNode.mockImplementation((req: Partial<LineageNode>) => Promise.resolve(patchEcho(req)))
  api.lineage.removeFloatingNote.mockResolvedValue({ ok: true as const, data: { deleted: 1 } })
  show()
  useLineageViewStore.setState({ tool: 'select', zoom: 1 })
})

afterEach(async () => {
  await act(async () => { root?.unmount() })
  root = null
  host?.remove()
  host = null
  contentEl = null
  teardownEdgeScope()
  vi.useRealTimers()
})

describe('合成中到期不提交（E7／E8）', () => {
  it('T1 合成中到期不提交：笔记提交零记录、editRevision 与 undo 栈不变、textarea 仍在场、快照＝组词前值；仍在合成再到期仍不提交', async () => {
    mountNotes()
    openEditor('fn-e')
    const ta = taOf('fn-e')!
    await type(ta, '组词前')
    expect(noteDraftSnapshot(), '前提：未收口草稿在排').toEqual({ noteId: 'fn-e', text: '组词前' })
    composeStart(ta)
    composeInput(ta, 'n', '组词前n')
    composeInput(ta, 'ni', '组词前ni')
    expect(ta.value, '前提：编辑器显示片段').toBe('组词前ni')
    expect(noteDraftSnapshot(), 'T4 片段不进快照（编辑会话与内存重挂的快照源）').toEqual({ noteId: 'fn-e', text: '组词前' })
    const revision = state().editRevision
    const undoBefore = undoCommands()
    await advance(IDLE_FLUSH_MS)
    expect(noteSubmits(), '合成中到期：不提交').toEqual([])
    expect(removeSubmitCount()).toBe(0)
    expect(noteContent('fn-e'), '乐观图未变').toBe('旧稿')
    expect(state().editRevision).toBe(revision)
    expect(undoCommands()).toEqual(undoBefore)
    expect(state().queue).toEqual([])
    expect(taOf('fn-e'), 'textarea 仍在场（同一节点）').toBe(ta)
    expect(noteDraftSnapshot()).toEqual({ noteId: 'fn-e', text: '组词前' })
    await advance(IDLE_FLUSH_MS) // 被拒后重排的计时器再到期：合成未结束
    composeInput(ta, 'nin', '组词前nin')
    await advance(IDLE_FLUSH_MS)
    expect(noteSubmits(), '合成持续：每次到期都不提交').toEqual([])
    expect(state().editRevision).toBe(revision)
    expect(noteDraftSnapshot()).toEqual({ noteId: 'fn-e', text: '组词前' })
  })

  it('T3 合成期其他写照常落库且不打断：先 moveNode（Q=1）再组词；到期 → patchNode 已派发、笔记提交零记录、saving 窗 textarea 同一节点', async () => {
    mountNotes()
    openEditor('fn-e')
    const ta = taOf('fn-e')!
    await type(ta, '组词前')
    act(() => { state().moveNode('A', 10, 10) })
    expect(state().queue, '前提：其他写在队列').toHaveLength(1)
    const undoBefore = undoCommands()
    composeStart(ta)
    composeInput(ta, 'ni', '组词前ni')
    const release = holdPatchIpc()
    try {
      await advance(IDLE_FLUSH_MS)
      expect(api.lineage.patchNode, '其他写照常落库（已派发、挂起中）').toHaveBeenCalledTimes(1)
      expect(noteSubmits(), '合成期不提交草稿').toEqual([])
      expect(state().saveStatus, '前提：其他写的 saving 窗').toBe('saving')
      expect(taOf('fn-e'), 'saving 窗不打断合成——textarea 同一节点').toBe(ta)
      expect(ta.value).toBe('组词前ni')
      expect(undoCommands(), '只有位移一个编辑单元').toEqual(undoBefore)
    } finally {
      release() // 断言失败也不占链
    }
    await microtasks()
    expect(state().queue).toEqual([])
    expect(state().saveStatus).toBe('clean')
    expect(noteSubmits(), '合成期笔记写零提交（其他写链落定后回看——片段未入队）').toEqual([])
    expect(taOf('fn-e')).toBe(ta)
    expect(noteDraftSnapshot()).toEqual({ noteId: 'fn-e', text: '组词前' })
    composeEnd(ta, 'ni')
    await advance(IDLE_FLUSH_MS)
    await microtasks()
    expect(noteSubmits().map((c) => c.content), 'compositionend 后重新计时：到期提交终值').toEqual(['组词前ni'])
    expect(dbNote('fn-e'), '终值落库').toMatchObject({ content: '组词前ni' })
  })

  it('T3b 合成期其他写照常落库且不打断（无未收口草稿：组词前值＝正文）', async () => {
    mountNotes()
    openEditor('fn-e')
    const ta = taOf('fn-e')!
    act(() => { state().moveNode('A', 10, 10) })
    composeStart(ta)
    composeInput(ta, 'ni', '旧稿ni')
    expect(ta.value, '前提：编辑器显示片段').toBe('旧稿ni')
    expect(noteDraftSnapshot(), 'T4 片段不进快照：组词前值＝正文 → 合成中无未收口草稿（E8）').toBeNull()
    const release = holdPatchIpc()
    try {
      await advance(IDLE_FLUSH_MS)
      expect(api.lineage.patchNode).toHaveBeenCalledTimes(1)
      expect(noteSubmits(), '合成期不提交片段').toEqual([])
      expect(state().saveStatus).toBe('saving')
      expect(taOf('fn-e'), 'saving 窗不打断合成——textarea 同一节点').toBe(ta)
    } finally {
      release()
    }
    await microtasks()
    expect(state().queue).toEqual([])
    composeInput(ta, '你', '旧稿你')
    composeEnd(ta, '你')
    expect(noteDraftSnapshot(), 'T4 compositionend 后快照＝终值').toEqual({ noteId: 'fn-e', text: '旧稿你' })
    await advance(IDLE_FLUSH_MS - 1)
    expect(noteSubmits()).toEqual([])
    await advance(1)
    await microtasks()
    expect(noteSubmits()).toEqual([{ id: 'fn-e', content: '旧稿你' }])
    expect(dbNote('fn-e')).toMatchObject({ content: '旧稿你' })
  })
})

describe('compositionend 后重新计时（E3）', () => {
  it('T2 合成结束重新计时：compositionend 后 1_499ms 零写、1_500ms 恰一次且载荷＝终值；saving 窗 textarea 同一节点', async () => {
    mountNotes()
    openEditor('fn-e')
    const ta = taOf('fn-e')!
    expect(document.activeElement, '前提：焦点在编辑器').toBe(ta)
    composeStart(ta)
    composeInput(ta, 'n', '旧稿n')
    await advance(1_000)
    composeInput(ta, 'ni', '旧稿ni')
    await advance(1_600) // 候选窗停留——合成中跨过一个 1.5s 到期点
    expect(noteSubmits(), '合成中到期：不提交').toEqual([])
    expect(noteDraftSnapshot(), 'E8：组词前值＝正文 → 合成中无未收口草稿').toBeNull()
    composeInput(ta, '你', '旧稿你') // 终值 input[isComposing=true]，先于 compositionend
    composeEnd(ta, '你')
    expect(noteDraftSnapshot(), 'T4 compositionend 后快照＝终值').toEqual({ noteId: 'fn-e', text: '旧稿你' })
    holdMain() // 提交回执扣放（桥桩挂起——saving 窗与载荷断言时点）
    try {
      await advance(IDLE_FLUSH_MS - 1)
      expect(forwardSubmits(), 'compositionend 后 1_499ms：零写').toHaveLength(0)
      await advance(1)
      await microtasks(24) // 同一时钟点内排干课题链派发的微任务级联
      expect(noteSubmits(), '1_500ms：恰一次、载荷＝终值').toEqual([{ id: 'fn-e', content: '旧稿你' }])
      expect(state().saveStatus, '前提：提交后的 saving 窗（回执挂起）').toBe('saving')
      expect(taOf('fn-e'), 'saving 窗 textarea 仍在场').toBe(ta)
      expect(document.activeElement, '不夺焦点').toBe(ta)
    } finally {
      releaseMain()
    }
    await microtasks()
    expect(state().saveStatus).toBe('clean')
    expect(taOf('fn-e')).toBe(ta)
    expect(noteDraftSnapshot()).toBeNull()
    expect(snap().past).toHaveLength(1) // 终值＝一编辑单元（课题链账面——用户写零 B8 入栈）
    expect(dbNote('fn-e')).toMatchObject({ content: '旧稿你' }) // 载荷终值落库
    await advance(IDLE_FLUSH_MS * 2)
    expect(noteSubmits(), '恰一次（无重复提交）').toHaveLength(1)
    expect(noteContent('fn-e')).toBe('旧稿你')
  })
})

describe('标记复位的三条路径（E4／E5／E6b）', () => {
  it('T5 compositionend 漏发自愈：合成期输入后来一次 isComposing=false 的输入 → 快照跟随完整文本、到期提交完整文本', async () => {
    mountNotes()
    openEditor('fn-e')
    const ta = taOf('fn-e')!
    await type(ta, '组词前')
    composeStart(ta)
    composeInput(ta, 'ni', '组词前ni')
    inputWith(ta, '组词前ni!', false) // 无 compositionend——非合成输入到达
    expect(noteDraftSnapshot(), '标记复位 → 快照跟随完整文本').toEqual({ noteId: 'fn-e', text: '组词前ni!' })
    await advance(IDLE_FLUSH_MS)
    await microtasks()
    expect(noteSubmits(), '到期提交完整文本').toEqual([{ id: 'fn-e', content: '组词前ni!' }])
    expect(dbNote('fn-e')).toMatchObject({ content: '组词前ni!' })
    expect(noteDraftSnapshot()).toBeNull()
  })

  it('T6a 合成期 blur：closeEdit 提交 draft 实际值；重开编辑后正常输入到期照常提交', async () => {
    mountNotes()
    openEditor('fn-e')
    const ta = taOf('fn-e')!
    await type(ta, '组词前')
    composeStart(ta)
    composeInput(ta, 'zhong', '组词前中')
    blurTa(ta)
    expect(noteContent('fn-e'), 'blur 提交 draft 实际值').toBe('组词前中')
    expect(taOf('fn-e'), '会话收口——编辑器不以组词前值复活（本帧刚收口≠未收口残留）').toBeNull()
    expect(noteDraftSnapshot()).toBeNull()
    await advance(IDLE_FLUSH_MS)
    await microtasks()
    expect(noteSubmits()).toEqual([{ id: 'fn-e', content: '组词前中' }])
    expect(dbNote('fn-e')).toMatchObject({ content: '组词前中' })
    openEditor('fn-e')
    const reopened = taOf('fn-e')!
    expect(reopened.value, '重开：正文＝blur 提交的值').toBe('组词前中')
    await type(reopened, '组词前中续')
    await advance(IDLE_FLUSH_MS - 1)
    expect(noteSubmits()).toHaveLength(1)
    await advance(1)
    await microtasks()
    expect(noteSubmits().map((c) => c.content), '重开后正常输入到期照常提交').toEqual(['组词前中', '组词前中续'])
    expect(dbNote('fn-e')).toMatchObject({ content: '组词前中续' })
  })

  it('T6c 合成期打断收口（笔记右键开删除菜单）：会话收口提交 draft 实际值，编辑器不以组词前值复活', async () => {
    mountNotes()
    openEditor('fn-e')
    const ta = taOf('fn-e')!
    await type(ta, '组词前')
    composeStart(ta)
    composeInput(ta, 'zhong', '组词前中')
    act(() => {
      document.querySelector(`.tl-note[data-note-id="fn-e"]`)!.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 150, clientY: 150 })
      )
    })
    // [02c-tail 申报] 「删除菜单已开」前提随课题链退役：打断收口=用户语境提交→航段
    // 即启（saving 相位），S1① 在飞菜单随 saving 关闭——收口本身照常发生
    expect(noteContent('fn-e'), '打断收口提交 draft 实际值').toBe('组词前中')
    expect(taOf('fn-e'), '会话收口——编辑器不以组词前值复活').toBeNull()
    expect(noteDraftSnapshot(), '快照清（本帧刚收口——不是未收口残留）').toBeNull()
    await advance(IDLE_FLUSH_MS)
    await microtasks()
    expect(noteSubmits()).toEqual([{ id: 'fn-e', content: '组词前中' }])
    expect(dbNote('fn-e')).toMatchObject({ content: '组词前中' })
  })

  it('T6b 合成期 blur 且收口被拒（keepOpen 窗回执挂起）：标记复位——快照＝draft 实际值，窗结束后到期提交', async () => {
    mountNotes()
    openEditor('fn-e')
    const ta = taOf('fn-e')!
    await type(ta, '组词前')
    holdMain() // 首次 idle 提交回执扣放 → saving 窗（keepOpen）
    try {
      await advance(IDLE_FLUSH_MS) // 首次 idle 提交 → saving 窗（回执挂起、keepOpen）
      expect(state().saveStatus, '前提：自身提交的 saving 窗').toBe('saving')
      composeStart(ta)
      composeInput(ta, 'zhong', '组词前中')
      blurTa(ta)
      expect(taOf('fn-e'), 'flushing 窗 blur 不收口——会话与 textarea 保留').toBe(ta)
      expect(noteDraftSnapshot(), 'blur 复位：快照＝draft 实际值').toEqual({ noteId: 'fn-e', text: '组词前中' })
    } finally {
      releaseMain() // 断言失败也不占链；放行即回执落定
    }
    await microtasks()
    expect(state().saveStatus).toBe('clean')
    expect(taOf('fn-e')).toBe(ta)
    await advance(IDLE_FLUSH_MS)
    await microtasks()
    expect(noteSubmits().map((c) => c.content), '到期提交 blur 时刻的草稿').toEqual(['组词前', '组词前中'])
    expect(state().queue, '写链落定').toEqual([])
    expect(noteDraftSnapshot()).toBeNull()
    expect(dbNote('fn-e')).toMatchObject({ content: '组词前中' })
  })

  it('T8 合成中笔记暂离当前投影，编辑器离场即复位；同一行重新出现后保留实字并提交一次', async () => {
    mountNotes()
    openEditor('fn-e')
    const ta = taOf('fn-e')!
    await type(ta, '组词前')
    composeStart(ta)
    composeInput(ta, 'zhong', '组词前中')
    expect(noteDraftSnapshot()).toEqual({ noteId: 'fn-e', text: '组词前' })
    // 只替换组件看到的行，不切换会话或提交删除；浏览器不会再向离场的节点派发 compositionend。
    const rows = state().floatingNotes
    act(() => { useLineageStore.setState({ floatingNotes: rows.filter((n) => n.id !== 'fn-e') }) })
    expect(taOf('fn-e') === null).toBe(true)
    expect(noteSubmits()).toEqual([])
    // 快照只为在场的原行生成。恢复投影后、再次输入前即须用实际文本，不得滞留组词前值。
    act(() => { useLineageStore.setState({ floatingNotes: rows }) })
    expect(noteDraftSnapshot()).toEqual({ noteId: 'fn-e', text: '组词前中' })
    expect(taOf('fn-e')?.value).toBe('组词前中')
    await advance(IDLE_FLUSH_MS)
    await microtasks()
    expect(noteSubmits()).toEqual([{ id: 'fn-e', content: '组词前中' }])
    expect(dbNote('fn-e')).toMatchObject({ content: '组词前中' })
    expect(noteDraftSnapshot()).toBeNull()
  })

  it('T9 合成期 blur 被 closing 门拒（quit 冻结）：标记仍复位——解冻后到期提交实际草稿（复审 review4 阻断回归例）', async () => {
    mountNotes()
    openEditor('fn-e')
    const ta = taOf('fn-e')!
    await type(ta, '组词前')
    composeStart(ta)
    composeInput(ta, 'zhong', '组词前中')
    act(() => { setQuitClosing(true) })
    try {
      blurTa(ta)
      expect(taOf('fn-e'), 'closing 门拒收口——会话与 textarea 保留').toBe(ta)
    } finally {
      act(() => { setQuitClosing(false) })
    }
    expect(noteDraftSnapshot(), '门拒 blur 也复位合成标记：快照＝draft 实际值').toEqual({ noteId: 'fn-e', text: '组词前中' })
    await advance(IDLE_FLUSH_MS)
    await microtasks()
    expect(noteSubmits(), '解冻后到期提交实际草稿（标记不滞留）').toEqual([{ id: 'fn-e', content: '组词前中' }])
    expect(dbNote('fn-e')).toMatchObject({ content: '组词前中' })
    expect(noteDraftSnapshot()).toBeNull()
  })
})

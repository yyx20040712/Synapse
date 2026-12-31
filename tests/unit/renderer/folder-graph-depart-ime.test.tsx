// @vitest-environment jsdom
/**
 * [T6.2 独立反例·组词面] 图页组词无 blur×Rail 同夹离页（renderer-plan §3「离场」
 * ：组词未定案不写片段、不卸载编辑器、零换页；compositionend 后按新点击离场）。
 * 触发链=真实 App/Rail 点按＋真实编辑会话合成事件（事件序同
 * lineage-note-ime-composition：compositionstart → input[isComposing=true] →
 * compositionend）。
 *
 * 上游拦截现状（核实结论）：use-note-edit-session 经 observeNavigationInput 登记
 * 组词标记（composing→'composing'），App.changeView 的 canLeaveEditor 读
 * composingInput 拒绝离页并提示——本件把该上游拦截对图域 Rail 入口锁成观察点
 * （存量合成面仅锁 idle/blur/mode 让位与 folder 名输入，无图页离场格）。
 * 基线即绿（上游已拦）：若放行面被改动（组词中换页/写片段/卸载）本件先红。
 * always-active 裸 describe（K3）。
 */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  MAIN,
  NOTE_BASE,
  NOTE_COMPOSED,
  NOTE_ID,
  bootGraphEditor,
  cancelIdleTimers,
  dbNote,
  forwardSubmits,
  graphPayload,
  noteEl,
  pageMounted,
  railButton,
  seedDepartGraph,
  setupDepartWorld,
  snap,
  storeNotes,
  stubApi,
  stubFrameRequests,
  taOf,
  teardownDepartWorld,
  turns,
  unmountApp
} from './folder-graph-depart-fixture'
import { makeFolderBridge } from './folder-scope-fixture'
import { toastStoreSpy } from '../../utils/api-client-mock'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useWorkspaceStore } from '../../../src/renderer/features/workspaces/workspace.store'
import { failedNoteDraftSnapshot, noteDraftSnapshot } from '../../../src/renderer/features/lineage/lineage-note-draft'
import { setQuitClosing } from '../../../src/renderer/app/quit-closing-gate'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const railDepart = (): void => { act(() => { railButton('文献库').click() }) }
const storeContent = (): string | undefined => storeNotes().find((n) => n.id === NOTE_ID)?.content
const editPayloads = (): Array<{ content?: string }> =>
  forwardSubmits()
    .filter((c) => c.command === 'floating-note-edit')
    .map((c) => c.forward as { content?: string })

/** compositionstart（组词开始——use-note-edit-session 记组词前值） */
const composeStart = (ta: HTMLTextAreaElement): void => {
  act(() => { ta.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' })) })
}
/** 合成期片段：compositionupdate → 终值为 value 的 input[isComposing=true] */
const composeInput = (ta: HTMLTextAreaElement, composing: string, value: string): void => {
  act(() => { ta.dispatchEvent(new CompositionEvent('compositionupdate', { bubbles: true, data: composing })) })
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
    setter.call(ta, value)
    ta.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }))
  })
}
/** compositionend（组词定案） */
const composeEnd = (ta: HTMLTextAreaElement, final: string): void => {
  act(() => { ta.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: final })) })
}

beforeEach(async () => {
  vi.clearAllMocks()
  for (const fn of Object.values(stubApi.lineage)) fn.mockReset()
  stubApi.lineage.graph.mockReset()
  stubFrameRequests()
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { system: { setQuitDirty: stubApi.system.setQuitDirty, windowControl: stubApi.system.windowControl } }
  })
  Object.defineProperty(window, 'apiEvents', {
    configurable: true,
    value: { onWindowState: vi.fn(() => () => undefined) }
  })
  stubApi.system.reportQuitFlush.mockResolvedValue({ ok: true as const, data: { ok: true } })
  stubApi.system.setQuitDirty.mockResolvedValue({ ok: true as const, data: { ok: true } })
  stubApi.system.windowControl.mockResolvedValue({ ok: true as const, data: { ok: true, maximized: false } })
  stubApi.library.list.mockResolvedValue({ ok: true as const, data: { items: [], total: 0 } })
  stubApi.folders.list.mockResolvedValue({ ok: true as const, data: [{ id: MAIN, name: '主图', position: 0, paperCount: 0 }] })
  useWorkspaceStore.setState({ items: [{ id: 'default', name: '默认课题', createdAt: '2026-08-28T00:00:00Z', paperCount: 3 }], currentId: 'default', loading: false, error: null })
  useNotesStore.getState().resetEditStateForTests()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  setQuitClosing(false)
  await setupDepartWorld()
  stubApi.workspaces.folderContext.mockImplementation(
    makeFolderBridge({ workspaceId: 'default', generation: snap().currentGeneration, folderId: MAIN, folderEpoch: 0 })
  )
  stubApi.lineage.graph.mockImplementation(async () => ({ ok: true as const, data: graphPayload() }))
  seedDepartGraph()
})

afterEach(async () => {
  setQuitClosing(false)
  await unmountApp()
  cancelIdleTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  teardownDepartWorld()
})

describe('图页组词无 blur×Rail 离页（renderer-plan §3 组词面）', () => {
  it('组词中点 Rail：上游拦截零换页零片段写、编辑器不卸载；compositionend 后按新点击离场、提交 draft 实际值', async () => {
    const ta = await bootGraphEditor()
    composeStart(ta)
    composeInput(ta, '片', NOTE_COMPOSED)
    // 前提自证：片段进草稿，快照=组词前值（片段不进快照）
    expect(ta.value, '前提：编辑器显示片段').toBe(NOTE_COMPOSED)
    expect(noteDraftSnapshot(), '组词前值等于库正文，片段不生成待写快照').toBeNull()
    railDepart()
    // 上游已拦：零换页、零写、编辑器不卸载（同一节点）
    expect(document.querySelector('.tl-content') !== null, '零换页：图画布仍在场').toBe(true)
    expect(noteEl() !== null, '零换页：笔记行仍在场').toBe(true)
    expect(taOf() === ta, '编辑器不卸载（同一节点）').toBe(true)
    expect(pageMounted(), '可见边界未翻转').toBe(true)
    expect(toastStoreSpy, '上游拦截提示（canLeaveEditor 经 toast-store 单源）').toHaveBeenCalledWith('请先完成输入法组词，再切换页面', 'info')
    expect(forwardSubmits(), '组词中零片段写').toHaveLength(0)
    expect(dbNote(NOTE_ID)).toMatchObject({ content: NOTE_BASE })
    expect(storeContent(), '乐观投影未动').toBe(NOTE_BASE)
    composeEnd(ta, NOTE_COMPOSED)
    railDepart()
    // 完成组词后新点击，交付原稿再离场；无需等待停笔。
    await turns()
    expect(noteEl() === null, '定案后新点击照常离场').toBe(true)
    expect(pageMounted(), '可见边界随真实卸载翻转').toBe(false)
    await turns()
    expect(editPayloads(), '正文完成交接且只派发一次').toHaveLength(1)
    expect(storeContent(), '定案值已接纳（乐观投影=提交实际值，非组词前值/片段）').toBe(NOTE_COMPOSED)
    expect(
      dbNote(NOTE_ID)?.content === NOTE_COMPOSED || failedNoteDraftSnapshot(NOTE_ID)?.text === NOTE_COMPOSED,
      '写意图在安全面存续（落库或留稿保护——unsent 不静默丢值）'
    ).toBe(true)
    expect(
      editPayloads().every((s) => s.content === NOTE_COMPOSED),
      '任何派发载荷=定案全文（无片段载荷）'
    ).toBe(true)
  })
})

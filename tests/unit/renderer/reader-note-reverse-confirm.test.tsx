// @vitest-environment jsdom
/**
 * T5/C 总评全局逆写与灰点（V03/V04）：真实 NoteWorld＋真实统一历史入口。真实 A
 * 总评经工具栏主动保存（同一单元、r、U=0、局部/统一两侧、无全局凭证），焦点离开
 * 正文后经工具栏与全局键分别撤/重，查实库、面板、目标篇 U/r、再次关页；首写撤销
 * 为同 id 空行；撤后再保存只清局部 redo，统一 F 仍可重做。另覆盖 B 活动顶 A、迟到
 * 前有新输入、拒绝、零写结算、已封口迟到、换实例对照、原号核账与定位至多一次；
 * 等待者/聚焦/重读/局部和解不重复置位。全局入口一律真实工具栏钮或真实 keymap，
 * 不用框内 Ctrl+Z/undoActiveTab 代签（框内键仅制造局部 redo）。判别：漏置位→撤/重
 * 后 U/r 不前进红；误置位→拒绝/零写/封口/换实例 r 多走或凭证失效红；漏抑定位→
 * open-paper 事件多出红；覆盖新稿/基线缺失→草稿、库或下次保存红。
 * [T6.2] 历史定位落地沿统一进入判定核准链（签自身 folderId 作目标提示，缺端口/
 * 缺身份不放行）——本件为原夹具显式装配同步核准端口（reader-entry-fixture：
 * 签=篇实库归属 '__main__'，核准前按 papers.folder_id 实属核验），undo/redo
 * 定位事件（openRequests 观察面）经该链核准后派发；真实异步核准由
 * folder-reader-* 专测。
 */
import { installCommandFolder } from './folder-command-fixture'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as SurfaceModule from '../../../src/renderer/app/topic-history/global-history-surface'
// 透明观察真实统一入口返回的 promise（生产行为零改动；供等待者同一执行与拒收处理）
const observed = vi.hoisted(() => ({ flights: [] as Promise<boolean>[] }))
vi.mock('../../../src/renderer/app/topic-history/global-history-surface', async (importOriginal) => {
  const actual = await importOriginal<typeof SurfaceModule>()
  return {
    ...actual,
    runGlobalHistorySurface: (direction: 'undo' | 'redo'): Promise<boolean> => {
      const flight = actual.runGlobalHistorySurface(direction)
      observed.flights.push(flight)
      return flight
    }
  }
})
import { beginNoteWorld, createNoteWorld, endNoteWorld, type NoteWorld } from './reader-note-reconcile-world'
import { settleAfterClick } from './reader-note-reconcile-assert'
import { bindReaderEntryFixture, paperFolderId } from './reader-entry-fixture'
import { makeTab } from '../../utils/factories'
import { w4Finalize, coordinator, db, generation, repos } from '../../utils/w4-isolation-fixture'
import { OPEN_PAPER_EVENT, takePendingOpenPaper, type OpenPaperRequest } from '../../../src/renderer/shared/open-paper-bus'
import { useGlobalHistoryShortcuts } from '../../../src/renderer/app/topic-history/global-history-shortcuts'
import { resetGlobalHistorySurfaceForTests } from '../../../src/renderer/app/topic-history/global-history-surface'
import { resetGlobalHistoryCommandForTests } from '../../../src/renderer/app/topic-history/global-history-command'
import { syncSnapshot } from '../../../src/renderer/shared/history/topic-history-client'
import { recordTopicFinalizeBoundary, resetTopicFinalizeBoundaryForTests } from '../../../src/renderer/shared/history/topic-finalize-boundary'
import { topicHistoryResponseSchema } from '../../../src/shared/history/topic-isolation-surface'
import { resetReaderReverseForTests } from '../../../src/renderer/features/reader/state/topic-reader-reverse'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { canRedoText, canUndoText, type TextTargetKey } from '../../../src/renderer/features/reader/state/reader-text-history'
import { noteAuthorityAtCurrentEpoch } from '../../../src/renderer/features/notes/notes-authority'
import { chooseCloseTabDecision, requestCloseTab } from '../../../src/renderer/features/reader/state/reader-close-tab'
import { isCurrentFinalized, topicFinalizeCredential } from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { unregisterKeymap } from '../../../src/renderer/shared/keymap'

let world: NoteWorld | undefined
let openRequests: OpenPaperRequest[] = []
let openWatch: ((event: Event) => void) | null = null
let keyRoot: Root | null = null
let keyHost: HTMLDivElement | null = null
let lastFlight: Promise<boolean> | undefined
let unbindReaderNav: (() => void) | null = null
const releases: Array<() => void> = []
/** 题设夹归属：本件各篇经 seedPaper 实植 '__main__'（签身份同源） */
const FIXTURE_FOLDER = '__main__'
function KeymapProbe(): null { useGlobalHistoryShortcuts(); return null }
function mountGlobalKeys(): void {
  installCommandFolder('default', generation, '__main__')
  if (keyRoot !== null) return
  const host = document.body.appendChild(document.createElement('div'))
  keyRoot = createRoot(host); keyHost = host
  act(() => { keyRoot!.render(<KeymapProbe />) })
}
function unmountGlobalKeys(): void {
  if (keyRoot !== null) { act(() => { keyRoot?.unmount() }); keyRoot = null }
  keyHost?.remove()
  keyHost = null
}
function startOpenWatch(): void {
  openRequests = []
  const listener = (event: Event): void => { openRequests.push((event as CustomEvent<OpenPaperRequest>).detail) }
  openWatch = listener
  window.addEventListener(OPEN_PAPER_EVENT, listener)
}
function stopOpenWatch(): void {
  if (openWatch !== null) window.removeEventListener(OPEN_PAPER_EVENT, openWatch)
  openWatch = null
  takePendingOpenPaper()
}
beforeEach(async () => {
  lastFlight = undefined; observed.flights.length = 0; await beginNoteWorld()
  // [T6.2] 原夹具显式补核准端口（签='__main__' 实库归属；用例后还原）
  unbindReaderNav = bindReaderEntryFixture({
    activeFolderId: FIXTURE_FOLDER,
    owns: (opened, targetFolderId) => paperFolderId(db, opened) === targetFolderId
  })
  startOpenWatch()
})
afterEach(async () => {
  unbindReaderNav?.()
  unbindReaderNav = null
  unmountGlobalKeys()
  stopOpenWatch()
  // 提前失败时的扣留门在此统一放行并排空，避免悬空 act/写链污染下一格
  for (const release of releases) release()
  releases.length = 0
  if (world !== undefined) await world.pass(0)
  await endNoteWorld()
  world = undefined
  resetTopicFinalizeBoundaryForTests(); resetReaderReverseForTests(); resetGlobalHistorySurfaceForTests(); resetGlobalHistoryCommandForTests()
  unregisterKeymap('topic-history-global')
})
function textarea(): HTMLTextAreaElement {
  const field = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="笔记正文"]')
  if (field === null) throw new Error('笔记正文未挂载')
  return field
}
function leaveEditor(): void {
  act(() => { textarea().blur() })
  expect(document.activeElement).not.toBe(textarea())
}
function toolbarButton(testId: 'reader-toolbar-undo' | 'reader-toolbar-redo'): HTMLButtonElement {
  const button = document.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`)
  if (button === null) throw new Error(`${testId} 未挂载`)
  return button
}
async function settle(w: NoteWorld): Promise<void> { await w.pass(0); await w.pass(0); await w.pass(0) }
async function clickToolbar(w: NoteWorld, testId: 'reader-toolbar-undo' | 'reader-toolbar-redo'): Promise<void> {
  const button = toolbarButton(testId)
  expect(button.disabled).toBe(false)
  const before = observed.flights.length
  await act(async () => { button.click() })
  lastFlight = observed.flights[before]
  if (lastFlight === undefined) throw new Error('点击未派发统一历史入口')
  void lastFlight.catch(() => undefined) // 拒收由用例显式断言；防 fire-and-forget 未处理拒绝
  await settle(w)
}
async function pressGlobalKey(w: NoteWorld, key: 'z' | 'y', shift = false): Promise<KeyboardEvent> {
  const event = new KeyboardEvent('keydown', { key, ctrlKey: true, shiftKey: shift, bubbles: true, cancelable: true })
  await act(async () => { document.body.dispatchEvent(event) })
  expect(event.defaultPrevented).toBe(true)
  await settle(w)
  return event
}
function observe(w: NoteWorld, paperId: string) {
  const s = w.sample(paperId)
  const row = repos.notes.findByPaper(paperId)
  const key: TextTargetKey = { paperId, kind: 'paper-note' }
  return { rowId: row?.id ?? null, db: row?.contentMd ?? null, text: s.text, writeState: s.writeState, display: s.display, pending: s.pending, failed: s.failed, U: s.unfinalized, r: s.revision, past: s.past, future: s.future, writes: s.writes, localUndo: canUndoText(key), localRedo: canRedoText(key) }
}
function stackIds(): { past: string[]; future: string[] } {
  const snap = coordinator.getSnapshot(generation)
  return { past: snap.past.map((u) => u.unitId), future: snap.future.map((u) => u.unitId) }
}
function topUnit(): { id: string; command: string; scope: string; source: string } {
  const unit = coordinator.getSnapshot(generation).past.at(-1)
  return { id: unit?.unitId ?? '', command: unit?.command ?? '', scope: unit?.scopeId[0] ?? '', source: unit?.sourceInstance ?? '' }
}
async function saveNote(w: NoteWorld, paperId: string, content: string, instanceId = `tab-${paperId}`): Promise<{ rowId: string; unitId: string }> {
  w.open(paperId, instanceId)
  // [T6.2] 签身份：直植签按题设实属补 folderId（历史定位沿签自身夹作目标提示）
  act(() => {
    const tabs = useReaderStore.getState().tabs
    const tab = tabs[paperId]
    if (tab !== undefined) useReaderStore.setState({ tabs: { ...tabs, [paperId]: { ...tab, folderId: FIXTURE_FOLDER } } })
  })
  await w.pass(0)
  w.type(content)
  await w.pass(0)
  const pending = w.sample(paperId)
  expect({ pending: pending.pending, r: pending.revision, U: pending.unfinalized }).toEqual({ pending: true, r: 1, U: true })
  w.saveClick()
  await settleAfterClick(w)
  const row = repos.notes.findByPaper(paperId)
  const unit = coordinator.getSnapshot(generation).past.at(-1)
  if (row === null || unit === undefined) throw new Error('主动保存未落库')
  return { rowId: row.id, unitId: unit.unitId }
}
async function requestConfirmClose(w: NoteWorld, paperId: string): Promise<boolean> {
  let done = false
  let flight: Promise<boolean> = Promise.resolve(false)
  await act(async () => { flight = requestCloseTab(paperId); void flight.then(() => { done = true }) })
  await settle(w)
  expect({ done, phase: useReaderStore.getState().tabs[paperId]?.closing?.phase }).toEqual({ done: false, phase: 'confirm' })
  await act(async () => { chooseCloseTabDecision(paperId, false) })
  await settle(w)
  return flight
}
interface ReverseHold { armed(): boolean; ids(): number[]; release(): void }
function holdReverse(mode: 'commit' | 'lose'): ReverseHold {
  const bridge = window.apiHistoryIsolation!
  const realSubmit = bridge.submit.bind(bridge)
  let armed = false, released = false, lost = false
  let releaseGate!: () => void
  const gate = new Promise<void>((resolve) => { releaseGate = resolve })
  const ids: number[] = []
  bridge.submit = async (request) => {
    const result = await realSubmit(request)
    if ('direction' in request.request) {
      ids.push(request.request.requestId); armed = true; await gate
      if (mode === 'lose' && !lost) { lost = true; throw new Error('t5-c lost reverse receipt') }
    }
    return result
  }
  const release = (): void => { if (!released) { released = true; releaseGate() } }
  releases.push(release)
  return { armed: () => armed, ids: () => [...ids], release }
}
describe('T5/C 总评全局逆写与灰点', () => {
  it('工具栏主动保存后撤/重：同单元、U=0/无凭证、首写同 id 空行、目标篇 U/r 与再次关页', async () => {
    const A = 'p-reverse-toolbar'
    const w = createNoteWorld()
    world = w
    const saved = await saveNote(w, A, '总评甲')
    expect(observe(w, A)).toMatchObject({ rowId: saved.rowId, db: '总评甲', text: '总评甲', writeState: 'saved', display: '', pending: false, failed: false, U: false, r: 1, past: 1, future: 0, writes: 1, localUndo: true, localRedo: false })
    expect(topUnit()).toEqual({ id: saved.unitId, command: 'paper-note-save', scope: A, source: `tab-${A}` })
    expect(stackIds()).toEqual({ past: [saved.unitId], future: [] })
    expect(topicFinalizeCredential()).toBeNull()
    expect(isCurrentFinalized()).toBe(false)
    expect(w.log.otherSubmits).not.toContainEqual(expect.stringMatching(/^finalize-/))
    expect(w.log.noteSubmits).toHaveLength(1)
    expect(openRequests).toEqual([])
    let allowed = false
    await act(async () => { allowed = await requestCloseTab(A) })
    expect(allowed).toBe(true)
    expect(useReaderStore.getState().tabs[A]?.closing?.phase).toBe('none')

    leaveEditor()
    expect(observe(w, A)).toMatchObject({ U: false, r: 1 })
    await clickToolbar(w, 'reader-toolbar-undo')
    expect(observe(w, A)).toMatchObject({ rowId: saved.rowId, db: '', text: '', writeState: 'saved', display: '', pending: false, failed: false, U: true, r: 2, past: 0, future: 1, writes: 2 })
    expect(stackIds()).toEqual({ past: [], future: [saved.unitId] })
    expect(openRequests).toEqual([{ paperId: A, anchor: null }])
    act(() => { textarea().focus() })
    leaveEditor()
    await act(async () => { await useNotesStore.getState().load(A) })
    await settle(w)
    expect(observe(w, A)).toMatchObject({ U: true, r: 2, db: '', text: '' })
    expect(await requestConfirmClose(w, A)).toBe(false)
    expect(observe(w, A)).toMatchObject({ U: true, r: 2, past: 0, future: 1, text: '' })

    await clickToolbar(w, 'reader-toolbar-redo')
    expect(observe(w, A)).toMatchObject({ rowId: saved.rowId, db: '总评甲', text: '总评甲', writeState: 'saved', display: '', pending: false, failed: false, U: true, r: 3, past: 1, future: 0, writes: 3 })
    expect(stackIds()).toEqual({ past: [saved.unitId], future: [] })
    expect(openRequests).toEqual([{ paperId: A, anchor: null }, { paperId: A, anchor: null }])
    expect(await requestConfirmClose(w, A)).toBe(false)
    expect(observe(w, A)).toMatchObject({ U: true, r: 3, db: '总评甲', text: '总评甲' })
  })

  it('全局键撤/重：焦点离开正文，Ctrl+Z 与 Ctrl+Shift+Z 经真实 keymap 命中同一课题头', async () => {
    const A = 'p-reverse-keys'
    const w = createNoteWorld()
    world = w
    const saved = await saveNote(w, A, '总评键')
    mountGlobalKeys()
    leaveEditor()
    await pressGlobalKey(w, 'z')
    expect(observe(w, A)).toMatchObject({ rowId: saved.rowId, db: '', text: '', U: true, r: 2, past: 0, future: 1, writes: 2 })
    expect(stackIds()).toEqual({ past: [], future: [saved.unitId] })
    expect(openRequests).toEqual([{ paperId: A, anchor: null }])
    await pressGlobalKey(w, 'z', true)
    expect(observe(w, A)).toMatchObject({ rowId: saved.rowId, db: '总评键', text: '总评键', U: true, r: 3, past: 1, future: 0, writes: 3 })
    expect(stackIds()).toEqual({ past: [saved.unitId], future: [] })
    expect(openRequests).toEqual([{ paperId: A, anchor: null }, { paperId: A, anchor: null }])
    expect(topicFinalizeCredential()).toBeNull()
  })

  it('撤后再保存只清局部 redo，统一 F 仍可重做；局部和解不重复置位', async () => {
    const A = 'p-reverse-local'
    const w = createNoteWorld()
    world = w
    const first = await saveNote(w, A, '甲')
    w.type('乙')
    await w.pass(0)
    w.saveClick()
    await settleAfterClick(w)
    expect(observe(w, A)).toMatchObject({ db: '乙', text: '乙', U: false, r: 2, past: 2, future: 0, localRedo: false })
    // 框内 Ctrl+Z 仅制造局部文本 redo；全局撤/重别处经工具栏与全局键，不作代签
    w.pressKey('z')
    await settle(w)
    expect(observe(w, A)).toMatchObject({ rowId: first.rowId, db: '甲', text: '甲', U: true, r: 3, past: 1, future: 0, localUndo: true, localRedo: true })
    expect(stackIds()).toEqual({ past: [first.unitId], future: [] })
    await clickToolbar(w, 'reader-toolbar-undo')
    expect(observe(w, A)).toMatchObject({ rowId: first.rowId, db: '', text: '', U: true, r: 4, past: 0, future: 1, localRedo: true })
    expect(stackIds()).toEqual({ past: [], future: [first.unitId] })
    w.saveClick()
    await settleAfterClick(w)
    expect(observe(w, A)).toMatchObject({ rowId: first.rowId, db: '', text: '', U: false, r: 4, past: 0, future: 1, localRedo: false })
    expect(stackIds()).toEqual({ past: [], future: [first.unitId] })
    expect(w.log.otherSubmits).not.toContainEqual(expect.stringMatching(/^finalize-/))
    expect(topicFinalizeCredential()).toBeNull()
    mountGlobalKeys()
    leaveEditor()
    await pressGlobalKey(w, 'y')
    expect(observe(w, A)).toMatchObject({ rowId: first.rowId, db: '甲', text: '甲', U: true, r: 5, past: 1, future: 0, localRedo: false })
    expect(stackIds()).toEqual({ past: [first.unitId], future: [] })
  })

  it('B 活动而顶为 A：工具栏撤/重落目标篇 A，不触活动篇 B 的 U/r 与库', async () => {
    const A = 'p-reverse-a', B = 'p-reverse-b'
    const w = createNoteWorld()
    world = w
    const saved = await saveNote(w, A, '总评甲')
    w.open(B, 'tab-B')
    await w.pass(0)
    leaveEditor()
    const bTab = useReaderStore.getState().tabs[B]
    expect({ active: useReaderStore.getState().activeId, r: bTab?.editRevision, U: bTab?.unfinalized })
      .toEqual({ active: B, r: 0, U: undefined })
    await clickToolbar(w, 'reader-toolbar-undo')
    expect({ aDb: w.sample(A).dbText, aId: repos.notes.findByPaper(A)?.id, aU: useReaderStore.getState().tabs[A]?.unfinalized, aR: useReaderStore.getState().tabs[A]?.editRevision })
      .toEqual({ aDb: '', aId: saved.rowId, aU: true, aR: 2 })
    expect({ bDb: repos.notes.findByPaper(B), bU: useReaderStore.getState().tabs[B]?.unfinalized, bR: useReaderStore.getState().tabs[B]?.editRevision, bText: w.sample(B).text, bDraft: useNotesStore.getState().noteByPaper[B]?.contentMd })
      .toEqual({ bDb: null, bU: undefined, bR: 0, bText: '', bDraft: '' })
    expect(openRequests).toEqual([{ paperId: A, anchor: null }])
    expect(stackIds()).toEqual({ past: [], future: [saved.unitId] })
    await clickToolbar(w, 'reader-toolbar-redo')
    expect({ aDb: w.sample(A).dbText, aR: useReaderStore.getState().tabs[A]?.editRevision, bR: useReaderStore.getState().tabs[B]?.editRevision, bU: useReaderStore.getState().tabs[B]?.unfinalized, bDb: repos.notes.findByPaper(B) })
      .toEqual({ aDb: '总评甲', aR: 3, bR: 0, bU: undefined, bDb: null })
  })

  it('迟到前有新输入：同向等待者并入一次提交，迟到回执保留新稿、回显基线并置位一次', async () => {
    const A = 'p-reverse-late'
    const w = createNoteWorld()
    world = w
    const saved = await saveNote(w, A, '总评甲')
    const hold = holdReverse('commit')
    mountGlobalKeys()
    leaveEditor()
    await clickToolbar(w, 'reader-toolbar-undo')
    const firstFlight = lastFlight
    expect(firstFlight).toBeDefined()
    expect(hold.armed()).toBe(true)
    expect({ db: w.sample(A).dbText, text: w.sample(A).text, U: w.sample(A).unfinalized, r: w.sample(A).revision, past: w.sample(A).past, future: w.sample(A).future })
      .toEqual({ db: '', text: '总评甲', U: false, r: 1, past: 0, future: 1 })
    const beforeKey = observed.flights.length
    await pressGlobalKey(w, 'z')
    const joined = observed.flights.slice(beforeKey)
    expect(joined).toHaveLength(1); expect(joined[0]).toBe(firstFlight)
    expect(hold.ids()).toHaveLength(1)
    expect(w.log.noteSubmits).toHaveLength(1)
    w.type('新稿')
    await w.pass(0)
    hold.release()
    await settle(w)
    expect(observe(w, A)).toMatchObject({ rowId: saved.rowId, db: '', text: '新稿', display: '未保存', pending: true, failed: false, U: true, r: 3, past: 0, future: 1 })
    expect(noteAuthorityAtCurrentEpoch(A)?.contentMd).toBe('')
    expect(stackIds()).toEqual({ past: [], future: [saved.unitId] })
    expect(openRequests).toEqual([{ paperId: A, anchor: null }])
    w.saveClick()
    await settleAfterClick(w)
    expect(observe(w, A)).toMatchObject({ rowId: saved.rowId, db: '新稿', text: '新稿', writeState: 'saved', display: '', pending: false, failed: false, U: false, r: 3, past: 1, future: 0, writes: 3 })
    expect(stackIds().past).toHaveLength(1)
    expect(stackIds().past[0]).not.toBe(saved.unitId)
    expect(openRequests).toEqual([{ paperId: A, anchor: null }])
  })

  it('拒绝：旁路改行后 main 条件写拒绝，零写零移栈零置位零定位', async () => {
    const A = 'p-reverse-reject'
    const w = createNoteWorld()
    world = w
    const saved = await saveNote(w, A, '总评甲')
    repos.notes.upsert({ paperId: A, contentMd: '旁路值' })
    const writesBefore = w.sample(A).writes
    mountGlobalKeys()
    leaveEditor()
    await pressGlobalKey(w, 'z')
    expect(observe(w, A)).toMatchObject({ rowId: saved.rowId, db: '旁路值', text: '总评甲', writeState: 'saved', display: '', pending: false, failed: false, U: false, r: 1, past: 1, future: 0, writes: writesBefore })
    expect(stackIds()).toEqual({ past: [saved.unitId], future: [] })
    expect(openRequests).toEqual([])
    expect(w.log.replies.at(-1)).toBe('rejected')
    expect(topicFinalizeCredential()).toBeNull()
  })

  it('零写结算：端态已达标只移栈、零写零置位零定位；随后重做真写才置位一次', async () => {
    const A = 'p-reverse-zero'
    const w = createNoteWorld()
    world = w
    const saved = await saveNote(w, A, '总评甲')
    repos.notes.upsert({ paperId: A, contentMd: '' })
    const writesBefore = w.sample(A).writes
    leaveEditor()
    await clickToolbar(w, 'reader-toolbar-undo')
    expect(observe(w, A)).toMatchObject({ rowId: saved.rowId, db: '', text: '', writeState: 'saved', display: '', pending: false, failed: false, U: false, r: 1, past: 0, future: 1, writes: writesBefore })
    expect(stackIds()).toEqual({ past: [], future: [saved.unitId] })
    expect(openRequests).toEqual([])
    expect(w.log.replies.at(-1)).toBe('committed')
    mountGlobalKeys()
    leaveEditor()
    await pressGlobalKey(w, 'z', true)
    expect(observe(w, A)).toMatchObject({ rowId: saved.rowId, db: '总评甲', text: '总评甲', U: true, r: 2, past: 1, future: 0, writes: writesBefore + 1 })
    expect(stackIds()).toEqual({ past: [saved.unitId], future: [] })
    expect(openRequests).toEqual([{ paperId: A, anchor: null }])
  })

  it('已封口迟到（边界判读层）：已确证封口覆盖的迟到回执只回显基线，不置位不定位', async () => {
    const A = 'p-reverse-sealed'
    const w = createNoteWorld()
    world = w
    const saved = await saveNote(w, A, '总评甲')
    const hold = holdReverse('commit')
    leaveEditor()
    await clickToolbar(w, 'reader-toolbar-undo')
    expect(hold.armed()).toBe(true)
    expect(hold.ids()).toEqual([2])
    expect({ db: w.sample(A).dbText, text: w.sample(A).text, r: w.sample(A).revision, U: w.sample(A).unfinalized, unsettled: w.sample(A).rendererUnsettled })
      .toEqual({ db: '', text: '总评甲', r: 1, U: false, unsettled: true })
    expect(openRequests).toEqual([])
    // 层=封口边界判读（非通过的全局定稿）：真实 main 已提交逆写 #2/版本 2；直接经
    // 真实协调器确认并封口 #3→版本 3，再用既有边界观察机制登记已确证封口。
    // 真实 runTopicGlobalFinalize 与同篇逆写共用篇链/laneDrain 且 main 封口要求已确认
    // 逆写（topic-history-finalize.ts:49），会等正扣回执而循环；故不伪造其成功凭证。
    expect(coordinator.acknowledgeThrough(generation, 2)).toBe(true)
    const finalized = topicHistoryResponseSchema.parse(
      await coordinator.submit(generation, w4Finalize(3, 2))
    )
    expect(finalized.status).toBe('committed')
    await act(async () => { await syncSnapshot() })
    recordTopicFinalizeBoundary({ generation, sealedVersion: 3, finalizeRequestId: 3 })
    expect(topicFinalizeCredential()).toBeNull()
    expect(isCurrentFinalized()).toBe(false)
    expect({ past: w.sample(A).past, future: w.sample(A).future, text: w.sample(A).text })
      .toEqual({ past: 0, future: 0, text: '总评甲' })
    hold.release()
    await settle(w)
    expect(observe(w, A)).toMatchObject({ rowId: saved.rowId, db: '', text: '', writeState: 'saved', display: '', pending: false, failed: false, U: false, r: 1, past: 0, future: 0, writes: 2 })
    expect(openRequests).toEqual([])
    expect(w.sample(A).rendererUnsettled).toBe(false)
    expect(w.log.sentIds).toEqual([1, 2])
    expect(w.log.otherSubmits.filter((command) => command.startsWith('finalize-'))).toHaveLength(0)
    expect(topicFinalizeCredential()).toBeNull()
  })

  it('换实例对照：旧实例迟到回执不覆盖新稿不置位，旧单元撤重对新实例零写零导航', async () => {
    const A = 'p-reverse-instance'
    const w = createNoteWorld()
    world = w
    await saveNote(w, A, '总评甲')
    const hold = holdReverse('commit')
    leaveEditor()
    await clickToolbar(w, 'reader-toolbar-undo')
    expect(hold.armed()).toBe(true)
    expect(w.sample(A).dbText).toBe('')
    act(() => {
      const tabs = useReaderStore.getState().tabs
      useReaderStore.setState({ tabs: { ...tabs, [A]: makeTab(A, { instanceId: 'tab-A2', editRevision: 0 }) } })
    })
    w.closePanel()
    w.remountPanel()
    await settle(w)
    w.type('新稿')
    await w.pass(0)
    hold.release()
    await settle(w)
    expect(observe(w, A)).toMatchObject({ db: '', text: '新稿', display: '未保存', pending: true, failed: false, U: true, r: 1, past: 0, future: 1 })
    expect(useReaderStore.getState().tabs[A]?.instanceId).toBe('tab-A2')
    expect(openRequests).toEqual([])
    expect(w.log.noteSubmits).toHaveLength(1)
    const sentBefore = [...w.log.sentIds]
    mountGlobalKeys()
    await pressGlobalKey(w, 'z', true)
    expect(w.log.sentIds).toEqual(sentBefore)
    expect(observe(w, A)).toMatchObject({
      db: '', text: '新稿', display: '未保存', pending: true, U: true, r: 1, past: 0, future: 1
    })
    expect(openRequests).toEqual([])
  })

  it('原号核账：逆写丢回执后同向重按复用原号，恰一次置位与一次定位', async () => {
    const A = 'p-reverse-reconcile'
    const w = createNoteWorld()
    world = w
    const saved = await saveNote(w, A, '总评甲')
    const lose = holdReverse('lose')
    leaveEditor()
    await clickToolbar(w, 'reader-toolbar-undo')
    const lostFlight = lastFlight
    if (lostFlight === undefined) throw new Error('丢失统一入口 promise')
    expect(lose.armed()).toBe(true)
    lose.release()
    await settle(w)
    await expect(lostFlight).rejects.toThrow('t5-c lost reverse receipt')
    expect(lose.ids()).toHaveLength(1)
    const firstId = lose.ids()[0]
    expect(observe(w, A)).toMatchObject({
      db: '', text: '总评甲', pending: false, U: false, r: 1, past: 0, future: 1
    })
    expect(openRequests).toEqual([])
    mountGlobalKeys()
    leaveEditor()
    await pressGlobalKey(w, 'z')
    expect(lose.ids()).toEqual([firstId, firstId])
    expect(observe(w, A)).toMatchObject({ rowId: saved.rowId, db: '', text: '', writeState: 'saved', display: '', pending: false, failed: false, U: true, r: 2, past: 0, future: 1, writes: 2 })
    expect(stackIds()).toEqual({ past: [], future: [saved.unitId] })
    expect(openRequests).toEqual([{ paperId: A, anchor: null }])
    expect(w.log.noteSubmits).toHaveLength(1)
  })
})

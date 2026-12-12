// @vitest-environment jsdom
/**
 * [F-CLOSERETRY-01] 离体重试身份 K={paperId,annotationId,draftId} 的资格、替换与失效（规划 §5 C2/C3）。
 * 只用既有公开面（真实 AnnotationPopups/写端 hook/注册表/关闭状态机，及重试叶子接口层公开函数
 * ——身份回报合并格）驱动与观察，不读重试内部态；
 * tab 带 instanceId；用例间互异 paperId/annotationId。保真格（未改树原样绿）的红证=定点变异。
 */
import { act, createElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeAnnotation, makeTab } from '../../utils/factories'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'
import type { Annotation, AnnotationRect } from '../../../src/shared/models/annotation'
import { AnnotationPopups } from '../../../src/renderer/features/reader/view/AnnotationPopups'
import { chooseCloseTabDecision, requestCloseTab } from '../../../src/renderer/features/reader/state/reader-close-tab'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { hasAnnotationDraft, invalidateAnnotationDraftsForStructure, markAnnotationDeleted, saveAnnotationDraft, takeAnnotationDraft } from '../../../src/renderer/features/reader/interact/annotation-draft-registry'
import { beginDraftWriteAttempt, bindAnnotationDraftRetry, detachAnnotationDraftRetry, detachedDraftFailures } from '../../../src/renderer/features/reader/interact/annotation-draft-retry'
import { useAnnotationPopupActions, type AnnotationPopupActions } from '../../../src/renderer/features/reader/interact/annotation-popups-actions'
import { stackDepth } from '../../../src/renderer/features/reader/state/annotation-undo'
import { enqueueTabTask, laneDepth, resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import { clearAllTextHistory } from '../../../src/renderer/features/reader/state/reader-text-history'
import { configureReaderHistoryBackend } from '../../../src/renderer/shared/history/reader-history-backend'
configureReaderHistoryBackend('off') // [W12-E1②] 过渡期缺省已改 lineage；本件锁旧档(off)语义——显式钉住维持原合约


const mocks = vi.hoisted(() => ({ update: vi.fn(), remove: vi.fn(), notesGet: vi.fn(), notesSave: vi.fn() }))
makeApiStub({ reader: { updateAnnotation: mocks.update, deleteAnnotation: mocks.remove }, notes: { get: mocks.notesGet, save: mocks.notesSave } })
const RECT: AnnotationRect = { page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.05 }
const FAIL_DISK = { ok: false as const, error: { code: 'E_IO', message: '磁盘已满' } }
let root: Root | null = null
let host: HTMLDivElement | null = null
const anno = (id: string, paperId: string): Annotation => ({ ...makeAnnotation(), id, paperId })
const phase = (p: string) => useReaderStore.getState().tabs[p]?.closing
const drain = async (turns = 40): Promise<void> => { for (let i = 0; i < turns; i++) await Promise.resolve() }
/** idle 后于同一 act 内排空微任务——写回执的失败态更新不逃逸 act（O1） */
const idle = (): Promise<void> => act(async () => { await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS); await drain() })
/** 篇 → 标注集 → tab 实例（首篇为活动篇） */
const seed = (...entries: Array<[string, Annotation[], string]>): void => useReaderStore.setState({
  tabs: Object.fromEntries(entries.map(([id, as, i]) => [id, makeTab(id, { annotations: as, instanceId: i })])),
  order: entries.map(([id]) => id), activeId: entries[0]?.[0] ?? null
})
function render(node: ReactNode): void {
  if (root === null) { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host) }
  act(() => { root!.render(node) })
}
const mountEditor = (a: Annotation): void => render(createElement(AnnotationPopups, { menu: null, editing: { annotation: a, rect: RECT }, busy: false, setMenu: vi.fn(), setEditing: vi.fn(), setBusy: vi.fn(), onChanged: vi.fn() }))
/** 真实写端/删除动作 hook 面（弹层之外的另一实例） */
function mountProbe(): AnnotationPopupActions {
  let actions!: AnnotationPopupActions
  const Probe = (): null => { actions = useAnnotationPopupActions({ busy: false, setBusy: vi.fn(), closeEditing: vi.fn(), closeMenu: vi.fn(), onChanged: vi.fn() }); return null }
  render(createElement(Probe)); return actions
}
function typeInto(text: string): void {
  const ta = host!.querySelector('textarea')!
  act(() => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(ta, text); ta.dispatchEvent(new Event('input', { bubbles: true })) })
}
/** 挂载→输入→idle 真实失败→卸载：留下 failed 卸载草稿 */
const failAndDetach = async (a: Annotation, text: string): Promise<void> => { mountEditor(a); typeInto(text); mocks.update.mockResolvedValueOnce(FAIL_DISK); await idle(); render(createElement('div')) }
/** failed 卸载后请求关闭，停在 error 相 */
const failedDetachClose = async (a: Annotation, text: string): Promise<{ closing: Promise<boolean> }> => { await failAndDetach(a, text); mocks.update.mockClear(); const closing = requestCloseTab(a.paperId); await drain(); return { closing } }
const clickRetry = async (p: string): Promise<void> => { chooseCloseTabDecision(p, 'retry'); await drain() }
/** 注入时机对齐对话框渲染相位（confirm/error=决策 waiter 已注册；终局=无需注入）——
 *  flushing 中注入会被丢弃（reader-close-tab 契约），按相位就绪再注入 */
const decide = async (p: string, decision: boolean, closing: Promise<boolean>, result: boolean): Promise<void> => {
  for (let i = 0; i < 5000; i++) {
    const ph = useReaderStore.getState().tabs[p]?.closing?.phase
    if (ph === 'confirm' || ph === 'error' || ph === undefined || ph === 'none') break
    await Promise.resolve()
  }
  chooseCloseTabDecision(p, decision)
  await expect(closing).resolves.toBe(result)
}
/** 点重试使离体写排到被占的篇链之后；返回放行函数（放行后链上任务全部落定） */
async function queueRetryBehindBlock(a: Annotation): Promise<() => Promise<void>> {
  let release!: () => void
  const block = enqueueTabTask(a.paperId, () => new Promise<void>((r) => { release = r }))
  chooseCloseTabDecision(a.paperId, 'retry'); await drain()
  return async () => { release(); await block; await drain() }
}

beforeEach(() => {
  vi.useFakeTimers()
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  mocks.update.mockReset()
  mocks.update.mockImplementation(async (req: { annotation: Annotation }) => ({ ok: true, data: req.annotation }))
  useNotesStore.getState().resetEditStateForTests()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
})

afterEach(() => {
  for (const id of Object.keys(useReaderStore.getState().tabs)) chooseCloseTabDecision(id, false)
  act(() => { root?.unmount() }); root = null; host?.remove(); host = null
  useReaderStore.getState().close(); clearAllTextHistory(); resetTabLanes(); vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks()
})

it('C2 K1 在途卸载→K2 接管后再离体：K1 迟到成功不清 K2 同文条目、不重挂计时；重挂身份可保存', async () => {
  const a = anno('c2-same', 'cp-same'); seed([a.paperId, [a], 'i-same'])
  let resolveFirst!: (v: unknown) => void
  mountEditor(a); typeInto('同文'); mocks.update.mockImplementationOnce(() => new Promise((r) => { resolveFirst = r }))
  await idle(); render(createElement('div'))                 // K1 写在途时离体（等原回执）
  mountEditor(a); render(createElement('div'))              // K2 接管（恢复 dirty+计时）后同文再离体
  mocks.update.mockClear()
  await act(async () => { resolveFirst({ ok: true, data: { ...a, comment: '同文' } }); await drain() })
  expect(takeAnnotationDraft(a.id)).toEqual({ comment: '同文', failed: false })
  await idle()
  expect(mocks.update).not.toHaveBeenCalled()               // K1 的迟到回执不重挂计时
  saveAnnotationDraft(a.id, '同文', false); mountEditor(a); await idle()
  expect(host!.textContent).toContain('已保存')             // 新身份接管后仍能保存
})

it('C2 未尝试 dirty 卸载：不入表、不获离体重试（关闭零派发）', async () => {
  const a = anno('c2-fresh', 'cp-fresh'); seed([a.paperId, [a], 'i-fresh'])
  mountEditor(a); typeInto('窗内值'); render(createElement('div'))
  expect(hasAnnotationDraft(a.id)).toBe(false)
  const closing = requestCloseTab(a.paperId); await drain()
  expect(mocks.update).not.toHaveBeenCalled()
  await decide(a.paperId, true, closing, true)              // U=1 二选「是」
})

it('C2 实例换代：同篇重开（新实例）不获旧重试资格', async () => {
  const a = anno('c2-inst', 'cp-inst'); seed([a.paperId, [a], 'i-inst-1']); await failAndDetach(a, '旧实例草稿')
  seed([a.paperId, [a], 'i-inst-2']); mocks.update.mockClear()
  const closing = requestCloseTab(a.paperId); await drain()
  expect(phase(a.paperId)?.phase).not.toBe('error')          // 实例失配=不进关闭错误相（回归此处即红）
  await expect(closing).resolves.toBe(true)
  expect(mocks.update).not.toHaveBeenCalled()
})

it('C2 closeOne 按原实例释放：关 tab 后同实例状态重植不复活旧资格，正文快照保留', async () => {
  const a = anno('c2-release', 'cp-release'); seed([a.paperId, [a], 'i-release']); await failAndDetach(a, '待释放草稿')
  useReaderStore.getState().closeTab(a.paperId)
  seed([a.paperId, [a], 'i-release']); mocks.update.mockClear()
  const closing = requestCloseTab(a.paperId); await drain()
  expect(phase(a.paperId)?.phase).not.toBe('error')          // 释放后不复活资格（回归此处即红）
  await expect(closing).resolves.toBe(true)
  expect(mocks.update).not.toHaveBeenCalled()
  expect(hasAnnotationDraft(a.id)).toBe(true)
})

it('C2 两篇隔离：关 B 不消费 A 的离体失败', async () => {
  const a = anno('c2-iso-a', 'cp-iso-a'); const b = anno('c2-iso-b', 'cp-iso-b')
  seed([a.paperId, [a], 'i-iso-a'], [b.paperId, [b], 'i-iso-b'])
  await failAndDetach(a, '甲篇草稿'); useReaderStore.getState().activateTab(b.paperId); await failAndDetach(b, '乙篇草稿'); mocks.update.mockClear()
  const closing = requestCloseTab(b.paperId); await drain()
  await clickRetry(b.paperId)
  expect(mocks.update.mock.calls.map((call) => (call[0] as { annotation: Annotation }).annotation.id)).not.toContain(a.id)
  expect(hasAnnotationDraft(a.id)).toBe(true)
  expect(phase(a.paperId)).toBeUndefined()
  await decide(b.paperId, false, closing, false)
})

it('C3 入队后打墓碑：零新 IPC、具体不可恢复原因、无再派发、未复活', async () => {
  const a = anno('c3-tomb', 'cp-tomb'); seed([a.paperId, [a], 'i-tomb']); const { closing } = await failedDetachClose(a, '墓碑草稿')
  const finish = await queueRetryBehindBlock(a)
  expect(laneDepth(a.paperId)).toBe(2)                      // 重试已排在被占的篇链之后
  markAnnotationDeleted(a.id); useReaderStore.getState().removeAnnotation(a.id)
  await finish()
  expect(mocks.update).not.toHaveBeenCalled()
  expect(phase(a.paperId)).toEqual({ phase: 'error', error: '原批注已删除，不可重试' })
  await clickRetry(a.paperId)
  expect(mocks.update).not.toHaveBeenCalled()
  expect(useReaderStore.getState().tabs[a.paperId]?.annotations).toEqual([])
  await decide(a.paperId, false, closing, false)
})

it('C3 派发后目标缺席：回执前核对——零晚回写、零迟到记账、具体原因', async () => {
  const a = anno('c3-late', 'cp-late'); seed([a.paperId, [a], 'i-late']); const { closing } = await failedDetachClose(a, '派发后草稿')
  let resolveWrite!: (v: unknown) => void
  mocks.update.mockImplementationOnce(() => new Promise((r) => { resolveWrite = r }))
  await clickRetry(a.paperId)                               // 重试已派发（回执扣住）
  useReaderStore.getState().removeAnnotation(a.id)          // 目标缺席（无墓碑/代际推进）
  await act(async () => { resolveWrite?.({ ok: true, data: { ...a, comment: '派发后草稿' } }); await drain() })
  expect(useReaderStore.getState().tabs[a.paperId]?.annotations).toEqual([])
  expect(stackDepth(a.paperId)).toBe(0)
  expect(phase(a.paperId)).toEqual({ phase: 'error', error: '原批注已删除，不可重试' })
  await decide(a.paperId, false, closing, false)
})

it('C3 错误相后、重试入队前结构代际推进：重试呈具体失效原因不放行（不退通用文字）', async () => {
  const a = anno('c3-window', 'cp-window'); seed([a.paperId, [a], 'i-window'])
  const { closing } = await failedDetachClose(a, '窗口草稿')
  expect(phase(a.paperId)).toEqual({ phase: 'error', error: '磁盘已满' })
  invalidateAnnotationDraftsForStructure()                 // 错误相待决窗内的失效（入队前）
  mocks.update.mockClear()
  await clickRetry(a.paperId)
  expect(phase(a.paperId)).toEqual({ phase: 'error', error: '批注草稿代际已失效，不可重试' })
  expect(mocks.update).not.toHaveBeenCalled()
  await decide(a.paperId, false, closing, false)
})

it('C3 入队后结构代际推进：零 IPC、具体原因；冲突正文保留供重挂查看', async () => {
  const a = anno('c3-gen', 'cp-gen'); seed([a.paperId, [a], 'i-gen']); const { closing } = await failedDetachClose(a, '冲突草稿')
  const finish = await queueRetryBehindBlock(a)
  expect(laneDepth(a.paperId)).toBe(2)
  invalidateAnnotationDraftsForStructure()
  await finish()
  expect(mocks.update).not.toHaveBeenCalled()
  expect(phase(a.paperId)).toEqual({ phase: 'error', error: '批注草稿代际已失效，不可重试' })
  await decide(a.paperId, false, closing, false)
  mountEditor(a)
  expect(host!.querySelector('textarea')!.value).toBe('冲突草稿')
  expect(host!.textContent).toContain('保存失败')
})

it('C3 删除失败补偿只恢复正文快照，不复活旧重试闭包', async () => {
  const a = anno('c3-comp', 'cp-comp'); seed([a.paperId, [a], 'i-comp']); await failAndDetach(a, '补偿草稿')
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  mocks.remove.mockResolvedValue({ ok: false, error: { code: 'E', message: '删除失败' } })
  const probe = mountProbe()
  await act(async () => { void probe.deleteAnnotation(a); await drain() })
  expect(takeAnnotationDraft(a.id)).toEqual({ comment: '补偿草稿', failed: true })   // 补偿回填
  saveAnnotationDraft(a.id, '补偿草稿', true); mocks.update.mockClear()              // 回填供关闭复查
  const closing = requestCloseTab(a.paperId); await drain()
  await clickRetry(a.paperId)
  expect(mocks.update).not.toHaveBeenCalled()              // 旧闭包不复活
  await decide(a.paperId, false, closing, false)
})

it('C1 身份回报合并：后到裸失败回报不抹既有真实原因（共享在途收口的迟到同值结果）', () => {
  const a = anno('c1-merge', 'cp-merge'); seed([a.paperId, [a], 'i-merge'])
  saveAnnotationDraft(a.id, '理由草稿', true)
  const key = bindAnnotationDraftRetry({ target: a, instanceId: 'i-merge', write: async () => true })
  beginDraftWriteAttempt(key, '理由草稿')!.report({ ok: false, reason: '磁盘已满' })   // 首发写真实原因
  beginDraftWriteAttempt(key, '理由草稿')!.report({ ok: false, reason: null })         // 共享收口迟到同值结果
  detachAnnotationDraftRetry(key, a.comment)                                           // 离体交接（注册前核对）
  expect(detachedDraftFailures(a.paperId, () => null)[0]?.reason).toBe('磁盘已满')
})

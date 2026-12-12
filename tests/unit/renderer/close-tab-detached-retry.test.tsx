// @vitest-environment jsdom
/**
 * [F-CLOSERETRY-01] 已卸载批注失败草稿的关闭重试（真实挂载→卸载→对话框；规划 §5 C1/C4＋W1）。
 * 全部经既有公开面驱动（requestCloseTab/决策注入/真实 AnnotationPopups 写链/真实 reader.store），
 * 不读重试内部态；tab 带 instanceId（无实例=不建重试身份）；用例间互异 paperId/annotationId。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeAnnotation, makeTab } from '../../utils/factories'
import type { Annotation, AnnotationRect } from '../../../src/shared/models/annotation'
vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'
import { AnnotationPopups } from '../../../src/renderer/features/reader/view/AnnotationPopups'
import { CloseTabDialogHost, closeTabErrorText } from '../../../src/renderer/features/reader/view/CloseTabDialogHost'
import { chooseCloseTabDecision, requestCloseTab } from '../../../src/renderer/features/reader/state/reader-close-tab'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { hasAnnotationDraft, saveAnnotationDraft, takeAnnotationDraft } from '../../../src/renderer/features/reader/interact/annotation-draft-registry'
import { useAnnotationPopupActions, type AnnotationPopupActions } from '../../../src/renderer/features/reader/interact/annotation-popups-actions'
import { enqueueTabTask, laneDepth, resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import { clearAllTextHistory } from '../../../src/renderer/features/reader/state/reader-text-history'
import { setupW4IsolationFixture, teardownW4IsolationFixture, insertAnnotation, seedStoreRow, dbRow, coordinator, generation, paperId as isoPaper, type W4SubmitGate } from '../../utils/w4-isolation-fixture'
import { configureReaderHistoryBackend } from '../../../src/renderer/shared/history/reader-history-backend'
configureReaderHistoryBackend('off') // [W12-E1②] 过渡期缺省已改 lineage；本件锁旧档(off)语义——显式钉住维持原合约


const mocks = vi.hoisted(() => ({ update: vi.fn(), notesGet: vi.fn(), notesSave: vi.fn() }))
makeApiStub({ reader: { updateAnnotation: mocks.update }, notes: { get: mocks.notesGet, save: mocks.notesSave } })
const RECT: AnnotationRect = { page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.05 }
const FAIL_DISK = { ok: false as const, error: { code: 'E_IO', message: '磁盘已满' } }
const workspaceRef = { current: 'default' }
let root: Root | null = null
let host: HTMLDivElement | null = null
let peak = 0
/** 在途写并发计数（峰值 1 锚的分子；beforeEach 复位） */
let running = 0
/** 带峰值计量的单次实现：mockImplementationOnce 整体绕过基础实现——峰度计量经同一包装注入 */
const trackOnce = (impl: (req: { annotation: Annotation }) => unknown): void => {
  mocks.update.mockImplementationOnce(async (req: { annotation: Annotation }) => {
    peak = Math.max(peak, ++running); try { return await impl(req) } finally { running -= 1 }
  })
}
const anno = (id: string, paperId: string): Annotation => ({ ...makeAnnotation(), id, paperId })
const phase = (p: string) => useReaderStore.getState().tabs[p]?.closing
const requestOf = (call: unknown[]): { annotation: Annotation } => call[0] as { annotation: Annotation }
const written = (): Annotation => requestOf(mocks.update.mock.calls.at(-1)!).annotation
const writeIds = (): string[] => mocks.update.mock.calls.map((call) => requestOf(call).annotation.id)
const drain = async (turns = 40): Promise<void> => { for (let i = 0; i < turns; i++) await Promise.resolve() }
/** idle 后于同一 act 内排空微任务——写回执的失败态更新不逃逸 act（O1） */
const idle = (): Promise<void> => act(async () => { await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS); await drain() })
const escape = (): Promise<void> => act(async () => { host!.querySelector('textarea')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); await drain() })
/** 篇 → 标注集 → tab 实例（首篇为活动篇） */
const seed = (...entries: Array<[string, Annotation[], string]>): void => useReaderStore.setState({
  tabs: Object.fromEntries(entries.map(([id, as, i]) => [id, makeTab(id, { annotations: as, instanceId: i })])),
  order: entries.map(([id]) => id), activeId: entries[0]?.[0] ?? null
})
function render(node: JSX.Element): void {
  if (root === null) { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host) }
  act(() => { root!.render(node) })
}
const mountEditor = (a: Annotation): void => render(<AnnotationPopups menu={null} editing={{ annotation: a, rect: RECT }} busy={false} setMenu={vi.fn()} setEditing={vi.fn()} setBusy={vi.fn()} onChanged={vi.fn()} />)
/** 另一弹层实例的真实写端——同对象「他源」普通写的载体 */
function mountProbe(): AnnotationPopupActions {
  let actions!: AnnotationPopupActions
  const Probe = (): null => { actions = useAnnotationPopupActions({ busy: false, setBusy: vi.fn(), closeEditing: vi.fn(), closeMenu: vi.fn(), onChanged: vi.fn() }); return null }
  render(<Probe />); return actions
}
function typeInto(text: string): void {
  const ta = host!.querySelector('textarea')!
  act(() => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(ta, text); ta.dispatchEvent(new Event('input', { bubbles: true })) })
}
/** 挂载→输入→idle 真实失败→卸载：留下 failed 卸载草稿 */
const failAndDetach = async (a: Annotation, text: string): Promise<void> => { mountEditor(a); typeInto(text); mocks.update.mockResolvedValueOnce(FAIL_DISK); await idle(); render(<div />) }
/** failed 卸载后请求关闭，停在 error 相 */
const failedDetachClose = async (a: Annotation, text: string): Promise<{ closing: Promise<boolean> }> => { await failAndDetach(a, text); mocks.update.mockClear(); const closing = requestCloseTab(a.paperId); await drain(); return { closing } }
const clickRetry = async (p: string): Promise<void> => { chooseCloseTabDecision(p, 'retry'); await drain() }
/** 注入时机对齐 CloseTabDialogHost 渲染相位（confirm/error=决策 waiter 已注册；
 *  终局=无需注入）——flushing 中注入会被丢弃（reader-close-tab 契约），重试轮
 *  涉真实桥链时微任务排空不足以等待，按相位就绪再注入 */
const decide = async (p: string, decision: boolean, closing: Promise<boolean>, result: boolean): Promise<void> => {
  for (let i = 0; i < 5000; i++) {
    const ph = useReaderStore.getState().tabs[p]?.closing?.phase
    if (ph === 'confirm' || ph === 'error' || ph === undefined || ph === 'none') break
    await Promise.resolve()
  }
  chooseCloseTabDecision(p, decision); await expect(closing).resolves.toBe(result)
}

beforeEach(() => {
  vi.useFakeTimers(); peak = 0; running = 0; mocks.update.mockReset()
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  mocks.update.mockImplementation(async (req: { annotation: Annotation }) => { peak = Math.max(peak, ++running); try { return { ok: true, data: req.annotation } } finally { running -= 1 } })
  useNotesStore.getState().resetEditStateForTests()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
})

afterEach(() => {
  for (const id of Object.keys(useReaderStore.getState().tabs)) chooseCloseTabDecision(id, false)
  act(() => { root?.unmount() }); root = null; host?.remove(); host = null
  useReaderStore.getState().close(); clearAllTextHistory(); resetTabLanes(); vi.clearAllTimers(); vi.useRealTimers()
})

describe('F-CLOSERETRY-01 C1 普通失败/裸预写失败：卸载后关闭真实重试', () => {
  it('C1 普通写失败→卸载→首次关闭呈原错误；留下=不弃改', async () => {
    const a = anno('c1-reason', 'cp-reason'); seed([a.paperId, [a], 'i-reason'])
    const { closing } = await failedDetachClose(a, '离体草稿')
    expect(phase(a.paperId)).toEqual({ phase: 'error', error: '磁盘已满' })
    render(<CloseTabDialogHost />)
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(closeTabErrorText('磁盘已满'))
    await decide(a.paperId, false, closing, false)
    expect(takeAnnotationDraft(a.id)).toEqual({ comment: '离体草稿', failed: true })
  })
  it('C1 重试：真实派发恰一笔落原篇、条目清除并按 U 分流', async () => {
    const a = anno('c1-dispatch', 'cp-dispatch'); seed([a.paperId, [a], 'i-dispatch'])
    const { closing } = await failedDetachClose(a, '重试草稿')
    await clickRetry(a.paperId)
    expect(mocks.update).toHaveBeenCalledTimes(1)
    expect(written()).toMatchObject({ comment: '重试草稿', id: a.id, paperId: a.paperId })
    expect(hasAnnotationDraft(a.id)).toBe(false)
    expect(phase(a.paperId)?.phase).toBe('confirm')
    await decide(a.paperId, true, closing, true)
  })
  it('C1 裸预写失败（操作预 flush）→卸载→关闭呈原错误，重试经原写端落库', async () => {
    const a = anno('c1-raw', 'cp-raw'); seed([a.paperId, [a], 'i-raw'])
    mountEditor(a); typeInto('预写草稿'); mocks.update.mockResolvedValueOnce(FAIL_DISK)
    await act(async () => { await useReaderStore.getState().undo() })
    render(<div />); mocks.update.mockClear()
    const closing = requestCloseTab(a.paperId); await drain()
    expect(phase(a.paperId)?.error).toBe('磁盘已满')
    await clickRetry(a.paperId)
    expect(mocks.update).toHaveBeenCalledTimes(1)
    expect(written()).toMatchObject({ comment: '预写草稿', id: a.id, paperId: a.paperId })
    await decide(a.paperId, true, closing, true)
  })
  it('C1 后台 tab 的不可见编辑器：关 P1 不触活动 P2 编辑器，重试落 P1 原篇', async () => {
    const a = anno('c1-bg-a', 'cp-bg-1'); const b = anno('c1-bg-b', 'cp-bg-2')
    seed([a.paperId, [a], 'i-bg-1'], [b.paperId, [b], 'i-bg-2'])
    const { closing } = await failedDetachClose(a, '后台草稿')
    useReaderStore.getState().activateTab(b.paperId); mountEditor(b); typeInto('活动篇窗内值'); mocks.update.mockClear()
    expect(phase(a.paperId)?.error).toBe('磁盘已满')
    await clickRetry(a.paperId)
    expect(mocks.update).toHaveBeenCalledTimes(1)
    expect(written()).toMatchObject({ comment: '后台草稿', id: a.id, paperId: a.paperId })
    expect(useReaderStore.getState().activeId).toBe(b.paperId)
    await decide(a.paperId, true, closing, true)
  })
})

describe('F-CLOSERETRY-01 C4 写序/冻结', () => {
  it('C4 用户重试入口过闸：关闭冻结期失败编辑器 Escape 零写，「留下」后恢复', async () => {
    const a = anno('c4-gate', 'cp-gate'); seed([a.paperId, [a], 'i-gate'])
    mocks.update.mockResolvedValue(FAIL_DISK); mountEditor(a); typeInto('冻结草稿'); await idle()
    const closing = requestCloseTab(a.paperId); await drain(); mocks.update.mockClear()
    await escape()
    expect(mocks.update).not.toHaveBeenCalled()
    await decide(a.paperId, false, closing, false)
    await escape()
    expect(mocks.update).toHaveBeenCalledTimes(1)
  })
  it('C4 框内重试只投决策：内部写经原篇链排在同对象在途写之后——同值已落库零重复写、峰值 1', async () => {
    const a = anno('c4-lane', 'cp-lane'); seed([a.paperId, [a], 'i-lane'])
    const { closing } = await failedDetachClose(a, '排队草稿'); const actions = mountProbe()
    let respond!: (v: unknown) => void
    trackOnce(() => new Promise((r) => { respond = r }))
    const predecessor = enqueueTabTask(a.paperId, () => actions.autosaveCommentRaw(a, '排队草稿'))
    await clickRetry(a.paperId)
    expect(laneDepth(a.paperId)).toBe(2)
    expect(mocks.update).toHaveBeenCalledTimes(1)
    await respond({ ok: true, data: { ...a, comment: '排队草稿' } }); await predecessor; await drain()
    expect(mocks.update).toHaveBeenCalledTimes(1)
    expect(peak).toBe(1)
    expect(hasAnnotationDraft(a.id)).toBe(false)
    await decide(a.paperId, true, closing, true)
  })
  it('C4 不同待写值只在前序兑现后写：写序=前序→重试、峰值 1', async () => {
    const a = anno('c4-order', 'cp-order'); seed([a.paperId, [a], 'i-order'])
    const { closing } = await failedDetachClose(a, '重试新值'); const actions = mountProbe()
    const starts: string[] = []; let respond!: (e: unknown) => void
    trackOnce(() => { starts.push('前序'); return new Promise((_, reject) => { respond = reject }) })
    trackOnce((req: { annotation: Annotation }) => { starts.push('重试'); return Promise.resolve({ ok: true, data: req.annotation }) })
    const predecessor = enqueueTabTask(a.paperId, () => actions.autosaveCommentRaw(a, '前序旧值'))
    await clickRetry(a.paperId)
    expect(starts).toEqual(['前序'])
    expect(laneDepth(a.paperId)).toBe(2)
    respond(new Error('前序失败')); await predecessor; await drain()
    expect(starts).toEqual(['前序', '重试'])
    expect(peak).toBe(1)
    await decide(a.paperId, true, closing, true)
  })
  it('C4 同篇两失败：修 A 不吞 B——重试呈 B 的新真实原因，B 落库后才放行', async () => {
    const a = anno('c4-two-a', 'cp-two'); const b = anno('c4-two-b', 'cp-two')
    seed([a.paperId, [a, b], 'i-two'])
    await failAndDetach(a, '甲草稿'); await failAndDetach(b, '乙草稿'); mocks.update.mockClear()
    let bFixed = false
    mocks.update.mockImplementation(async (req: { annotation: Annotation }) => req.annotation.id === b.id && !bFixed ? { ok: false, error: { code: 'E', message: '乙写仍失败' } } : { ok: true, data: req.annotation })
    const closing = requestCloseTab(a.paperId); await drain()
    await clickRetry(a.paperId)
    expect(phase(a.paperId)).toEqual({ phase: 'error', error: '乙写仍失败' })
    expect(writeIds().sort()).toEqual([a.id, b.id])
    expect(hasAnnotationDraft(a.id)).toBe(false)
    expect(hasAnnotationDraft(b.id)).toBe(true)
    bFixed = true; await clickRetry(a.paperId)
    expect(hasAnnotationDraft(b.id)).toBe(false)
    await decide(a.paperId, true, closing, true)
  })
  it('C4 关闭重入：重试轮在途第二击返回同一关闭 promise、同终态', async () => {
    const a = anno('c4-reentry', 'cp-reentry'); seed([a.paperId, [a], 'i-reentry'])
    const { closing } = await failedDetachClose(a, '重入草稿')
    chooseCloseTabDecision(a.paperId, 'retry')
    const second = requestCloseTab(a.paperId)
    expect(second).toBe(closing)
    await drain()
    await decide(a.paperId, false, closing, false)
    await expect(second).resolves.toBe(false)
  })
  it('C4 无可寻址条目（手工注册表项/总评键）不获重试：error 相保留、零派发、条目不动', async () => {
    const a = anno('c4-plain', 'cp-plain'); seed([a.paperId, [a], 'i-plain'])
    saveAnnotationDraft(a.id, '无身份残留', true); saveAnnotationDraft(`note:${a.paperId}`, '总评裸快照', true)
    useReaderStore.getState().markTabDirty(a.paperId)
    const closing = requestCloseTab(a.paperId); await drain()
    expect(phase(a.paperId)).toEqual({ phase: 'error', error: '标注写失败' })
    await clickRetry(a.paperId)
    expect(phase(a.paperId)).toEqual({ phase: 'error', error: '标注写失败' })
    expect(mocks.update).not.toHaveBeenCalled()
    await decide(a.paperId, false, closing, false)
    expect(takeAnnotationDraft(a.id)).toEqual({ comment: '无身份残留', failed: true })
    expect(takeAnnotationDraft(`note:${a.paperId}`)).toEqual({ comment: '总评裸快照', failed: true })
  })
})

describe('W1 隔离档离体重试（真实 W1 协调器经隔离桥桩）', () => {
  let submitIds: number[] = []; let unitIds: string[] = []; let gate: W4SubmitGate | null = null; let failIds = new Set<number>(); let submitPeak = 0
  beforeEach(() => {
    submitIds = []; unitIds = []; gate = null; failIds = new Set(); submitPeak = 0
    setupW4IsolationFixture({ workspaceRef, submitCalls: () => [], submitCommands: () => [], submitGate: () => gate, failRequestIds: () => failIds })
    const bridge = window.apiHistoryIsolation!; const real = bridge.submit.bind(bridge); let running = 0
    bridge.submit = async (req) => {
      submitIds.push(req.request.requestId); unitIds.push((req.request as { unit?: { unitId: string } }).unit?.unitId ?? '')
      submitPeak = Math.max(submitPeak, ++running)
      try { return await real(req) } finally { running -= 1 }
    }
  })
  afterEach(() => { teardownW4IsolationFixture() })

  it('冻结并释放同号回执：原请求号/原载荷核账、峰值 1、真实失败原因进关闭错误态', async () => {
    const row = insertAnnotation(''); seedStoreRow(row); mountEditor(row); typeInto('隔离草稿')
    gate = { requestId: 1, release: () => undefined, armed: false }
    await idle(); render(<div />)                       // 首写冻结在请求号 1；编辑器离体等原回执
    workspaceRef.current = 'stale'; gate.release(); await drain()   // 释放前课题装配换代=真实条件写失败
    expect(dbRow(row.id).comment).toBe('')
    const closing = requestCloseTab(isoPaper); await drain()
    expect(phase(isoPaper)).toEqual({ phase: 'error', error: '标注保存失败（workspace-stale）' })
    workspaceRef.current = 'default'; failIds.add(2)
    await clickRetry(isoPaper)
    expect(submitIds).toEqual([1, 2, 2])
    expect(unitIds[1]).toBe(unitIds[2])
    expect(coordinator.getSnapshot(generation).version).toBe(1)
    expect(submitPeak).toBe(1)
    expect(dbRow(row.id).comment).toBe('隔离草稿')
    await decide(isoPaper, true, closing, true)
  })

  it('B1 closeout 首写（无 idle）失败卸载：真实原因进关闭错误态、重试经原请求链落库', async () => {
    const row = insertAnnotation(''); seedStoreRow(row); mountEditor(row); typeInto('closeout首写草稿')
    workspaceRef.current = 'stale'                      // 先翻转课题装配=真实条件写失败（零 idle）
    render(<div />)                                     // 卸载→隔离 closeout 立存=首写（B1：派发时绑定 K）
    await drain()
    workspaceRef.current = 'default'
    const closing = requestCloseTab(isoPaper); await drain()
    expect(phase(isoPaper)).toEqual({ phase: 'error', error: '标注保存失败（workspace-stale）' })
    expect(dbRow(row.id).comment).toBe('')
    await clickRetry(isoPaper)
    expect(phase(isoPaper)?.phase).toBe('confirm')
    expect(dbRow(row.id).comment).toBe('closeout首写草稿')
    await decide(isoPaper, true, closing, true)
  })
})

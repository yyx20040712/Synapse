// @vitest-environment jsdom
/**
 * [F-CLOSERETRY-01] 离体重试身份 K={paperId,annotationId,draftId} 的资格、替换与失效（规划 §5 C2/C3）。
 * 只用既有公开面（真实 AnnotationPopups/写端 hook/注册表/关闭状态机，及重试叶子接口层公开函数
 * ——身份回报合并格）驱动与观察，不读重试内部态；tab 带 instanceId；用例间互异 paperId。
 * [W12-E2 02b] 观察面迁移：批注正向写唯一路由=annotation-comment-save topic 提交——统一真桥
 * 世界（setupW4IsolationFixture＋桥 submit 观测包装＋真实 store/DB），真实失败注入=执行刻
 * workspace 装配陈旧（workspace-stale 严格条件写拒绝）；api.reader.update 作旧正向零调用哨兵。
 */
import { act, createElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'
import type { Annotation, AnnotationRect } from '../../../src/shared/models/annotation'
import { AnnotationPopups } from '../../../src/renderer/features/reader/view/AnnotationPopups'
import { chooseCloseTabDecision, requestCloseTab } from '../../../src/renderer/features/reader/state/reader-close-tab'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { hasAnnotationDraft, invalidateAnnotationDraftsForStructure, peekAnnotationDraft, markAnnotationDeleted, saveAnnotationDraft, takeAnnotationDraft } from '../../../src/renderer/features/reader/interact/annotation-draft-registry'
import { beginDraftWriteAttempt, bindAnnotationDraftRetry, detachAnnotationDraftRetry, detachedDraftFailures } from '../../../src/renderer/features/reader/interact/annotation-draft-retry'
import { useAnnotationPopupActions, type AnnotationPopupActions } from '../../../src/renderer/features/reader/interact/annotation-popups-actions'
import { stackDepth } from '../../../src/renderer/features/reader/state/annotation-undo'
import { enqueueTabTask, laneDepth, resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import { clearAllTextHistory } from '../../../src/renderer/features/reader/state/reader-text-history'
import { setupW4IsolationFixture, teardownW4IsolationFixture, db, repos, type W4SubmitGate } from '../../utils/w4-isolation-fixture'
import { seedPaper } from '../../utils/lineage-history-db'

const mocks = vi.hoisted(() => ({ update: vi.fn(), notesGet: vi.fn(), notesSave: vi.fn() }))
makeApiStub({ reader: { updateAnnotation: mocks.update }, notes: { get: mocks.notesGet, save: mocks.notesSave } })
const RECT: AnnotationRect = { page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.05 }
let root: Root | null = null
let host: HTMLDivElement | null = null
const phase = (p: string) => useReaderStore.getState().tabs[p]?.closing
const drain = async (turns = 40): Promise<void> => { for (let i = 0; i < turns; i++) await Promise.resolve() }
/** idle 后于同一 act 内排空微任务——写回执的失败态更新不逃逸 act（O1） */
const idle = (): Promise<void> => act(async () => { await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS); await drain() })
/** 篇 → 标注集 → tab 实例（首篇为活动篇） */
const seed = (...entries: Array<[string, Annotation[], string]>): void => useReaderStore.setState({
  tabs: Object.fromEntries(entries.map(([id, as, i]) => [id, makeTab(id, { annotations: as, instanceId: i })])),
  order: entries.map(([id]) => id), activeId: entries[0]?.[0] ?? null
})

// [W12-E2 02b] 统一真桥世界旋钮＋桥 submit 观测（到达≠结算两种等待）
const workspaceRef = { current: 'default' }
let submitIds: number[] = []
let contentLog: string[] = []
let settledSubmits = 0
let running = 0
let submitPeak = 0
let failIds = new Set<number>()
let holdGate: W4SubmitGate | null = null
let gateArmed = false
const armGate = (): void => { gateArmed = true }
const releaseGate = (): void => { holdGate?.release(); holdGate = null; gateArmed = false }
const waitForSubmits = async (n: number): Promise<void> => {
  for (let i = 0; i < 5000 && submitIds.length < n; i++) await Promise.resolve()
  await drain(200)
}
const waitForSettles = async (n: number): Promise<void> => {
  for (let i = 0; i < 5000 && settledSubmits < n; i++) await Promise.resolve()
  await drain(200)
}
/** 真实 DB 行（id 由 repo 生成——store 行/冻结载荷均持同一行对象） */
const insertRealRow = (paperId: string, comment = ''): Annotation => {
  if (db.prepare('SELECT id FROM papers WHERE id = ?').get(paperId) === undefined) seedPaper(db, paperId)
  return repos.annotations.insert(paperId, {
    page: 0,
    kind: 'highlight',
    color: 'yellow',
    quoteText: '被标注的引文内容',
    prefixText: '',
    suffixText: '',
    startOffset: 1,
    endOffset: 10,
    rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.05 }],
    comment
  })
}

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
/** 挂载→输入→idle 真实失败→卸载：留下 failed 卸载草稿（02b 卸载收口恒真——
 *  失败轮观察切片=普通写首试＋卸载收口补写，补写同因失败失败态不翻） */
const failAndDetach = async (a: Annotation, text: string): Promise<void> => {
  const base = settledSubmits
  mountEditor(a); typeInto(text); workspaceRef.current = 'stale'; await idle()
  await waitForSettles(base + 1)              // idle 首写结算（失败态已应用——卸载捕获时序锚）
  render(createElement('div'))                // 卸载收口补写——装配仍陈旧=同因失败
  await waitForSettles(base + 2)
}
/** failed 卸载后请求关闭，停在 error 相（真实原因=workspace-stale） */
const failedDetachClose = async (a: Annotation, text: string): Promise<{ closing: Promise<boolean> }> => { await failAndDetach(a, text); const closing = requestCloseTab(a.paperId); await drain(); return { closing } }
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
  useNotesStore.getState().resetEditStateForTests()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  // [W12-E2 02b] 统一真桥世界（workspaceRef/门控/失败号旋钮＋submit 观测包装）
  submitIds = []; contentLog = []; settledSubmits = 0; running = 0; submitPeak = 0
  failIds = new Set(); holdGate = null; gateArmed = false
  setupW4IsolationFixture({
    workspaceRef,
    submitCalls: () => [],
    submitCommands: () => [],
    submitGate: () => {
      if (holdGate !== null) return holdGate
      if (gateArmed && submitIds.length > 0) holdGate = { requestId: submitIds[submitIds.length - 1] ?? 0, release: () => undefined, armed: false }
      return holdGate
    },
    failRequestIds: () => failIds
  })
  const bridge = window.apiHistoryIsolation!; const real = bridge.submit.bind(bridge)
  bridge.submit = async (req) => {
    submitIds.push(req.request.requestId)
    const fwd = (req.request as { unit?: { forward?: { after?: { comment?: string } } } }).unit?.forward
    if ((req.request as { unit?: { command?: string } }).unit?.command === 'annotation-comment-save') contentLog.push(fwd?.after?.comment ?? '')
    submitPeak = Math.max(submitPeak, ++running)
    try { return await real(req) } finally { running -= 1; settledSubmits += 1 }
  }
})

afterEach(() => {
  for (const id of Object.keys(useReaderStore.getState().tabs)) chooseCloseTabDecision(id, false)
  act(() => { root?.unmount() }); root = null; host?.remove(); host = null
  workspaceRef.current = 'default'
  useReaderStore.getState().close(); clearAllTextHistory(); resetTabLanes(); vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks()
  teardownW4IsolationFixture()
})

it('C2 K1 在途卸载→K2 接管后再离体：K1 迟到成功不清 K2 同文条目、不重挂计时；重挂身份可保存', async () => {
  const a = insertRealRow('cp-same'); seed([a.paperId, [a], 'i-same'])
  mountEditor(a); typeInto('同文'); armGate()
  await idle(); await waitForSubmits(1)        // K1 写提交在途（门扣住）
  render(createElement('div'))                 // K1 在途卸载（收口复用在途意图——零新提交）
  mountEditor(a); render(createElement('div')) // K2 接管（恢复 dirty）后同文再离体
  expect(submitIds).toHaveLength(1)
  releaseGate()                                 // K1 回执（同文 committed）
  await waitForSettles(1); await drain(200)
  // [W12-E2 02b] K2 卸载收口复用在途意图——共享收口按当前身份（K2）回报真实结果：
  // 同值已真实落库 → W3 等值清结算草稿（K1 旧身份自身回报仍被身份比对忽略——叶子
  // 合并格 C1 另锁）；迟到回执不重挂计时锚不动
  expect(repos.annotations.findById(a.id)).toMatchObject({ comment: '同文' })
  expect(peekAnnotationDraft(a.id)).toBeNull()
  await idle()
  expect(submitIds).toHaveLength(1)             // K1 的迟到回执不重挂计时（零新提交）
  saveAnnotationDraft(a.id, '同文', false); mountEditor(a)
  await idle(); await waitForSettles(2)
  expect(host!.textContent).toContain('已保存') // 新身份接管后仍能保存（同值折叠 no_change）
  expect(submitIds).toHaveLength(2)
})

it('C2 未尝试 dirty 卸载：不入表、不获离体重试（关闭零派发）', async () => {
  const a = insertRealRow('cp-fresh'); seed([a.paperId, [a], 'i-fresh'])
  mountEditor(a); typeInto('窗内值'); render(createElement('div')) // 02b 卸载收口恒真——补写立存
  await waitForSettles(1)
  // 补写成功落库=零残留草稿（「未尝试 dirty 不入表」锚由补写成功路径承接）
  expect(hasAnnotationDraft(a.id)).toBe(false)
  expect(repos.annotations.findById(a.id)).toMatchObject({ comment: '窗内值' })
  const closing = requestCloseTab(a.paperId); await drain()
  expect(submitIds).toHaveLength(1)             // 关闭零派发（补写后无离体失败资格）
  await decide(a.paperId, true, closing, true)  // U=1 二选「是」
  expect(mocks.update).not.toHaveBeenCalled()
})

it('C2 实例换代：同篇重开（新实例）不获旧重试资格', async () => {
  const a = insertRealRow('cp-inst'); seed([a.paperId, [a], 'i-inst-1']); await failAndDetach(a, '旧实例草稿')
  const submitsAtFail = submitIds.length
  seed([a.paperId, [a], 'i-inst-2'])
  const closing = requestCloseTab(a.paperId); await drain()
  expect(phase(a.paperId)?.phase).not.toBe('error')          // 实例失配=不进关闭错误相（回归此处即红）
  await expect(closing).resolves.toBe(true)
  expect(submitIds).toHaveLength(submitsAtFail)              // 实例失配=零重试派发
  expect(mocks.update).not.toHaveBeenCalled()
})

it('C2 closeOne 按原实例释放：关 tab 后同实例状态重植不复活旧资格，正文快照保留', async () => {
  const a = insertRealRow('cp-release'); seed([a.paperId, [a], 'i-release']); await failAndDetach(a, '待释放草稿')
  useReaderStore.getState().closeTab(a.paperId)
  seed([a.paperId, [a], 'i-release'])
  const closing = requestCloseTab(a.paperId); await drain()
  expect(phase(a.paperId)?.phase).not.toBe('error')          // 释放后不复活资格（回归此处即红）
  await expect(closing).resolves.toBe(true)
  expect(mocks.update).not.toHaveBeenCalled()
  expect(hasAnnotationDraft(a.id)).toBe(true)
})

it('C2 两篇隔离：关 B 不消费 A 的离体失败', async () => {
  const a = insertRealRow('cp-iso-a'); const b = insertRealRow('cp-iso-b')
  seed([a.paperId, [a], 'i-iso-a'], [b.paperId, [b], 'i-iso-b'])
  await failAndDetach(a, '甲篇草稿'); useReaderStore.getState().activateTab(b.paperId); await failAndDetach(b, '乙篇草稿')
  const closesBefore = contentLog.length
  workspaceRef.current = 'default'
  const closing = requestCloseTab(b.paperId); await drain()
  await clickRetry(b.paperId)
  // 重试只消费 B：重试轮提交恰一笔且载荷不含 A 草稿正文（A 失败轮切片不计入）
  expect(contentLog.slice(closesBefore)).toEqual(['乙篇草稿'])
  expect(hasAnnotationDraft(a.id)).toBe(true)
  expect(phase(a.paperId)).toBeUndefined()
  await decide(b.paperId, false, closing, false)
})

it('C3 入队后打墓碑：零新派发、具体不可恢复原因、无再派发、未复活', async () => {
  const a = insertRealRow('cp-tomb'); seed([a.paperId, [a], 'i-tomb']); const { closing } = await failedDetachClose(a, '墓碑草稿')
  const finish = await queueRetryBehindBlock(a)
  expect(laneDepth(a.paperId)).toBe(2)                       // 重试已排在被占的篇链之后
  const dispatchesAtQueue = submitIds.length
  markAnnotationDeleted(a.id); useReaderStore.getState().removeAnnotation(a.id)
  await finish()
  expect(submitIds).toHaveLength(dispatchesAtQueue)          // 墓碑判废=零新派发（取消登记零提交）
  expect(phase(a.paperId)).toEqual({ phase: 'error', error: '原批注已删除，不可重试' })
  await clickRetry(a.paperId)
  expect(submitIds).toHaveLength(dispatchesAtQueue)
  expect(useReaderStore.getState().tabs[a.paperId]?.annotations).toEqual([])
  await decide(a.paperId, false, closing, false)
})

it('C3 派发后目标缺席：回执前核对——零晚回写、零迟到记账、具体原因', async () => {
  const a = insertRealRow('cp-late'); seed([a.paperId, [a], 'i-late']); const { closing } = await failedDetachClose(a, '派发后草稿')
  workspaceRef.current = 'default'
  const base = settledSubmits
  armGate()
  await clickRetry(a.paperId)                                // 重试已派发（提交扣住）
  await waitForSubmits(base + 1)
  useReaderStore.getState().removeAnnotation(a.id)           // 目标缺席（store 层）
  releaseGate()                                              // 写已执行——回执前核对生效
  await waitForSettles(base + 2); await drain(200)
  expect(useReaderStore.getState().tabs[a.paperId]?.annotations).toEqual([])  // 零晚回写
  expect(stackDepth(a.paperId)).toBe(0)                      // 零迟到记账
  expect(phase(a.paperId)).toEqual({ phase: 'error', error: '原批注已删除，不可重试' })
  await decide(a.paperId, false, closing, false)
})

it('C3 错误相后、重试入队前结构代际推进：重试呈具体失效原因不放行（不退通用文字）', async () => {
  const a = insertRealRow('cp-window'); seed([a.paperId, [a], 'i-window'])
  const { closing } = await failedDetachClose(a, '窗口草稿')
  // 真实失败原因进关闭错误态（workspace-stale 严格条件写拒绝）
  expect(phase(a.paperId)).toEqual({ phase: 'error', error: '标注保存失败（workspace-stale）' })
  const dispatchesAtError = submitIds.length
  invalidateAnnotationDraftsForStructure()                   // 错误相待决窗内的失效（入队前）
  await clickRetry(a.paperId)
  expect(phase(a.paperId)).toEqual({ phase: 'error', error: '批注草稿代际已失效，不可重试' })
  expect(submitIds).toHaveLength(dispatchesAtError)          // 失效=零派发
  expect(mocks.update).not.toHaveBeenCalled()
  await decide(a.paperId, false, closing, false)
})

it('C3 入队后结构代际推进：零派发、具体原因；冲突正文保留供重挂查看', async () => {
  const a = insertRealRow('cp-gen'); seed([a.paperId, [a], 'i-gen']); const { closing } = await failedDetachClose(a, '冲突草稿')
  const finish = await queueRetryBehindBlock(a)
  expect(laneDepth(a.paperId)).toBe(2)
  const dispatchesAtQueue = submitIds.length
  invalidateAnnotationDraftsForStructure()
  await finish()
  expect(submitIds).toHaveLength(dispatchesAtQueue)          // 失效=零派发
  expect(phase(a.paperId)).toEqual({ phase: 'error', error: '批注草稿代际已失效，不可重试' })
  await decide(a.paperId, false, closing, false)
  mountEditor(a)
  expect(host!.querySelector('textarea')!.value).toBe('冲突草稿')
  expect(host!.textContent).toContain('保存失败')
})

it('C3 删除失败补偿只恢复正文快照，不复活旧重试闭包', async () => {
  const a = insertRealRow('cp-comp'); seed([a.paperId, [a], 'i-comp']); await failAndDetach(a, '补偿草稿')
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  const probe = mountProbe()
  await act(async () => { void probe.deleteAnnotation(a); await drain() })
  await waitForSettles(settledSubmits + 1)                   // 删除提交结算（workspace 陈旧=真实失败）
  // [W12-E2 02b] 注册表 failed 旗标让位（卸载收口在途使 state='saving'→failed=false）
  // ——补偿回填保正文快照；失败事实由重试身份 rec.failure/关闭错误原因承接
  expect(takeAnnotationDraft(a.id)).toEqual({ comment: '补偿草稿', failed: false })  // 补偿回填
  saveAnnotationDraft(a.id, '补偿草稿', false)                                        // 回填供关闭复查
  const dispatchesBefore = submitIds.length
  const closing = requestCloseTab(a.paperId); await drain()
  await clickRetry(a.paperId)
  expect(submitIds).toHaveLength(dispatchesBefore)           // 旧闭包不复活（删除发起代际自增=重试身份判废零派发）
  expect(mocks.update).not.toHaveBeenCalled()
  await decide(a.paperId, false, closing, false)
})

it('C1 身份回报合并：后到裸失败回报不抹既有真实原因（共享在途收口的迟到同值结果）', () => {
  const a = insertRealRow('cp-merge'); seed([a.paperId, [a], 'i-merge'])
  saveAnnotationDraft(a.id, '理由草稿', true)
  const key = bindAnnotationDraftRetry({ target: a, instanceId: 'i-merge', write: async () => true })
  beginDraftWriteAttempt(key, '理由草稿')!.report({ ok: false, reason: '磁盘已满' })   // 首发写真实原因
  beginDraftWriteAttempt(key, '理由草稿')!.report({ ok: false, reason: null })         // 共享收口迟到同值结果
  detachAnnotationDraftRetry(key, a.comment)                                           // 离体交接（注册前核对）
  expect(detachedDraftFailures(a.paperId, () => null)[0]?.reason).toBe('磁盘已满')
})

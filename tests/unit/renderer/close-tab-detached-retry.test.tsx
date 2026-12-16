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
import { makeTab } from '../../utils/factories'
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
import { setupW4IsolationFixture, teardownW4IsolationFixture, insertAnnotation, seedStoreRow, dbRow, coordinator, generation, paperId as isoPaper, db, repos, type W4SubmitGate } from '../../utils/w4-isolation-fixture'
import { seedPaper } from '../../utils/lineage-history-db'


const mocks = vi.hoisted(() => ({ update: vi.fn(), notesGet: vi.fn(), notesSave: vi.fn() }))
makeApiStub({ reader: { updateAnnotation: mocks.update }, notes: { get: mocks.notesGet, save: mocks.notesSave } })
const RECT: AnnotationRect = { page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.05 }
const workspaceRef = { current: 'default' }
let root: Root | null = null
let host: HTMLDivElement | null = null
/** 在途写并发计数（峰值 1 锚的分子；beforeEach 复位） */
let running = 0
// [W12-E2 02b] 批注普通写唯一路由=annotation-comment-save topic 提交——
// 观察点=桥 submit 观测（submitIds/contentLog/submitPeak）＋真实 DB 行；
// api.reader.updateAnnotation 作旧正向零调用哨兵。
let submitIds: number[] = []
let contentLog: string[] = []
let submitPeak = 0
/** 回执结算计数（到达≠结算——失败态/条目清除的应用在回执后微任务） */
let settledSubmits = 0
let unitIds: string[] = []
let failIds = new Set<number>()
/** 首发提交门控（在途写挂起）：armGate 后首笔提交扣住，releaseGate 放行 */
let holdGate: W4SubmitGate | null = null
let gateArmed = false
const armGate = (): void => { gateArmed = true }
const releaseGate = (): void => { holdGate?.release(); holdGate = null; gateArmed = false }
/** 真实 DB 行（id 由 repo 生成——store 行/重试身份均持同一行对象） */
const insertRealRow = (paperId: string, comment = ''): Annotation => {
  if (db.prepare('SELECT id FROM papers WHERE id = ?').get(paperId) === undefined) seedPaper(db, paperId)
  return repos.annotations.insert(paperId, {
    page: 0,
    kind: 'highlight',
    color: 'yellow',
    quoteText: '引文',
    prefixText: '',
    suffixText: '',
    startOffset: 0,
    endOffset: 1,
    rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.05 }],
    comment
  })
}
/** 已删行按原身份重插（测试预置条件——预编译 SQL 直插，fixture 头注同口径） */
const reinsertAnnotationRow = (row: Annotation): void => {
  db.prepare(
    'INSERT INTO annotations (id, paper_id, page, kind, color, quote_text, prefix_text, suffix_text, start_offset, end_offset, rects_json, sort_key, comment, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(
    row.id, row.paperId, row.page, row.kind, row.color, row.quoteText, row.prefixText,
    row.suffixText, row.startOffset, row.endOffset, JSON.stringify(row.rects),
    `${row.page}:${String(row.startOffset).padStart(8, '0')}`, row.comment, row.createdAt, row.updatedAt
  )
}
const phase = (p: string) => useReaderStore.getState().tabs[p]?.closing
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
/** 挂载→输入→idle 真实失败（课题装配换代=严格条件写拒绝）→卸载：留下 failed 卸载草稿 */
const failAndDetach = async (a: Annotation, text: string): Promise<void> => {
  mountEditor(a); typeInto(text); workspaceRef.current = 'stale'; await idle()
  await waitForSettles(1)                       // idle 首写结算（失败态已应用——卸载捕获时序锚）
  render(<div />)                               // 卸载收口补写——装配仍陈旧=同因失败（失败态不翻）
  await waitForSettles(2)
}
/** 等待第 n 笔提交到达桥（有界自旋——提交到达即同步入 wrapper 计数） */
const waitForSubmits = async (n: number): Promise<void> => {
  for (let i = 0; i < 5000 && submitIds.length < n; i++) await Promise.resolve()
  await drain(200)   // 到达≠结算——回执应用（失败态/条目清除）再排空
}
/** 等待前 n 笔提交全部结算（回执应用完成——卸载残留捕获的时序锚） */
const waitForSettles = async (n: number): Promise<void> => {
  for (let i = 0; i < 5000 && settledSubmits < n; i++) await Promise.resolve()
  await drain(200)
}
/** failed 卸载后请求关闭，停在 error 相 */
const failedDetachClose = async (a: Annotation, text: string): Promise<{ closing: Promise<boolean> }> => {
  await failAndDetach(a, text); const closing = requestCloseTab(a.paperId); await drain(); return { closing }
}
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
  vi.useFakeTimers(); running = 0; mocks.update.mockReset()
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  useNotesStore.getState().resetEditStateForTests()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  // [W12-E2 02b] 统一真桥世界（workspaceRef/门控/失败号旋钮＋submit 观测包装）
  submitIds = []; contentLog = []; unitIds = []; submitPeak = 0; failIds = new Set()
  holdGate = null; gateArmed = false; settledSubmits = 0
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
    unitIds.push((req.request as { unit?: { unitId: string } }).unit?.unitId ?? '')
    const fwd = (req.request as { unit?: { forward?: { after?: { comment?: string } } } }).unit?.forward
    contentLog.push(fwd?.after?.comment ?? '')
    submitPeak = Math.max(submitPeak, ++running)
    try { return await real(req) } finally { running -= 1; settledSubmits += 1 }
  }
})

afterEach(() => {
  for (const id of Object.keys(useReaderStore.getState().tabs)) chooseCloseTabDecision(id, false)
  act(() => { root?.unmount() }); root = null; host?.remove(); host = null
  workspaceRef.current = 'default'
  useReaderStore.getState().close(); clearAllTextHistory(); resetTabLanes(); vi.clearAllTimers(); vi.useRealTimers()
  teardownW4IsolationFixture()
})

describe('F-CLOSERETRY-01 C1 普通失败/裸预写失败：卸载后关闭真实重试', () => {
  it('C1 普通写失败→卸载→首次关闭呈原错误；留下=不弃改', async () => {
    const a = insertRealRow('cp-reason'); seed([a.paperId, [a], 'i-reason'])
    mountEditor(a); typeInto('离体草稿'); workspaceRef.current = 'stale'; await idle()
    await waitForSettles(1)
    // [W12-E2 02b] 失败终态锚：02b 卸载收口恒真——capture 刻补写意图已在途，
    // 注册表 failed 旗标由失败凭据面承接（本锚＋close 真实原因＋重试身份三重锁定）
    expect(host?.querySelector('[data-testid="annotation-saved-flag"]')?.textContent).toContain('保存失败')
    render(<div />)                               // 卸载收口补写——装配仍陈旧=同因失败（失败态不翻）
    await waitForSettles(2)
    const closing = requestCloseTab(a.paperId); await drain()
    // [W12-E2 02b] 真实失败原因=严格条件写拒绝（workspace-stale）
    expect(phase(a.paperId)).toEqual({ phase: 'error', error: '标注保存失败（workspace-stale）' })
    render(<CloseTabDialogHost />)
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(closeTabErrorText('标注保存失败（workspace-stale）'))
    expect(mocks.update).not.toHaveBeenCalled()
    expect(submitIds).toHaveLength(2)
    expect(dbRow(a.id).comment).toBe('')
    await decide(a.paperId, false, closing, false)
    // 留下=不弃改：草稿正文保留（failed 面见上锚与 close 错误文案）
    expect(takeAnnotationDraft(a.id)?.comment).toBe('离体草稿')
  })
  it('C1 重试：真实派发恰一笔落原篇、条目清除并按 U 分流', async () => {
    const a = insertRealRow('cp-dispatch'); seed([a.paperId, [a], 'i-dispatch'])
    const { closing } = await failedDetachClose(a, '重试草稿')
    expect(submitIds).toHaveLength(2)
    workspaceRef.current = 'default'
    await clickRetry(a.paperId)
    expect(submitIds).toHaveLength(3)
    expect(repos.annotations.findById(a.id)).toMatchObject({ comment: '重试草稿', id: a.id, paperId: a.paperId })
    expect(hasAnnotationDraft(a.id)).toBe(false)
    expect(phase(a.paperId)?.phase).toBe('confirm')
    expect(mocks.update).not.toHaveBeenCalled()
    await decide(a.paperId, true, closing, true)
  })
  it('C1 裸预写失败（操作预 flush）→卸载→关闭呈原错误，重试经原写端落库', async () => {
    const a = insertRealRow('cp-raw'); seed([a.paperId, [a], 'i-raw'])
    mountEditor(a); typeInto('预写草稿'); workspaceRef.current = 'stale'
    // 普通写首试失败（02b 卸载收口恒真——failed 残留由普通写失败凭据承载）
    await idle()
    await waitForSettles(1)
    // 裸预写失败（操作预 flush）：undo 命令整步失败（预写拒绝→不移栈）
    await act(async () => { await expect(useReaderStore.getState().undo()).resolves.toBe(false) })
    await waitForSettles(2)
    render(<div />)
    await waitForSettles(3)   // 卸载收口补写——装配仍陈旧=同因失败（失败态不翻）
    const closing = requestCloseTab(a.paperId); await drain()
    expect(phase(a.paperId)?.error).toBe('标注保存失败（workspace-stale）')
    const retriesBefore = submitIds.length
    workspaceRef.current = 'default'
    await clickRetry(a.paperId)
    await waitForSettles(retriesBefore + 1)
    // 重试恰一笔经原写端落库（普通写首试＋裸预写（undo false 锁定）＋卸载收口的
    // 失败轮观察切片不计入——重试轮恰一提交落库）
    expect(submitIds).toHaveLength(retriesBefore + 1)
    expect(repos.annotations.findById(a.id)).toMatchObject({ comment: '预写草稿', id: a.id, paperId: a.paperId })
    expect(mocks.update).not.toHaveBeenCalled()
    await decide(a.paperId, true, closing, true)
  })
  it('C1 后台 tab 的不可见编辑器：关 P1 不触活动 P2 编辑器，重试落 P1 原篇', async () => {
    const a = insertRealRow('cp-bg-1'); const b = insertRealRow('cp-bg-2')
    seed([a.paperId, [a], 'i-bg-1'], [b.paperId, [b], 'i-bg-2'])
    const { closing } = await failedDetachClose(a, '后台草稿')
    useReaderStore.getState().activateTab(b.paperId); mountEditor(b); typeInto('活动篇窗内值')
    expect(phase(a.paperId)?.error).toBe('标注保存失败（workspace-stale）')
    const retriesBefore = contentLog.length
    workspaceRef.current = 'default'
    await clickRetry(a.paperId)
    await waitForSettles(retriesBefore + 1)
    // 重试恰一提交、载荷落 P1 原篇；活动 P2 编辑器 un-attempted 窗内值零派发
    expect(contentLog.slice(retriesBefore)).toEqual(['后台草稿'])
    expect(repos.annotations.findById(a.id)?.comment).toBe('后台草稿')
    expect(repos.annotations.findById(b.id)?.comment).toBe('')
    expect(useReaderStore.getState().activeId).toBe(b.paperId)
    await decide(a.paperId, true, closing, true)
  })
})

describe('F-CLOSERETRY-01 C4 写序/冻结', () => {
  it('C4 用户重试入口过闸：关闭冻结期失败编辑器 Escape 零写，「留下」后恢复', async () => {
    const a = insertRealRow('cp-gate'); seed([a.paperId, [a], 'i-gate'])
    workspaceRef.current = 'stale'; mountEditor(a); typeInto('冻结草稿'); await idle()
    await waitForSubmits(submitIds.length + 1)
    const closing = requestCloseTab(a.paperId); await drain()
    const submitsAtError = submitIds.length
    await escape()
    expect(submitIds).toHaveLength(submitsAtError)
    await decide(a.paperId, false, closing, false)
    workspaceRef.current = 'default'
    await escape()
    expect(submitIds).toHaveLength(submitsAtError + 1)
    expect(repos.annotations.findById(a.id)?.comment).toBe('冻结草稿')
    expect(mocks.update).not.toHaveBeenCalled()
  })
  it('C4 框内重试只投决策：内部写经原篇链排在同对象在途写之后——同值已落库零重复写、峰值 1', async () => {
    const a = insertRealRow('cp-lane'); seed([a.paperId, [a], 'i-lane'])
    const { closing } = await failedDetachClose(a, '排队草稿'); const actions = mountProbe()
    const base = submitIds.length
    armGate()
    const predecessor = enqueueTabTask(a.paperId, () => actions.autosaveCommentRaw(a, '排队草稿'))
    await clickRetry(a.paperId)
    expect(laneDepth(a.paperId)).toBe(2)
    expect(submitIds).toHaveLength(base + 1)   // 前序裸写到达即被门控扣住（在途）
    expect(contentLog.slice(base)).toEqual(['排队草稿'])
    workspaceRef.current = 'default'
    releaseGate(); await predecessor; await drain()
    // 重试提交为同值 noop（零 SQL 零单元——快照版本不因重试推进）
    expect(submitIds).toHaveLength(base + 2)
    expect(coordinator.getSnapshot(generation).version).toBe(1)
    expect(dbRow(a.id).comment).toBe('排队草稿')
    expect(submitPeak).toBe(1)
    expect(hasAnnotationDraft(a.id)).toBe(false)
    await decide(a.paperId, true, closing, true)
  })
  it('C4 不同待写值只在前序兑现后写：写序=前序→重试、峰值 1', async () => {
    const a = insertRealRow('cp-order'); seed([a.paperId, [a], 'i-order'])
    const { closing } = await failedDetachClose(a, '重试新值'); const actions = mountProbe()
    const base = contentLog.length
    armGate()
    const predecessor = enqueueTabTask(a.paperId, () => actions.autosaveCommentRaw(a, '前序旧值'))
    await clickRetry(a.paperId)
    expect(contentLog.slice(base)).toEqual(['前序旧值'])   // 前序到达即被门控扣住（在途）
    expect(laneDepth(a.paperId)).toBe(2)
    workspaceRef.current = 'stale'; releaseGate(); await predecessor
    workspaceRef.current = 'default'; await drain()
    expect(contentLog.slice(base)).toEqual(['前序旧值', '重试新值'])
    expect(submitPeak).toBe(1)
    expect(dbRow(a.id).comment).toBe('重试新值')
    await decide(a.paperId, true, closing, true)
  })
  it('C4 同篇两失败：修 A 不吞 B——重试呈 B 的新真实原因，B 落库后才放行', async () => {
    const a = insertRealRow('cp-two'); const b = insertRealRow('cp-two')
    seed([a.paperId, [a, b], 'i-two'])
    await failAndDetach(a, '甲草稿'); await failAndDetach(b, '乙草稿')
    // B 的重试失败注入=外部真删行（条件写拒绝——区别于原 workspace-stale 的真实新原因）
    repos.annotations.delete(b.id)
    const closing = requestCloseTab(a.paperId); await drain()
    const retriesBefore = contentLog.length
    workspaceRef.current = 'default'
    await clickRetry(a.paperId)
    await waitForSettles(retriesBefore + 2)   // 重试轮两笔（A 落库、B 拒绝）结算后再断相位
    expect(phase(a.paperId)).toEqual({ phase: 'error', error: '标注保存失败（conditional-write-conflict）' })
    // 重试轮恰两笔（A 落库、B 拒绝）；此前失败轮的观察切片不计入
    expect(contentLog.length - retriesBefore).toBe(2)
    expect(contentLog.slice(retriesBefore).sort()).toEqual(['乙草稿', '甲草稿'])
    expect(hasAnnotationDraft(a.id)).toBe(false)
    expect(hasAnnotationDraft(b.id)).toBe(true)
    // 修复 B=行按原身份回插（测试预置直插）——重试 B 落库后才放行
    reinsertAnnotationRow(b); await clickRetry(a.paperId)
    expect(hasAnnotationDraft(b.id)).toBe(false)
    expect(dbRow(b.id).comment).toBe('乙草稿')
    await decide(a.paperId, true, closing, true)
  })
  it('C4 关闭重入：重试轮在途第二击返回同一关闭 promise、同终态', async () => {
    const a = insertRealRow('cp-reentry'); seed([a.paperId, [a], 'i-reentry'])
    const { closing } = await failedDetachClose(a, '重入草稿')
    chooseCloseTabDecision(a.paperId, 'retry')
    const second = requestCloseTab(a.paperId)
    expect(second).toBe(closing)
    await drain()
    await decide(a.paperId, false, closing, false)
    await expect(second).resolves.toBe(false)
  })
  it('C4 无可寻址条目（手工注册表项/总评键）不获重试：error 相保留、零派发、条目不动', async () => {
    const a = insertRealRow('cp-plain'); seed([a.paperId, [a], 'i-plain'])
    saveAnnotationDraft(a.id, '无身份残留', true); saveAnnotationDraft(`note:${a.paperId}`, '总评裸快照', true)
    useReaderStore.getState().markTabDirty(a.paperId)
    const closing = requestCloseTab(a.paperId); await drain()
    expect(phase(a.paperId)).toEqual({ phase: 'error', error: '标注写失败' })
    await clickRetry(a.paperId)
    expect(phase(a.paperId)).toEqual({ phase: 'error', error: '标注写失败' })
    expect(submitIds).toHaveLength(0)
    expect(mocks.update).not.toHaveBeenCalled()
    await decide(a.paperId, false, closing, false)
    expect(takeAnnotationDraft(a.id)).toEqual({ comment: '无身份残留', failed: true })
    expect(takeAnnotationDraft(`note:${a.paperId}`)).toEqual({ comment: '总评裸快照', failed: true })
  })
})

describe('W1 隔离档离体重试（真实 W1 协调器经隔离桥桩——世界随本件 beforeEach 统一装配）', () => {
  it('冻结并释放同号回执：原请求号/原载荷核账、峰值 1、真实失败原因进关闭错误态', async () => {
    const row = insertAnnotation(''); seedStoreRow(row); mountEditor(row); typeInto('隔离草稿')
    holdGate = { requestId: 1, release: () => undefined, armed: false }
    await idle(); render(<div />)                       // 首写冻结在请求号 1；编辑器离体等原回执
    workspaceRef.current = 'stale'; releaseGate(); await drain()   // 释放前课题装配换代=真实条件写失败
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

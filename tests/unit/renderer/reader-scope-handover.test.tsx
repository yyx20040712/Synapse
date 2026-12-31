// @vitest-environment jsdom
/**
 * Task 5/DH §3D：同一真实组装（D 夹具）下的作用域边界双窗、关页冻结、旧实例 P/F
 * 钮态与执行、读顶/逆回执换实例。只验单篇交接，不代签 V02/混合史。
 * 约束与覆盖：双窗校验真实边界到达/委托/结果/交付顺序与 evicted 刷新分账；
 * 旧实例 P/F 顶不可执行（钮态与真实键/工具栏同判）；flushing/confirm/error
 * 冻结目标篇、解冻恢复、他篇独立；换实例读顶/回执零错回显与零定位。各不变量
 * 独立成例，避免一红遮蔽其余证据。
 */
import {
  setupReaderScopeWorld, PAPER_A, PAPER_B, WORKSPACE_ID, type BoundaryCallRecord, type HoldHandle,
  type ReaderScopeUi, type ReaderScopeWorld, type SubmitCallRecord
} from './reader-scope-world'
import { afterEach, describe, expect, it } from 'vitest'
import { peekGlobalHistorySurfaceFlight } from '../../../src/renderer/app/topic-history/global-history-surface'

let world: ReaderScopeWorld | null = null
afterEach(async () => { await world?.dispose(); world = null })
function cur(): ReaderScopeWorld { if (world === null) throw new Error('world 未建立'); return world }
function unitIds(w: ReaderScopeWorld, side: 'past' | 'future', source: 'main' | 'projection'): string {
  return w.units(side, source).map((u) => u.unitId).join(',')
}
function bothUnits(w: ReaderScopeWorld, source: 'main' | 'projection'): string {
  return `${unitIds(w, 'past', source)}|${unitIds(w, 'future', source)}`
}
function readerFacts(w: ReaderScopeWorld) {
  const main = w.mainSnapshot()
  return {
    req: w.nextRequestId() ?? -1, mainVersion: main.version, projVersion: w.projectionSnapshot()?.version ?? -1,
    mainPast: unitIds(w, 'past', 'main'), mainFuture: unitIds(w, 'future', 'main'),
    projPast: unitIds(w, 'past', 'projection'), projFuture: unitIds(w, 'future', 'projection'),
    reverseCount: w.reverseSubmits().length, storeAnnoA: w.annotationIds(PAPER_A, 'store').join(','),
    dbAnnoA: w.annotationIds(PAPER_A, 'db').join(','), locateCount: w.locateAnchorCalls().length,
    openCount: w.openPaperRequests().length, active: w.activeId() ?? ''
  }
}
type ReaderFacts = ReturnType<typeof readerFacts>
function expectSameFacts(actual: ReaderFacts, expected: ReaderFacts, label: string): void {
  for (const key of Object.keys(expected) as Array<keyof ReaderFacts>) expect.soft(actual[key], `${label}:${key}`).toBe(expected[key])
}
function expectHit(call: BoundaryCallRecord, inst: string, stage: 'before-delegate' | 'after-result'): void {
  expect.soft([call.workspaceId, call.domain, call.paperId, call.closedInstance, call.generation].join('|'))
    .toBe([WORKSPACE_ID, 'reader', PAPER_A, inst, cur().generation].join('|'))
  expect.soft([call.boundaryId.length > 0, call.heldAt === stage, call.deliveredSeq === null, call.delegatedSeq !== null, call.resultSeq !== null].join(','))
    .toBe(stage === 'after-result' ? 'true,true,true,true,true' : 'true,true,true,false,false')
  const r = call.result
  expect.soft([r?.phase ?? 'none', r !== null && r.boundaryId === call.boundaryId].join(','))
    .toBe(stage === 'after-result' ? 'committed,true' : 'none,false')
  if (stage === 'after-result') expect.soft([(call.delegatedSeq ?? -1) > call.arrivedSeq, (call.resultSeq ?? -1) > (call.delegatedSeq ?? -1), r !== null && r.phase === 'committed' && r.version === cur().mainSnapshot().version].join(',')).toBe('true,true,true')
}
function expectReleased(call: BoundaryCallRecord, stage: 'before-delegate' | 'after-result'): void {
  expect.soft([call.delegatedSeq !== null, call.resultSeq !== null, call.deliveredSeq !== null, call.heldAt === stage].join(',')).toBe('true,true,true,true')
  expect.soft([call.arrivedSeq < (call.delegatedSeq ?? -1), (call.delegatedSeq ?? -1) < (call.resultSeq ?? -1), (call.resultSeq ?? -1) < (call.deliveredSeq ?? -1)].join(',')).toBe('true,true,true')
  expect.soft([call.result?.phase ?? 'none', call.result?.boundaryId === call.boundaryId, call.result !== null && call.result.phase === 'committed' && call.result.version > 0].join(','))
    .toBe('committed,true,true')
}
async function waitGlobalIdle(): Promise<void> {
  await cur().settle(200)
  await cur().waitFor(() => peekGlobalHistorySurfaceFlight() === null, '全局历史命令落定')
}
async function pressKey(ui: ReaderScopeUi, kind: 'undo' | 'redoShift' | 'redoY'): Promise<void> {
  if (kind === 'undo') ui.pressUndoKey()
  else if (kind === 'redoShift') ui.pressRedoShiftKey()
  else ui.pressRedoYKey()
  await waitGlobalIdle()
}
async function attemptAllDirectionEntries(ui: ReaderScopeUi): Promise<void> {
  for (const kind of ['undo', 'redoShift', 'redoY'] as const) await pressKey(ui, kind)
  for (const which of ['reader', 'lineage'] as const) for (const dir of ['undo', 'redo'] as const) {
    if (ui.toolbarDisabled(which, dir)) continue
    ui.clickToolbar(which, dir); await waitGlobalIdle()
  }
}
async function openOldA(w: ReaderScopeWorld, opts: { future?: boolean; b?: boolean } = {}) {
  const inst = await w.openTab(PAPER_A); const anno = await w.createAnnotation(PAPER_A)
  if (opts.future === true) await w.createAnnotation(PAPER_A)
  if (opts.b === true) { await w.openTab(PAPER_B); await w.openTab(PAPER_A) }
  const ui = w.mountUi()
  if (opts.future === true) { await pressKey(ui, 'undo'); await w.waitFor(() => w.units('future').length === 1 && w.units('past').length === 1, '旧 F 建立', 800) }
  await w.waitFor(() => w.projectionSnapshot()?.version === w.mainSnapshot().version, '投影对齐')
  return { inst, anno, ui }
}
async function closeWithConfirm(w: ReaderScopeWorld, ui: ReaderScopeUi, paperId: string): Promise<void> {
  ui.clickClose(paperId)
  await w.waitFor(() => w.tab(paperId).closingPhase === 'confirm', `${paperId} confirm`)
  ui.confirmClose()
  await w.waitFor(() => !w.tab(paperId).exists, `${paperId} removed`)
  await w.settle(4)
}
async function releaseBoundary(hold: HoldHandle<BoundaryCallRecord>, call: BoundaryCallRecord): Promise<void> {
  const w = cur()
  hold.release()
  await w.waitFor(() => call.deliveredSeq !== null, '边界回执交付')
  await w.waitFor(() => w.projectionSnapshot()?.version === w.mainSnapshot().version, '投影刷新到主端版本')
  await w.settle(4)
}
async function prepareNoteA(w: ReaderScopeWorld, text: string, bTop = false) {
  const inst = await w.openTab(PAPER_A); await w.createAnnotation(PAPER_A)
  let instB: string | null = null
  if (bTop) { instB = await w.openTab(PAPER_B); await w.createAnnotation(PAPER_B); await w.openTab(PAPER_A) }
  const ui = w.mountUi(); const notes = w.mountNotesPanel()
  await w.settle(200); await w.waitFor(() => w.note(PAPER_A).loaded, '总评首读')
  notes.typeText(text)
  await w.settle(8); await w.waitFor(() => w.note(PAPER_A).pending, '总评待写')
  return { inst, instB, ui, notes }
}
async function armNoteFlush(w: ReaderScopeWorld, ui: ReaderScopeUi) {
  const hold = w.holdSubmit('before-main', (c) => c.kind === 'unit' && c.command === 'paper-note-save' && c.scopeId[0] === PAPER_A)
  ui.clickClose(PAPER_A)
  await w.settle(200)
  if (!hold.matched()) throw new Error('预 flush 未到达提交闸')
  const submit = await hold.reached
  await w.waitFor(() => w.tab(PAPER_A).closingPhase === 'flushing', 'flushing 相')
  return { hold, submit }
}
async function finishFlush(w: ReaderScopeWorld, ui: ReaderScopeUi, hold: HoldHandle<SubmitCallRecord>): Promise<void> {
  hold.release()
  await w.settle(200)
  const phase = w.tab(PAPER_A).closingPhase
  if (phase === 'confirm') { ui.cancelClose(); await w.settle(80) }
  else if (phase === 'error') { ui.leaveClose(); await w.settle(80) }
  await w.waitFor(() => !w.tab(PAPER_A).exists || w.tab(PAPER_A).closingPhase === 'none', '冻结清理', 400)
  await w.settle(6)
}
async function armError(w: ReaderScopeWorld, ui: ReaderScopeUi) {
  const fail = w.failSubmit((c) => c.kind === 'unit' && c.command === 'paper-note-save' && c.scopeId[0] === PAPER_A, 'T5-DH-写失败')
  ui.clickClose(PAPER_A)
  await w.waitFor(() => w.tab(PAPER_A).closingPhase === 'error', 'error 相', 800)
  return fail
}
describe('§3D 双窗（委托前/已 committed 扣回执）', () => {
  it('P 委托前：扣委托时旧顶在主端与投影，A′ 先写后放行只清旧 A 且 A′ 可撤', async () => {
    const w = await setupReaderScopeWorld(); world = w
    const { inst: oldInst, ui } = await openOldA(w, { b: true })
    const oldUnit = w.units('past')[0]?.unitId ?? ''
    const oldAnnoId = w.annotationIds(PAPER_A, 'db')[0] ?? ''
    expect.soft(w.listenerCount() >= 1).toBe(true)
    const hold = w.holdBoundary('before-delegate', (c) => c.paperId === PAPER_A && c.closedInstance === oldInst)
    w.clearLocateObservations()
    await closeWithConfirm(w, ui, PAPER_A)
    const call = await hold.reached
    expectHit(call, oldInst, 'before-delegate')
    expect.soft(hold.matched()).toBe(true)
    expect.soft(w.boundaryCalls().length).toBe(1)
    expect.soft(w.tab(PAPER_A).exists).toBe(false)
    expect.soft(w.tab(PAPER_B).exists).toBe(true)
    expect.soft(w.activeId()).toBe(PAPER_B)
    expect.soft(unitIds(w, 'past', 'main')).toBe(oldUnit)
    expect.soft(unitIds(w, 'past', 'projection')).toBe(oldUnit)
    expect.soft(w.evictedEvents().length).toBe(0)
    const newInst = await w.openTab(PAPER_A)
    expect.soft(newInst === oldInst).toBe(false)
    const beforeAttempts = readerFacts(w)
    expect.soft(beforeAttempts.active).toBe(PAPER_A)
    await attemptAllDirectionEntries(ui)
    expectSameFacts(readerFacts(w), beforeAttempts, 'P 旧顶尝试后')
    expect.soft(w.tab(PAPER_B).exists).toBe(true)
    await w.createAnnotation(PAPER_A)
    const newUnit = w.units('past').find((u) => u.sourceInstance === newInst)?.unitId ?? ''
    expect.soft(newUnit !== '').toBe(true); expect.soft(call.delegatedSeq === null).toBe(true)
    expect.soft(w.evictedEvents().length).toBe(0)
    await releaseBoundary(hold, call)
    expectReleased(call, 'before-delegate')
    expect.soft(w.evictedEvents().length).toBe(1); expect.soft(w.evictedEvents()[0]?.version).toBe(w.mainSnapshot().version)
    expect.soft(bothUnits(w, 'main')).toBe(`${newUnit}|`); expect.soft(bothUnits(w, 'projection')).toBe(`${newUnit}|`)
    expect.soft(w.tab(PAPER_A).instanceId).toBe(newInst)
    await pressKey(ui, 'undo')
    await w.waitFor(() => w.units('future').some((u) => u.unitId === newUnit), 'A′ 可撤', 800)
    expect.soft(w.reverseSubmits().some((c) => c.originInstance === newInst && c.direction === 'undo')).toBe(true)
    expect.soft(w.annotationIds(PAPER_A, 'db').join(',')).toBe(oldAnnoId)
    expect.soft(bothUnits(w, 'main')).toBe(`|${newUnit}`)
  })
  it('F 委托前：旧重做顶先扣住后清除，再新写 A′，旧 F 不复活', async () => {
    const w = await setupReaderScopeWorld(); world = w
    const { inst: oldInst, ui } = await openOldA(w, { future: true, b: true })
    const oldPast = w.units('past')[0]?.unitId ?? ''
    const oldFuture = w.units('future')[0]?.unitId ?? ''
    const oldAnnoId = w.annotationIds(PAPER_A, 'db')[0] ?? ''
    expect.soft(w.listenerCount() >= 1).toBe(true)
    const hold = w.holdBoundary('before-delegate', (c) => c.paperId === PAPER_A && c.closedInstance === oldInst)
    w.clearLocateObservations()
    await closeWithConfirm(w, ui, PAPER_A)
    const call = await hold.reached
    expectHit(call, oldInst, 'before-delegate')
    expect.soft(w.tab(PAPER_A).exists).toBe(false)
    expect.soft(bothUnits(w, 'projection')).toBe(`${oldPast}|${oldFuture}`)
    expect.soft(w.evictedEvents().length).toBe(0)
    const newInst = await w.openTab(PAPER_A)
    expect.soft(newInst === oldInst).toBe(false)
    const beforeAttempts = readerFacts(w)
    await attemptAllDirectionEntries(ui)
    expectSameFacts(readerFacts(w), beforeAttempts, 'F 旧顶尝试后')
    expect.soft(w.tab(PAPER_B).exists).toBe(true)
    await releaseBoundary(hold, call)
    expectReleased(call, 'before-delegate')
    expect.soft(w.evictedEvents().length).toBe(1); expect.soft(w.evictedEvents()[0]?.version).toBe(w.mainSnapshot().version)
    expect.soft(bothUnits(w, 'main')).toBe('|'); expect.soft(bothUnits(w, 'projection')).toBe('|')
    await w.createAnnotation(PAPER_A)
    const newUnit = w.units('past').find((u) => u.sourceInstance === newInst)?.unitId ?? ''
    expect.soft(newUnit !== '').toBe(true); expect.soft(bothUnits(w, 'main')).toBe(`${newUnit}|`)
    await pressKey(ui, 'undo')
    await w.waitFor(() => w.units('future').some((u) => u.unitId === newUnit), 'F 后 A′ 可撤', 800)
    expect.soft(bothUnits(w, 'main')).toBe(`|${newUnit}`)
    expect.soft(w.reverseSubmits().at(-1)?.originInstance).toBe(newInst)
    expect.soft(w.annotationIds(PAPER_A, 'db').join(',')).toBe(oldAnnoId)
  })
  it('after-result：committed 与 evicted 刷新先于回执交付；A′ 新写后放旧回执不变且可撤', async () => {
    const w = await setupReaderScopeWorld(); world = w
    const { inst: oldInst, ui } = await openOldA(w, { future: true, b: true })
    const oldAnnoId = w.annotationIds(PAPER_A, 'db')[0] ?? ''
    expect.soft(w.listenerCount() >= 1).toBe(true)
    const hold = w.holdBoundary('after-result', (c) => c.paperId === PAPER_A && c.closedInstance === oldInst)
    w.clearLocateObservations()
    const snapBase = w.snapshotCalls().length
    const submitBase = w.submitCalls().length
    await closeWithConfirm(w, ui, PAPER_A)
    const call = await hold.reached
    expectHit(call, oldInst, 'after-result')
    expect.soft(w.tab(PAPER_A).exists).toBe(false)
    expect.soft(w.evictedEvents().length).toBe(1)
    expect.soft(w.evictedEvents()[0]?.listenerCount !== undefined && w.evictedEvents()[0]!.listenerCount >= 1).toBe(true)
    expect.soft(bothUnits(w, 'main')).toBe('|'); expect.soft(w.submitCalls().length).toBe(submitBase)
    await w.waitFor(() => w.projectionSnapshot()?.version === w.mainSnapshot().version && unitIds(w, 'past', 'projection') === '' && unitIds(w, 'future', 'projection') === '', 'evicted 投影刷新')
    expect.soft(w.snapshotCalls().length > snapBase).toBe(true)
    expect.soft(call.deliveredSeq === null).toBe(true)
    const newInst = await w.openTab(PAPER_A)
    expect.soft(newInst === oldInst).toBe(false)
    await w.createAnnotation(PAPER_A)
    const newUnit = w.units('past').find((u) => u.sourceInstance === newInst)?.unitId ?? ''
    expect.soft(newUnit !== '').toBe(true)
    const pre = readerFacts(w)
    const revBefore = w.tab(PAPER_A).editRevision
    const uBefore = w.tab(PAPER_A).unfinalized
    const eventsBefore = w.tabEvents().length
    await releaseBoundary(hold, call)
    expectReleased(call, 'after-result')
    expect.soft(w.boundaryCalls().length).toBe(1); expect.soft(w.evictedEvents().length).toBe(1)
    expectSameFacts(readerFacts(w), pre, 'after-result 放行后')
    expect.soft(w.tab(PAPER_A).instanceId).toBe(newInst)
    expect.soft(w.tab(PAPER_A).editRevision).toBe(revBefore)
    expect.soft(w.tab(PAPER_A).unfinalized).toBe(uBefore)
    expect.soft(w.tabEvents().length).toBe(eventsBefore)
    expect.soft(w.activeId()).toBe(PAPER_A)
    await pressKey(ui, 'undo')
    await w.waitFor(() => w.units('future').some((u) => u.unitId === newUnit), 'after-result A′ 可撤', 800)
    expect.soft(w.reverseSubmits().at(-1)?.originInstance).toBe(newInst)
    expect.soft(bothUnits(w, 'main')).toBe(`|${newUnit}`)
    expect.soft(w.annotationIds(PAPER_A, 'db').join(',')).toBe(oldAnnoId)
  })
})
describe('§3D 旧实例 P/F 钮态与真实命令', () => {
  it('旧 P 钮态：重开 A′ 后两工具栏 undo 应按来源实例禁用', async () => {
    const w = await setupReaderScopeWorld(); world = w
    const { inst: oldInst, ui } = await openOldA(w)
    const hold = w.holdBoundary('before-delegate', (c) => c.paperId === PAPER_A && c.closedInstance === oldInst)
    await closeWithConfirm(w, ui, PAPER_A)
    const call = await hold.reached
    const newInst = await w.openTab(PAPER_A)
    const reopened = [ui.toolbarDisabled('reader', 'undo'), ui.toolbarDisabled('lineage', 'undo')].join(',')
    await releaseBoundary(hold, call)
    expect.soft(newInst === oldInst).toBe(false)
    expect.soft(reopened).toBe('true,true')
    expect.soft(w.tab(PAPER_A).instanceId).toBe(newInst)
  })
  it('旧 F 钮态：重开 A′ 后两工具栏 undo/redo 均应按来源实例禁用', async () => {
    const w = await setupReaderScopeWorld(); world = w
    const { inst: oldInst, ui } = await openOldA(w, { future: true })
    const hold = w.holdBoundary('before-delegate', (c) => c.paperId === PAPER_A && c.closedInstance === oldInst)
    await closeWithConfirm(w, ui, PAPER_A)
    const call = await hold.reached
    const newInst = await w.openTab(PAPER_A)
    const reopened = [ui.toolbarDisabled('reader', 'undo'), ui.toolbarDisabled('lineage', 'undo'), ui.toolbarDisabled('reader', 'redo'), ui.toolbarDisabled('lineage', 'redo')].join(',')
    await releaseBoundary(hold, call)
    expect.soft(newInst === oldInst).toBe(false)
    expect.soft(reopened).toBe('true,true,true,true')
  })
})
describe('§3D 取消与重复关', () => {
  it('取消关页（取消/Esc/X/遮罩）零边界调用，留页原史不动', async () => {
    const w = await setupReaderScopeWorld(); world = w
    await w.openTab(PAPER_A)
    await w.createAnnotation(PAPER_A)
    const ui = w.mountUi()
    const before = readerFacts(w)
    const cancels: Array<[string, () => void]> = [
      ['取消', () => ui.cancelClose()], ['Esc', () => { ui.pressEscapeKey() }], ['X', () => ui.closeDialogX()], ['遮罩', () => ui.clickDialogOverlay()]
    ]
    for (const [name, cancel] of cancels) {
      ui.clickClose(PAPER_A); await w.waitFor(() => w.tab(PAPER_A).closingPhase === 'confirm', `${name} confirm`)
      cancel(); await w.waitFor(() => w.tab(PAPER_A).closingPhase === 'none', `${name} cancel`); await w.settle(4)
    }
    expectSameFacts(readerFacts(w), before, '取消后')
    expect.soft(w.boundaryCalls().length).toBe(0); expect.soft(w.evictedEvents().length).toBe(0)
    expect.soft(w.tabEvents().filter((e) => e.kind === 'removed').length).toBe(0)
    expect.soft(w.tab(PAPER_A).exists).toBe(true); expect.soft(ui.hasCloseDialog()).toBe(false)
  })
  it('flushing/confirm 重复关：单次移除、单次交接、预 flush 只一笔', async () => {
    const w = await setupReaderScopeWorld(); world = w
    const { inst, ui } = await prepareNoteA(w, '重复关待写')
    const { hold } = await armNoteFlush(w, ui)
    const submitsHeld = w.submitCalls().length
    ui.clickClose(PAPER_A); ui.clickClose(PAPER_A)
    await w.settle(40)
    expect.soft(w.tab(PAPER_A).closingPhase).toBe('flushing'); expect.soft(w.boundaryCalls().length).toBe(0)
    expect.soft(w.tabEvents().filter((e) => e.kind === 'removed').length).toBe(0)
    hold.release()
    await w.settle(200)
    await w.waitFor(() => w.tab(PAPER_A).closingPhase === 'confirm', 'confirm 相')
    ui.clickClose(PAPER_A); ui.confirmClose()
    await w.settle(200)
    await w.waitFor(() => !w.tab(PAPER_A).exists, 'tab removed')
    await w.waitFor(() => w.boundaryCalls().length === 1 && w.boundaryCalls()[0]!.deliveredSeq !== null, '边界交付')
    await w.waitFor(() => w.projectionSnapshot()?.version === w.mainSnapshot().version, '投影刷新')
    await w.settle(6)
    expect.soft(w.tabEvents().filter((e) => e.paperId === PAPER_A && e.kind === 'removed').length).toBe(1)
    expect.soft(w.boundaryCalls().length).toBe(1); expect.soft(w.boundaryCalls()[0]?.closedInstance).toBe(inst)
    expect.soft(w.boundaryCalls()[0]?.paperId).toBe(PAPER_A); expect.soft(w.evictedEvents().length).toBe(1)
    expect.soft(w.submitCalls().length).toBe(submitsHeld); expect.soft(w.repos.notes.findByPaper(PAPER_A)?.contentMd).toBe('重复关待写')
  })
})
describe('§3D 关页冻结（真实入口）与解冻恢复', () => {
  it('confirm 冻结：目标 A 的普通全局撤销应被冻结（真实键可达；钮态同判）', async () => {
    const w = await setupReaderScopeWorld(); world = w
    const { inst, ui } = await openOldA(w)
    const before = readerFacts(w)
    ui.clickClose(PAPER_A)
    await w.waitFor(() => w.tab(PAPER_A).closingPhase === 'confirm', 'confirm')
    const dialog = ui.hasCloseDialog()
    const disabled = [ui.toolbarDisabled('reader', 'undo'), ui.toolbarDisabled('lineage', 'undo')].join(',')
    await pressKey(ui, 'undo')
    const during = readerFacts(w)
    const phaseDuring = w.tab(PAPER_A).closingPhase
    ui.cancelClose()
    await w.waitFor(() => w.tab(PAPER_A).closingPhase === 'none', 'cancel')
    await w.settle(4)
    expect.soft(dialog).toBe(true); expect.soft(phaseDuring).toBe('confirm'); expect.soft(disabled).toBe('true,true')
    expectSameFacts(during, before, 'confirm 冻结期')
    expect.soft(during.reverseCount).toBe(0); expect.soft(w.tab(PAPER_A).instanceId).toBe(inst)
  })
  it('confirm 取消后解冻：真实键入口恢复撤销 A', async () => {
    const w = await setupReaderScopeWorld(); world = w
    const { inst, ui } = await openOldA(w)
    ui.clickClose(PAPER_A)
    await w.waitFor(() => w.tab(PAPER_A).closingPhase === 'confirm', 'confirm')
    ui.cancelClose()
    await w.waitFor(() => w.tab(PAPER_A).closingPhase === 'none', 'none')
    await w.settle(4)
    const beforeUndo = readerFacts(w)
    const reqBefore = w.nextRequestId() ?? -1
    await pressKey(ui, 'undo')
    await w.waitFor(() => w.reverseSubmits().length === 1, '解冻撤销', 800)
    const after = readerFacts(w)
    expect.soft(after.reverseCount).toBe(beforeUndo.reverseCount + 1)
    expect.soft([w.reverseSubmits()[0]?.originInstance, w.reverseSubmits()[0]?.direction, w.reverseSubmits()[0]?.requestId].join(',')).toBe(`${inst},undo,${reqBefore}`)
    expect.soft(w.nextRequestId()).toBe(reqBefore + 1)
    expect.soft(after.mainPast).toBe(''); expect.soft(after.mainFuture !== '').toBe(true)
    expect.soft(after.storeAnnoA).toBe(''); expect.soft(after.dbAnnoA).toBe('')
    expect.soft(w.tab(PAPER_A).closingPhase).toBe('none')
  })
  it('flushing 冻结：无遮罩时真实键与工具栏均不得对目标 A 新写（钮态同判）', async () => {
    const w = await setupReaderScopeWorld(); world = w
    const { ui } = await prepareNoteA(w, 'flushing 待写')
    const { hold } = await armNoteFlush(w, ui)
    const before = readerFacts(w)
    const disabledReader = ui.toolbarDisabled('reader', 'undo'); const disabledLineage = ui.toolbarDisabled('lineage', 'undo')
    ui.pressUndoKey(); if (!disabledReader) ui.clickToolbar('reader', 'undo')
    await w.settle(200)
    const during = readerFacts(w)
    const phaseDuring = w.tab(PAPER_A).closingPhase
    const existsDuring = w.tab(PAPER_A).exists
    const dialog = ui.hasCloseDialog()
    hold.release()
    await w.settle(200)
    const afterRelease = readerFacts(w)
    const endPhase = w.tab(PAPER_A).closingPhase
    if (endPhase === 'confirm') { ui.cancelClose(); await w.settle(80) }
    else if (endPhase === 'error') { ui.leaveClose(); await w.settle(80) }
    await w.waitFor(() => !w.tab(PAPER_A).exists || w.tab(PAPER_A).closingPhase === 'none', '冻结清理', 400)
    await w.settle(6)
    expect.soft([phaseDuring, existsDuring, dialog, disabledReader, disabledLineage].join(',')).toBe('flushing,true,false,true,true')
    expectSameFacts(during, before, 'flushing 冻结期')
    expect.soft(during.reverseCount).toBe(0); expect.soft(afterRelease.reverseCount).toBe(0); expect.soft(endPhase).toBe('confirm')
  })
  it('error 冻结：flush 失败框仍在时目标 A 普通撤销应被冻结（真实键可达）', async () => {
    const w = await setupReaderScopeWorld(); world = w
    const { ui } = await prepareNoteA(w, 'error 待写')
    const fail = await armError(w, ui)
    const hits = fail.hits()
    const before = readerFacts(w)
    const disabled = [ui.toolbarDisabled('reader', 'undo'), ui.toolbarDisabled('lineage', 'undo')].join(',')
    const dialogText = ui.closeDialogText() ?? ''
    await pressKey(ui, 'undo')
    const during = readerFacts(w)
    const phaseDuring = w.tab(PAPER_A).closingPhase
    fail.clear(); ui.leaveClose()
    await w.waitFor(() => w.tab(PAPER_A).closingPhase === 'none', 'error leave')
    await w.settle(6)
    const awaiting = '笔记保存结果待确认。请重试以核实原保存结果，再关闭本篇。'
    expect.soft([hits >= 2, dialogText.includes(awaiting), !dialogText.includes('有修改未能落库'), !dialogText.includes('放弃') && !dialogText.includes('回滚'), phaseDuring, disabled].join(','))
      .toBe('true,true,true,true,error,true,true')
    expectSameFacts(during, before, 'error 冻结期'); expect.soft(during.reverseCount).toBe(0)
  })
  it('error 留下后解冻：失败框退出后真实键入口恢复撤销 A', async () => {
    const w = await setupReaderScopeWorld(); world = w
    const { ui } = await prepareNoteA(w, 'error 解冻')
    const fail = await armError(w, ui)
    fail.clear(); ui.leaveClose()
    await w.waitFor(() => w.tab(PAPER_A).closingPhase === 'none', 'leave')
    await w.settle(6)
    const reqBefore = w.nextRequestId() ?? -1
    await pressKey(ui, 'undo')
    await w.waitFor(() => w.reverseSubmits().length === 1, 'error 解冻撤销', 800)
    expect.soft([w.reverseSubmits()[0]?.direction, w.reverseSubmits()[0]?.requestId, w.annotationIds(PAPER_A, 'db').length, w.tab(PAPER_A).closingPhase].join(',')).toBe(`undo,${reqBefore},0,none`)
  })
  it('关 A 冻结期 B 独立可写：全局顶属 B 时 B 撤销照常执行', async () => {
    const w = await setupReaderScopeWorld(); world = w
    const { instB, ui } = await prepareNoteA(w, 'A 待写', true)
    const { hold } = await armNoteFlush(w, ui)
    const before = readerFacts(w)
    const uA = before.mainPast.split(',')[0] ?? ''
    await pressKey(ui, 'undo')
    await w.waitFor(() => w.reverseSubmits().length === 1, 'B 独立撤销', 800)
    const after = readerFacts(w)
    const phaseDuring = w.tab(PAPER_A).closingPhase
    await finishFlush(w, ui, hold)
    expect.soft([phaseDuring, before.mainPast.split(',').length, after.reverseCount, w.reverseSubmits()[0]?.originInstance, w.reverseSubmits()[0]?.direction].join(',')).toBe(`flushing,2,1,${instB},undo`)
    expect.soft([after.mainVersion === before.mainVersion + 1, after.mainPast === uA, after.mainFuture !== '', w.annotationIds(PAPER_B, 'db').length].join(',')).toBe('true,true,true,0')
  })
})
describe('§3D 换实例时读顶与逆向回执的零错回显/零定位', () => {
  it('真实读顶中换实例：旧快照迟到不写新实例、不倒退投影、零定位/开篇', async () => {
    const w = await setupReaderScopeWorld(); world = w
    const { inst: oldInst, ui } = await openOldA(w)
    const hold = w.holdSnapshot()
    w.clearLocateObservations()
    ui.pressUndoKey()
    const snap = await hold.reached
    expect.soft(snap.held).toBe(true)
    expect.soft(snap.status).toBe('active')
    expect.soft(snap.deliveredSeq === null).toBe(true)
    await closeWithConfirm(w, ui, PAPER_A)
    await w.waitFor(() => w.boundaryCalls().length === 1 && w.boundaryCalls()[0]!.deliveredSeq !== null, '关页边界交付')
    await w.waitFor(() => w.projectionSnapshot()?.version === w.mainSnapshot().version && unitIds(w, 'past', 'projection') === '', '关页投影刷新')
    const newInst = await w.openTab(PAPER_A)
    expect.soft(newInst === oldInst).toBe(false)
    const beforeRelease = readerFacts(w)
    const revBefore = w.tab(PAPER_A).editRevision
    const uBefore = w.tab(PAPER_A).unfinalized
    hold.release()
    await waitGlobalIdle()
    await w.waitFor(() => snap.deliveredSeq !== null, '旧快照交付')
    expectSameFacts(readerFacts(w), beforeRelease, '旧读顶迟到后')
    expect.soft(w.tab(PAPER_A).instanceId).toBe(newInst)
    expect.soft(w.tab(PAPER_A).editRevision).toBe(revBefore)
    expect.soft(w.tab(PAPER_A).unfinalized).toBe(uBefore)
    expect.soft(w.reverseSubmits().length).toBe(0)
    expect.soft(w.locateAnchorCalls().length).toBe(0)
    expect.soft(w.openPaperRequests().length).toBe(0)
    expect.soft(w.boundaryCalls().length).toBe(1)
  })
  it('逆向回执返回时已换实例（夹具 seedTab 换实例；真实关页被 laneDrain 阻塞）：零错回显/零定位', async () => {
    const w = await setupReaderScopeWorld(); world = w
    const { inst: oldInst, ui } = await openOldA(w)
    const hold = w.holdSubmit('after-commit', (c) => c.kind === 'reverse' && c.direction === 'undo')
    w.clearLocateObservations()
    ui.pressUndoKey()
    const submit = await hold.reached
    expect.soft(submit.heldAt).toBe('after-commit')
    expect.soft(submit.mainResultStatus).toBe('committed')
    expect.soft(submit.deliveredSeq === null).toBe(true)
    const newInst = `${oldInst}-reopened`
    w.seedTab(PAPER_A, newInst)
    w.clearLocateObservations()
    const reqBefore = w.nextRequestId() ?? -1
    const mainBefore = w.mainSnapshot().version
    hold.release()
    await waitGlobalIdle()
    await w.waitFor(() => submit.deliveredSeq !== null, '旧逆向回执交付')
    await w.waitFor(() => w.projectionSnapshot()?.version === w.mainSnapshot().version, '投影对齐')
    expect.soft(w.tab(PAPER_A).instanceId).toBe(newInst)
    expect.soft(w.tab(PAPER_A).editRevision).toBe(0)
    expect.soft(w.tab(PAPER_A).unfinalized).toBe(false)
    expect.soft(w.annotationIds(PAPER_A, 'store').length).toBe(0)
    expect.soft(w.annotationIds(PAPER_A, 'db').length).toBe(0)
    expect.soft(w.mainSnapshot().version).toBe(mainBefore)
    expect.soft(unitIds(w, 'past', 'main')).toBe('')
    expect.soft(unitIds(w, 'future', 'main')).not.toBe('')
    expect.soft(w.nextRequestId()).toBe(reqBefore)
    expect.soft(w.reverseSubmits().length).toBe(1)
    expect.soft(w.locateAnchorCalls().length).toBe(0)
    expect.soft(w.openPaperRequests().length).toBe(0)
    expect.soft(w.activeId()).toBe(PAPER_A)
  })
})

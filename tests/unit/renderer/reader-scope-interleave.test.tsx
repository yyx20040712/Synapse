// @vitest-environment jsdom
/**
 * Task 5/DI：V02（A 总评未满停笔切 B 的真实提交交错）与 V03（混合三种 P/F：
 * 禁止项、独立 F、混合幸存侧）——全部经 D 夹具的真实 SQLite＋双域协调器＋
 * reader/notes/lineage 组件与真实 W1 提交，不使用本地老栈。
 */
import { setupReaderScopeWorld, PAPER_A, PAPER_B, FOLDER_ID, NODE_A, type ReaderScopeWorld, type ReaderScopeUi, type UnitRow } from './reader-scope-world'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { lineagePageMounted, lineagePageUnmounted } from '../../../src/renderer/features/lineage/lineage-page-presence'
import { peekGlobalHistorySurfaceFlight } from '../../../src/renderer/app/topic-history/global-history-surface'

let world: ReaderScopeWorld | null = null
beforeEach(async () => { world = await setupReaderScopeWorld() })
afterEach(async () => {
  const w = world
  world = null
  if (w === null) return
  try {
    await cancelOpenConfirm(w)
  } finally {
    await w.dispose()
  }
})

const R08_CLOSE_TEXT = '修改已自动保存。关闭后，将无法撤销或重做本次打开期间对该文献批注和笔记的修改。'
const ACT_MAX_TURNS = 400
const ACT_DRAIN_TURNS = 8

function W(): ReaderScopeWorld { if (world === null) throw new Error('reader-scope 世界尚未初始化'); return world }
function at<T>(list: readonly T[], index: number, label: string): T { const found = list[index]; if (found === undefined) throw new Error(`${label} 缺少第 ${index} 项`); return found }
function ids(w: ReaderScopeWorld, side: 'past' | 'future' = 'past', source: 'main' | 'projection' = 'main'): string {
  return w.units(side, source).map((unit) => unit.unitId).join(',')
}
function expectHistory(w: ReaderScopeWorld, past: readonly string[], future: readonly string[]): void {
  const pastIds = past.join(','); const futureIds = future.join(',')
  expect(ids(w, 'past', 'main')).toBe(pastIds); expect(ids(w, 'past', 'projection')).toBe(pastIds)
  expect(ids(w, 'future', 'main')).toBe(futureIds); expect(ids(w, 'future', 'projection')).toBe(futureIds)
}
function unitTuple(unit: UnitRow): string {
  return `${unit.domain}|${unit.command}|${unit.scope.join('+')}|${unit.sourceInstance ?? 'none'}`
}
function slotSig(w: ReaderScopeWorld, source: 'db' | 'store' = 'db'): string {
  return w.nodeSlots(source).map((row) => `${row.id}:${row.slot ?? 'none'}`).join(',')
}
function expectSlots(w: ReaderScopeWorld, sig: string): void { expect(slotSig(w, 'db')).toBe(sig); expect(slotSig(w, 'store')).toBe(sig) }
function tabSig(w: ReaderScopeWorld, paperId: string): string {
  const tab = w.tab(paperId)
  return `${tab.exists}|${tab.instanceId ?? 'none'}|${tab.unfinalized}|${tab.editRevision}|${tab.annotationIds.join('+')}`
}
function annComment(w: ReaderScopeWorld): string {
  const row = w.repos.annotations.listByPaper(PAPER_A)[0]
  return row === undefined ? 'none' : `${row.id}:${row.comment}`
}

// React act 修正：夹具 syncAct 只包同步段，fire-and-forget UI 命令的异步收口在返回后仍更新 store；
// 用单一 act 闭包内微任务循环（不调用夹具 asyncAct，不与读顶/扣闸中的夹具 act 重叠）等到纯量
// store 条件成立并排空尾随微任务；act 内只读 store/计数谓词，不读需 React 提交的 DOM 防自锁。
async function settleLoop(until: () => boolean): Promise<boolean> {
  for (let i = 0; i < ACT_MAX_TURNS; i += 1) {
    if (until()) { for (let j = 0; j < ACT_DRAIN_TURNS; j += 1) await Promise.resolve(); return true }
    await Promise.resolve()
  }
  return false
}
async function actSettle(until: () => boolean, label: string): Promise<void> {
  const ok = await act(async () => settleLoop(until))
  if (!ok) throw new Error(`[reader-scope-interleave] 等待条件未满足：${label}`)
}
async function actTriggered(trigger: () => void, until: () => boolean, label: string): Promise<void> {
  const ok = await act(async () => { trigger(); return settleLoop(until) })
  if (!ok) throw new Error(`[reader-scope-interleave] 等待条件未满足：${label}`)
}
async function waitHold<T>(hold: { matched(): boolean; reached: Promise<T> }, label: string): Promise<T> {
  let record: T | undefined; let ok = false
  await act(async () => {
    ok = await settleLoop(() => hold.matched())
    if (ok) { record = await hold.reached; for (let i = 0; i < ACT_DRAIN_TURNS; i += 1) await Promise.resolve() }
  })
  if (!ok || record === undefined) throw new Error(`[reader-scope-interleave] 等待条件未满足：${label}`)
  return record
}
async function runHistoryActed(w: ReaderScopeWorld, direction: 'undo' | 'redo'): Promise<boolean> {
  let result = false
  await act(async () => { result = await w.runHistory(direction); for (let i = 0; i < ACT_DRAIN_TURNS; i += 1) await Promise.resolve() })
  return result
}
async function pressGlobalKeyAndWait(w: ReaderScopeWorld, trigger: () => void, label: string): Promise<void> {
  const snapshots = w.snapshotCalls().length
  trigger()
  await actSettle(() => w.snapshotCalls().length > snapshots && peekGlobalHistorySurfaceFlight() === null, label)
}

async function armConfirm(w: ReaderScopeWorld, ui: ReaderScopeUi, paperId: string): Promise<void> {
  ui.clickClose(paperId)
  await actSettle(() => w.tab(paperId).closingPhase === 'confirm', `${paperId} 关页确认相`)
  expect(ui.hasCloseDialog()).toBe(true)
  const root = dialogRoot()
  expect(root.querySelector('p')?.textContent ?? null).toBe(R08_CLOSE_TEXT)
  expect([...root.querySelectorAll('button')].map(buttonName).join('|')).toBe('关闭对话框|取消|关闭')
  expect(dialogButton('cancel').textContent?.trim()).toBe('取消')
  const confirm = dialogButton('confirm')
  expect(confirm.getAttribute('data-testid')).toBe('close-tab-confirm-yes')
  expect(confirm.textContent?.trim()).toBe('关闭')
}
function buttonName(button: Element): string {
  return (button.getAttribute('aria-label') ?? button.textContent ?? '').trim()
}
function dialogRoot(): HTMLElement {
  const root = document.querySelector<HTMLElement>('[role="dialog"]')
  if (root === null) throw new Error('关闭对话框不在场')
  return root
}
// 断言失败时清场真实取消：在撤页/重置前点击确认框「取消」并等飞行表收口，避免 closing gate 留遗。
async function cancelOpenConfirm(w: ReaderScopeWorld): Promise<void> {
  if (!w.order().some((id) => w.tab(id).closingPhase === 'confirm')) return
  const root = document.querySelector<HTMLElement>('[role="dialog"]')
  if (root === null) return
  const cancel = [...root.querySelectorAll<HTMLButtonElement>('button')].find((item) => buttonName(item) === '取消')
  if (cancel === undefined) return
  await act(async () => {
    cancel.click()
    for (let i = 0; i < ACT_MAX_TURNS; i += 1) {
      if (w.order().every((id) => w.tab(id).closingPhase === 'none')) {
        for (let j = 0; j < ACT_DRAIN_TURNS; j += 1) await Promise.resolve()
        return
      }
      await Promise.resolve()
    }
  })
}
// 关闭框按钮：按 R08 精确按钮名「取消」「关闭」与稳定 testid（不接受旧文案双轨），保留真实取消与确认点击义务。
function dialogButton(kind: 'cancel' | 'confirm'): HTMLButtonElement {
  const root = dialogRoot()
  if (kind === 'confirm') {
    const found = root.querySelector<HTMLButtonElement>('button[data-testid="close-tab-confirm-yes"]')
    if (found === null) throw new Error('关闭确认按钮缺席（close-tab-confirm-yes）')
    if ((found.textContent ?? '').trim() !== '关闭') throw new Error('关闭确认按钮文字须为「关闭」')
    return found
  }
  const found = [...root.querySelectorAll<HTMLButtonElement>('button')].filter((item) => (item.textContent ?? '').trim() === '取消')
  const first = found[0]
  if (found.length !== 1 || first === undefined) throw new Error(`关闭取消按钮须恰一键且文字为「取消」（实际 ${found.length}）`)
  return first
}
async function clickDialog(kind: 'cancel' | 'confirm', until: () => boolean, label: string): Promise<void> {
  const target = dialogButton(kind)
  await actTriggered(() => { target.click() }, until, label)
}
// 等待只查明确时序：边界请求 committed、回执已交付、evicted 已通知、tab 已移除、权威投影版本追上 main；
// 单元身份与顺序由 confirmCloseAndWait 的显式 expectHistory 断言证明，不作为等待谓词。
function closeSettled(w: ReaderScopeWorld, paperId: string): boolean {
  const boundary = w.boundaryCalls()[0]
  return boundary !== undefined && boundary.paperId === paperId && boundary.result?.phase === 'committed' &&
    boundary.deliveredSeq !== null && w.evictedEvents().length > 0 && w.tab(paperId).exists === false &&
    w.projectionSnapshot()?.version === w.mainSnapshot().version
}
async function confirmCloseAndWait(w: ReaderScopeWorld, paperId: string, expectedPast: readonly string[], expectedFuture: readonly string[]): Promise<void> {
  await clickDialog('confirm', () => closeSettled(w, paperId), `${paperId} 真关边界提交与 evicted 投影刷新`)
  expectHistory(w, expectedPast, expectedFuture)
}
async function seedMixed(w: ReaderScopeWorld) {
  const instA = await w.openTab(PAPER_A)
  const instB = await w.openTab(PAPER_B)
  const graphGen = w.graphGeneration()
  const ann = await w.createAnnotation(PAPER_A)
  await w.writePaperNote(PAPER_B, 'B 总评 1')
  const reroute = await w.rerouteGraph()
  await w.saveAnnotationComment(PAPER_A, ann.id, 'A 批注 1')
  const rows = w.units('past')
  return {
    instA, instB, graphGen, annId: ann.id, reroute,
    ua: at(rows, 0, '混合单元'), ub: at(rows, 1, '混合单元'),
    ug: at(rows, 2, '混合单元'), uc: at(rows, 3, '混合单元')
  }
}

describe('V02 总评未满停笔切 B：真实提交交错与迟到回执', () => {
  it.each(['keyboard', 'leave-view'] as const)('切 B（%s）扣 A 已提交回执，B 与图先提交；放行后无迟到覆盖', async (mode) => {
    const w = W(); const instB = await w.openTab(PAPER_B); const instA = await w.openTab(PAPER_A)
    const ui = w.mountUi(); const notesA = w.mountNotesPanel()
    await actSettle(() => w.note(PAPER_A).loaded, 'A 总评读就绪')
    expect(notesA.inputState().readOnly).toBe(false)
    notesA.typeText('A 草稿')
    expect(`${w.tab(PAPER_A).unfinalized}|${w.tab(PAPER_A).editRevision}|${w.note(PAPER_A).contentMd}|${w.note(PAPER_A).pending}`).toBe('true|1|A 草稿|true')
    const hold = w.holdSubmit('after-commit', (c) => c.command === 'paper-note-save' && c.scopeId[0] === PAPER_A)
    let notes = notesA
    if (mode === 'keyboard') { ui.pressTabKey(PAPER_B, 'Enter') } else { notesA.unmount(); ui.pressTabKey(PAPER_B, 'Enter'); notes = w.mountNotesPanel() }
    const callA = await waitHold(hold, 'A 总评提交到达扣闸')
    expect(`${callA.kind}|${callA.domain}|${callA.command}|${callA.scopeId.join('+')}|${callA.originInstance}|${callA.heldAt}|${callA.mainResultStatus}|${callA.committedVersion}|${callA.deliveredSeq}`)
      .toBe(`unit|reader|paper-note-save|${PAPER_A}|${instA}|after-commit|committed|1|null`)
    expect(`${w.activeId()}|${w.tab(PAPER_A).unfinalized}|${w.tab(PAPER_A).editRevision}|${w.note(PAPER_A).contentMd}|${w.note(PAPER_A).pending}|${w.note(PAPER_A).saving}|${w.note(PAPER_A).awaitingVerify}|${w.note(PAPER_A).dbContentMd}`)
      .toBe(`${PAPER_B}|true|1|A 草稿|true|true|true|A 草稿`)
    const heldPast = w.units('past')
    expect(`${w.acknowledgedRequestId()}|${w.acknowledgeCalls().length}|${w.nextRequestId()}|${heldPast.length}|${heldPast.map(unitTuple).join('|')}`)
      .toBe(`0|0|2|1|reader|paper-note-save|${PAPER_A}|${instA}`)

    await actSettle(() => w.note(PAPER_B).loaded, 'B 总评读就绪')
    expect(notes.inputState().readOnly).toBe(false)
    notes.typeText('B 总评 1'); notes.blur()
    await actSettle(() => w.note(PAPER_B).dbContentMd === 'B 总评 1' && !w.note(PAPER_B).pending && !w.note(PAPER_B).saving && !w.note(PAPER_B).awaitingVerify, 'B 总评落库')
    expect(`${w.tab(PAPER_B).unfinalized}|${w.tab(PAPER_B).editRevision}`).toBe('true|1')
    const reroute = await w.rerouteGraph()
    expectSlots(w, 'n-a:1,n-a2:0')
    const calls = w.submitCalls()
    expect(calls.map((c) => `${c.requestId}:${c.domain}:${c.command}:${c.scopeId.join('+')}:${c.originInstance}:${c.mainResultStatus}:${c.committedVersion}:${c.deliveredSeq === null ? 'held' : 'delivered'}`).join('|'))
      .toBe([
        `1:reader:paper-note-save:${PAPER_A}:${instA}:committed:1:held`,
        `2:reader:paper-note-save:${PAPER_B}:${instB}:committed:2:delivered`,
        `3:lineage:slot-reroute:${FOLDER_ID}:${reroute.generation}:committed:3:delivered`
      ].join('|'))
    const aCall = at(calls, 0, '提交'); const bCall = at(calls, 1, '提交'); const gCall = at(calls, 2, '提交')
    expect(aCall.mainDoneSeq !== null && bCall.mainStartSeq !== null && aCall.mainDoneSeq < bCall.mainStartSeq).toBe(true)
    expect(bCall.mainDoneSeq !== null && gCall.mainStartSeq !== null && bCall.mainDoneSeq < gCall.mainStartSeq).toBe(true)
    const past = w.units('past', 'main')
    expect(past.map(unitTuple).join('|')).toBe([
      `reader|paper-note-save|${PAPER_A}|${instA}`, `reader|paper-note-save|${PAPER_B}|${instB}`,
      `lineage|slot-reroute|${FOLDER_ID}|${reroute.generation}`
    ].join('|'))
    const pastIds = past.map((u) => u.unitId)
    expect(`${pastIds.length}|${ids(w, 'past', 'projection')}|${ids(w, 'future', 'main')}|${ids(w, 'future', 'projection')}`).toBe(`3|${pastIds.join(',')}||`)
    expect(`${w.mainSnapshot().version}|${w.projectionSnapshot()?.version}|${w.acknowledgedRequestId()}|${w.acknowledgeCalls().length}|${w.nextRequestId()}`).toBe('3|3|0|0|4')

    hold.release()
    await actSettle(() => aCall.deliveredSeq !== null && w.acknowledgeCalls().length > 0 && w.acknowledgedRequestId() === 3 &&
      !w.note(PAPER_A).pending && !w.note(PAPER_A).saving && !w.note(PAPER_A).awaitingVerify, 'A 回执放行确认')
    expect(aCall.deliveredSeq !== null).toBe(true)
    const ack = at(w.acknowledgeCalls(), 0, '确认')
    expect(`${w.acknowledgedRequestId()}|${w.acknowledgeCalls().length}|${ack.requestId}|${ack.ok}`).toBe('3|1|3|true')
    expect(`${w.note(PAPER_A).contentMd}|${w.note(PAPER_A).pending}|${w.note(PAPER_A).saving}|${w.note(PAPER_A).awaitingVerify}|${w.note(PAPER_A).dbContentMd}`).toBe('A 草稿|false|false|false|A 草稿')
    expect(`${w.note(PAPER_B).contentMd}|${w.note(PAPER_B).dbContentMd}`).toBe('B 总评 1|B 总评 1')
    expect(`${w.tab(PAPER_A).unfinalized}|${w.tab(PAPER_A).editRevision}|${w.tab(PAPER_B).unfinalized}|${w.tab(PAPER_B).editRevision}`).toBe('true|1|true|1')
    expectSlots(w, 'n-a:1,n-a2:0')
    expect(`${w.mainSnapshot().version}|${w.projectionSnapshot()?.version}|${ids(w, 'past', 'main')}|${ids(w, 'past', 'projection')}|${w.activeId()}|${w.submitCalls().length}`).toBe(`3|3|${pastIds.join(',')}|${pastIds.join(',')}|${PAPER_B}|3`)
    if (mode === 'keyboard') {
      ui.pressTabKey(PAPER_A, 'Enter')
      await actSettle(() => w.activeId() === PAPER_A && w.note(PAPER_A).loaded, '回看 A 总评')
      expect(notes.value()).toBe('A 草稿')
      ui.pressTabKey(PAPER_B, 'Enter')
      await actSettle(() => w.activeId() === PAPER_B && w.note(PAPER_B).loaded, '回看 B 总评')
      expect(notes.value()).toBe('B 总评 1')
    }
    w.showGraph()
    await actSettle(() => true, '回图稳定')
    expect(`${slotSig(w, 'db')}|${slotSig(w, 'store')}|${w.mainSnapshot().version}|${ids(w, 'past', 'main')}|${ids(w, 'past', 'projection')}|${w.submitCalls().length}|${w.openPaperRequests().length}|${w.locateAnchorCalls().length}`)
      .toBe(`n-a:1,n-a2:0|n-a:1,n-a2:0|3|${pastIds.join(',')}|${pastIds.join(',')}|3|0|0`)
  })

  it('委托前延迟反序对照：主端提交序 B→图→A 与请求号/返回序不同', async () => {
    const w = W(); const instB = await w.openTab(PAPER_B); const instA = await w.openTab(PAPER_A)
    const ui = w.mountUi(); const notes = w.mountNotesPanel()
    await actSettle(() => w.note(PAPER_A).loaded, 'A 总评读就绪')
    expect(notes.inputState().readOnly).toBe(false)
    notes.typeText('A 反序 1')
    const hold = w.holdSubmit('before-main', (c) => c.command === 'paper-note-save' && c.scopeId[0] === PAPER_A)
    ui.pressTabKey(PAPER_B, 'Enter')
    const callA = await waitHold(hold, 'A 反序提交到达 before-main')
    expect(`${callA.heldAt}|${callA.mainStartSeq}|${callA.mainResultStatus}|${callA.committedVersion}|${callA.deliveredSeq}|${w.units('past').length}|${w.note(PAPER_A).dbContentMd}`).toBe('before-main|null|null|null|null|0|null')
    await actSettle(() => w.note(PAPER_B).loaded, 'B 总评读就绪')
    expect(notes.inputState().readOnly).toBe(false)
    notes.typeText('B 反序 1'); notes.blur()
    await actSettle(() => w.note(PAPER_B).dbContentMd === 'B 反序 1' && !w.note(PAPER_B).pending && !w.note(PAPER_B).saving && !w.note(PAPER_B).awaitingVerify, 'B 反序落库')
    const reroute = await w.rerouteGraph()
    expect(`${w.mainSnapshot().version}|${w.units('past').map(unitTuple).join('|')}|${w.acknowledgedRequestId()}|${w.acknowledgeCalls().length}`)
      .toBe(`2|reader|paper-note-save|${PAPER_B}|${instB}|lineage|slot-reroute|${FOLDER_ID}|${reroute.generation}|0|0`)
    hold.release()
    await actSettle(() => callA.deliveredSeq !== null && w.acknowledgeCalls().length > 0 && w.acknowledgedRequestId() === 3 &&
      !w.note(PAPER_A).pending && !w.note(PAPER_A).saving && !w.note(PAPER_A).awaitingVerify, 'A 反序回执放行')
    const calls = w.submitCalls()
    const aCall = at(calls, 0, 'A 提交'); const bCall = at(calls, 1, 'B 提交'); const gCall = at(calls, 2, '图提交')
    expect(`${w.mainSnapshot().version}|${w.projectionSnapshot()?.version}|${w.acknowledgedRequestId()}|${w.note(PAPER_A).dbContentMd}|${w.note(PAPER_B).dbContentMd}|${slotSig(w, 'db')}`)
      .toBe('3|3|3|A 反序 1|B 反序 1|n-a:1,n-a2:0')
    expect(w.units('past').map(unitTuple).join('|')).toBe([
      `reader|paper-note-save|${PAPER_B}|${instB}`, `lineage|slot-reroute|${FOLDER_ID}|${reroute.generation}`,
      `reader|paper-note-save|${PAPER_A}|${instA}`
    ].join('|'))
    expect(ids(w, 'past', 'projection')).toBe(ids(w, 'past', 'main'))
    expect(calls.map((c) => `${c.requestId}:${c.committedVersion}:${c.mainResultStatus}`).join(',')).toBe('1:3:committed,2:1:committed,3:2:committed')
    expect(aCall.deliveredSeq !== null).toBe(true)
    expect(bCall.mainDoneSeq !== null && gCall.mainStartSeq !== null && bCall.mainDoneSeq < gCall.mainStartSeq).toBe(true)
    expect(gCall.mainDoneSeq !== null && aCall.mainStartSeq !== null && gCall.mainDoneSeq < aCall.mainStartSeq).toBe(true)
    expect(`${w.acknowledgeCalls().length}|${at(w.acknowledgeCalls(), 0, '确认').requestId}`).toBe('1|3')
  })
})

describe('V03 混合历史与真关清除（P/F 三案）', () => {
  it('混合 a,b,g,c：取消不清；真关仅清 A 源实例项，B 与引用 A 的图项存活；新 A 只撤新项', async () => {
    const w = W(); const m = await seedMixed(w); const ui = w.mountUi()
    expectHistory(w, [m.ua.unitId, m.ub.unitId, m.ug.unitId, m.uc.unitId], [])
    expect(w.units('past').map(unitTuple).join('|')).toBe([
      `reader|annotation-create|${PAPER_A}|${m.instA}`, `reader|paper-note-save|${PAPER_B}|${m.instB}`,
      `lineage|slot-reroute|${FOLDER_ID}|${m.graphGen}`, `reader|annotation-comment-save|${PAPER_A}|${m.instA}`
    ].join('|'))
    expect(`${w.dbNode(NODE_A)?.paperId}|${slotSig(w, 'db')}|${slotSig(w, 'store')}|${annComment(w)}|${w.note(PAPER_B).dbContentMd}|${w.mainSnapshot().version}|${w.projectionSnapshot()?.version}`)
      .toBe(`${PAPER_A}|n-a:1,n-a2:0|n-a:1,n-a2:0|${m.annId}:A 批注 1|B 总评 1|4|4`)
    const depHit = (source: 'main' | 'projection'): boolean => {
      const deps = w.entityDepsOf(m.ug.unitId, source)
      return deps !== null && [...deps.forward, ...deps.inverse].some((k) => 'id' in k && k.kind === 'paper' && k.id === PAPER_A)
    }
    expect(`${depHit('main')}|${depHit('projection')}|${tabSig(w, PAPER_A)};${tabSig(w, PAPER_B)}`).toBe(`true|true|true|${m.instA}|true|2|${m.annId};true|${m.instB}|true|1|`)
    expect(w.submitCalls().map((c) => `${c.command}:${c.committedVersion}`).join(',')).toBe('annotation-create:1,paper-note-save:2,slot-reroute:3,annotation-comment-save:4')

    const v4 = w.mainSnapshot().version
    const before = `${annComment(w)}|${w.note(PAPER_B).dbContentMd}|${slotSig(w, 'db')}|${tabSig(w, PAPER_A)}|${tabSig(w, PAPER_B)}|${ids(w, 'past')}|${ids(w, 'future')}|${w.mainSnapshot().version}|${w.projectionSnapshot()?.version}`
    await armConfirm(w, ui, PAPER_A)
    await clickDialog('cancel', () => w.tab(PAPER_A).closingPhase === 'none', '取消关页收口')
    expect(`${ui.hasCloseDialog()}|${w.tab(PAPER_A).exists}|${w.boundaryCalls().length}|${w.evictedEvents().length}`).toBe('false|true|0|0')
    expect(`${annComment(w)}|${w.note(PAPER_B).dbContentMd}|${slotSig(w, 'db')}|${tabSig(w, PAPER_A)}|${tabSig(w, PAPER_B)}|${ids(w, 'past')}|${ids(w, 'future')}|${w.mainSnapshot().version}|${w.projectionSnapshot()?.version}`)
      .toBe(before)

    await armConfirm(w, ui, PAPER_A)
    await confirmCloseAndWait(w, PAPER_A, [m.ub.unitId, m.ug.unitId], [])
    expect(`${w.tab(PAPER_A).exists}|${w.activeId()}|${w.order().join('+')}`).toBe(`false|${PAPER_B}|${PAPER_B}`)
    const bc = at(w.boundaryCalls(), 0, '边界提交')
    expect(`${bc.paperId}|${bc.closedInstance}|${bc.domain}|${bc.generation}|${bc.result?.phase}|${bc.deliveredSeq !== null}`).toBe(`${PAPER_A}|${m.instA}|reader|${w.generation}|committed|true`)
    const ev = at(w.evictedEvents(), 0, 'evicted 事件')
    expect(`${w.boundaryCalls().length}|${w.evictedEvents().length}|${ev.generation}|${ev.version}|${w.mainSnapshot().version}|${w.projectionSnapshot()?.version}`).toBe(`1|1|${w.generation}|${v4 + 1}|${v4 + 1}|${v4 + 1}`)
    expectHistory(w, [m.ub.unitId, m.ug.unitId], [])
    expect(`${annComment(w)}|${w.note(PAPER_B).dbContentMd}|${slotSig(w, 'db')}|${w.dbNode(NODE_A)?.paperId}`).toBe(`${m.annId}:A 批注 1|B 总评 1|n-a:1,n-a2:0|${PAPER_A}`)

    w.clearLocateObservations()
    expect(await runHistoryActed(w, 'redo')).toBe(false)
    const instA2 = await w.openTab(PAPER_A)
    expect(`${instA2 === m.instA}|${w.tab(PAPER_A).annotationIds.join('+')}|${annComment(w)}|${w.openPaperRequests().filter((r) => r.paperId === PAPER_A).length}`).toBe(`false|${m.annId}|${m.annId}:A 批注 1|0`)
    w.setReaderPageMounted(true)
    await w.saveAnnotationComment(PAPER_A, m.annId, 'A′ 新批注')
    const newUnit = at(w.units('past'), 2, '新 A 单元')
    expect(`${annComment(w)}|${unitTuple(newUnit)}|${w.mainSnapshot().version}`).toBe(`${m.annId}:A′ 新批注|reader|annotation-comment-save|${PAPER_A}|${instA2}|${v4 + 2}`)
    expectHistory(w, [m.ub.unitId, m.ug.unitId, newUnit.unitId], [])
    const top = await w.reverseTop('undo')
    expect(`${top?.unitId}|${top?.command}|${top?.sourceInstance}|${top?.version}`).toBe(`${newUnit.unitId}|annotation-comment-save|${instA2}|${v4 + 2}`)
    expect(await runHistoryActed(w, 'undo')).toBe(true)
    await actSettle(() => ids(w, 'future', 'projection') === newUnit.unitId, '新 A 撤销')
    expectHistory(w, [m.ub.unitId, m.ug.unitId], [newUnit.unitId])
    expect(`${annComment(w)}|${w.tab(PAPER_A).instanceId}|${w.tab(PAPER_A).annotationIds.join('+')}|${w.mainSnapshot().version}`).toBe(`${m.annId}:A 批注 1|${instA2}|${m.annId}|${v4 + 3}`)
    const live = [...w.units('past').map((u) => u.unitId), ...w.units('future').map((u) => u.unitId)]
    expect(`${live.includes(m.ua.unitId)}|${live.includes(m.uc.unitId)}|${w.openPaperRequests().filter((r) => r.paperId === PAPER_A).length}|${w.locateAnchorCalls().filter((c) => c.paperId === PAPER_A).length}`).toBe('false|false|0|1')
  })

  it('独立 F 例：撤 c 得 [a,b,g]/[c]，关 A 后 [b,g]/[]，旧 A 历史不复活', async () => {
    const w = W(); const m = await seedMixed(w); const ui = w.mountUi()
    expect(await runHistoryActed(w, 'undo')).toBe(true)
    await actSettle(() => ids(w, 'future', 'projection') === m.uc.unitId, '撤 c 投影')
    expectHistory(w, [m.ua.unitId, m.ub.unitId, m.ug.unitId], [m.uc.unitId])
    expect(`${annComment(w)}|${w.note(PAPER_B).dbContentMd}|${slotSig(w, 'db')}|${w.mainSnapshot().version}`).toBe(`${m.annId}:|B 总评 1|n-a:1,n-a2:0|5`)
    await armConfirm(w, ui, PAPER_A)
    await confirmCloseAndWait(w, PAPER_A, [m.ub.unitId, m.ug.unitId], [])
    expectHistory(w, [m.ub.unitId, m.ug.unitId], [])
    expect(`${w.mainSnapshot().version}|${w.projectionSnapshot()?.version}|${w.tab(PAPER_A).exists}|${w.activeId()}|${w.evictedEvents().length}`).toBe(`6|6|false|${PAPER_B}|1`)
    expect(`${annComment(w)}|${w.note(PAPER_B).dbContentMd}|${slotSig(w, 'db')}|${at(w.boundaryCalls(), 0, '边界提交').closedInstance}`).toBe(`${m.annId}:|B 总评 1|n-a:1,n-a2:0|${m.instA}`)
    w.clearLocateObservations()
    const submits = w.submitCalls().length
    expect(await runHistoryActed(w, 'redo')).toBe(false)
    const live = [...w.units('past').map((u) => u.unitId), ...w.units('future').map((u) => u.unitId)]
    expect(`${w.submitCalls().length === submits}|${live.includes(m.ua.unitId)}|${live.includes(m.uc.unitId)}|${w.openPaperRequests().filter((r) => r.paperId === PAPER_A).length}`).toBe('true|false|false|0')
  })

  it('混合幸存侧：图不可见不跳撤 b；撤 c/g/b 关 A 得 []/[b,g]，按 F 重做且旧 A 不打开', async () => {
    const w = W(); const m = await seedMixed(w); const ui = w.mountUi()
    expect(await runHistoryActed(w, 'undo')).toBe(true)
    await actSettle(() => ids(w, 'future', 'projection') === m.uc.unitId, '撤 c')
    expectHistory(w, [m.ua.unitId, m.ub.unitId, m.ug.unitId], [m.uc.unitId])
    expect(`${annComment(w)}|${w.note(PAPER_B).dbContentMd}|${slotSig(w, 'db')}`).toBe(`${m.annId}:|B 总评 1|n-a:1,n-a2:0`)

    lineagePageUnmounted(); w.showGraph()
    const submitsHidden = w.submitCalls().length
    expect(`${ui.toolbarDisabled('reader', 'undo')}|${ui.toolbarDisabled('lineage', 'undo')}`).toBe('true|true')
    await pressGlobalKeyAndWait(w, () => ui.pressUndoKey(), '隐藏图撤销键拒绝')
    const hiddenUndoOk = await runHistoryActed(w, 'undo')
    expect(`${w.submitCalls().length === submitsHidden}|${hiddenUndoOk}|${ids(w, 'past')}|${ids(w, 'future')}|${slotSig(w, 'db')}|${w.note(PAPER_B).dbContentMd}`)
      .toBe(`true|false|${[m.ua.unitId, m.ub.unitId, m.ug.unitId].join(',')}|${m.uc.unitId}|n-a:1,n-a2:0|B 总评 1`)

    lineagePageMounted(); w.showGraph()
    expect(ui.toolbarDisabled('reader', 'undo')).toBe(false)
    const undoGPast = [m.ua.unitId, m.ub.unitId].join(','); const undoGFuture = [m.ug.unitId, m.uc.unitId].join(',')
    ui.clickToolbar('reader', 'undo')
    await actSettle(() => ids(w, 'past', 'main') === undoGPast && ids(w, 'past', 'projection') === undoGPast &&
      ids(w, 'future', 'main') === undoGFuture && ids(w, 'future', 'projection') === undoGFuture &&
      slotSig(w, 'db') === 'n-a:0,n-a2:1' && slotSig(w, 'store') === 'n-a:0,n-a2:1', '回图撤 g')
    expectHistory(w, [m.ua.unitId, m.ub.unitId], [m.ug.unitId, m.uc.unitId])
    expect(w.mainSnapshot().version).toBe(6)
    expect(await runHistoryActed(w, 'undo')).toBe(true)
    await actSettle(() => ids(w, 'past', 'projection') === m.ua.unitId, '撤 b')
    expectHistory(w, [m.ua.unitId], [m.ub.unitId, m.ug.unitId, m.uc.unitId])
    expect(`${w.note(PAPER_B).dbContentMd}|${w.mainSnapshot().version}`).toBe('|7')

    await armConfirm(w, ui, PAPER_A)
    await confirmCloseAndWait(w, PAPER_A, [], [m.ub.unitId, m.ug.unitId])
    expectHistory(w, [], [m.ub.unitId, m.ug.unitId])
    expect(`${w.mainSnapshot().version}|${annComment(w)}|${w.note(PAPER_B).dbContentMd}|${slotSig(w, 'db')}|${w.tab(PAPER_A).exists}|${w.activeId()}|${at(w.boundaryCalls(), 0, '边界提交').closedInstance}`)
      .toBe(`8|${m.annId}:||n-a:0,n-a2:1|false|${PAPER_B}|${m.instA}`)

    w.clearLocateObservations()
    expect(await runHistoryActed(w, 'redo')).toBe(true)
    await actSettle(() => ids(w, 'past', 'projection') === m.ub.unitId, '重做 b')
    expectHistory(w, [m.ub.unitId], [m.ug.unitId])
    expect(`${w.note(PAPER_B).dbContentMd}|${w.mainSnapshot().version}`).toBe('B 总评 1|9')
    lineagePageUnmounted(); w.showGraph()
    const submitsRedoHidden = w.submitCalls().length
    expect(`${ui.toolbarDisabled('reader', 'redo')}|${ui.toolbarDisabled('lineage', 'redo')}`).toBe('true|true')
    await pressGlobalKeyAndWait(w, () => { ui.pressRedoShiftKey(); ui.pressRedoYKey() }, '隐藏图重做键拒绝')
    const hiddenRedoOk = await runHistoryActed(w, 'redo')
    expect(`${w.submitCalls().length === submitsRedoHidden}|${hiddenRedoOk}|${ids(w, 'past')}|${ids(w, 'future')}|${slotSig(w, 'db')}`)
      .toBe(`true|false|${m.ub.unitId}|${m.ug.unitId}|n-a:0,n-a2:1`)
    lineagePageMounted(); w.showGraph()
    expect(ui.toolbarDisabled('lineage', 'redo')).toBe(false)
    const redoGPast = [m.ub.unitId, m.ug.unitId].join(',')
    ui.clickToolbar('lineage', 'redo')
    await actSettle(() => ids(w, 'past', 'main') === redoGPast && ids(w, 'past', 'projection') === redoGPast &&
      ids(w, 'future', 'main') === '' && ids(w, 'future', 'projection') === '' &&
      slotSig(w, 'db') === 'n-a:1,n-a2:0' && slotSig(w, 'store') === 'n-a:1,n-a2:0', '重做 g')
    expectHistory(w, [m.ub.unitId, m.ug.unitId], [])
    expect(`${w.mainSnapshot().version}|${w.openPaperRequests().filter((r) => r.paperId === PAPER_A).length}`).toBe('10|0')

    const instA2 = await w.openTab(PAPER_A)
    expect(`${instA2 === m.instA}|${w.tab(PAPER_A).annotationIds.join('+')}|${annComment(w)}`).toBe(`false|${m.annId}|${m.annId}:`)
    w.setReaderPageMounted(true)
    await w.writePaperNote(PAPER_A, 'A′ 新总评')
    const newUnit = at(w.units('past'), 2, '新 A 单元')
    expect(`${w.note(PAPER_A).dbContentMd}|${unitTuple(newUnit)}`).toBe(`A′ 新总评|reader|paper-note-save|${PAPER_A}|${instA2}`)
    expectHistory(w, [m.ub.unitId, m.ug.unitId, newUnit.unitId], [])
    const top = await w.reverseTop('undo')
    expect(`${top?.unitId}|${top?.sourceInstance}|${top?.version}|${w.mainSnapshot().version}`).toBe(`${newUnit.unitId}|${instA2}|11|11`)
    expect(await runHistoryActed(w, 'undo')).toBe(true)
    await actSettle(() => ids(w, 'future', 'projection') === newUnit.unitId, '新 A 撤销')
    expectHistory(w, [m.ub.unitId, m.ug.unitId], [newUnit.unitId])
    expect(`${w.note(PAPER_A).dbContentMd}|${w.tab(PAPER_A).instanceId}|${w.openPaperRequests().filter((r) => r.paperId === PAPER_A).length}|${w.locateAnchorCalls().filter((c) => c.paperId === PAPER_A).length}`)
      .toBe(`|${instA2}|0|1`)
    const live = [...w.units('past').map((u) => u.unitId), ...w.units('future').map((u) => u.unitId)]
    const nextTop = await w.reverseTop('undo')
    expect(`${live.includes(m.ua.unitId)}|${live.includes(m.uc.unitId)}|${nextTop?.unitId}|${w.mainSnapshot().version}`).toBe(`false|false|${m.ug.unitId}|12`)
  })
})

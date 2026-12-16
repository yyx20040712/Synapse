// @vitest-environment jsdom
/**
 * Task 5/DH §3D 起步/读顶冻结竞态：真实 UI 已在 confirm 时按框外 Ctrl+Z，延迟
 * 真实读顶、用户点取消后放行，按键仍按起步快照拒绝且零占号；解冻后再按恢复
 * 真实可写。另核起步正常、读顶中进确认同样按现时相位拒绝。只用 D 夹具真实
 * SQLite/桥/组件与读顶快照闸，不改写 store。
 */
import {
  setupReaderScopeWorld, PAPER_A, type HoldHandle, type ReaderScopeWorld, type SnapshotCallRecord
} from './reader-scope-world'
import { afterEach, describe, expect, it } from 'vitest'
import { peekGlobalHistorySurfaceFlight } from '../../../src/renderer/app/topic-history/global-history-surface'

let world: ReaderScopeWorld | null = null
afterEach(async () => { await world?.dispose(); world = null })
function unitIds(w: ReaderScopeWorld, side: 'past' | 'future', source: 'main' | 'projection'): string {
  return w.units(side, source).map((u) => u.unitId).join(',')
}
function stateOf(w: ReaderScopeWorld) {
  const tab = w.tab(PAPER_A)
  const main = w.mainSnapshot()
  return {
    req: w.nextRequestId() ?? -1, mainVersion: main.version, projVersion: w.projectionSnapshot()?.version ?? -1,
    pastMain: unitIds(w, 'past', 'main'), futureMain: unitIds(w, 'future', 'main'),
    pastProj: unitIds(w, 'past', 'projection'), futureProj: unitIds(w, 'future', 'projection'),
    storeAnno: w.annotationIds(PAPER_A, 'store').join(','), dbAnno: w.annotationIds(PAPER_A, 'db').join(','),
    reverse: w.reverseSubmits().length, boundary: w.boundaryCalls().length, evicted: w.evictedEvents().length,
    locate: w.locateAnchorCalls().length, open: w.openPaperRequests().length,
    active: w.activeId() ?? '', phase: tab.closingPhase, exists: tab.exists,
    instance: tab.instanceId ?? '', revision: tab.editRevision, unfinalized: tab.unfinalized
  }
}
type State = ReturnType<typeof stateOf>
function stableOf(s: State): string {
  return [
    s.mainVersion, s.projVersion, s.pastMain, s.futureMain, s.pastProj, s.futureProj,
    s.storeAnno, s.dbAnno, s.reverse, s.boundary, s.evicted, s.locate, s.open,
    s.active, s.exists, s.instance, s.revision, s.unfinalized
  ].join('|')
}
async function openReadyA(w: ReaderScopeWorld) {
  const inst = await w.openTab(PAPER_A)
  const created = await w.createAnnotation(PAPER_A)
  const unitId = w.units('past')[0]?.unitId ?? ''
  const ui = w.mountUi()
  return { inst, created, unitId, ui }
}
async function takeSnapshot(w: ReaderScopeWorld, hold: HoldHandle<SnapshotCallRecord>, label: string): Promise<SnapshotCallRecord> {
  await w.settle(200)
  if (!hold.matched()) throw new Error(`读顶快照闸未命中：${label}`)
  return await hold.reached
}
async function waitUndoDelivered(w: ReaderScopeWorld, label: string): Promise<void> {
  await w.settle(200)
  await w.waitFor(() => w.reverseSubmits().length === 1 && w.reverseSubmits()[0]!.deliveredSeq !== null, label, 800)
}
async function assertUndoState(w: ReaderScopeWorld, inst: string, unitId: string, reqBefore: number, preRevision: number, preVersion: number): Promise<void> {
  const call = w.reverseSubmits()[0]
  const after = stateOf(w)
  expect.soft([call?.kind, call?.direction, call?.originInstance, call?.requestId, call?.deliveredSeq !== null, call?.mainResultStatus].join('|'))
    .toBe(`reverse|undo|${inst}|${reqBefore}|true|committed`)
  expect.soft(after.req).toBe(reqBefore + 1)
  expect.soft([after.mainVersion === preVersion + 1, after.projVersion === after.mainVersion, after.pastMain, after.futureMain, after.pastProj, after.futureProj].join('|'))
    .toBe(`true|true||${unitId}||${unitId}`)
  expect.soft([after.storeAnno, after.dbAnno, w.repos.annotations.listByPaper(PAPER_A).length, after.phase, after.exists, after.instance, after.unfinalized, after.revision === preRevision + 1].join('|'))
    .toBe(`||0|none|true|${inst}|true|true`)
  expect.soft(after.active).toBe(PAPER_A)
}

describe('§3D 起步/读顶冻结竞态', () => {
  it('起步 confirm→读顶中取消：框外 Ctrl+Z 仍拒绝且零占号；解冻后再按可撤销', async () => {
    const w = await setupReaderScopeWorld(); world = w
    const { inst, created, unitId, ui } = await openReadyA(w)
    ui.clickClose(PAPER_A)
    await w.settle(200)
    const pre = stateOf(w)
    const dialogBefore = ui.hasCloseDialog()
    const hold = w.holdSnapshot()
    ui.pressUndoKey()
    const snap = await takeSnapshot(w, hold, '起步 confirm')
    const held = stateOf(w)
    ui.cancelClose()
    await w.settle(200)
    const canceled = stateOf(w)
    const canceledDialog = ui.hasCloseDialog()
    const stillHeld = snap.deliveredSeq === null
    hold.release()
    await w.settle(200)
    const rejected = stateOf(w)
    const rejectFlight = peekGlobalHistorySurfaceFlight() === null
    expect.soft([pre.phase, dialogBefore].join('|')).toBe('confirm|true')
    expect.soft([snap.held, snap.status, snap.generation === w.generation, stillHeld].join('|')).toBe('true|active|true|true')
    expect.soft([held.phase, held.req, held.reverse, stableOf(held) === stableOf(pre)].join('|')).toBe(`confirm|${pre.req}|0|true`)
    expect.soft([canceled.phase, canceled.exists, canceledDialog, canceled.req, canceled.reverse, stableOf(canceled) === stableOf(pre)].join('|'))
      .toBe(`none|true|false|${pre.req}|0|true`)
    expect.soft(rejectFlight).toBe(true)
    expect.soft(rejected.req).toBe(pre.req)
    expect.soft([rejected.phase, rejected.exists, rejected.active, stableOf(rejected) === stableOf(pre)].join('|')).toBe(`none|true|${PAPER_A}|true`)
    expect.soft([rejected.storeAnno, rejected.dbAnno].join('|')).toBe(`${created.id}|${created.id}`)
    ui.pressUndoKey()
    await waitUndoDelivered(w, '解冻后撤销交付')
    await assertUndoState(w, inst, unitId, pre.req, pre.revision, pre.mainVersion)
  })

  it('起步正常→读顶中进 confirm：框外 Ctrl+Z 仍拒绝且零占号；取消后再按可撤销', async () => {
    const w = await setupReaderScopeWorld(); world = w
    const { inst, created, unitId, ui } = await openReadyA(w)
    const pre = stateOf(w)
    const hold = w.holdSnapshot()
    ui.pressUndoKey()
    const snap = await takeSnapshot(w, hold, '起步正常')
    ui.clickClose(PAPER_A)
    await w.settle(200)
    const confirmed = stateOf(w)
    const dialogConfirm = ui.hasCloseDialog()
    const stillHeld = snap.deliveredSeq === null
    hold.release()
    await w.settle(200)
    const rejected = stateOf(w)
    const rejectDialog = ui.hasCloseDialog()
    const rejectFlight = peekGlobalHistorySurfaceFlight() === null
    expect.soft([pre.phase, pre.instance].join('|')).toBe(`none|${inst}`)
    expect.soft([snap.held, snap.status, snap.generation === w.generation, stillHeld].join('|')).toBe('true|active|true|true')
    expect.soft([confirmed.phase, dialogConfirm, confirmed.req, confirmed.reverse, stableOf(confirmed) === stableOf(pre)].join('|'))
      .toBe(`confirm|true|${pre.req}|0|true`)
    expect.soft(rejectFlight).toBe(true)
    expect.soft(rejected.req).toBe(pre.req)
    expect.soft([rejected.phase, rejected.exists, rejectDialog, rejected.active, stableOf(rejected) === stableOf(pre)].join('|'))
      .toBe(`confirm|true|true|${PAPER_A}|true`)
    expect.soft([rejected.storeAnno, rejected.dbAnno].join('|')).toBe(`${created.id}|${created.id}`)
    ui.cancelClose()
    await w.settle(200)
    const canceled = stateOf(w)
    const canceledDialog = ui.hasCloseDialog()
    expect.soft([canceled.phase, canceledDialog, stableOf(canceled) === stableOf(pre)].join('|')).toBe('none|false|true')
    ui.pressUndoKey()
    await waitUndoDelivered(w, '取消确认后撤销交付')
    await assertUndoState(w, inst, unitId, pre.req, pre.revision, pre.mainVersion)
  })
})

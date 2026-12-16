/**
 * Task 5 J V04 普通真窗旅程（reader-scope-journey.spec 独立入口调用）：
 * 保存期间迟到输入不被旧回执清稿/清 U；保存后框外撤重（工具栏与全局键）真实落库并
 * 重新标 U/r（R21 灰点提示）；撤后再保存保留统一 F 可重做；R08 关闭确认取消零清理、
 * 关闭后按实例清 A 两侧、重开读已存总评且旧撤销不可用。全部走真实 UI 与已提交观测。
 */
import { expect, type ElectronApplication, type Page } from '@playwright/test'
import {
  installTopicGate,
  releaseTopicGate,
  topicGateTrace,
  waitForTopicGateEvent
} from './topic-submit-gate'
import {
  pressReaderRedoAltKey,
  pressReaderUndoKey,
  readerRedoButton,
  readerUndoButton
} from './w11-t-history-controls'
import {
  PAPER_A,
  PDF_TEXT_A,
  TITLE_A,
  closeTab,
  dirtyDot,
  expectCloseConfirmDialog,
  expectDirtyDotHint,
  expectHistory,
  focusReaderToolbar,
  noteBody,
  openFromLibrary,
  openNotesPanel,
  readNoteRow,
  readScopeSnapshot,
  scopeBoundaryReceives,
  scopeBoundaryReturns,
  tabOf,
  waitForGateEvent
} from './reader-scope-fixture'

/** 单例 V04 旅程；调用方负责 finally 内 closeScopeCase(app)。 */
export async function runV04Journey(app: ElectronApplication, win: Page, userData: string): Promise<void> {
  await installTopicGate(app, { holdReplyOps: ['paper-note-save'] })
  await openFromLibrary(win, TITLE_A, PDF_TEXT_A)
  await openNotesPanel(win)
  const body = noteBody(win)
  const saveBtn = win.getByTestId('reader-toolbar-save')
  const N1 = '范围旅程总评一'
  const N2 = '范围旅程总评二'
  await expect(dirtyDot(win, TITLE_A)).toHaveCount(0)
  await body.fill(N1)
  await expect(dirtyDot(win, TITLE_A)).toHaveCount(1)
  await expect(saveBtn).toBeEnabled()
  await saveBtn.click()
  // 保存期间继续输入：首笔真实提交后回执被扣，此时输入新稿
  const held = await waitForTopicGateEvent(app, 'hold-reply', 'paper-note-save')
  expect(held.ch).toBe('submit')
  expect(held.paper).toBe(PAPER_A)
  expect(held.status).toBe('committed')
  expect(held.cv).toBe(1)
  await body.fill(N2)
  await expect(body).toHaveValue(N2)
  await expect(dirtyDot(win, TITLE_A)).toHaveCount(1)
  expect((await readNoteRow(userData, PAPER_A))?.contentMd).toBe(N1)
  // 放行旧回执：旧结果不清新稿/新 U；新稿由其自身的真实提交落库
  await releaseTopicGate(app, 'reply:paper-note-save')
  await waitForGateEvent(app, (e) =>
    e.where === 'return' && e.ch === 'submit' && e.id === held.id && e.unit === held.unit)
  await expect.poll(async () => (await readNoteRow(userData, PAPER_A))?.contentMd ?? null, { timeout: 15_000 })
    .toBe(N2)
  await expect(saveBtn).toBeEnabled({ timeout: 15_000 })
  const afterLate = await expectHistory(win, {
    past: ['reader/paper-note-save', 'reader/paper-note-save'], future: [], version: 2
  })
  expect(afterLate.past[0]!.unitId).not.toBe(afterLate.past[1]!.unitId)
  const noteResults = (await topicGateTrace(app)).filter((e) =>
    e.ch === 'submit' && e.where === 'result' && e.op === 'paper-note-save' && e.paper === PAPER_A)
  expect(noteResults.map((e) => e.cv)).toEqual([1, 2])
  await expect(body).toHaveValue(N2)
  await expect(dirtyDot(win, TITLE_A)).toHaveCount(1)
  const rowN2 = await readNoteRow(userData, PAPER_A)
  // 再次主动保存（无新编辑）：清 U 灰点、不造新单元
  await saveBtn.click()
  await expect(dirtyDot(win, TITLE_A)).toHaveCount(0, { timeout: 10_000 })
  const savedSnap = await readScopeSnapshot(win)
  expect(savedSnap.version).toBe(2)
  expect(savedSnap.past.map((u) => u.unitId)).toEqual(afterLate.past.map((u) => u.unitId))
  // 框外工具栏撤销：逆写回 N1（同 id 行）；U/r 重新置位，灰点提示同源
  await focusReaderToolbar(win)
  await expect(body).not.toBeFocused()
  await readerUndoButton(win).click()
  await expect(body).toHaveValue(N1, { timeout: 10_000 })
  await expect.poll(async () => (await readNoteRow(userData, PAPER_A))?.contentMd ?? null, { timeout: 10_000 })
    .toBe(N1)
  const afterUndo = await expectHistory(win, {
    past: ['reader/paper-note-save'], future: ['reader/paper-note-save'], version: 3
  })
  expect(afterUndo.past[0]!.unitId).toBe(afterLate.past[0]!.unitId)
  expect(afterUndo.future[0]!.unitId).toBe(afterLate.past[1]!.unitId)
  expect((await readNoteRow(userData, PAPER_A))?.id).toBe(rowN2?.id)
  await expect(dirtyDot(win, TITLE_A)).toHaveCount(1, { timeout: 10_000 })
  await expectDirtyDotHint(win, TITLE_A)
  // 框外全局重做（Ctrl+Y）写回 N2
  await focusReaderToolbar(win)
  await pressReaderRedoAltKey(win)
  await expect(body).toHaveValue(N2, { timeout: 10_000 })
  await expect.poll(async () => (await readNoteRow(userData, PAPER_A))?.contentMd ?? null, { timeout: 10_000 })
    .toBe(N2)
  await expectHistory(win, {
    past: ['reader/paper-note-save', 'reader/paper-note-save'], future: [], version: 4
  })
  await expect(dirtyDot(win, TITLE_A)).toHaveCount(1)
  // 框外全局撤销（Ctrl+Z）回 N1；再主动保存只清灰点/局部 redo，统一 F 仍可重做
  await focusReaderToolbar(win)
  await pressReaderUndoKey(win)
  await expect(body).toHaveValue(N1, { timeout: 10_000 })
  await expect.poll(async () => (await readNoteRow(userData, PAPER_A))?.contentMd ?? null, { timeout: 10_000 })
    .toBe(N1)
  await expectHistory(win, {
    past: ['reader/paper-note-save'], future: ['reader/paper-note-save'], version: 5
  })
  await expect(saveBtn).toBeEnabled({ timeout: 10_000 })
  await saveBtn.click()
  await expect(dirtyDot(win, TITLE_A)).toHaveCount(0, { timeout: 10_000 })
  const savedKeepF = await readScopeSnapshot(win)
  expect(savedKeepF.version).toBe(5)
  expect(savedKeepF.past.map((u) => u.unitId)).toEqual([afterLate.past[0]!.unitId])
  expect(savedKeepF.future.map((u) => u.unitId)).toEqual([afterLate.past[1]!.unitId])
  // 工具栏重做：F 保留可重做，写回 N2 并重新标 U
  await expect(readerRedoButton(win)).toBeEnabled({ timeout: 5_000 })
  await readerRedoButton(win).click()
  await expect(body).toHaveValue(N2, { timeout: 10_000 })
  await expect.poll(async () => (await readNoteRow(userData, PAPER_A))?.contentMd ?? null, { timeout: 10_000 })
    .toBe(N2)
  await expectHistory(win, {
    past: ['reader/paper-note-save', 'reader/paper-note-save'], future: [], version: 6
  })
  await expect(dirtyDot(win, TITLE_A)).toHaveCount(1)
  // 关闭确认框 R08 新文案/按钮：取消零清理零边界；关闭后清 A 两侧、重开读 N2 且无旧史
  await closeTab(win, TITLE_A)
  const confirmCancel = await expectCloseConfirmDialog(win)
  const beforeCancel = await readScopeSnapshot(win)
  await confirmCancel.cancel.click()
  await expect(win.getByRole('dialog')).toHaveCount(0)
  await expect(tabOf(win, TITLE_A)).toBeVisible()
  await expect(dirtyDot(win, TITLE_A)).toHaveCount(1)
  expect(await scopeBoundaryReceives(app)).toBe(0)
  const afterCancel = await readScopeSnapshot(win)
  expect(afterCancel.version).toBe(beforeCancel.version)
  expect(afterCancel.past.map((u) => u.unitId)).toEqual(beforeCancel.past.map((u) => u.unitId))
  expect(afterCancel.future).toEqual(beforeCancel.future)
  expect((await readNoteRow(userData, PAPER_A))?.contentMd).toBe(N2)
  await closeTab(win, TITLE_A)
  const confirmClose = await expectCloseConfirmDialog(win)
  await confirmClose.close.click()
  await expect(tabOf(win, TITLE_A)).toHaveCount(0)
  await expect.poll(() => scopeBoundaryReturns(app), { timeout: 10_000 }).toBe(1)
  await expectHistory(win, { past: [], future: [], version: 7 })
  expect((await readNoteRow(userData, PAPER_A))?.contentMd).toBe(N2)
  await openFromLibrary(win, TITLE_A, PDF_TEXT_A)
  await expect(tabOf(win, TITLE_A)).toBeVisible({ timeout: 10_000 })
  await openNotesPanel(win)
  await expect(noteBody(win)).toHaveValue(N2)
  await expect(dirtyDot(win, TITLE_A)).toHaveCount(0)
  const reopened = await readScopeSnapshot(win)
  expect(reopened.past).toEqual([])
  expect(reopened.future).toEqual([])
  await expect(readerUndoButton(win)).toBeDisabled({ timeout: 5_000 })
  await expect(readerRedoButton(win)).toBeDisabled()
}

/**
 * Task 5 J 普通真窗新增旅程（V02/V03/V04）：
 * - 只走 e2e-env 常规启动与真实 UI 路径（划注/总评/拖卡/批注/主动保存/框外撤重/
 *   关闭确认），不调用历史专用 launcher、不预写 store、不造业务行；
 * - 每条独立例使用独立测试库；V02 用 topic-submit-gate 的 holdReplyOps 扣 A 的
 *   paper-note-save 已提交回执，待 B 与图真实提交后才放行，核对确认前缀与顺序；
 * - V03 覆盖 a/b/g/c 混合序、取消零清理、真关按实例只清 A、F 分支重做与混合幸存侧；
 * - V04 覆盖保存期间迟到输入、保存后框外撤重（工具栏与全局键）、R21 灰点与 R08
 *   关闭确认取消/关闭及重开。目标红点尽量置于核心路径证据之后。
 */
import { test, expect, type Page } from '@playwright/test'
import {
  installTopicGate,
  releaseTopicGate,
  topicGateTrace,
  waitForTopicGateEvent
} from './helpers/topic-submit-gate'
import { dragCardOntoCard } from './helpers/w8-graph-gestures'
import {
  lineageUndoButton,
  pressReaderUndoKey,
  readerRedoButton,
  readerUndoButton
} from './helpers/w11-t-history-controls'
import {
  PAPER_A,
  PAPER_B,
  PDF_TEXT_A,
  PDF_TEXT_B,
  TITLE_A,
  TITLE_B,
  clickTab,
  closeScopeCase,
  closeTab,
  dirtyDot,
  expectCloseConfirmDialog,
  expectDirtyDotHint,
  expectHistory,
  focusReaderToolbar,
  noteBody,
  openFromLibrary,
  openNotesPanel,
  openScopeCase,
  readAnnotationRows,
  readCardTitles,
  readNodeRow,
  readNoteRow,
  readScopeSnapshot,
  scopeBoundaryReceives,
  scopeBoundaryReturns,
  tabOf,
  waitForGateEvent
} from './helpers/reader-scope-fixture'
import { buildMixedHistory, COMMENT_C, NOTE_B } from './helpers/reader-scope-mixed'
import { runV04Journey } from './helpers/reader-scope-v04'
import { expectNoteSaved } from './helpers/save-feedback'

/** 主端权威确认前缀只读面（start 只读当前绑定会话的 acknowledgedRequestId）。 */
async function readAcknowledgedRequestId(win: Page): Promise<number> {
  return await win.evaluate(async () => {
    const api = window.apiHistoryIsolation
    if (api === undefined) throw new Error('课题历史桥缺失')
    const started = await api.start()
    if (!started.ok) throw new Error(started.error.message)
    return started.data.acknowledgedRequestId
  })
}

test('V02 普通真窗：A 总评回执未交付时切 B 与同夹拖卡，放行后无迟到覆盖', async () => {
  const { app, win, userData } = await openScopeCase()
  try {
    await installTopicGate(app, { holdReplyOps: ['paper-note-save'] })
    // 先开 B 再开 A：A 活动且两标签在场；切 B 即真实离场收口（不等 1.5s 停笔）
    await openFromLibrary(win, TITLE_B, PDF_TEXT_B)
    await openFromLibrary(win, TITLE_A, PDF_TEXT_A)
    await openNotesPanel(win)
    await expect(noteBody(win)).toHaveValue('')
    await expect(dirtyDot(win, TITLE_A)).toHaveCount(0)
    const NOTE_A = '范围旅程甲总评'
    const NOTE_B_TEXT = '范围旅程乙实字'
    await noteBody(win).fill(NOTE_A)
    await expect(dirtyDot(win, TITLE_A)).toHaveCount(1)
    const tabB = tabOf(win, TITLE_B)
    await tabB.scrollIntoViewIfNeeded()
    await tabB.click()
    await expect(tabB).toHaveAttribute('aria-selected', 'true')
    // 首笔 paper-note-save 已主端提交、回执交付被扣：核实确属 A 且 committed
    const held = await waitForTopicGateEvent(app, 'hold-reply', 'paper-note-save')
    expect(held.ch).toBe('submit')
    expect(held.paper).toBe(PAPER_A)
    expect(held.status).toBe('committed')
    expect(held.cv).toBe(1)
    expect(held.origin).toBeTruthy()
    await expect.poll(async () => (await readNoteRow(userData, PAPER_A))?.contentMd ?? null, { timeout: 10_000 })
      .toBe(NOTE_A)
    // 扣回执期间 B 真实可编辑保存（Ctrl+S 本篇保存）
    await expect(win.getByText(PDF_TEXT_B).first()).toBeVisible({ timeout: 20_000 })
    // B 首读只等 B 面板自身（原文为空）——不等 A
    await openNotesPanel(win, '')
    const panelB = win.getByTestId('reader-notes-panel')
    const saveBtn = win.getByTestId('reader-toolbar-save')
    await noteBody(win).fill(NOTE_B_TEXT)
    await expect(noteBody(win)).toHaveValue(NOTE_B_TEXT)
    await expect(panelB.getByText('未保存', { exact: true })).toBeVisible({ timeout: 5_000 })
    await expect(saveBtn).toBeEnabled()
    await noteBody(win).press('Control+s')
    const bResult = await waitForGateEvent(app, (e) =>
      e.ch === 'submit' && e.where === 'result' && e.op === 'paper-note-save' &&
      e.paper === PAPER_B && e.status === 'committed')
    expect(bResult.cv).toBe(2)
    expect(bResult.origin).toBeTruthy()
    // B 独立主动确认：同编号真实 return 已交付（非只看 committed/库）＋真实保存态与灰点
    const bReturn = await waitForGateEvent(app, (e) =>
      e.ch === 'submit' && e.where === 'return' && e.id === bResult.id && e.unit === bResult.unit)
    expect(bReturn.status).toBe('committed')
    expect(bReturn.cv).toBe(2)
    expect(bReturn.paper).toBe(PAPER_B)
    expect(bReturn.gen).toBe(bResult.gen)
    expect(bReturn.origin).toBe(bResult.origin)
    // [UX6-A/R21] 成功无文字：B 的落定只取 B 面板自身 IO 位 saved 且静默（不等 A——
    // A 的回执仍被扣）；真实写由下方按篇读回
    await expectNoteSaved(panelB, 10_000)
    await expect(panelB.getByText('未保存', { exact: true })).toHaveCount(0)
    // 工具栏保存钮的态呈现=SaveStateButton/deriveSaveButtonView（saved=secondary＋disabled）；
    // 其 title/aria-label 恒载范围名「定稿本篇」，不拿 title 当状态源
    await expect(saveBtn).toBeDisabled()
    await expect(saveBtn).toHaveClass(/syn-btn-secondary/)
    await expect.poll(async () => (await readNoteRow(userData, PAPER_B))?.contentMd ?? null, { timeout: 10_000 })
      .toBe(NOTE_B_TEXT)
    // 切图与放行 A 前：B 已主动确认（灰点 0），A 仍未确认（灰点 1）
    await expect(dirtyDot(win, TITLE_B)).toHaveCount(0)
    await expect(dirtyDot(win, TITLE_A)).toHaveCount(1)
    // 同夹原图真实拖卡（A 落 B 右半→卡序 [B, A]，两节点槽位 0/1）
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: TITLE_A })).toBeVisible({ timeout: 10_000 })
    await dragCardOntoCard(win, TITLE_A, TITLE_B, 0.75)
    await expect.poll(() => readCardTitles(win), { timeout: 10_000 }).toEqual([TITLE_B, TITLE_A])
    await expect.poll(async () => (await readNodeRow(userData, TITLE_A))?.slot ?? null, { timeout: 10_000 }).toBe(1)
    await expect.poll(async () => (await readNodeRow(userData, TITLE_B))?.slot ?? null, { timeout: 10_000 }).toBe(0)
    expect((await readNodeRow(userData, TITLE_A))?.folderId).toBe((await readNodeRow(userData, TITLE_B))?.folderId)
    const gResult = await waitForGateEvent(app, (e) =>
      e.ch === 'submit' && e.where === 'result' && e.op === 'slot-reroute' && e.status === 'committed')
    expect(gResult.cv).toBe(3)
    expect(gResult.origin).toBeTruthy()
    // 放行前：A 回执仍扣（无 return）、缺 1 的确认前缀尚未推进（没越号）；主端顺序按真实提交
    expect(await readAcknowledgedRequestId(win), 'A 回执未交付期间确认前缀不得越过缺号').toBe(0)
    const beforeRelease = await topicGateTrace(app)
    expect(beforeRelease.some((e) =>
      e.where === 'return' && e.ch === 'submit' && e.id === held.id && e.unit === held.unit)).toBe(false)
    expect(beforeRelease.filter((e) => e.ch === 'acknowledge' && e.where === 'receive')).toHaveLength(0)
    const snapBefore = await readScopeSnapshot(win)
    expect(snapBefore.version).toBe(3)
    expect(snapBefore.past.map((u) => u.unitId)).toEqual([held.unit, bResult.unit, gResult.unit])
    expect(snapBefore.past.map((u) => `${u.domain}/${u.command}`)).toEqual([
      'reader/paper-note-save', 'reader/paper-note-save', 'lineage/slot-reroute'
    ])
    expect(snapBefore.past[0]!.scopeId).toEqual([PAPER_A])
    expect(snapBefore.past[1]!.scopeId).toEqual([PAPER_B])
    expect(snapBefore.past[2]!.scopeId).toHaveLength(1)
    expect(snapBefore.past[0]!.sourceInstance).toBe(held.origin)
    expect(snapBefore.past[1]!.sourceInstance).toBe(bResult.origin)
    expect(snapBefore.past[2]!.sourceInstance).toBe(gResult.origin)
    expect(snapBefore.past[0]!.sourceInstance).not.toBe(snapBefore.past[1]!.sourceInstance)
    expect(snapBefore.future).toEqual([])
    const maxId = Math.max(...beforeRelease
      .filter((e) => e.ch === 'submit' && typeof e.id === 'number')
      .map((e) => e.id as number))
    // B 与图实际提交之后才放行 A 旧回执：先核 submit 真实 return 可观察字段
    await releaseTopicGate(app, 'reply:paper-note-save')
    const aReturn = await waitForGateEvent(app, (e) =>
      e.where === 'return' && e.ch === 'submit' && e.id === held.id && e.unit === held.unit)
    expect(aReturn.status).toBe('committed')
    expect(aReturn.cv).toBe(1)
    expect(aReturn.paper).toBe(PAPER_A)
    expect(aReturn.gen).toBe(held.gen)
    expect(aReturn.origin).toBe(held.origin)
    // ack 真实成功：gate 不记内部 {ok} 布尔（只记通道/号/代等可观察字段），故先核 ack
    // return 事件同号同代，再以 start().data.acknowledgedRequestId 权威水位等于 maxId 为准
    const ackReturn = await waitForGateEvent(app, (e) =>
      e.ch === 'acknowledge' && e.where === 'return' && e.id === maxId)
    expect(ackReturn.gen).toBe(held.gen)
    const ackReceives = (await topicGateTrace(app))
      .filter((e) => e.ch === 'acknowledge' && e.where === 'receive')
    expect(ackReceives.map((e) => e.id)).toEqual([maxId])
    await expect.poll(() => readAcknowledgedRequestId(win), { timeout: 10_000 }).toBe(maxId)
    // 放行后：A/B/图与双侧保持，无旧回执覆盖或投影倒退
    await expect.poll(async () => (await readNoteRow(userData, PAPER_A))?.contentMd ?? null, { timeout: 10_000 })
      .toBe(NOTE_A)
    expect((await readNoteRow(userData, PAPER_B))?.contentMd).toBe(NOTE_B_TEXT)
    expect((await readNodeRow(userData, TITLE_A))?.slot).toBe(1)
    expect((await readNodeRow(userData, TITLE_B))?.slot).toBe(0)
    const snapAfter = await readScopeSnapshot(win)
    expect(snapAfter.version).toBe(3)
    expect(snapAfter.past.map((u) => u.unitId)).toEqual(snapBefore.past.map((u) => u.unitId))
    expect(snapAfter.future).toEqual([])
    // 回阅读器看 B/A 真实正文与 U 轴：B 已主动保存无灰点、A 仍有未确认修改
    await win.getByRole('button', { name: '阅读器', exact: true }).click()
    await expect(tabOf(win, TITLE_B)).toHaveAttribute('aria-selected', 'true')
    await expect(win.getByText(PDF_TEXT_B).first()).toBeVisible({ timeout: 20_000 })
    await expect(noteBody(win)).toHaveValue(NOTE_B_TEXT)
    await clickTab(win, TITLE_A)
    await expect(win.getByText(PDF_TEXT_A).first()).toBeVisible({ timeout: 20_000 })
    await expect(noteBody(win)).toHaveValue(NOTE_A)
    await expect(dirtyDot(win, TITLE_B)).toHaveCount(0)
    await expect(dirtyDot(win, TITLE_A)).toHaveCount(1)
    // 回脉络核对可见卡序仍为拖卡后的 [B, A]
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: TITLE_A })).toBeVisible({ timeout: 10_000 })
    await expect.poll(() => readCardTitles(win), { timeout: 10_000 }).toEqual([TITLE_B, TITLE_A])
    await win.getByRole('button', { name: '阅读器', exact: true }).click()
    await expect(win.getByText(PDF_TEXT_A).first()).toBeVisible({ timeout: 20_000 })
    // 目标红点（旧实现字面不同）：R21 灰点 title/aria-label 同一目标提示
    await expectDirtyDotHint(win, TITLE_A)
  } finally {
    await closeScopeCase(app)
  }
})

test('V03 普通真窗：A/B/依赖 A 图交错后取消零清理，真关只清 A，重开见原数据且只撤新项', async () => {
  const { app, win, userData } = await openScopeCase()
  try {
    await installTopicGate(app)
    const units = await buildMixedHistory(win, userData)
    const snap0 = units.snapshot
    expect(snap0.version).toBe(4)
    expect(snap0.past.map((u) => u.unitId)).toEqual([
      units.aUnitId, units.bUnitId, units.gUnitId, units.cUnitId
    ])
    expect(snap0.past.map((u) => `${u.domain}/${u.command}`)).toEqual([
      'reader/annotation-create',
      'reader/paper-note-save',
      'lineage/slot-reroute',
      'reader/annotation-comment-save'
    ])
    expect(snap0.future).toEqual([])
    const [unitA, unitB, unitG, unitC] = snap0.past
    expect(unitA!.scopeId).toEqual([PAPER_A])
    expect(unitB!.scopeId).toEqual([PAPER_B])
    expect(unitG!.domain).toBe('lineage')
    expect(unitG!.scopeId).toHaveLength(1)
    expect(unitG!.entityDeps?.forward).toContain(`paper:${PAPER_A}`)
    expect(unitG!.entityDeps?.inverse).toContain(`paper:${PAPER_A}`)
    expect(unitA!.sourceInstance).toBeTruthy()
    expect(unitC!.sourceInstance).toBe(unitA!.sourceInstance)
    expect(unitB!.sourceInstance).not.toBe(unitA!.sourceInstance)
    expect(unitG!.sourceInstance).toBeTruthy()
    // 真实可见原文与业务行：A 批注、B 总评、A/B 节点槽位与归属
    await expect(win.getByText(PDF_TEXT_A).first()).toBeVisible()
    expect((await readAnnotationRows(userData, PAPER_A))[0]?.comment).toBe(COMMENT_C)
    expect((await readNoteRow(userData, PAPER_B))?.contentMd).toBe(NOTE_B)
    expect((await readNodeRow(userData, TITLE_A))?.slot).toBe(1)
    expect((await readNodeRow(userData, TITLE_A))?.paperId).toBe(PAPER_A)
    expect((await readNodeRow(userData, TITLE_B))?.paperId).toBe(PAPER_B)
    // 取消关闭：新 R08 文字/按钮核验后取消；零清理、零边界、P/F/版本/行/标签不变
    await closeTab(win, TITLE_A)
    const confirmCancel = await expectCloseConfirmDialog(win)
    const beforeCancel = await readScopeSnapshot(win)
    await confirmCancel.cancel.click()
    await expect(win.getByRole('dialog')).toHaveCount(0)
    await expect(win.locator('.rdr-tab')).toHaveCount(2)
    await expect(tabOf(win, TITLE_A)).toBeVisible()
    await expect(dirtyDot(win, TITLE_A)).toHaveCount(1)
    const afterCancel = await readScopeSnapshot(win)
    expect(afterCancel.version).toBe(beforeCancel.version)
    expect(afterCancel.past.map((u) => u.unitId)).toEqual(beforeCancel.past.map((u) => u.unitId))
    expect(afterCancel.future).toEqual(beforeCancel.future)
    expect(await scopeBoundaryReceives(app)).toBe(0)
    expect((await readAnnotationRows(userData, PAPER_A))[0]?.comment).toBe(COMMENT_C)
    expect((await readNoteRow(userData, PAPER_B))?.contentMd).toBe(NOTE_B)
    // 真关 A：只清新实例 A 两侧（a/c），保留 B 与依赖 A 的图 g
    await closeTab(win, TITLE_A)
    const confirmClose = await expectCloseConfirmDialog(win)
    await confirmClose.close.click()
    await expect(tabOf(win, TITLE_A)).toHaveCount(0)
    await expect(tabOf(win, TITLE_B)).toHaveAttribute('aria-selected', 'true')
    await expect.poll(() => scopeBoundaryReturns(app), { timeout: 10_000 }).toBe(1)
    const afterClose = await expectHistory(win, {
      past: ['reader/paper-note-save', 'lineage/slot-reroute'], future: [], version: 5
    })
    expect(afterClose.past.map((u) => u.unitId)).toEqual([units.bUnitId, units.gUnitId])
    expect((await readAnnotationRows(userData, PAPER_A)).length).toBe(1)
    expect((await readAnnotationRows(userData, PAPER_A))[0]?.comment).toBe(COMMENT_C)
    expect((await readNoteRow(userData, PAPER_B))?.contentMd).toBe(NOTE_B)
    expect((await readNodeRow(userData, TITLE_A))?.slot).toBe(1)
    await expect(readerUndoButton(win)).toBeDisabled({ timeout: 5_000 })
    // 重开 A 仍是原数据可见；旧 A 单元已不在历史，只能撤新项
    await openFromLibrary(win, TITLE_A, PDF_TEXT_A)
    await expect(win.getByText('标注 1 条')).toBeVisible({ timeout: 10_000 })
    const reopened = await readScopeSnapshot(win)
    expect(reopened.past.map((u) => u.unitId)).toEqual([units.bUnitId, units.gUnitId])
    expect(reopened.past.some((u) => u.unitId === units.aUnitId || u.unitId === units.cUnitId)).toBe(false)
    await expect(readerUndoButton(win)).toBeDisabled({ timeout: 5_000 })
    await win.getByTestId('annotation-rect').first().click()
    await win.getByTestId('annotation-menu').getByRole('button', { name: '添加笔记' }).click()
    const editorText = win.getByTestId('annotation-editor').getByRole('textbox', { name: '批注内容' })
    await expect(editorText).toHaveValue(COMMENT_C)
    await editorText.press('Escape')
    await expect(win.getByTestId('annotation-editor')).toHaveCount(0)
    const line = win.getByText(PDF_TEXT_A).first()
    await line.scrollIntoViewIfNeeded()
    await line.selectText()
    await expect(win.getByTestId('selection-toolbar')).toBeVisible({ timeout: 5_000 })
    await win.locator('[data-testid="selection-toolbar"] button[title="高亮"]').click()
    await expect(win.getByText('标注 2 条')).toBeVisible({ timeout: 10_000 })
    const withNew = await expectHistory(win, {
      past: ['reader/paper-note-save', 'lineage/slot-reroute', 'reader/annotation-create'],
      future: [],
      version: 6
    })
    const newUnitId = withNew.past[2]!.unitId
    expect([units.aUnitId, units.cUnitId, units.bUnitId, units.gUnitId]).not.toContain(newUnitId)
    await readerUndoButton(win).click()
    await expect(win.getByText('标注 1 条')).toBeVisible({ timeout: 10_000 })
    const afterNewUndo = await expectHistory(win, {
      past: ['reader/paper-note-save', 'lineage/slot-reroute'],
      future: ['reader/annotation-create'],
      version: 7
    })
    expect(afterNewUndo.past.map((u) => u.unitId)).toEqual([units.bUnitId, units.gUnitId])
    expect((await readAnnotationRows(userData, PAPER_A)).length).toBe(1)
    expect((await readAnnotationRows(userData, PAPER_A))[0]?.comment).toBe(COMMENT_C)
  } finally {
    await closeScopeCase(app)
  }
})

test('V03 F 分支：先撤 A 批注（含重做）再真关 A，重做侧只余 B 与图', async () => {
  const { app, win, userData } = await openScopeCase()
  try {
    await installTopicGate(app)
    const units = await buildMixedHistory(win, userData)
    // 当前 reader A，顶=c：工具栏真实撤销 c 得 [a,b,g]/[c]
    await readerUndoButton(win).click()
    await expect.poll(async () => (await readAnnotationRows(userData, PAPER_A))[0]?.comment ?? null, { timeout: 10_000 })
      .toBe('')
    const afterUndoC = await expectHistory(win, {
      past: ['reader/annotation-create', 'reader/paper-note-save', 'lineage/slot-reroute'],
      future: ['reader/annotation-comment-save'],
      version: 5
    })
    expect(afterUndoC.past.map((u) => u.unitId)).toEqual([units.aUnitId, units.bUnitId, units.gUnitId])
    expect(afterUndoC.future.map((u) => u.unitId)).toEqual([units.cUnitId])
    // 按 F 顺序重做 c 真实写回，再撤 c 回到 [a,b,g]/[c]（按各自时点库值比较）
    await readerRedoButton(win).click()
    await expect.poll(async () => (await readAnnotationRows(userData, PAPER_A))[0]?.comment ?? null, { timeout: 10_000 })
      .toBe(COMMENT_C)
    await expectHistory(win, {
      past: [
        'reader/annotation-create', 'reader/paper-note-save',
        'lineage/slot-reroute', 'reader/annotation-comment-save'
      ],
      future: [],
      version: 6
    })
    await readerUndoButton(win).click()
    await expect.poll(async () => (await readAnnotationRows(userData, PAPER_A))[0]?.comment ?? null, { timeout: 10_000 })
      .toBe('')
    const beforeClose = await expectHistory(win, {
      past: ['reader/annotation-create', 'reader/paper-note-save', 'lineage/slot-reroute'],
      future: ['reader/annotation-comment-save'],
      version: 7
    })
    expect(beforeClose.past.map((u) => u.unitId)).toEqual([units.aUnitId, units.bUnitId, units.gUnitId])
    expect(beforeClose.future.map((u) => u.unitId)).toEqual([units.cUnitId])
    // 真关 A：P 侧 a 与 F 侧 c 一并移除，仅余 [b,g]/[]
    await closeTab(win, TITLE_A)
    const confirm = await expectCloseConfirmDialog(win)
    await confirm.close.click()
    await expect(tabOf(win, TITLE_A)).toHaveCount(0)
    await expect.poll(() => scopeBoundaryReturns(app), { timeout: 10_000 }).toBe(1)
    const afterClose = await expectHistory(win, {
      past: ['reader/paper-note-save', 'lineage/slot-reroute'], future: [], version: 8
    })
    expect(afterClose.past.map((u) => u.unitId)).toEqual([units.bUnitId, units.gUnitId])
    // 按关闭时点库值核对：撤过 c 后 comment 为空，关闭不清业务行
    const rowsAfter = await readAnnotationRows(userData, PAPER_A)
    expect(rowsAfter).toHaveLength(1)
    expect(rowsAfter[0]?.comment).toBe('')
    expect((await readNoteRow(userData, PAPER_B))?.contentMd).toBe(NOTE_B)
    expect((await readNodeRow(userData, TITLE_A))?.slot).toBe(1)
  } finally {
    await closeScopeCase(app)
  }
})

test('V03 混合幸存侧：图不可见不跳撤，回图撤 g 再撤 b 后真关 A 只清 A 两侧', async () => {
  const { app, win, userData } = await openScopeCase()
  try {
    await installTopicGate(app)
    const units = await buildMixedHistory(win, userData)
    // 当前 reader A，顶=c：先撤 c 得 [a,b,g]/[c]
    await readerUndoButton(win).click()
    await expect.poll(async () => (await readAnnotationRows(userData, PAPER_A))[0]?.comment ?? null, { timeout: 10_000 })
      .toBe('')
    await expectHistory(win, {
      past: ['reader/annotation-create', 'reader/paper-note-save', 'lineage/slot-reroute'],
      future: ['reader/annotation-comment-save'],
      version: 5
    })
    // 图不可见（当前 reader）：顶为 lineage g，灰钮禁用且框外键不得跳撤 b
    await expect(readerUndoButton(win)).toBeDisabled({ timeout: 5_000 })
    const snapshotsBeforeKey = (await topicGateTrace(app))
      .filter((e) => e.ch === 'snapshot' && e.where === 'return').length
    const undoSubmitsBeforeKey = (await topicGateTrace(app))
      .filter((e) => e.ch === 'submit' && e.op === 'undo').length
    await focusReaderToolbar(win)
    await pressReaderUndoKey(win)
    await expect.poll(async () => (await topicGateTrace(app))
      .filter((e) => e.ch === 'snapshot' && e.where === 'return').length, { timeout: 10_000 })
      .toBeGreaterThan(snapshotsBeforeKey)
    const refused = await readScopeSnapshot(win)
    expect(refused.version).toBe(5)
    expect(refused.past.map((u) => u.unitId)).toEqual([units.aUnitId, units.bUnitId, units.gUnitId])
    expect(refused.future.map((u) => u.unitId)).toEqual([units.cUnitId])
    expect((await readNoteRow(userData, PAPER_B))?.contentMd).toBe(NOTE_B)
    expect((await topicGateTrace(app)).filter((e) => e.ch === 'submit' && e.op === 'undo'))
      .toHaveLength(undoSubmitsBeforeKey)
    // 回图：真实图撤销 g（slot 复位、可见卡序回 [A, B]）
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: TITLE_A })).toBeVisible({ timeout: 10_000 })
    await expect(lineageUndoButton(win)).toHaveAttribute('aria-busy', 'false', { timeout: 5_000 })
    await expect(lineageUndoButton(win)).toBeEnabled({ timeout: 5_000 })
    await lineageUndoButton(win).click()
    await expect.poll(async () => (await readNodeRow(userData, TITLE_A))?.slot ?? null, { timeout: 10_000 }).toBe(0)
    await expect.poll(async () => (await readNodeRow(userData, TITLE_B))?.slot ?? null, { timeout: 10_000 }).toBe(1)
    await expect.poll(() => readCardTitles(win), { timeout: 10_000 }).toEqual([TITLE_A, TITLE_B])
    await expectHistory(win, {
      past: ['reader/annotation-create', 'reader/paper-note-save'],
      future: ['lineage/slot-reroute', 'reader/annotation-comment-save'],
      version: 6
    })
    // 回阅读器 B 标签再撤 b：先落库值 NOTE_B→同 id 空行；得 [a]/[b,g,c]
    await win.getByRole('button', { name: '阅读器', exact: true }).click()
    await clickTab(win, TITLE_B)
    await expect(win.getByText(PDF_TEXT_B).first()).toBeVisible({ timeout: 20_000 })
    await expect(noteBody(win)).toHaveValue(NOTE_B)
    await expect(readerUndoButton(win)).toBeEnabled({ timeout: 5_000 })
    await readerUndoButton(win).click()
    await expect.poll(async () => (await readNoteRow(userData, PAPER_B))?.contentMd ?? null, { timeout: 10_000 })
      .toBe('')
    await expect(noteBody(win)).toHaveValue('')
    const afterUndoB = await expectHistory(win, {
      past: ['reader/annotation-create'],
      future: ['reader/paper-note-save', 'lineage/slot-reroute', 'reader/annotation-comment-save'],
      version: 7
    })
    expect(afterUndoB.past.map((u) => u.unitId)).toEqual([units.aUnitId])
    expect(afterUndoB.future.map((u) => u.unitId)).toEqual([units.bUnitId, units.gUnitId, units.cUnitId])
    const undoneNote = await readNoteRow(userData, PAPER_B)
    expect(undoneNote?.id).toBe(units.noteId)
    expect(undoneNote?.contentMd).toBe('')
    // 真关 A：P 侧 a 清除、F 侧 c 清除，幸存 b/g 保序 [b,g]
    await clickTab(win, TITLE_A)
    await expect(win.getByText(PDF_TEXT_A).first()).toBeVisible({ timeout: 20_000 })
    await closeTab(win, TITLE_A)
    const confirm = await expectCloseConfirmDialog(win)
    await confirm.close.click()
    await expect(tabOf(win, TITLE_A)).toHaveCount(0)
    await expect.poll(() => scopeBoundaryReturns(app), { timeout: 10_000 }).toBe(1)
    const finalSnap = await expectHistory(win, {
      past: [], future: ['reader/paper-note-save', 'lineage/slot-reroute'], version: 8
    })
    expect(finalSnap.future.map((u) => u.unitId)).toEqual([units.bUnitId, units.gUnitId])
    expect((await readAnnotationRows(userData, PAPER_A)).length).toBe(1)
    expect((await readNoteRow(userData, PAPER_B))?.id).toBe(units.noteId)
    expect((await readNodeRow(userData, TITLE_A))?.slot).toBe(0)
  } finally {
    await closeScopeCase(app)
  }
})

test('V04 普通真窗：迟到输入保留新稿，保存后框外撤重置灰点，关闭确认取消/关闭与重开', async () => {
  const { app, win, userData } = await openScopeCase()
  try {
    await runV04Journey(app, win, userData)
  } finally {
    await closeScopeCase(app)
  }
})

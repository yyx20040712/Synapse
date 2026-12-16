/**
 * Task 5 J V03 普通真窗共用混合序：真实 A 高亮 → B 总评 → 主图拖卡（节点实指 A/B，
 * slot-reroute）→ A 批注（a,b,g,c 顺序）。仅走真实界面手势与已提交观测，不预写
 * store/业务行；每次调用返回四个真实单元 id、业务行 id 与终态权威快照。
 */
import { expect, type Page } from '@playwright/test'
import { highlightOnce, saveComment } from './w8-history-fixture'
import { dragCardOntoCard, ensureEditMode } from './w8-graph-gestures'
import {
  PAPER_A,
  PAPER_B,
  PDF_TEXT_A,
  PDF_TEXT_B,
  TITLE_A,
  TITLE_B,
  clickTab,
  expectHistory,
  noteBody,
  openFromLibrary,
  openNotesPanel,
  readAnnotationRows,
  readCardTitles,
  readNodeRow,
  readNoteRow,
  type ScopeSnapshotView
} from './reader-scope-fixture'

export const NOTE_B = '范围旅程乙总评'
export const COMMENT_C = '范围旅程甲批注'

export interface MixedHistory {
  aUnitId: string
  bUnitId: string
  gUnitId: string
  cUnitId: string
  noteId: string
  annotationId: string
  snapshot: ScopeSnapshotView
}

export async function buildMixedHistory(win: Page, userData: string): Promise<MixedHistory> {
  // a = A 高亮：真实划选→选区工具条
  await highlightOnce(win, TITLE_A, PDF_TEXT_A)
  const annRows = await readAnnotationRows(userData, PAPER_A)
  expect(annRows, 'A 高亮真实落库').toHaveLength(1)
  const aSnap = await expectHistory(win, { past: ['reader/annotation-create'], future: [], version: 1 })
  const aUnitId = aSnap.past[0]!.unitId

  // b = B 总评：打开 B 标签 + 笔记面板真实输入保存
  await openFromLibrary(win, TITLE_B, PDF_TEXT_B)
  await openNotesPanel(win)
  const bodyB = noteBody(win)
  await bodyB.fill(NOTE_B)
  await expect(bodyB).toHaveValue(NOTE_B)
  await bodyB.press('Control+s')
  await expect.poll(async () => (await readNoteRow(userData, PAPER_B))?.contentMd ?? null, { timeout: 15_000 })
    .toBe(NOTE_B)
  const noteRow = await readNoteRow(userData, PAPER_B)
  if (noteRow === null) throw new Error('B 总评未落库')
  const bSnap = await expectHistory(win, {
    past: ['reader/annotation-create', 'reader/paper-note-save'],
    future: [],
    version: 2
  })
  const bUnitId = bSnap.past[1]!.unitId

  // g = 引用 A 的图调序：主图同年月两卡真实拖卡（A 落 B 右半→序 [B, A]）
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: TITLE_A })).toBeVisible({ timeout: 10_000 })
  await ensureEditMode(win)
  await dragCardOntoCard(win, TITLE_A, TITLE_B, 0.75)
  await expect.poll(async () => (await readNodeRow(userData, TITLE_A))?.slot ?? null, { timeout: 10_000 }).toBe(1)
  await expect.poll(async () => (await readNodeRow(userData, TITLE_B))?.slot ?? null, { timeout: 10_000 }).toBe(0)
  await expect.poll(() => readCardTitles(win), { timeout: 10_000 }).toEqual([TITLE_B, TITLE_A])
  const gSnap = await expectHistory(win, {
    past: ['reader/annotation-create', 'reader/paper-note-save', 'lineage/slot-reroute'],
    future: [],
    version: 3
  })
  const gUnitId = gSnap.past[2]!.unitId

  // c = A 批注：回阅读器 A 标签，真实批注编辑保存
  await win.getByRole('button', { name: '阅读器', exact: true }).click()
  await clickTab(win, TITLE_A)
  await expect(win.getByText(PDF_TEXT_A).first()).toBeVisible({ timeout: 20_000 })
  await expect(win.getByTestId('annotation-rect').first()).toBeVisible({ timeout: 10_000 })
  await saveComment(win, COMMENT_C)
  await expect.poll(async () => (await readAnnotationRows(userData, PAPER_A))[0]?.comment ?? null, { timeout: 10_000 })
    .toBe(COMMENT_C)
  const cSnap = await expectHistory(win, {
    past: [
      'reader/annotation-create',
      'reader/paper-note-save',
      'lineage/slot-reroute',
      'reader/annotation-comment-save'
    ],
    future: [],
    version: 4
  })
  const cUnitId = cSnap.past[3]!.unitId
  return {
    aUnitId,
    bUnitId,
    gUnitId,
    cUnitId,
    noteId: noteRow.id,
    annotationId: annRows[0]!.id,
    snapshot: cSnap
  }
}

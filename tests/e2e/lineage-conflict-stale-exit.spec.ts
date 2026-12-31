// D3①：课题链拒绝即合同；拒绝不移栈，分叉修复与正式生命周期淘汰分开验证。
// [Task 4 Q1] B5-E08 后半世界自「预置恢复槽＋重放桩」迁为普通队列真实失败留队：
// 世界开关=helpers/lineage-residue-world，步骤与判别=helpers/lineage-residue-retry。
import { expect, test, type Page } from '@playwright/test'
import { dismissToasts } from './helpers/lineage-conflict-toasts'
import {
  NARROW, WIDE, createStaleJourney, expectAccountedTrace, expectHistoryAlertPresented,
  rejectCurrentTopTwice, repairAndComplete
} from './helpers/lineage-stale-exit-fixture'
import { TEXT_B } from './helpers/lineage-residue-journey'
import { mark } from './helpers/lineage-residue-observe'
import { runResidueWorld } from './helpers/lineage-residue-world'
import {
  FAILED_CODE, FAILED_MESSAGE, PENDING_MESSAGE, RETRY_BTN, SAVE_FAILED_PREFIX, awaitBroadcasts, collectStructure,
  createFolderOnce, expectRetriedSettled, folderNames as folderNamesOf, folderRows, judgeFailedRound,
  judgeStructureWriteAdmitted, judgeStructureWriteRejected, pageCounts, releaseToFailedRound, removeFault,
  residueToHeldFirst, retryAfterFaultRemoved
} from './helpers/lineage-residue-retry'

type FolderCreateResult = { ok: boolean; error?: { message?: string } }

async function createFolder(win: Page, name: string): Promise<FolderCreateResult> {
  return win.evaluate(async (n) => await window.api.folders.create({ name: n }) as FolderCreateResult, name)
}

async function folderNames(win: Page): Promise<string[]> {
  return win.evaluate(async () => {
    const r = await window.api.folders.list({}) as { ok: boolean; data: Array<{ name: string }> }
    return r.data.map((f) => f.name)
  })
}

test.describe('D3 课题历史拒绝与保存队列边界', () => {
  test('R-D1（1024×768）撤销连续两次同顶拒绝零写零移栈；修复后先乙后甲恢复原 id 实字', async ({}, testInfo) => {
    const j = await createStaleJourney('undo', NARROW)
    try {
      await rejectCurrentTopTwice(j)
      await expectHistoryAlertPresented(j)
      await j.win.screenshot({ path: testInfo.outputPath('d3-r-d1-undo-rejected-1024x768.png') })
      await repairAndComplete(j)
    } finally {
      await j.app.close()
    }
  })

  // [UI02 脉络图直接操作] 三模式退役：原「browse／focus 模式下撤重同样被拒且可修复」矩阵
  // 改真实线型态——进图后各选一种线型再走同一旅程（方向命令与画布工具态互不替代）；
  // 修复完成后所选线型原样保留、色板未开。每格仍含 undo 与 redo 两条旅程。
  for (const [tool, label] of [
    ['solid', '实线'],
    ['dashed', '虚线']
  ] as const) {
    const other = tool === 'solid' ? 'dashed' : 'solid'
    test(`B5-E06 ${label}：撤销与重做各重复拒绝且双向全序不动；修复后原顶到旧项依次成功（1024×768）`, async ({}, testInfo) => {
      const undo = await createStaleJourney('undo', NARROW)
      try {
        await undo.win.getByTestId(`lineage-tool-${tool}`).click()
        await expect(undo.win.getByTestId(`lineage-tool-${tool}`)).toHaveAttribute('aria-pressed', 'true')
        await rejectCurrentTopTwice(undo)
        await expectHistoryAlertPresented(undo)
        await undo.win.screenshot({ path: testInfo.outputPath(`d3-b5-e06-undo-${tool}-1024x768.png`) })
        await repairAndComplete(undo)
        await expect(undo.win.getByTestId(`lineage-tool-${tool}`)).toHaveAttribute('aria-pressed', 'true')
        await expect(undo.win.getByTestId(`lineage-tool-${other}`)).toHaveAttribute('aria-pressed', 'false')
        await expect(undo.win.getByTestId('lineage-linetype-list')).toHaveCount(0)
      } finally {
        await undo.app.close()
      }

      const redo = await createStaleJourney('redo', NARROW)
      try {
        await redo.win.getByTestId(`lineage-tool-${tool}`).click()
        await expect(redo.win.getByTestId(`lineage-tool-${tool}`)).toHaveAttribute('aria-pressed', 'true')
        await rejectCurrentTopTwice(redo)
        await expectHistoryAlertPresented(redo)
        await redo.win.screenshot({ path: testInfo.outputPath(`d3-b5-e06-redo-${tool}-1024x768.png`) })
        await repairAndComplete(redo)
        await expect(redo.win.getByTestId(`lineage-tool-${tool}`)).toHaveAttribute('aria-pressed', 'true')
        await expect(redo.win.getByTestId(`lineage-tool-${other}`)).toHaveAttribute('aria-pressed', 'false')
        await expect(redo.win.getByTestId('lineage-linetype-list')).toHaveCount(0)
      } finally {
        await redo.app.close()
      }
    })
  }

  test('B5-E08 两个隔离世界：history Q0/F0 放行结构写；普通队列失败留队 Q1 阻断且显式重试后放行', async ({}, testInfo) => {
    const history = await createStaleJourney('undo', WIDE)
    const historyFolder = 'D3结构写探针甲'
    try {
      await rejectCurrentTopTwice(history)
      await expectHistoryAlertPresented(history)
      await expectAccountedTrace(history)
      // 只发一次有副作用的 create；异步聚合先以当次 J 终态和方向按钮恢复为只读锚。
      await expect(history.win.getByTestId('lineage-undo')).toBeEnabled()
      expect(await createFolder(history.win, historyFolder)).toMatchObject({ ok: true })
      await expect.poll(async () => (await folderNames(history.win)).filter((n) => n === historyFolder)).toEqual([historyFolder])
      await expect(history.win.getByTestId('lineage-save-error')).toBeVisible()
      await expect(history.win.getByTestId('lineage-save-retry')).toHaveCount(0)
    } finally {
      await history.app.close()
    }

    // [Task 4 Q1] 后半世界自「预置恢复槽＋重放桩」迁为普通队列真实失败留队（旧磁盘恢复读写随 L2 退役）：
    // 另一库走同一残稿旅程，主图显式保存的首笔普通 upsert 被固定触发器真实中止——写已返回（非在途）
    // 而 pending 仍真；此时单发建夹被队列闸以 CONFLICT 拒绝：无目录行、清单无名、零广播，保存失败告警仍在。
    // 结构写放在失败已结、未重试的区间；建夹有副作用，只单发一次、不入 expect.poll。
    // 解除并点原重试后乙仅一行同号同图、pending 变假；同名建夹再发成功且唯一。
    await runResidueWorld('d3-b5-e08', testInfo, async (j) => {
      const replayFolder = 'D3结构写探针乙'
      const w = await residueToHeldFirst(j)
      const { f, receipt } = await releaseToFailedRound(j, w)
      const failed = judgeFailedRound(f)
      expect([failed.ok, failed.reasons]).toEqual([true, []])
      expect(receipt).toEqual({ code: FAILED_CODE, message: FAILED_MESSAGE })
      const failedAlert = SAVE_FAILED_PREFIX + FAILED_MESSAGE
      const errorRow = j.win.getByTestId('lineage-save-error')
      await expect(errorRow).toContainText('保存失败：')
      await expect(j.win.getByTestId(RETRY_BTN)).toBeVisible()
      await expect(j.win.getByTestId('lineage-stale-drop')).toHaveCount(0)
      expect(f.dbRows, '首轮零落库').toEqual([])
      await dismissToasts(j.win)
      expect(await folderRows(j, 'folder-rows-before', replayFolder), '建夹前库无目录行').toEqual([])
      expect((await folderNamesOf(j, 'folder-names-before')).filter((n) => n === replayFolder), '建夹前清单无此名').toEqual([])
      // 结构写放在失败已结、未重试的区间；建夹单发（有副作用，不放 expect.poll）。
      const whilePending = await mark(j, 'structure-create-while-pending')
      const firstBase = (await pageCounts(j)).folders
      const first = await createFolderOnce(j, 'create-while-pending', replayFolder)
      const refused = await collectStructure(j, 'while-pending', whilePending, replayFolder, first, failedAlert, firstBase)
      const rejected = judgeStructureWriteRejected(refused)
      expect([rejected.ok, rejected.reasons]).toEqual([true, []])
      expect(first).toMatchObject({ ok: false, code: 'CONFLICT', message: expect.stringContaining(PENDING_MESSAGE) })
      expect(refused.folderRows, '被拒时库无目录行').toEqual([])
      expect(refused.broadcasts, '被拒时零广播').toBe(0)
      expect(refused.listNames.filter((n) => n === replayFolder), '被拒时清单无此名').toEqual([])
      await expect(j.win.locator('.lg-save-error-text')).toHaveText(failedAlert)
      await j.shot?.('structure-rejected')
      // 解除并点重试：乙仅一行、同号同图；pending 变假。
      const faultGone = await removeFault(j)
      const retried = await retryAfterFaultRemoved(j, w, faultGone)
      expect([retried.v.ok, retried.v.reasons]).toEqual([true, []])
      expect(retried.r.dbRows, '乙仅一行同号同图同文').toEqual([[w.newId, j.folderId, TEXT_B]])
      await expect(errorRow).toHaveCount(0)
      // 同名建夹再发：成功、目录恰一行、清单恰一名、广播恰一次。
      const afterRetry = await mark(j, 'structure-create-after-retry')
      const secondBase = (await pageCounts(j)).folders
      const second = await createFolderOnce(j, 'create-after-retry', replayFolder)
      await awaitBroadcasts(j, secondBase + 1)
      const admittedEv = await collectStructure(j, 'after-retry', afterRetry, replayFolder, second, failedAlert, secondBase)
      const admitted = judgeStructureWriteAdmitted(admittedEv)
      expect([admitted.ok, admitted.reasons]).toEqual([true, []])
      expect(second).toMatchObject({ ok: true })
      expect(admittedEv.folderRows, '同名建夹唯一：目录恰一行同号同名').toEqual([[second.id, replayFolder]])
      expect(admittedEv.broadcasts, '再发成功广播恰一次').toBe(1)
      expect(admittedEv.listNames.filter((n) => n === replayFolder), '清单恰一名').toEqual([replayFolder])
      await expect(errorRow).toHaveCount(0)
      // 互喂：对方世界的证据必须被本判别以具名原因拒绝。
      const crossRejected = judgeStructureWriteRejected(admittedEv).reasons
      const crossAdmitted = judgeStructureWriteAdmitted(refused).reasons
      expect(crossRejected).toEqual(expect.arrayContaining(['pending-not-true', 'create-not-rejected', 'folder-row-present', 'broadcast-observed']))
      expect(crossAdmitted).toEqual(expect.arrayContaining(['pending-still-true', 'create-not-ok', 'folder-row-count', 'broadcast-count']))
      await expectRetriedSettled(j, w)
      await j.shot?.('structure-admitted')
    })
  })
})

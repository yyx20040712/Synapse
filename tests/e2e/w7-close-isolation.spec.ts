/**
 * W7d 关页隔离验收（F-UNDOHIST-02 W7d；显式隔离构建+临时课题目录，F5 纪律：
 * 逐例独立 test＋每例独立 setupStage 迁移→close→seed→launch＋1024×768 滚动
 * 锚定）。d 旅程两例：同进程旅程（先取消一次证明 A 仍在且历史不变→真关 A→
 * B 可撤→重开 A 旧撤不可用/新建可撤）与独立重启例（同一临时库新进程：业务
 * 行在、history 空、旧代命令 stale——真进程重启非页面重载）。[W11-T] 逆向走
 * 真实用户路径（真实 U钮/U键——w11-t-history-controls 单源）。断言一律真实
 * 文本＋真实库回读＋隔离桥权威快照。
 */
import { test, expect, type Page } from '@playwright/test'
import { guardHistoryCase } from '../utils/history-e2e-case'
import { PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import { annotationRowsOf, launchIsolation, seedPaperPdf, setupStage } from './w7-lifecycle-env'
import { expectStackCounts, pressReaderUndoKey, readerUndoButton } from './helpers/w11-t-history-controls'

const PAPER_A = 'w7c-paper-a'
const TITLE_A = 'W7C 甲文献'
const PAPER_B = 'w7c-paper-b'
const TITLE_B = 'W7C 乙文献'

/** 真实画高亮一次（真 Selection 工具条——W2 正向唯一用户路径）。 */
async function highlightOnce(win: Page, title: string): Promise<void> {
  await win.getByText(title).first().dblclick()
  const line = win.getByText(PDF_KNOWN_TEXT).first()
  await expect(line).toBeVisible({ timeout: 20_000 })
  await line.scrollIntoViewIfNeeded()
  await line.selectText()
  await expect(win.getByTestId('selection-toolbar')).toBeVisible({ timeout: 5_000 })
  await win.locator('[data-testid="selection-toolbar"] button[title="高亮"]').click()
  await expect(win.getByText(/标注 \d+ 条/)).toBeVisible({ timeout: 10_000 })
}

async function gotoLibrary(win: Page): Promise<void> {
  await win.getByRole('button', { name: '文献库', exact: true }).click()
  await expect(win.getByText(TITLE_A).first()).toBeVisible({ timeout: 10_000 })
}

/** 隔离桥权威快照读数（past/future 单元数）。 */
async function readStackCounts(win: Page): Promise<{ past: number; future: number }> {
  return win.evaluate(async () => {
    const api = window.apiHistoryIsolation
    if (api === undefined) throw new Error('隔离桥缺失')
    const started = await api.start()
    if (!started.ok) throw new Error(started.error.message)
    const snapshot = await api.snapshot({ generation: started.data.snapshot.generation })
    if (!snapshot.ok) throw new Error(snapshot.error.message)
    return { past: snapshot.data.past.length, future: snapshot.data.future.length }
  })
}

/** tab 关闭叉点击（A/B 标题寻址）。 */
async function clickTabClose(win: Page, title: string): Promise<void> {
  const tab = win.locator('.rdr-tab', { hasText: title })
  await tab.scrollIntoViewIfNeeded()
  await tab.locator('.rdr-tab-close').click()
}

test('W7d 关页旅程：先取消一次历史不变→真关 A→B 可撤→重开 A 旧撤不可用/新建可撤', async () => {
  guardHistoryCase()
  const { app, win, userData } = await setupStage(async (u) => {
    await seedPaperPdf(u, PAPER_A, TITLE_A, `${PDF_KNOWN_TEXT} A`)
    await seedPaperPdf(u, PAPER_B, TITLE_B, `${PDF_KNOWN_TEXT} B`)
  })
  try {
    // B 先建（undo=LIFO——B create 是 past 底），A 后建且为活动 tab（旧顶）
    await highlightOnce(win, TITLE_B)
    await gotoLibrary(win)
    await highlightOnce(win, TITLE_A)
    expect(await readStackCounts(win)).toEqual({ past: 2, future: 0 })
    // 先取消一次：A 关闭叉→确认窗→「取消」——A 仍在且历史不变
    await clickTabClose(win, TITLE_A)
    await expect(win.getByText('修改已自动保存。关闭后，将无法撤销或重做本次打开期间对该文献批注和笔记的修改。', { exact: true })).toBeVisible({ timeout: 5_000 })
    await win.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click()
    await expect(win.locator('.rdr-tab', { hasText: TITLE_A })).toBeVisible({ timeout: 5_000 })
    expect(await readStackCounts(win)).toEqual({ past: 2, future: 0 })
    // 真关 A：确认窗→「关闭」→store 移除后单相 commit boundary
    await clickTabClose(win, TITLE_A)
    await expect(win.getByRole('dialog').getByRole('button', { name: '关闭', exact: true })).toBeVisible({ timeout: 5_000 })
    await expect(win.getByTestId('close-tab-confirm-yes')).toBeVisible({ timeout: 5_000 })
    await win.getByTestId('close-tab-confirm-yes').click()
    await expect(win.locator('.rdr-tab', { hasText: TITLE_A })).toHaveCount(0)
    await expect(win.locator('.rdr-tab', { hasText: TITLE_B })).toBeVisible({ timeout: 5_000 })
    // A 旧顶两侧均无（权威快照）；B 实字保留
    await expect(async () => {
      expect(await readStackCounts(win)).toEqual({ past: 1, future: 0 })
    }).toPass({ timeout: 10_000 })
    // [W11-T] B 可撤（真实 U钮——与键面同一入场槽）
    await readerUndoButton(win).click()
    await expectStackCounts(win, { past: 0, future: 1 })
    expect(await annotationRowsOf(userData, PAPER_B)).toHaveLength(0)
    // [W11-T] 重开 A：旧撤不可用（撤销顶 scope=已关 B——钮禁＋非编辑区 U键
    // 零逆请求；不是「指名 A 时偷偷撤 B」）。旧 W2 指名 false 断言的等价负证：
    // 钮态如实禁用 + 按键后权威两侧/版本零移动 + A 旧行仍在。
    await gotoLibrary(win)
    await win.getByText(TITLE_A).first().dblclick()
    await expect(win.locator('.rdr-tab', { hasText: TITLE_A })).toBeVisible({ timeout: 10_000 })
    await expect(win.getByText('标注 1 条')).toBeVisible({ timeout: 10_000 })
    await expect(readerUndoButton(win)).toBeDisabled({ timeout: 5_000 })
    await pressReaderUndoKey(win)
    await expectStackCounts(win, { past: 0, future: 1 })
    expect(await annotationRowsOf(userData, PAPER_A)).toHaveLength(1)
    // 新建可撤：重开实例真实新增→撤销一次成功
    const line = win.getByText(PDF_KNOWN_TEXT).first()
    await expect(line).toBeVisible({ timeout: 20_000 })
    await line.scrollIntoViewIfNeeded()
    await line.selectText()
    await expect(win.getByTestId('selection-toolbar')).toBeVisible({ timeout: 5_000 })
    await win.locator('[data-testid="selection-toolbar"] button[title="高亮"]').click()
    await expect(win.getByText('标注 2 条')).toBeVisible({ timeout: 10_000 })
    // [W11-T] 新建后 U钮（A 2→1）
    await readerUndoButton(win).click()
    await expect(win.getByText('标注 1 条')).toBeVisible({ timeout: 10_000 })
  } finally {
    await app.close()
  }
})

test('W7d 独立重启例：同库新进程业务行在、history 空、旧代命令 stale', async () => {
  guardHistoryCase()
  const { app, win, userData } = await setupStage(async (u) => {
    await seedPaperPdf(u, PAPER_A, TITLE_A, `${PDF_KNOWN_TEXT} A`)
    await seedPaperPdf(u, PAPER_B, TITLE_B, `${PDF_KNOWN_TEXT} B`)
  })
  try {
    await highlightOnce(win, TITLE_B)
    await gotoLibrary(win)
    await highlightOnce(win, TITLE_A)
    const oldGeneration = await win.evaluate(async () => {
      const api = window.apiHistoryIsolation
      if (api === undefined) throw new Error('隔离桥缺失')
      const started = await api.start()
      if (!started.ok) throw new Error(started.error.message)
      return started.data.snapshot.generation
    })
    // 真关 A（确认窗→「关闭」）
    await clickTabClose(win, TITLE_A)
    await expect(win.getByRole('dialog').getByRole('button', { name: '关闭', exact: true })).toBeVisible({ timeout: 5_000 })
    await expect(win.getByTestId('close-tab-confirm-yes')).toBeVisible({ timeout: 5_000 })
    await win.getByTestId('close-tab-confirm-yes').click()
    await expect(win.locator('.rdr-tab', { hasText: TITLE_A })).toHaveCount(0)
    // 真进程重启（同一临时库新进程——非页面重载）
    await app.close()
    const restarted = await launchIsolation(userData)
    const win2 = await restarted.firstWindow()
    try {
      await expect(win2.getByRole('button', { name: '文献库', exact: true })).toBeVisible({ timeout: 20_000 })
      // 业务行在：两篇各一条已提交批注
      expect(await annotationRowsOf(userData, PAPER_A)).toHaveLength(1)
      expect(await annotationRowsOf(userData, PAPER_B)).toHaveLength(1)
      // history 空：新 processEpoch 新会话两侧零单元
      const counts = await win2.evaluate(async () => {
        const api = window.apiHistoryIsolation
        if (api === undefined) throw new Error('隔离桥缺失')
        const started = await api.start()
        if (!started.ok) throw new Error(started.error.message)
        const snapshot = await api.snapshot({ generation: started.data.snapshot.generation })
        if (!snapshot.ok) throw new Error(snapshot.error.message)
        return {
          status: snapshot.data.status,
          past: snapshot.data.past.length,
          future: snapshot.data.future.length,
          generation: snapshot.data.generation
        }
      })
      expect(counts.status).toBe('active')
      expect(counts.past).toBe(0)
      expect(counts.future).toBe(0)
      expect(counts.generation).not.toBe(oldGeneration)
      // 旧代命令 stale：重启前代际的逆向信封直接拒绝
      const stale = await win2.evaluate(async (gen) => {
        const api = window.apiHistoryIsolation
        if (api === undefined) throw new Error('隔离桥缺失')
        const res = await api.submit({
          generation: gen,
          request: {
            requestId: 900003,
            direction: 'undo' as const,
            expectedUnitId: 'w7d-old-unit',
            expectedHistoryVersion: 1,
            originInstance: 'e2e-bridge-probe'
          }
        })
        if (!res.ok) throw new Error(res.error.message)
        return { status: res.data.status, reason: res.data.reason }
      }, oldGeneration)
      expect(stale.status).toBe('stale')
    } finally {
      await restarted.close()
    }
  } finally {
    await app.close()
  }
})

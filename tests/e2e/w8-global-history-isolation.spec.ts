/**
 * W8 隔离联验一（场景 1/2/5——键、文本/IME、两域呈现）：显式隔离构建＋临时课题
 * 目录（w8-history-fixture 单源）。真实键 Ctrl+Z／Ctrl+Shift+Z／Ctrl+Y 跨
 * reader/lineage 两域撤/重做；[W11 片 U] 工具栏撤销/重做钮与键面同头（钮态=课
 * 题级方向可执行态，正反锚见场景 1b）；批注框局部历史只改文字、
 * IME 组合期三键零派发、compositionend 后一次按键恢复；R11 零写 committed 与
 * 实际 UPDATE 的定位 0/1 分断。断言真实中文卡题/PDF 正文/标注计数与 SQLite 行
 * 态。R10：每个 test 函数体首条可执行语句=启用守卫；一切 mkdtemp/launch 只在
 * 守卫后经夹具执行（无 suite 级钩子）。
 */
import { openTopicCreate } from './helpers/workspace-directory'
import { test, expect } from '@playwright/test'
import { guardHistoryCase } from '../utils/history-e2e-case'
import { PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import { liveDbScript } from './e2e-env'
import {
  annotationRowsOf, highlightOnce, nodeRows, saveComment,
  seedGraph, seedPaperPdf, setupStage, topicSnapshot
} from './helpers/w8-history-fixture'
import { dragCardOntoCard } from './helpers/w8-graph-gestures'

const PAPER_ID = 'w8-global-paper'
const PAPER_TITLE = 'W8 全局文献'
const NODE_TITLE = 'W8 全局图卡'
const PAPER_ID_2 = 'w8-global-paper-2'
// 第二篇题名不得含首篇子串（getByText 子串匹配+库表新序在前会抢 .first() 命中）
const PAPER_TITLE_2 = 'W8 二号文献'
const NODE_TITLE_2 = 'W8 二号图卡'

/** 单元面基线（不较版本——W4 本地和解可独立推进版本，不断言版本恒不变）。 */
async function unitIds(win: Parameters<typeof topicSnapshot>[0]): Promise<{ past: string[]; future: string[] }> {
  const snap = await topicSnapshot(win)
  return { past: snap.past.map((u) => u.unitId), future: snap.future.map((u) => u.unitId) }
}

test('W8 场景1 图域真实键撤/重做拖卡重排，撤至 reader 顶从图页按键跨页定位删批注', async () => {
  guardHistoryCase()
  const { app, win, userData } = await setupStage(async (u) => {
    await seedPaperPdf(u, PAPER_ID, PAPER_TITLE)
    // 第二卡=[W12-E1① 批三] 真实拖卡落点（slot-reroute 月组重排需第二卡；slot
    // 显式 0 基=断言确定性）；文本异于首篇——papers.sha256 唯一约束
    await seedPaperPdf(u, PAPER_ID_2, PAPER_TITLE_2, `${PDF_KNOWN_TEXT} G2`)
    await seedGraph(u, { nodes: [
      { paperId: PAPER_ID, title: NODE_TITLE, year: 2026, slot: 0 },
      { paperId: PAPER_ID_2, title: NODE_TITLE_2, year: 2026, slot: 1 }
    ] })
  })
  try {
    await highlightOnce(win, PAPER_TITLE)
    expect(await annotationRowsOf(userData, PAPER_ID)).toHaveLength(1)
    expect((await topicSnapshot(win)).version).toBe(1)

    await win.getByRole('button', { name: '脉络', exact: true }).click()
    const card = win.locator('.tl-card[data-node-id]').filter({ hasText: NODE_TITLE })
    await expect(card).toBeVisible({ timeout: 10_000 })
    const nodeId = await card.getAttribute('data-node-id')
    expect(nodeId).toBeTruthy()

    // [W12-E1① 批三] 图 B 受控正向位移→真实拖卡（全局图卡→全局图卡二右半，
    // node-move 退役后由 slot-reroute 承载；x/y 断言换槽位断言——等强换面）；
    // 此后焦点留画布，全部真实键
    await dragCardOntoCard(win, NODE_TITLE, NODE_TITLE_2, 0.75)
    await expect.poll(async () => (await nodeRows(userData, NODE_TITLE))[0]?.slot, { timeout: 10_000 }).toBe(1)
    const snap2 = await topicSnapshot(win)
    expect(snap2).toMatchObject({ version: 2, future: [] })
    expect(snap2.past.map((unit) => `${unit.domain}/${unit.command}`))
      .toEqual(['reader/annotation-create', 'lineage/slot-reroute'])

    // 真实 Ctrl+Z 撤本图重排（reader 顶不越顶）：SQLite 端态回种子槽位
    await win.keyboard.press('Control+z')
    await expect.poll(async () => (await nodeRows(userData, NODE_TITLE))[0]?.slot, { timeout: 10_000 }).toBe(0)
    expect((await topicSnapshot(win)).version).toBe(3)
    // S4 定位（R13 双置位）：目标卡被选中且卡题真实可见（非仅几何）
    await expect(win.locator('.tl-card.sel')).toHaveCount(1)
    await expect(win.locator('.tl-card.sel')).toContainText(NODE_TITLE)

    // Ctrl+Shift+Z 与 Ctrl+Y 两枚重做键分别覆盖（回写不等于槽位断言——用 SQL 行态）
    await win.keyboard.press('Control+Shift+Z')
    await expect.poll(async () => (await nodeRows(userData, NODE_TITLE))[0]?.slot, { timeout: 10_000 }).toBe(1)
    expect((await topicSnapshot(win)).version).toBe(4)
    await win.keyboard.press('Control+z')
    await expect.poll(async () => (await nodeRows(userData, NODE_TITLE))[0]?.slot, { timeout: 10_000 }).toBe(0)
    await win.keyboard.press('Control+y')
    await expect.poll(async () => (await nodeRows(userData, NODE_TITLE))[0]?.slot, { timeout: 10_000 }).toBe(1)
    expect((await topicSnapshot(win)).version).toBe(6)

    // 再撤至 reader 顶仍从图页按键：读/写/定位只归 reader，本图零写
    await win.keyboard.press('Control+z')
    await expect.poll(async () => (await nodeRows(userData, NODE_TITLE))[0]?.slot, { timeout: 10_000 }).toBe(0)
    await win.keyboard.press('Control+z')
    await expect.poll(async () => (await annotationRowsOf(userData, PAPER_ID)).length).toBe(0)
    // 跨页定位：reader 视图真实打开，看到目标 PDF 实字而非仅 activeTab 改了
    await expect(win.getByText(PDF_KNOWN_TEXT).first()).toBeVisible({ timeout: 20_000 })
    await expect(win.getByText('标注 0 条')).toBeVisible({ timeout: 10_000 })
    const snapEnd = await topicSnapshot(win)
    expect(snapEnd.version).toBe(8)
    expect(snapEnd.past).toEqual([])
    expect(snapEnd.future.map((unit) => `${unit.domain}/${unit.command}`))
      .toEqual(['reader/annotation-create', 'lineage/slot-reroute'])
  } finally {
    await app.close()
  }
})

test('W8 场景1b 库页真实键撤 reader 顶跨页定位＋reader 重做重建新行＋工具栏钮态课题口径', async () => {
  guardHistoryCase()
  const { app, win, userData } = await setupStage(async (u) => {
    await seedPaperPdf(u, PAPER_ID, PAPER_TITLE)
  })
  try {
    await highlightOnce(win, PAPER_TITLE)
    const before = await annotationRowsOf(userData, PAPER_ID)
    expect(before).toHaveLength(1)
    await win.getByRole('button', { name: '文献库', exact: true }).click()
    await expect(win.getByText(PAPER_TITLE)).toBeVisible()
    // 库页非编辑区真实键（R12 全业务视图口径）：读/写/定位只归 reader
    await win.keyboard.press('Control+z')
    await expect.poll(async () => (await annotationRowsOf(userData, PAPER_ID)).length).toBe(0)
    await expect(win.getByText(PDF_KNOWN_TEXT).first()).toBeVisible({ timeout: 20_000 })
    await expect(win.getByText('标注 0 条')).toBeVisible({ timeout: 10_000 })
    expect((await topicSnapshot(win)).version).toBe(2)
    // [W11 片 U] 工具栏钮态=课题级方向可执行态（与键面同头）：键面撤销落账后
    // 撤销无顶禁、重做有顶可点。旧负锚「有顶也不回落 B8/不启第二头」等价保有：
    // 下方重做经真实键仍走唯一课题头（新 UUID+版本恰进 1），B8 本地栈零入项锁
    // 在单元件 w11-u-toolbar-topic-history。
    await expect(win.getByTitle('撤销')).toBeDisabled({ timeout: 5_000 })
    await expect(win.getByTitle('重做')).toBeEnabled()
    // reader 页真实 Ctrl+Shift+Z 重做：重建批注=新 UUID 行
    await win.keyboard.press('Control+Shift+Z')
    await expect.poll(async () => (await annotationRowsOf(userData, PAPER_ID)).length).toBe(1)
    const rebuilt = (await annotationRowsOf(userData, PAPER_ID))[0]!
    expect(rebuilt.id).not.toBe(before[0]!.id)
    expect(rebuilt.quote_text).toBe(before[0]!.quote_text)
    expect((await topicSnapshot(win)).version).toBe(3)
    await expect(win.getByText('标注 1 条')).toBeVisible({ timeout: 10_000 })
    // [W11 片 U] 重做落账后钮态沿新顶翻转；点击撤销走同一课题头恰好一逆写
    //（真实文本+SQLite 断言）。
    await expect(win.getByTitle('撤销')).toBeEnabled({ timeout: 5_000 })
    await expect(win.getByTitle('重做')).toBeDisabled()
    await win.getByTitle('撤销').click()
    await expect(win.getByText('标注 0 条')).toBeVisible({ timeout: 10_000 })
    expect(await annotationRowsOf(userData, PAPER_ID)).toHaveLength(0)
    expect((await topicSnapshot(win)).version).toBe(4)
  } finally {
    await app.close()
  }
})

test('W8 场景2 批注框局部历史只改文字＋IME 组合期三键零派发＋结束后一次恢复', async () => {
  guardHistoryCase()
  const { app, win, userData } = await setupStage(async (u) => {
    await seedPaperPdf(u, PAPER_ID, PAPER_TITLE)
  })
  try {
    await highlightOnce(win, PAPER_TITLE)
    const base = await unitIds(win)
    expect(base.past).toHaveLength(1)

    // 批注 textarea 局部历史：真实 Ctrl+Z 只改文字——不调业务 reverse；W4 本地
    // 和解（自动写被局部撤回）结算窗后单元面=基线，版本可独立推进不恒断
    await win.getByTestId('annotation-rect').first().click()
    await win.getByTestId('annotation-menu').getByRole('button', { name: '添加笔记' }).click()
    const editor = win.getByTestId('annotation-editor')
    const ta = editor.getByRole('textbox', { name: '批注内容' })
    await expect(ta).toBeVisible()
    await ta.fill('局部草稿')
    await ta.press('Control+z')
    await expect(ta).toHaveValue('')
    await expect.poll(async () => unitIds(win)).toEqual(base) // 和解收口（自动写撤回）后单元面钉住
    await expect.poll(async () => (await annotationRowsOf(userData, PAPER_ID))[0]!.comment).toBe('')
    await ta.press('Escape')
    await expect(win.getByTestId('annotation-editor')).toHaveCount(0)

    // IME 组合期——框内（批注 textarea）三键零派发零拦截（不留待存草稿——
    // 自动写去抖与本断言无竞态）
    await win.getByTestId('annotation-rect').first().click()
    await win.getByTestId('annotation-menu').getByRole('button', { name: '添加笔记' }).click()
    const ta2 = win.getByTestId('annotation-editor').getByRole('textbox', { name: '批注内容' })
    await expect(ta2).toBeVisible()
    await ta2.evaluate((el) => {
      el.dispatchEvent(new CompositionEvent('compositionstart'))
      for (const init of [
        { key: 'z', ctrlKey: true, isComposing: true },
        { key: 'z', ctrlKey: true, shiftKey: true, isComposing: true },
        { key: 'y', ctrlKey: true, isComposing: true }
      ]) el.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }))
    })
    expect(await unitIds(win)).toEqual(base)
    await ta2.press('Escape')
    await expect(win.getByTestId('annotation-editor')).toHaveCount(0)

    // IME 组合期——框外（body）三键零派发；课题逆向与定位均零
    await win.evaluate(() => {
      document.body.dispatchEvent(new CompositionEvent('compositionstart'))
      for (const init of [
        { key: 'z', ctrlKey: true, isComposing: true },
        { key: 'z', ctrlKey: true, shiftKey: true, isComposing: true },
        { key: 'y', ctrlKey: true, isComposing: true }
      ]) document.body.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }))
    })
    expect(await unitIds(win)).toEqual(base)

    // compositionend 后一次实际按键恢复=恰好一条路径（undo create 一致执行）。
    // 版本取恢复前现值为基线作相对断言：W4 本地和解（批注框自动写/局部撤和解）
    // 可独立推进版本——计划明示不对组合期前版本作恒定断言；单元面已由
    // unitIds 全程钉住（不生成新业务单元、零业务逆向）。
    const beforeRestore = await topicSnapshot(win)
    expect(beforeRestore.past.map((u) => u.command)).toEqual(['annotation-create'])
    await win.evaluate(() => { document.body.dispatchEvent(new CompositionEvent('compositionend')) })
    await win.keyboard.press('Control+z')
    await expect.poll(async () => (await topicSnapshot(win)).version).toBe(beforeRestore.version + 1)
    await expect.poll(async () => (await annotationRowsOf(userData, PAPER_ID)).length).toBe(0)
    const restored = await topicSnapshot(win)
    expect(restored.past).toEqual([])
    expect(restored.future.map((u) => u.command)).toEqual(['annotation-create'])

    // 原生输入框默认撤销不受影响（workspaces 新课题名称输入框逐字原生撤销）
    await win.getByRole('button', { name: '文献库', exact: true }).click()
    await openTopicCreate(win)
    const input = win.locator('input[aria-label="新课题名称"]')
    await input.pressSequentially('W8X')
    await expect(input).toHaveValue('W8X')
    await input.press('Control+z')
    // Chromium 连打合并为一个原生撤销组——一次 Ctrl+Z 回退粒度可为一字符或整段；
    // 断言「原生撤销生效且只动文本」（值回退为前缀），课题栈不变由下方快照钉住
    await expect(input).toHaveValue(/^(|W|W8|W8X)$/)
    await expect(input).not.toHaveValue('W8X')
    const after = await topicSnapshot(win)
    expect(after.version).toBe(beforeRestore.version + 1)
    expect(after.past).toEqual([])
    expect(after.future.map((u) => u.command)).toEqual(['annotation-create'])
  } finally {
    await app.close()
  }
})

test('W8 场景5 R11 零写 committed 零定位与实际 UPDATE 定位分断（图页按键）', async () => {
  guardHistoryCase()
  const { app, win, userData } = await setupStage(async (u) => {
    await seedPaperPdf(u, PAPER_ID, PAPER_TITLE)
    await seedGraph(u, { nodes: [{ paperId: PAPER_ID, title: NODE_TITLE, year: 2026 }] })
  })
  try {
    await highlightOnce(win, PAPER_TITLE)
    // [UX6-A/R21] 成功无标记：两笔各在编辑器落定后按标注 ID 读回实际正文
    await saveComment(win, '甲', PAPER_ID)
    await saveComment(win, '乙', PAPER_ID)
    expect((await topicSnapshot(win)).version).toBe(3)
    expect((await topicSnapshot(win)).past.map((u) => u.command)).toEqual([
      'annotation-create', 'annotation-comment-save', 'annotation-comment-save'
    ])
    // 页外预置（活库纪律=制造无结构事件的外部前置）：撤写目标已落而和解未及——
    // 行值=顶单元 U2(甲→乙) 的 undo 目标「甲」，updatedAt 不动
    await liveDbScript(userData, 'run', 'UPDATE annotations SET comment = ? WHERE paper_id = ?', ['甲', PAPER_ID])
    expect((await annotationRowsOf(userData, PAPER_ID))[0]!.comment).toBe('甲')
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    const card = win.locator('.tl-card[data-node-id]').filter({ hasText: NODE_TITLE })
    await expect(card).toBeVisible({ timeout: 10_000 })
    // 图页按键 #1：顶 U2 undo 目标=甲==现行端态 → 零写 committed（R11 标记）→ 仅移栈零定位
    const rowBefore = (await annotationRowsOf(userData, PAPER_ID))[0]!
    await win.keyboard.press('Control+z')
    await expect.poll(async () => (await topicSnapshot(win)).version).toBe(4)
    const snap4 = await topicSnapshot(win)
    expect(snap4.past.map((u) => u.command)).toEqual(['annotation-create', 'annotation-comment-save'])
    expect(snap4.future.map((u) => u.command)).toEqual(['annotation-comment-save'])
    // 定位 0：仍在图页（卡可见），reader 未被打开；行值与 updatedAt 均未动
    const rowAfterZero = (await annotationRowsOf(userData, PAPER_ID))[0]!
    expect(rowAfterZero).toEqual(rowBefore)
    await expect(card).toBeVisible()
    await expect(win.getByText(PDF_KNOWN_TEXT)).toHaveCount(0)
    // 图页按键 #2：顶 U1 undo 目标=''≠甲 → 实际 UPDATE → 定位 1（跨页进 reader）
    await win.keyboard.press('Control+z')
    await expect.poll(async () => (await topicSnapshot(win)).version).toBe(5)
    await expect.poll(async () => (await annotationRowsOf(userData, PAPER_ID))[0]!.comment).toBe('')
    await expect(win.getByText(PDF_KNOWN_TEXT).first()).toBeVisible({ timeout: 20_000 })
    await expect(win.getByText('标注 1 条')).toBeVisible({ timeout: 10_000 })
    expect((await topicSnapshot(win)).future.map((u) => u.command))
      .toEqual(['annotation-comment-save', 'annotation-comment-save'])

    // 真实重做键分断（W8 返工 F3：计划 S5.5 两种写入结果按方向分别联验——既有
    // 两分支均为 Ctrl+Z；R11 负标记口径对 redo 方向同样以真实键联验定位 0/1）
    // 重做实写：图页 Ctrl+Y，重做顶 U1 目标「甲」≠现行''→ 实际 UPDATE → 定位 1
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await expect(card).toBeVisible({ timeout: 10_000 })
    await win.keyboard.press('Control+y')
    await expect.poll(async () => (await topicSnapshot(win)).version).toBe(6)
    await expect.poll(async () => (await annotationRowsOf(userData, PAPER_ID))[0]!.comment).toBe('甲')
    await expect(win.getByText(PDF_KNOWN_TEXT).first()).toBeVisible({ timeout: 20_000 })
    await expect(win.getByText('标注 1 条')).toBeVisible({ timeout: 10_000 })
    // 重做零写：页外预置重做顶 U2 目标「乙」已落 → Ctrl+Shift+Z 零写 committed
    // （R11 标记）→ 仅移栈零定位：仍在图页（卡可见、reader 未被打开）、行值与
    // updatedAt 均未动
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await expect(card).toBeVisible({ timeout: 10_000 })
    await liveDbScript(userData, 'run', 'UPDATE annotations SET comment = ? WHERE paper_id = ?', ['乙', PAPER_ID])
    const rowBeforeRedo = (await annotationRowsOf(userData, PAPER_ID))[0]!
    await win.keyboard.press('Control+Shift+Z')
    await expect.poll(async () => (await topicSnapshot(win)).version).toBe(7)
    const rowAfterRedoZero = (await annotationRowsOf(userData, PAPER_ID))[0]!
    expect(rowAfterRedoZero).toEqual(rowBeforeRedo)
    await expect(card).toBeVisible()
    await expect(win.getByText(PDF_KNOWN_TEXT)).toHaveCount(0)
    const snapEnd = await topicSnapshot(win)
    expect(snapEnd.past.map((u) => u.command)).toEqual([
      'annotation-create', 'annotation-comment-save', 'annotation-comment-save'
    ])
    expect(snapEnd.future).toEqual([])
  } finally {
    await app.close()
  }
})

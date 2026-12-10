/**
 * W7a 删除隔离验收（F-UNDOHIST-02 W7a；显式隔离构建+临时课题目录，F5 纪律：
 * 逐例独立 test（config 90s 上限）＋每例独立 setupStage 迁移→close→seed→
 * launch＋1024×768 滚动锚定）。a 旅程两例：篇删/夹删——真 Selection 建批注→
 * 真撤到 future→冻结旧 {generation, direction, expectedUnitId,
 * expectedHistoryVersion}→真实库页删除并确认→观察幸存实字＋folders→lineage
 * 双播顺序→隔离桥新 requestId 发旧 redo→拒绝、DB 行不复活、B 可撤。夹删另验
 * 主题节点与存活邻图。断言一律真实文本＋真实库回读。
 * [W11 片 L] 第三例=正常 UI 正例（零测试驱动）：撤销走 W11-U 工具栏钮
 * （reader-toolbar-undo——与键面同一入场槽），删除走库页右键真实入口；断言
 * 钮态（课题级方向可执行态随 evicted 刷新）＋隔离桥权威快照＋DB 实值三面。
 */
import { test, expect, type Page } from '@playwright/test'
import { guardHistoryCase } from '../utils/history-e2e-case'
import { PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import { liveDbScript } from './e2e-env'
import {
  annotationRowsOf,
  armBroadcastRecorder,
  freezeRedoTarget,
  readBroadcastOrder,
  scalarQuery,
  seedGraph,
  seedPaperPdf,
  setupStage,
  submitRedoViaBridge
} from './w7-lifecycle-env'

const PAPER_A = 'w7-paper-a'
const TITLE_A = 'W7 甲文献'
const PAPER_B = 'w7-paper-b'
const TITLE_B = 'W7 乙文献'
const FOLDER_A = 'w7-folder-a'
const FOLDER_A_NAME = 'W7 甲夹'
const FOLDER_B = 'w7-folder-b'
const FOLDER_B_NAME = 'W7 乙夹'
const FOLDER_X = 'w7-folder-x'
const FOLDER_X_NAME = 'W7 域夹'
const FOLDER_Y = 'w7-folder-y'
const FOLDER_Y_NAME = 'W7 幸存夹'
const PAPER_X = 'w7-paper-x'
const TITLE_X = 'W7 域文献'
const PAPER_Y = 'w7-paper-y'
const TITLE_Y = 'W7 幸存文献'
const TOPIC_NODE_ID = 'w7-topic-node'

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

/** 受控真撤销到 future（隔离构建装配的逆向入口；非生产用户路径——W2 先例）。 */
async function undoToFuture(win: Page, paperId: string): Promise<void> {
  const ok = await win.evaluate(async (id) => {
    const commands = (window as unknown as {
      __synapseW2TopicHistory?: { undo(paperId: string): Promise<boolean> }
    }).__synapseW2TopicHistory
    if (commands === undefined) throw new Error('W2 隔离逆向入口缺失')
    return commands.undo(id)
  }, paperId)
  expect(ok, '撤销到 future 成功').toBe(true)
  await expect(win.getByText('标注 0 条')).toBeVisible({ timeout: 10_000 })
}

async function gotoLibrary(win: Page): Promise<void> {
  await win.getByRole('button', { name: '文献库', exact: true }).click()
  await expect(win.getByText(TITLE_A).or(win.getByText(TITLE_X))).toBeVisible({ timeout: 10_000 })
}

test('W7a 篇删旅程：真撤到 future→真删→双播序→新号旧 redo 拒绝零复活、B 可撤', async () => {
  guardHistoryCase()
  const { app, win, userData } = await setupStage(async (u) => {
    await seedPaperPdf(u, PAPER_A, TITLE_A, `${PDF_KNOWN_TEXT} A`)
    await seedPaperPdf(u, PAPER_B, TITLE_B, `${PDF_KNOWN_TEXT} B`)
    // folders+nodes 单次种子（assignFolder 落归属）；主题节点与边=seeder 不可
    // 表达的被测前置（liveDbScript——无结构事件的库态前置）
    await seedGraph(u, {
      folders: [
        { id: FOLDER_A, name: FOLDER_A_NAME },
        { id: FOLDER_B, name: FOLDER_B_NAME }
      ],
      nodes: [
        { paperId: PAPER_A, title: TITLE_A, year: 2026, folderId: FOLDER_A },
        { paperId: PAPER_B, title: TITLE_B, year: 2026, folderId: FOLDER_B }
      ]
    })
    await liveDbScript(u, 'run',
      "INSERT INTO lineage_nodes (id, paper_id, title, year, x, y, created_at, updated_at, folder_id) VALUES (?, NULL, 'W7 主题节点', NULL, NULL, NULL, 't', 't', ?)",
      [TOPIC_NODE_ID, FOLDER_A])
    await liveDbScript(u, 'run',
      "INSERT INTO lineage_edges (id, from_node, to_node, label, created_at, updated_at) SELECT 'w7-edge-a', n.id, ?, '', 't', 't' FROM lineage_nodes n WHERE n.paper_id = ?",
      [TOPIC_NODE_ID, PAPER_A])
  })
  try {
    // B 的可执行项先建（undo=LIFO——A 撤销后 B create 会清 future：B create
    // 必须先于 A create/撤销）
    await highlightOnce(win, TITLE_B)
    await gotoLibrary(win)
    await highlightOnce(win, TITLE_A)
    // A 为活动 tab：撤销到 future（future=[A-create]，past=[B-create] 可撤）
    await undoToFuture(win, PAPER_A)
    const frozen = await freezeRedoTarget(win)
    await armBroadcastRecorder(win)
    await gotoLibrary(win)
    const rowA = win.locator('.lib-row', { hasText: TITLE_A })
    await rowA.scrollIntoViewIfNeeded()
    await rowA.click({ button: 'right' })
    await win.locator('[data-testid="paper-row-menu"] button', { hasText: '删除文献' }).click()
    await expect(win.getByText('删除文献？')).toBeVisible({ timeout: 5_000 })
    await win.getByRole('button', { name: '删除文献', exact: true }).last().click()
    // 第一窗确认后 AI 域级联门（合计>0 → 第二窗「确认删除 AI 会话资源？」）——
    // 有则点「确认删除」放行，无则已直删（合计=0 零第二窗）
    try {
      await win.getByRole('button', { name: '确认删除', exact: true }).click({ timeout: 5_000 })
    } catch {
      // 零 AI 资产：无第二窗
    }
    // 幸存 B 实字＋A 消失（列表真实刷新）
    await expect(win.getByText(TITLE_B)).toBeVisible({ timeout: 10_000 })
    await expect(win.getByText(TITLE_A)).toHaveCount(0)
    // 结构双播顺序（folders→lineage；IPC 事件异步到达——轮询至相等）
    await expect(async () => {
      expect(await readBroadcastOrder(win)).toEqual(['folders', 'lineage'])
    }).toPass({ timeout: 10_000 })
    // 库端态：A 篇行/批注/图节点全灭
    expect(await scalarQuery(userData, 'SELECT COUNT(*) c FROM papers WHERE id = ?', [PAPER_A])).toBe(0)
    expect(await annotationRowsOf(userData, PAPER_A)).toHaveLength(0)
    expect(await scalarQuery(userData, 'SELECT COUNT(*) c FROM lineage_nodes WHERE paper_id = ?', [PAPER_A])).toBe(0)
    // 隔离桥新 requestId 发旧 redo：拒绝、零重建
    const redo = await submitRedoViaBridge(win, frozen, 900001)
    expect(redo.status).toBe('rejected')
    expect(await annotationRowsOf(userData, PAPER_A)).toHaveLength(0)
    // B 可撤（受控逆向真实执行——切到 B tab 后断言其真实计数）
    await win.getByRole('button', { name: '阅读器', exact: true }).click()
    await win.locator('.rdr-tab', { hasText: TITLE_B }).click()
    await undoToFuture(win, PAPER_B)
    expect(await annotationRowsOf(userData, PAPER_B)).toHaveLength(0)
  } finally {
    await app.close()
  }
})

/** 隔离桥权威快照读数（past/future 单元数——main 权威，不经 renderer 投影）。 */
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

test('W7a 篇删正常 UI 正例：工具栏撤销到 future→UI 删→钮态随 evicted 刷新＋幸存项钮撤（零测试驱动）', async () => {
  guardHistoryCase()
  const { app, win, userData } = await setupStage(async (u) => {
    await seedPaperPdf(u, PAPER_A, TITLE_A, `${PDF_KNOWN_TEXT} A`)
    await seedPaperPdf(u, PAPER_B, TITLE_B, `${PDF_KNOWN_TEXT} B`)
    // A/B 各有节点，A 另有一条边（usePaperDeleteFlow：edgeCount=0 →静默直删路
    // 径不出现「删除文献？」保护窗——本例锁定保护路径，与驱动版篇删同一删除
    // 入口形状）
    await seedGraph(u, {
      folders: [
        { id: FOLDER_A, name: FOLDER_A_NAME },
        { id: FOLDER_B, name: FOLDER_B_NAME }
      ],
      nodes: [
        { paperId: PAPER_A, title: TITLE_A, year: 2026, folderId: FOLDER_A },
        { paperId: PAPER_B, title: TITLE_B, year: 2026, folderId: FOLDER_B }
      ]
    })
    // A 的边（保护路径判据=edgeCount>0——主题节点+边与驱动版篇删同型；
    // 无边→静默直删路径，AI 级联窗直出、无「删除文献？」保护窗）
    await liveDbScript(u, 'run',
      "INSERT INTO lineage_nodes (id, paper_id, title, year, x, y, created_at, updated_at, folder_id) VALUES (?, NULL, 'W7 主题节点', NULL, NULL, NULL, 't', 't', ?)",
      [TOPIC_NODE_ID, FOLDER_A])
    await liveDbScript(u, 'run',
      "INSERT INTO lineage_edges (id, from_node, to_node, label, created_at, updated_at) SELECT 'w7-edge-a', n.id, ?, '', 't', 't' FROM lineage_nodes n WHERE n.paper_id = ?",
      [TOPIC_NODE_ID, PAPER_A])
  })
  const undoBtn = win.getByTestId('reader-toolbar-undo')
  const redoBtn = win.getByTestId('reader-toolbar-redo')
  try {
    // 真实正向两笔（B 先建=LIFO 底；A 建后为活动 tab 顶）
    await highlightOnce(win, TITLE_B)
    await gotoLibrary(win)
    await highlightOnce(win, TITLE_A)
    // 权威两侧就位后再核钮态：past=[B,A] future 空——undo 可点、redo 如实禁用
    await expect(async () => {
      expect(await readStackCounts(win)).toEqual({ past: 2, future: 0 })
    }).toPass({ timeout: 10_000 })
    await expect(undoBtn).toBeEnabled()
    await expect(redoBtn).toBeDisabled()
    // 正常 UI 撤销（W11-U 工具栏钮——与键面同一入场槽，零测试驱动）：A 建层退到 future
    await undoBtn.click()
    await expect(win.getByText('标注 0 条')).toBeVisible({ timeout: 10_000 })
    await expect(async () => {
      expect(await readStackCounts(win)).toEqual({ past: 1, future: 1 })
    }).toPass({ timeout: 10_000 })
    await expect(redoBtn).toBeEnabled()
    // UI 删 A（库页右键真实删除入口）
    await gotoLibrary(win)
    const rowA = win.locator('.lib-row', { hasText: TITLE_A })
    await rowA.scrollIntoViewIfNeeded()
    await rowA.click({ button: 'right' })
    await win.locator('[data-testid="paper-row-menu"] button', { hasText: '删除文献' }).click()
    await expect(win.getByText('删除文献？')).toBeVisible({ timeout: 5_000 })
    await win.getByRole('button', { name: '删除文献', exact: true }).last().click()
    // 第一窗确认后 AI 域级联门（合计>0 → 第二窗「确认删除 AI 会话资源？」）——
    // 有则点「确认删除」放行，无则已直删（合计=0 零第二窗）
    try {
      await win.getByRole('button', { name: '确认删除', exact: true }).click({ timeout: 5_000 })
    } catch {
      // 零 AI 资产：无第二窗
    }
    // 幸存 B 实字＋A 消失（列表真实刷新）
    await expect(win.getByText(TITLE_B)).toBeVisible({ timeout: 10_000 })
    await expect(win.getByText(TITLE_A)).toHaveCount(0)
    // 库端态：A 篇行/批注/图节点全灭；幸存 B 节点原样
    expect(await scalarQuery(userData, 'SELECT COUNT(*) c FROM papers WHERE id = ?', [PAPER_A])).toBe(0)
    expect(await annotationRowsOf(userData, PAPER_A)).toHaveLength(0)
    expect(await scalarQuery(userData, 'SELECT COUNT(*) c FROM lineage_nodes WHERE paper_id = ?', [PAPER_A])).toBe(0)
    expect(await scalarQuery(userData, 'SELECT COUNT(*) c FROM lineage_nodes WHERE paper_id = ?', [PAPER_B])).toBe(1)
    // 权威相交清除：future 恰清 A-create、幸存 past 不动（相交=只清触及）
    await expect(async () => {
      expect(await readStackCounts(win)).toEqual({ past: 1, future: 0 })
    }).toPass({ timeout: 10_000 })
    // 幸存项经正常 UI 钮撤：回阅读器切 B tab——redo 钮因 evicted 刷新如实禁用
    //（future 已清；钮态=课题级方向可执行态投影，非几何残留）
    await win.getByRole('button', { name: '阅读器', exact: true }).click()
    await win.locator('.rdr-tab', { hasText: TITLE_B }).click()
    await expect(redoBtn).toBeDisabled()
    await expect(undoBtn).toBeEnabled()
    await undoBtn.click()
    await expect(win.getByText('标注 0 条')).toBeVisible({ timeout: 10_000 })
    expect(await annotationRowsOf(userData, PAPER_B)).toHaveLength(0)
    // 终态钮态：past 空=undo 禁用；future=[B-create] 且 B tab 在场=redo 可点
    await expect(undoBtn).toBeDisabled()
    await expect(redoBtn).toBeEnabled()
  } finally {
    await app.close()
  }
})

test('W7a 夹删旅程：主题节点随域灭＋存活邻图原样＋双播序＋新号旧 redo 拒绝', async () => {
  guardHistoryCase()
  const { app, win, userData } = await setupStage(async (u) => {
    await seedPaperPdf(u, PAPER_X, TITLE_X, `${PDF_KNOWN_TEXT} X`)
    await seedPaperPdf(u, PAPER_Y, TITLE_Y, `${PDF_KNOWN_TEXT} Y`)
    await seedGraph(u, {
      folders: [
        { id: FOLDER_X, name: FOLDER_X_NAME },
        { id: FOLDER_Y, name: FOLDER_Y_NAME }
      ],
      nodes: [
        { paperId: PAPER_X, title: TITLE_X, year: 2026, folderId: FOLDER_X },
        { paperId: PAPER_Y, title: TITLE_Y, year: 2026, folderId: FOLDER_Y }
      ]
    })
    await liveDbScript(u, 'run',
      "INSERT INTO lineage_nodes (id, paper_id, title, year, x, y, created_at, updated_at, folder_id) VALUES (?, NULL, 'W7 域主题节点', NULL, NULL, NULL, 't', 't', ?)",
      ['w7-topic-x', FOLDER_X])
    await liveDbScript(u, 'run',
      "INSERT INTO lineage_edges (id, from_node, to_node, label, created_at, updated_at) SELECT 'w7-edge-x', n.id, 'w7-topic-x', '', 't', 't' FROM lineage_nodes n WHERE n.paper_id = ?",
      [PAPER_X])
  })
  try {
    await highlightOnce(win, TITLE_X)
    await undoToFuture(win, PAPER_X)
    const frozen = await freezeRedoTarget(win)
    await armBroadcastRecorder(win)
    await gotoLibrary(win)
    const rowX = win.locator('.lib-fn-row', { hasText: FOLDER_X_NAME })
    await rowX.scrollIntoViewIfNeeded()
    await rowX.click({ button: 'right' })
    await win.locator('[data-testid="folder-menu"] button', { hasText: '删除文件夹' }).click()
    await expect(win.getByText(`删除文件夹「${FOLDER_X_NAME}」？`)).toBeVisible({ timeout: 5_000 })
    // 确认钮在 lineage.graph 载入完成前 disabled——先等 enabled 再点（防空点击）
    const confirmFolder = win.getByRole('button', { name: '删除文件夹', exact: true }).last()
    await expect(confirmFolder).toBeEnabled({ timeout: 10_000 })
    await confirmFolder.click()
    // AI 域级联门第二窗同上（有则放行，无则已直删）
    try {
      await win.getByRole('button', { name: '确认删除', exact: true }).click({ timeout: 5_000 })
    } catch {
      // 零 AI 资产：无第二窗
    }
    await expect(win.getByText(TITLE_Y)).toBeVisible({ timeout: 10_000 })
    await expect(win.getByText(TITLE_X)).toHaveCount(0)
    await expect(win.locator('.lib-fn-row', { hasText: FOLDER_X_NAME })).toHaveCount(0)
    // 双播顺序（folders→lineage；IPC 事件异步到达——轮询至相等）
    await expect(async () => {
      expect(await readBroadcastOrder(win)).toEqual(['folders', 'lineage'])
    }).toPass({ timeout: 10_000 })
    // 库端态：域夹全灭（含主题节点与边）；幸存邻图原样
    expect(await scalarQuery(userData, 'SELECT COUNT(*) c FROM papers WHERE folder_id = ?', [FOLDER_X])).toBe(0)
    expect(await scalarQuery(userData, 'SELECT COUNT(*) c FROM lineage_nodes WHERE folder_id = ?', [FOLDER_X])).toBe(0)
    expect(await scalarQuery(userData, 'SELECT COUNT(*) c FROM lineage_nodes WHERE folder_id = ?', [FOLDER_Y])).toBe(1)
    expect(await scalarQuery(userData, 'SELECT COUNT(*) c FROM lineage_edges WHERE id = ?', ['w7-edge-x'])).toBe(0)
    expect(await annotationRowsOf(userData, PAPER_X)).toHaveLength(0)
    // 隔离桥新号旧 redo：拒绝、零重建
    const redo = await submitRedoViaBridge(win, frozen, 900002)
    expect(redo.status).toBe('rejected')
    expect(await annotationRowsOf(userData, PAPER_X)).toHaveLength(0)
  } finally {
    await app.close()
  }
})

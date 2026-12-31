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
 * [T6.1-B 等强对照] 「两条篇删先后开不同夹 B/A」的多夹同时编辑前提随范围收紧
 * 退役：A/B 改同夹（B 底 A 顶与 A 连边/主题节点保持），异夹反例改由幸存对象 C
 * 承载——C 篇/节点/种子批注行全程零 UI 写，删除后行级幸存断言=异夹注入与按键
 * 清除不误伤；幸存撤销资格不误清=隔离桥权威读数（past 恰 1、future 空）＋B 真
 * 撤；负例不靠切夹清史。普通列表无虚拟行：开写前先经唯一选夹入口进目标夹。
 * 夹删例：删当前夹后只回主图（结构回退=重核安装），Y 不混列，重做证据后再合法
 * 进入 Y 看原标题。
 */
import { test, expect, type Page } from '@playwright/test'
import { guardHistoryCase } from '../utils/history-e2e-case'
import { PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import { liveDbScript, seedAnnotation } from './e2e-env'
import { readerUndoButton } from './helpers/w11-t-history-controls'
import { topicSnapshot } from './helpers/w8-history-fixture'
import {
  annotationRowsOf,
  armBroadcastRecorder,
  freezeReverseTarget,
  launchIsolation,
  readBroadcastOrder,
  scalarQuery,
  seedGraph,
  seedPaperPdf,
  setupStage,
  submitFrozenReverse
} from './w7-lifecycle-env'

const PAPER_A = 'w7-paper-a'
const TITLE_A = 'W7 甲文献'
const PAPER_B = 'w7-paper-b'
const TITLE_B = 'W7 乙文献'
const PAPER_C = 'w7-paper-c'
const TITLE_C = 'W7 异夹幸存文献'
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

/** [T6.1-B] 普通列表无虚拟行：开写前先经唯一选夹入口进入目标夹（行点击=已核
 *  select；空课题=零工作直入，不预定稿）。 */
async function enterFolderFor(win: Page, folderId: string, title: string): Promise<void> {
  await win.locator(`.lib-fn-row[data-folder-id="${folderId}"]`).click()
  await expect(win.locator('.lib-row', { hasText: title })).toBeVisible({ timeout: 10_000 })
}

/** [W11-T] 真撤销到 future（reader 工具栏真实 U钮——与键面同一入场槽；
 * 对同一顶构造 future；「标注 0 条」真实文本保留）。活动篇=撤销顶所在篇，
 * 指名参数随受控入口一并退役（调用方已先切到目标 tab）。 */
async function undoToFuture(win: Page): Promise<void> {
  await readerUndoButton(win).click()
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
    await seedPaperPdf(u, PAPER_C, TITLE_C, `${PDF_KNOWN_TEXT} C`)
    // folders+nodes 单次种子（assignFolder 落归属）；主题节点与边=seeder 不可
    // 表达的被测前置（liveDbScript——无结构事件的库态前置）。
    // [T6.1-B] A/B 同夹（多夹同时编辑前提退役——B 底 A 顶保持）；C=异夹幸存
    // 对象（全程零 UI 写，删除后行级幸存=注入/按键清除不误伤的对照面）
    await seedGraph(u, {
      folders: [
        { id: FOLDER_A, name: FOLDER_A_NAME },
        { id: FOLDER_B, name: FOLDER_B_NAME }
      ],
      nodes: [
        { paperId: PAPER_A, title: TITLE_A, year: 2026, folderId: FOLDER_A },
        { paperId: PAPER_B, title: TITLE_B, year: 2026, folderId: FOLDER_A },
        { paperId: PAPER_C, title: TITLE_C, year: 2026, folderId: FOLDER_B }
      ]
    })
    await seedAnnotation(u, {
      id: 'w7-c-seed', paperId: PAPER_C, page: 0, kind: 'highlight', color: 'yellow',
      quoteText: `${PDF_KNOWN_TEXT} C`, prefixText: '', suffixText: '', startOffset: 0,
      endOffset: `${PDF_KNOWN_TEXT} C`.length, comment: ''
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
    // 必须先于 A create/撤销）。[T6.1-B] 先经唯一选夹入口进 FOLDER_A
    await enterFolderFor(win, FOLDER_A, TITLE_B)
    await highlightOnce(win, TITLE_B)
    await gotoLibrary(win)
    await highlightOnce(win, TITLE_A)
    // A 为活动 tab：撤销到 future（future=[A-create]，past=[B-create] 可撤）
    await undoToFuture(win)
    const frozen = await freezeReverseTarget(win, 'redo', PAPER_A)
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
    // 幸存 B 实字＋A 消失（列表真实刷新——同夹幸存）；异夹幸存篇不入本夹列表
    await expect(win.getByText(TITLE_B)).toBeVisible({ timeout: 10_000 })
    await expect(win.getByText(TITLE_A)).toHaveCount(0)
    await expect(win.getByText(TITLE_C), '异夹幸存篇不混列').toHaveCount(0)
    await expect(win.locator(`.lib-fn-row[data-folder-id="${FOLDER_B}"]`), '异夹导航行在').toBeVisible()
    // 结构双播顺序（folders→lineage；IPC 事件异步到达——轮询至相等）
    await expect(async () => {
      expect(await readBroadcastOrder(win)).toEqual(['folders', 'lineage'])
    }).toPass({ timeout: 10_000 })
    // 库端态：A 篇行/批注/图节点全灭；异夹 C 篇/节点/种子批注行全程原样
    expect(await scalarQuery(userData, 'SELECT COUNT(*) c FROM papers WHERE id = ?', [PAPER_A])).toBe(0)
    expect(await annotationRowsOf(userData, PAPER_A)).toHaveLength(0)
    expect(await scalarQuery(userData, 'SELECT COUNT(*) c FROM lineage_nodes WHERE paper_id = ?', [PAPER_A])).toBe(0)
    expect(await scalarQuery(userData, 'SELECT COUNT(*) c FROM papers WHERE id = ?', [PAPER_C])).toBe(1)
    expect(await scalarQuery(userData, 'SELECT COUNT(*) c FROM lineage_nodes WHERE paper_id = ?', [PAPER_C])).toBe(1)
    expect(await annotationRowsOf(userData, PAPER_C)).toHaveLength(1)
    // [受控资格不误清] 隔离桥权威读数：删除按键清除只摘 A 命中单元——幸存 B 的
    // 撤销资格（past 恰 1、future 空）未被波及（与旧 redo 新号拒绝互为正反例）
    await expect(async () => {
      expect(await readStackCounts(win)).toEqual({ past: 1, future: 0 })
    }).toPass({ timeout: 10_000 })
    // 隔离桥新 requestId 发旧 redo：拒绝、零重建
    const redo = await submitFrozenReverse(win, frozen, 900001)
    expect(redo.status).toBe('rejected')
    expect(await annotationRowsOf(userData, PAPER_A)).toHaveLength(0)
    // B 可撤（受控逆向真实执行——同夹幸存行真实入口激活既有 B tab 后断言真实计数）
    await win.getByText(TITLE_B).first().dblclick()
    await undoToFuture(win)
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
    await seedPaperPdf(u, PAPER_C, TITLE_C, `${PDF_KNOWN_TEXT} C`)
    // A/B 各有节点，A 另有一条边（usePaperDeleteFlow：edgeCount=0 →静默直删路
    // 径不出现「删除文献？」保护窗——本例锁定保护路径，与驱动版篇删同一删除
    // 入口形状）。[T6.1-B] A/B 同夹（多夹同时编辑前提退役）；C=异夹幸存对象
    //（全程零 UI 写——幸存断言与驱动版篇删同判据）
    await seedGraph(u, {
      folders: [
        { id: FOLDER_A, name: FOLDER_A_NAME },
        { id: FOLDER_B, name: FOLDER_B_NAME }
      ],
      nodes: [
        { paperId: PAPER_A, title: TITLE_A, year: 2026, folderId: FOLDER_A },
        { paperId: PAPER_B, title: TITLE_B, year: 2026, folderId: FOLDER_A },
        { paperId: PAPER_C, title: TITLE_C, year: 2026, folderId: FOLDER_B }
      ]
    })
    await seedAnnotation(u, {
      id: 'w7-c-seed-ui', paperId: PAPER_C, page: 0, kind: 'highlight', color: 'yellow',
      quoteText: `${PDF_KNOWN_TEXT} C`, prefixText: '', suffixText: '', startOffset: 0,
      endOffset: `${PDF_KNOWN_TEXT} C`.length, comment: ''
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
    // 真实正向两笔（B 先建=LIFO 底；A 建后为活动 tab 顶）。[T6.1-B] 先经唯一
    // 选夹入口进 FOLDER_A
    await enterFolderFor(win, FOLDER_A, TITLE_B)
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
    // 幸存 B 实字＋A 消失（列表真实刷新——同夹幸存）；异夹幸存篇不入本夹列表
    await expect(win.getByText(TITLE_B)).toBeVisible({ timeout: 10_000 })
    await expect(win.getByText(TITLE_A)).toHaveCount(0)
    await expect(win.getByText(TITLE_C), '异夹幸存篇不混列').toHaveCount(0)
    // 库端态：A 篇行/批注/图节点全灭；幸存 B 节点原样；异夹 C 篇/节点/种子批注行原样
    expect(await scalarQuery(userData, 'SELECT COUNT(*) c FROM papers WHERE id = ?', [PAPER_A])).toBe(0)
    expect(await annotationRowsOf(userData, PAPER_A)).toHaveLength(0)
    expect(await scalarQuery(userData, 'SELECT COUNT(*) c FROM lineage_nodes WHERE paper_id = ?', [PAPER_A])).toBe(0)
    expect(await scalarQuery(userData, 'SELECT COUNT(*) c FROM lineage_nodes WHERE paper_id = ?', [PAPER_B])).toBe(1)
    expect(await scalarQuery(userData, 'SELECT COUNT(*) c FROM papers WHERE id = ?', [PAPER_C])).toBe(1)
    expect(await scalarQuery(userData, 'SELECT COUNT(*) c FROM lineage_nodes WHERE paper_id = ?', [PAPER_C])).toBe(1)
    expect(await annotationRowsOf(userData, PAPER_C)).toHaveLength(1)
    // 权威相交清除：future 恰清 A-create、幸存 past 不动（相交=只清触及——
    // [T6.1-B] 该读数兼受控资格不误清证：幸存撤销资格未被按键清除波及）
    await expect(async () => {
      expect(await readStackCounts(win)).toEqual({ past: 1, future: 0 })
    }).toPass({ timeout: 10_000 })
    // 幸存项经正常 UI 钮撤：同夹幸存行真实入口激活既有 B tab——redo 钮因
    // evicted 刷新如实禁用（future 已清；钮态=课题级方向可执行态投影，非几何残留）
    await win.getByText(TITLE_B).first().dblclick()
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
    // 写入前先在 Y 核实幸存篇，再入 X 真高亮、撤销；两次均走正常选夹入口。
    await enterFolderFor(win, FOLDER_Y, TITLE_Y)
    await enterFolderFor(win, FOLDER_X, TITLE_X)
    await highlightOnce(win, TITLE_X)
    await undoToFuture(win)
    const frozen = await freezeReverseTarget(win, 'redo', PAPER_X)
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
    // 删当前夹后只回主图。幸存夹的目录行与篇数仍在，正文只能在进入该夹后显示。
    const mainRow = win.locator('.lib-fn-row[data-folder-id="__main__"]')
    await expect(mainRow).toHaveAttribute('aria-current', 'true', { timeout: 10_000 })
    await expect(win.getByText(TITLE_X)).toHaveCount(0)
    await expect(win.locator('.lib-fn-row', { hasText: FOLDER_X_NAME })).toHaveCount(0)
    await expect(win.locator('.lib-fn-row', { hasText: FOLDER_Y_NAME }), '幸存夹导航行在').toBeVisible()
    await expect(win.getByText(TITLE_Y), '幸存夹篇不入主图列表').toHaveCount(0)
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
    const redo = await submitFrozenReverse(win, frozen, 900002)
    expect(redo.status).toBe('rejected')
    expect(await annotationRowsOf(userData, PAPER_X)).toHaveLength(0)
    // [T6.2] 已删夹的标签不再构成工作。原进程先验淘汰结果，再直入幸存夹，不定稿。
    const afterDelete = await topicSnapshot(win)
    expect(afterDelete.past).toHaveLength(0)
    expect(afterDelete.future).toHaveLength(0)
    const survivor = win.locator(`.lib-fn-row[data-folder-id="${FOLDER_Y}"]`)
    await expect(survivor.locator('.lib-fn-ct')).toHaveText('1')
    await survivor.click()
    await expect(survivor).toHaveAttribute('aria-current', 'true')
    await expect(mainRow).not.toHaveAttribute('aria-current', 'true')
    await expect(win.locator('.lib-row .lib-r-title')).toHaveText([TITLE_Y])
    await expect(win.getByText(TITLE_X)).toHaveCount(0)
    expect(await topicSnapshot(win)).toEqual(afterDelete)
    expect(await annotationRowsOf(userData, PAPER_X)).toHaveLength(0)
  } finally {
    await app.close()
  }
  // 双播、旧号拒绝和零复活已在原进程证明。重启只验证原库持久化和幸存篇可读。
  const reopened = await launchIsolation(userData)
  try {
    const library = await reopened.firstWindow()
    await expect(library.locator('.lib-fn-row[aria-current="true"]')).toHaveAttribute('data-folder-id', '__main__')
    await expect(library.locator(`.lib-fn-row[data-folder-id="${FOLDER_X}"]`)).toHaveCount(0)
    await enterFolderFor(library, FOLDER_Y, TITLE_Y)
    await expect(library.locator('.lib-row .lib-r-title')).toHaveText([TITLE_Y])
    expect(await annotationRowsOf(userData, PAPER_X)).toHaveLength(0)
  } finally {
    await reopened.close()
  }
})

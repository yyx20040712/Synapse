/**
 * W8 隔离联验二（场景 3/4——W5 定稿、W6 切换门、错图）：显式隔离构建＋临时课题
 * 目录（w8-history-fixture 单源；每例独立 mkdtemp=独立进程/临时库）。B→A 定稿
 * 切换链（W6b 拦→真实定稿→双侧空→放行→A 实字→旧记录不可逆→A 新项可撤→失败窗
 * 仍拦）；错图注入（高位探针号 900003 先例、正确 B scope/来源实例探针身份，A
 * 可见 B 顶一次判定：0 submit 0 切图 0 选择；拒绝原因=scope/top 而非
 * request-payload-conflict——注入响应必为 committed）。断言真实图名/卡题/坐标
 * 与双侧完整单元顺序。R10：每个 test 函数体首条可执行语句=启用守卫；无
 * suite 级钩子，一切 mkdtemp/launch 只在守卫后经夹具执行。
 */
import { test, expect, type Page } from '@playwright/test'
import { PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import { switchLineageGraph } from './e2e-env'
import {
  highlightOnce, moveNodeViaHook, nodeRows, seedGraph, seedPaperPdf, setupStage, topicSnapshot,
  submitForwardMoveProbe, submitUndoProbe
} from './helpers/w8-history-fixture'
// [W8 返工 r1 非阻断收口] 错图键的独立证据面：完整单元比对＋低号无登记终态（见该件头注）。
import { fullSnapshot, lowNumberUnregistered } from './helpers/w8-topic-bridge-audit'

const PAPER_A = 'w8-scope-paper-a'
const PAPER_B = 'w8-scope-paper-b'
const TITLE_A = 'W8 甲卡'
const TITLE_B = 'W8 乙卡'
const FOLDER_A = 'w8-folder-a'
const FOLDER_B = 'w8-folder-b'
const GRAPH_A = 'W8 甲图'
const GRAPH_B = 'W8 乙图'
const W6B_BLOCKED = '请先定稿课题，再切换'
const PROBE_UNIT = 'w8-probe-inj-b'
const PROBE_ORIGIN = 'w8-scope-probe'

/** 两夹各一节点（aInMain=甲卡落主图——错图例保持 A 可见零切图）。两篇 PDF 文本
 *  必须不同——papers.sha256 唯一约束（W6 seedTwoFolderPapers 同款规避）。 */
async function seedTwoGraphs(u: Parameters<typeof seedPaperPdf>[0], aInMain: boolean): Promise<void> {
  await seedPaperPdf(u, PAPER_A, 'W8 甲文献', PDF_KNOWN_TEXT)
  await seedPaperPdf(u, PAPER_B, 'W8 乙文献', `${PDF_KNOWN_TEXT} B`)
  await seedGraph(u, {
    folders: [{ id: FOLDER_A, name: GRAPH_A }, { id: FOLDER_B, name: GRAPH_B }],
    nodes: [
      { paperId: PAPER_A, title: TITLE_A, year: 2026, ...(aInMain ? {} : { folderId: FOLDER_A }) },
      { paperId: PAPER_B, title: TITLE_B, year: 2026, folderId: FOLDER_B }
    ]
  })
}

async function gotoLineage(win: Page): Promise<void> {
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await expect(win.locator('.tl-content')).toBeVisible({ timeout: 10_000 })
}

async function gotoGraphCard(win: Page, title: string): Promise<string> {
  await gotoLineage(win)
  const card = win.locator('.tl-card[data-node-id]').filter({ hasText: title })
  await expect(card).toBeVisible({ timeout: 10_000 })
  return (await card.getAttribute('data-node-id'))!
}

/** 异图 picker 手动点选（放行与否由调用方断言——被拦时按钮图名不变）。 */
async function pickGraph(win: Page, name: string): Promise<void> {
  await win.getByTestId('lineage-nav-graph').click()
  const item = win.locator('[data-testid="lineage-nav-graph-menu"] [data-folder-id]').filter({ hasText: name })
  await expect(item).toBeVisible({ timeout: 5_000 })
  await item.click()
}

test('W8 场景3 B→A 定稿切换链：W6b 拦→定稿清双侧→放行→A 实字→A 新项可撤', async () => {
  test.skip(process.env.SYNAPSE_W8_ISOLATION_E2E !== '1', 'W8 隔离 e2e 由专用 runner 启用')
  const { app, win, userData } = await setupStage(async (u) => { await seedTwoGraphs(u, false) })
  try {
    await gotoLineage(win)
    await switchLineageGraph(win, FOLDER_B, GRAPH_B) // 空课题换图放行
    const nodeB = await gotoGraphCard(win, TITLE_B)
    await moveNodeViaHook(win, nodeB, 10, 10)
    await expect.poll(async () => (await nodeRows(userData, TITLE_B))[0]).toMatchObject({ x: 10, y: 10 })
    await moveNodeViaHook(win, nodeB, 20, 20)
    await expect.poll(async () => (await nodeRows(userData, TITLE_B))[0]).toMatchObject({ x: 20, y: 20 })
    await win.keyboard.press('Control+z')
    await expect.poll(async () => (await nodeRows(userData, TITLE_B))[0]).toMatchObject({ x: 10, y: 10 })
    const beforeBlock = await topicSnapshot(win)
    expect(beforeBlock.past).toHaveLength(1)
    expect(beforeBlock.future).toHaveLength(1)

    // 异图 picker 先被 W6b 拦：图名/卡题/B 坐标与双侧 id 顺序不变
    await pickGraph(win, GRAPH_A)
    await expect(win.getByText(W6B_BLOCKED)).toBeVisible({ timeout: 5_000 })
    await expect(win.getByTestId('lineage-nav-graph')).toContainText(GRAPH_B)
    await expect(win.locator('[data-testid="lineage-nav-graph-menu"]')).toHaveCount(0)
    await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: TITLE_B })).toBeVisible()
    expect(await nodeRows(userData, TITLE_B)).toHaveLength(1)
    expect((await nodeRows(userData, TITLE_B))[0]).toMatchObject({ x: 10, y: 10 })
    expect(await topicSnapshot(win)).toMatchObject({ past: beforeBlock.past, future: beforeBlock.future })

    // 经真实定稿（图页 Ctrl+S=W5 命令）成功；切前断言双方为空
    await win.keyboard.press('Control+s')
    await expect(win.getByTestId('lineage-finalize-result')).toContainText('课题已定稿', { timeout: 15_000 })
    const finalized = await topicSnapshot(win)
    expect(finalized.past).toEqual([])
    expect(finalized.future).toEqual([])

    // 同一 picker 放行：在 A 看到 A 实字（W6 凭证捕获向量=封口时活动会话集——
    // 放行一次后再换图会因新图会话不在捕获集而被拦，故回乙图核对不在本链）
    await switchLineageGraph(win, FOLDER_A, GRAPH_A)
    const nodeA = await gotoGraphCard(win, TITLE_A)
    expect(await nodeRows(userData, TITLE_A)).toHaveLength(1)
    // A 未新增前两方向键 0 有效写：双侧仍空、A 行不变；B 撤态保持且不入 A 栈
    // （B 行=(10,10)+栈空=旧记录不可逆的证据面）
    await win.keyboard.press('Control+z')
    await win.keyboard.press('Control+y')
    const emptySides = await topicSnapshot(win)
    expect(emptySides.past).toEqual([])
    expect(emptySides.future).toEqual([])
    expect((await nodeRows(userData, TITLE_A))[0]).toMatchObject({ x: null, y: null })
    expect((await nodeRows(userData, TITLE_B))[0]).toMatchObject({ x: 10, y: 10 })

    // 再造 A 本图新项仍可撤（B 记录不带入：栈内只有 A 的新单元）
    await moveNodeViaHook(win, nodeA, 20, 30)
    await expect.poll(async () => (await nodeRows(userData, TITLE_A))[0]).toMatchObject({ x: 20, y: 30 })
    await win.keyboard.press('Control+z')
    await expect.poll(async () => (await nodeRows(userData, TITLE_A))[0]).toMatchObject({ x: null, y: null })
    const snapEnd = await topicSnapshot(win)
    expect(snapEnd.past).toEqual([])
    expect(snapEnd.future).toHaveLength(1)
    expect(snapEnd.future[0]).toMatchObject({ command: 'node-move', domain: 'lineage', scopeId: [FOLDER_A] })
    expect((await nodeRows(userData, TITLE_B))[0]).toMatchObject({ x: 10, y: 10 })
  } finally {
    await app.close()
  }
})

test('W8 场景3b 定稿失败窗：仍在 B、双侧保持、无定位、picker 仍拦', async () => {
  test.skip(process.env.SYNAPSE_W8_ISOLATION_E2E !== '1', 'W8 隔离 e2e 由专用 runner 启用')
  const { app, win, userData } = await setupStage(async (u) => { await seedTwoGraphs(u, false) })
  try {
    await gotoLineage(win)
    await switchLineageGraph(win, FOLDER_B, GRAPH_B)
    const nodeB = await gotoGraphCard(win, TITLE_B)
    await moveNodeViaHook(win, nodeB, 10, 10)
    await expect.poll(async () => (await nodeRows(userData, TITLE_B))[0]).toMatchObject({ x: 10, y: 10 })
    await moveNodeViaHook(win, nodeB, 20, 20)
    await expect.poll(async () => (await nodeRows(userData, TITLE_B))[0]).toMatchObject({ x: 20, y: 20 })
    // 先真实高亮（tab 在场＋批注在案——W6 失败注入前置：干净空 tab 不进 flush
    // 参与面；正向新单元按栈语义清空 redo——故撤销新增置于高亮之后）
    await win.getByRole('button', { name: '文献库', exact: true }).click()
    await highlightOnce(win, 'W8 乙文献', `${PDF_KNOWN_TEXT} B`)
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: TITLE_B })).toBeVisible({ timeout: 10_000 })
    await win.keyboard.press('Control+z')
    await expect.poll(async () => (await topicSnapshot(win)).future).toHaveLength(1)
    // 撤新增=reader 域有效写→定位把视图切至 reader（S4 通知语义如实发生）；
    // 定稿失败窗须在脉络页按键——切回脉络并核对 B 卡在场
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: TITLE_B })).toBeVisible({ timeout: 10_000 })
    // W5 失败注入钩子（裁决 12 先例——W11 前移除）
    await win.evaluate((paperId) => {
      const hooks = (window as unknown as { __synapseW5FinalizeTestHooks?: { injectReaderTabFlushFailure(id: string): void } }).__synapseW5FinalizeTestHooks
      if (hooks === undefined) throw new Error('W5 失败注入钩子缺失（隔离构建应装配）')
      hooks.injectReaderTabFlushFailure(paperId)
    }, PAPER_B)
    await win.keyboard.press('Control+s')
    await expect(win.getByTestId('lineage-finalize-result')).toContainText('课题未定稿', { timeout: 15_000 })
    // 失败窗：仍在 B（卡/图名不变）、双侧保持（past=两位移、future=撤回的新增）、
    // B 坐标不变、无定位无切换
    await expect(win.getByTestId('lineage-nav-graph')).toContainText(GRAPH_B)
    await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: TITLE_B })).toBeVisible()
    const kept = await topicSnapshot(win)
    expect(kept.past).toHaveLength(2)
    expect(kept.past.every((u) => u.command === 'node-move' && u.scopeId[0] === FOLDER_B)).toBe(true)
    expect(kept.future).toHaveLength(1)
    expect(kept.future[0]).toMatchObject({ command: 'annotation-create' })
    expect((await nodeRows(userData, TITLE_B))[0]).toMatchObject({ x: 20, y: 20 })
    await pickGraph(win, GRAPH_A)
    await expect(win.getByText(W6B_BLOCKED)).toBeVisible({ timeout: 5_000 })
    expect(await topicSnapshot(win)).toMatchObject({ past: kept.past, future: kept.future })
  } finally {
    await app.close()
  }
})

test('W8 场景4 错图注入（undo 侧）：A 可见 B 顶，一次键判定拒绝零写零切图', async () => {
  test.skip(process.env.SYNAPSE_W8_ISOLATION_E2E !== '1', 'W8 隔离 e2e 由专用 runner 启用')
  const { app, win, userData } = await setupStage(async (u) => { await seedTwoGraphs(u, true) })
  try {
    // 保持 A 可见（主图缺省），不调用 setFolder、不绕过 W6 正常导航
    const nodeA = await gotoGraphCard(win, TITLE_A)
    await moveNodeViaHook(win, nodeA, 5, 5) // A 同域低位项=越顶诱饵（renderer 低位序列）
    await expect.poll(async () => (await nodeRows(userData, TITLE_A))[0]).toMatchObject({ x: 5, y: 5 })
    const base = await topicSnapshot(win)
    const nodeB = (await nodeRows(userData, TITLE_B))[0]!.id
    // 高位探针号正向注入（W7 900003 先例）：真实存在 B 节点、正确 B scope/来源实例
    const probe = await submitForwardMoveProbe(win, base.generation, 900003, PROBE_ORIGIN, {
      unitId: PROBE_UNIT, workspaceId: base.workspaceId, folderId: FOLDER_B, nodeId: nodeB,
      before: { x: null, y: null }, after: { x: 40, y: 60 }
    })
    // 注入必为 committed（拒绝原因为 scope/top 的对照面：排除 request-payload-conflict 假阳）
    expect(probe).toMatchObject({ status: 'committed', committedVersion: 2 })
    expect(probe.reason).toBeUndefined()
    await expect.poll(async () => (await nodeRows(userData, TITLE_B))[0]).toMatchObject({ x: 40, y: 60 })
    const injected = await topicSnapshot(win)
    expect(injected.version).toBe(2)
    expect(injected.past.map((u) => u.unitId)).toEqual([base.past[0]!.unitId, PROBE_UNIT])
    expect(injected.past[1]).toMatchObject({ command: 'node-move', domain: 'lineage', scopeId: [FOLDER_B] })

    // 真实键一次判定：B≠可见 A → scope/top 拒绝——全部状态不变
    const fullBefore = await fullSnapshot(win) // 完整单元基线（含 forward/inverse 载荷）
    await win.keyboard.press('Control+z')
    await win.waitForTimeout(1500)
    const after = await topicSnapshot(win)
    expect(after.version).toBe(2)
    expect(after.past.map((u) => u.unitId)).toEqual([base.past[0]!.unitId, PROBE_UNIT])
    expect(after.future).toEqual([])
    // [W8 返工 r1] 按键前后两侧完整单元逐字段一致（载荷/版本；非仅 unitId 序列）
    expect(await fullSnapshot(win)).toEqual(fullBefore)
    // [W8 返工 r1] 低号无可确认终态：renderer 低位序列下一号=2（甲图位移占 #1，
    // 探针为高位 900003）——acknowledgeThrough(2)=false=该键无可确认终态的账本
    // 证据（不单独证明零派发；零提交计数由单元级 w8-lineage-direction 等承载）
    expect(await lowNumberUnregistered(win, base.generation, 2)).toBe(true)
    expect((await nodeRows(userData, TITLE_A))[0]).toMatchObject({ x: 5, y: 5 })
    expect((await nodeRows(userData, TITLE_B))[0]).toMatchObject({ x: 40, y: 60 })
    await expect(win.getByTestId('lineage-nav-graph')).toContainText('主图')
    await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: TITLE_A })).toBeVisible()
    await expect(win.locator('.tl-card.sel')).toHaveCount(0) // 0 选择
  } finally {
    await app.close()
  }
})

test('W8 场景4 对称 redo 侧：测试桥先撤 B 至 future 首，真实键拒绝零写零切图', async () => {
  test.skip(process.env.SYNAPSE_W8_ISOLATION_E2E !== '1', 'W8 隔离 e2e 由专用 runner 启用')
  const { app, win, userData } = await setupStage(async (u) => { await seedTwoGraphs(u, true) })
  try {
    const nodeA = await gotoGraphCard(win, TITLE_A)
    await moveNodeViaHook(win, nodeA, 5, 5)
    await expect.poll(async () => (await nodeRows(userData, TITLE_A))[0]).toMatchObject({ x: 5, y: 5 })
    const base = await topicSnapshot(win)
    const nodeB = (await nodeRows(userData, TITLE_B))[0]!.id
    const probe = await submitForwardMoveProbe(win, base.generation, 900003, PROBE_ORIGIN, {
      unitId: PROBE_UNIT, workspaceId: base.workspaceId, folderId: FOLDER_B, nodeId: nodeB,
      before: { x: null, y: null }, after: { x: 40, y: 60 }
    })
    expect(probe).toMatchObject({ status: 'committed', committedVersion: 2 })
    expect(probe.reason).toBeUndefined()
    // 测试桥原号核账：把注入单元撤至 future 首（真实 B 行回自动布局）
    const undone = await submitUndoProbe(win, base.generation, 900004, PROBE_ORIGIN, PROBE_UNIT, 2)
    expect(undone).toMatchObject({ status: 'committed' })
    await expect.poll(async () => (await nodeRows(userData, TITLE_B))[0]).toMatchObject({ x: null, y: null })
    const shifted = await topicSnapshot(win)
    expect(shifted.version).toBe(3)
    expect(shifted.future.map((u) => u.unitId)).toEqual([PROBE_UNIT])
    expect(shifted.future[0]).toMatchObject({ scopeId: [FOLDER_B] })

    // 真实 Ctrl+Y：future 首=错图 B → scope/top 拒绝——全部状态不变
    const fullBeforeRedo = await fullSnapshot(win) // 完整单元基线（含 forward/inverse 载荷）
    await win.keyboard.press('Control+y')
    await win.waitForTimeout(1500)
    const after = await topicSnapshot(win)
    expect(after.version).toBe(3)
    expect(after.future.map((u) => u.unitId)).toEqual([PROBE_UNIT])
    expect(after.past.map((u) => u.unitId)).toEqual([base.past[0]!.unitId])
    // [W8 返工 r1] 按键前后两侧完整单元逐字段一致（载荷/版本；非仅 unitId 序列）
    expect(await fullSnapshot(win)).toEqual(fullBeforeRedo)
    // [W8 返工 r1] 低号无登记终态：renderer 低位序列下一号=2（同 undo 侧口径）
    expect(await lowNumberUnregistered(win, base.generation, 2)).toBe(true)
    expect((await nodeRows(userData, TITLE_A))[0]).toMatchObject({ x: 5, y: 5 })
    expect((await nodeRows(userData, TITLE_B))[0]).toMatchObject({ x: null, y: null })
    await expect(win.getByTestId('lineage-nav-graph')).toContainText('主图')
    await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: TITLE_A })).toBeVisible()
    await expect(win.locator('.tl-card.sel')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

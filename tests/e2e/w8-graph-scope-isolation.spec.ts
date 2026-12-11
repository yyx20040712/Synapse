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
import { guardHistoryCase } from '../utils/history-e2e-case'
import { PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import { switchLineageGraph, liveDbScript, seedAnnotation } from './e2e-env'
import { annotationIdOf, armAnnotationWriteRejection, assertRejectionsAttributed, disarmAnnotationWriteRejection,
  installFinalizeIoGate, sessionGenerationOf, waitAnnotationRejectionObserved } from './helpers/w11-t-finalize-io'
import {
  highlightOnce, moveNodeViaHook, nodeRows, scalarQuery, seedGraph, seedPaperPdf, setupStage, topicSnapshot,
  submitForwardMoveProbe, submitUndoProbe
} from './helpers/w8-history-fixture'
// [W8 返工 r1 非阻断收口] 错图键的独立证据面：完整单元比对＋低号无登记终态（见该件头注）。
import { fullSnapshot, lowNumberUnregistered } from './helpers/w8-topic-bridge-audit'
import { runRemoveNodeJourney } from './w9-remove-node-journey'

const PAPER_A = 'w8-scope-paper-a'
/** W9⑥：原图 floating_notes 行实读（活库子进程单源 liveDbScript；按正文查） */
async function noteRows(userData: string, content: string): Promise<Array<{ id: string; content: string }>> {
  return await liveDbScript(userData, 'all', 'SELECT id, content FROM floating_notes WHERE content = ?', [content]) as Array<{ id: string; content: string }>
}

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
  guardHistoryCase()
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

test('W8 场景3b 定稿失败窗：仍在 B、双侧保持、无定位、picker 仍拦（[W11-T] 真实写一次被拒）', async () => {
  guardHistoryCase()
  // 私有起始种子：B 预留一条可编辑既有批注（原值非空——失败窗后 comment 保持旧值；
  // 不能在两移动及 future 就位后用成功新业务项造脏——会真清 redo）
  const SEED_COMMENT = 'W8 乙批注原值'
  const { app, win, userData } = await setupStage(async (u) => {
    await seedTwoGraphs(u, false)
    await seedAnnotation(u, {
      id: 'w8-scope-b-seed', paperId: PAPER_B, page: 0, kind: 'highlight', color: 'yellow',
      quoteText: `${PDF_KNOWN_TEXT} B`, prefixText: '', suffixText: '', startOffset: 0,
      endOffset: `${PDF_KNOWN_TEXT} B`.length, comment: SEED_COMMENT
    })
  })
  try {
    await gotoLineage(win)
    await switchLineageGraph(win, FOLDER_B, GRAPH_B)
    const nodeB = await gotoGraphCard(win, TITLE_B)
    await moveNodeViaHook(win, nodeB, 10, 10)
    await expect.poll(async () => (await nodeRows(userData, TITLE_B))[0]).toMatchObject({ x: 10, y: 10 })
    await moveNodeViaHook(win, nodeB, 20, 20)
    await expect.poll(async () => (await nodeRows(userData, TITLE_B))[0]).toMatchObject({ x: 20, y: 20 })
    // 先真实高亮（tab 在场＋批注在案——失败窗前置：干净空 tab 不进 flush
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
    // [W11-T 回炉 B2] 触发器限定种子批注行键中止真实写事务→真实失败终态回执（非注入；解除在失败窗断言后）
    await installFinalizeIoGate(app)
    const e11TargetId = await annotationIdOf(userData, PAPER_B)
    await armAnnotationWriteRejection(userData, { paperId: PAPER_B, annotationId: e11TargetId })
    await win.getByRole('button', { name: '阅读器', exact: true }).click()
    const seededRect = win.locator(`[data-testid="annotation-rect"][title="${SEED_COMMENT}"]`)
    await seededRect.click()
    await win.getByTestId('annotation-menu').getByRole('button', { name: '添加笔记' }).click()
    const editor = win.getByTestId('annotation-editor')
    await expect(editor).toBeVisible()
    const ta = editor.getByRole('textbox', { name: '批注内容' })
    await ta.fill('W11-T E11 失败批注正文')
    await ta.blur()
    await expect(win.getByText('标注保存失败')).toBeVisible({ timeout: 10_000 })
    const rejection = await waitAnnotationRejectionObserved(app, { paperId: PAPER_B, annotationId: e11TargetId })
    expect(rejection.receive.id, '同号终态=原请求号').toBe(rejection.failedResult.id)
    expect(rejection.failedResult.gen, '代际属于目标会话').toBe(await sessionGenerationOf(win))
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await win.keyboard.press('Control+s')
    await expect(win.getByTestId('lineage-finalize-result')).toContainText('课题未定稿', { timeout: 15_000 })
    // 失败写零新增/零改：种子批注 comment 保持库内旧值
    const seedRow = (await liveDbScript(userData, 'all', 'SELECT comment FROM annotations WHERE id = ?', ['w8-scope-b-seed'])) as Array<{ comment: string }>
    expect(seedRow[0]?.comment).toBe(SEED_COMMENT)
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
    // 武装窗收口归属断言（解除前——失败终态集逐笔可归属目标行）
    await assertRejectionsAttributed(app, { paperId: PAPER_B, annotationId: e11TargetId })
  } finally {
    await disarmAnnotationWriteRejection(userData)
    await app.close()
  }
})

test('W8 场景4 错图注入（undo 侧）：A 可见 B 顶，一次键判定拒绝零写零切图', async () => {
  guardHistoryCase()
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
  guardHistoryCase()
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

// [W9⑥] 悬浮笔记（建/改正文/删）入隔离链：真实右键菜单创建→定案文本 blur 提交
// →原图 SQLite 行；W8 键盘撤/重各行同步（undo 撤 edit 正文回空→再撤删行，redo
// 对称恢复）；菜单删除=remove 单元且 undo 恢复同 id。真实笔记文字断言（非几何
// 全绿）；1024×768 下右键点内容区右下空白避卡。
test('W9⑥ 悬浮笔记：创建/编辑入链、键盘撤重与原图 SQLite 行同步、菜单删除往返', async () => {
  guardHistoryCase()
  const { app, win, userData } = await setupStage(async (u) => { await seedTwoGraphs(u, false) })
  try {
    await gotoLineage(win)
    await switchLineageGraph(win, FOLDER_A, GRAPH_A)
    await win.getByTestId('lineage-mode-edit').click()
    const NOTE_TEXT = 'W9 悬浮笔记实字'
    const content = win.locator('.tl-content')
    const cb = await content.boundingBox()
    if (cb === null) throw new Error('内容层不可见')
    await content.click({ button: 'right', position: { x: cb.width - 60, y: cb.height - 60 } })
    await win.getByTestId('note-anchor-menu').getByRole('menuitem', { name: '新建悬浮笔记' }).click()
    await win.locator('.tl-note-input').fill(NOTE_TEXT)
    await content.click({ position: { x: 40, y: 40 } }) // blur 收口（定案值提交）
    await expect(win.locator('.tl-note-text').filter({ hasText: NOTE_TEXT })).toBeVisible({ timeout: 10_000 })
    await expect.poll(async () => (await noteRows(userData, NOTE_TEXT)).length, { timeout: 10_000 }).toBe(1)
    const rowId = (await noteRows(userData, NOTE_TEXT))[0]!.id
    // 双单元：空正文实体（add）+正文定案（edit）；undo 先撤 edit 再撤 add
    expect((await topicSnapshot(win)).past.slice(-2).map((u) => u.command))
      .toEqual(['floating-note-add', 'floating-note-edit'])
    await win.keyboard.press('Control+z')
    await expect.poll(async () => (await noteRows(userData, NOTE_TEXT)).length, { timeout: 10_000 }).toBe(0)
    expect((await topicSnapshot(win)).future).toHaveLength(1)
    await win.keyboard.press('Control+z')
    await expect.poll(async () => (await scalarQuery(userData, 'SELECT COUNT(*) AS c FROM floating_notes', [])).valueOf(), { timeout: 10_000 }).toBe(0)
    await expect(win.locator('.tl-note')).toHaveCount(0)
    // redo 对称：先 add（空行回位）再 edit（实字回位），行 id 不变
    await win.keyboard.press('Control+y')
    await expect.poll(async () => (await scalarQuery(userData, 'SELECT COUNT(*) AS c FROM floating_notes', [])).valueOf(), { timeout: 10_000 }).toBe(1)
    await expect(win.locator('.tl-note')).toHaveCount(1)
    await win.keyboard.press('Control+y')
    await expect.poll(async () => (await noteRows(userData, NOTE_TEXT)).length, { timeout: 10_000 }).toBe(1)
    expect((await noteRows(userData, NOTE_TEXT))[0]!.id).toBe(rowId) // 恢复同 graph note id
    await expect(win.locator('.tl-note-text').filter({ hasText: NOTE_TEXT })).toBeVisible()
    // 菜单删除=remove 单元；undo 恢复同 id
    const note = win.locator('.tl-note').first()
    await note.scrollIntoViewIfNeeded()
    await note.click({ button: 'right' })
    await win.getByTestId('note-anchor-menu').getByRole('menuitem', { name: '删除笔记' }).click()
    await expect.poll(async () => (await scalarQuery(userData, 'SELECT COUNT(*) AS c FROM floating_notes', [])).valueOf(), { timeout: 10_000 }).toBe(0)
    await expect(win.locator('.tl-note')).toHaveCount(0)
    expect((await topicSnapshot(win)).past.at(-1)).toMatchObject({ command: 'floating-note-remove', scopeId: [FOLDER_A] })
    await win.keyboard.press('Control+z')
    await expect.poll(async () => (await noteRows(userData, NOTE_TEXT)).length, { timeout: 10_000 }).toBe(1)
    expect((await noteRows(userData, NOTE_TEXT))[0]!.id).toBe(rowId)
    await expect(win.locator('.tl-note-text').filter({ hasText: NOTE_TEXT })).toBeVisible()
  } finally {
    await app.close()
  }
})

// [W9⑦] 拖放重排（独立 reorder——非 W3 node-move）：真实指针链拖放（1024×768
// 拖前滚动锚定、拖拽时点实测 rect——禁拖前快照）→隔离链恰一条 slot-reroute 单
// 元＋SQLite slot/via 同步；对比 W3 位移=slot 变而 x/y 保持 null（node-move 路
// 径零参与）；真实卡题序断言（非几何全绿）；W8 键盘撤重恢复冻结原 slot/via。
test('W9⑦ 拖放重排：真实拖放入链、SQLite slot/via 同步、对比 W3 位移、键盘撤重往返', async () => {
  guardHistoryCase()
  const TITLES = ['W9 重排甲卡', 'W9 重排乙卡', 'W9 重排丙卡']
  const slotOf = async (title: string): Promise<{ slot: number | null; x: number | null; y: number | null }> =>
    await liveDbScript(userData, 'get', 'SELECT slot, x, y FROM lineage_nodes WHERE title = ?', [title]) as { slot: number | null; x: number | null; y: number | null }
  const viaRaw = async (): Promise<string | null> =>
    ((await liveDbScript(userData, 'get', 'SELECT via FROM lineage_edges WHERE label = ?', ['W9 重排边'])) as { via: string | null } | null)?.via ?? null
  // [W9⑦ 定位适配] 卡题读用 page.evaluate（locator.evaluateAll 的注入 eval 在
  // 本 runner×Electron 组合会同步触发主进程 BrowserWindow close——见
  // /tmp/s7-dbg.log 栈：UtilityScript.evaluate→eval→BrowserWindow.emit('close')；
  // 同 spec 兄弟例的 page.evaluate 全程安全——回执见 slice7-report §5）。
  // [主控补完 2026-12-09] 原稿三卡/重排边从未播种（首断言恒空红，失败后
  // teardown 关窗被误归因为 driver 关闭请求）；三卡入独立夹保 slot 0/1/2
  // 确定性（若混入 FOLDER_A，W8 甲卡先占 slot0 破坏本例槽位断言）。
  const frameTitles = async (): Promise<string[]> =>
    await win.evaluate(() => {
      const titles = ['W9 重排甲卡', 'W9 重排乙卡', 'W9 重排丙卡']
      return [...document.querySelectorAll('.month-frame .tl-card')].map(
        (e) => titles.find((t) => (e.textContent ?? '').includes(t)) ?? ''
      )
    })
  const { app, win, userData } = await setupStage(async (u) => {
    await seedTwoGraphs(u, false)
    // ⑦专属独立夹：三卡同年月（month=null 组）＋甲→乙 manual 边（via 面预置）
    const R_PAPERS = ['w9-reorder-p1', 'w9-reorder-p2', 'w9-reorder-p3']
    const R_FOLDER = 'w9-folder-r'
    for (let i = 0; i < 3; i += 1) {
      await seedPaperPdf(u, R_PAPERS[i]!, `W9 重排文献${'一二三'[i]}`, `${PDF_KNOWN_TEXT} R${i}`)
    }
    await seedGraph(u, {
      folders: [{ id: R_FOLDER, name: 'W9 重排图' }],
      // slot 显式 0 基（seed-lineage 缺省补号=组内 max+1 的 1 基——隐式会给
      // 甲=1/乙=2/丙=3，令本例 0 基槽位断言错位；显式传值照用=INV-75 全序）
      nodes: R_PAPERS.map((paperId, i) => ({ paperId, title: TITLES[i]!, year: 2026, month: null, slot: i, folderId: R_FOLDER })),
      edges: [{ from: R_PAPERS[0]!, to: R_PAPERS[1]!, label: 'W9 重排边', kind: 'manual' as const }]
    })
    // seed-lineage 无 via 面——活库单源直写预置（测试预置条件，非运行时写点）
    await liveDbScript(u, 'run', 'UPDATE lineage_edges SET via = ? WHERE label = ?', ['[{"x":1,"y":1}]', 'W9 重排边'])
  })
  try {
    await gotoLineage(win)
    await switchLineageGraph(win, 'w9-folder-r', 'W9 重排图')
    await win.getByTestId('lineage-mode-edit').click()
    // 布防卫：初序=种子序
    await expect.poll(async () => await frameTitles().then((t) => t.join('|')), { timeout: 10_000 }).toBe(`${TITLES[0]!}|${TITLES[1]!}|${TITLES[2]!}`)
    // 对比 W3 位移：先做一次真实 W3 位移（丙卡 x/y=30,20——W1 node-move 单元、
    // 会话未定稿），再拖甲乙重排 slot——两族单元同栈可分、互不吞并
    const nodeC = (await nodeRows(userData, TITLES[2]!))[0]!.id
    await moveNodeViaHook(win, nodeC, 30, 20)
    await expect.poll(async () => (await slotOf(TITLES[2]!)).x, { timeout: 10_000 }).toBe(30)
    await expect((await topicSnapshot(win)).past.at(-1)).toMatchObject({ command: 'node-move', scopeId: ['w9-folder-r'] })
    // 拖甲（slot0）至乙右半（slot0→1）——拖拽时点实测 rect，无拖前快照
    const boxOf = async (title: string) => {
      const card = win.locator('.tl-card[data-node-id]').filter({ hasText: title })
      await card.scrollIntoViewIfNeeded()
      const b = await card.boundingBox()
      if (b === null) throw new Error(`卡不可见：${title}`)
      return b
    }
    const aBox = await boxOf(TITLES[0]!)
    const bBox = await boxOf(TITLES[1]!)
    await win.mouse.move(aBox.x + aBox.width / 2, aBox.y + aBox.height / 2)
    await win.mouse.down()
    await win.mouse.move(bBox.x + bBox.width * 0.75, bBox.y + bBox.height / 2, { steps: 8 })
    await expect(win.locator('.drag-slot:not(.cand)')).toHaveText('置 入', { timeout: 5_000 })
    await win.mouse.up()
    await expect
      .poll(async () => await frameTitles(), { timeout: 10_000 })
      .toEqual([TITLES[1]!, TITLES[0]!, TITLES[2]!]) // 真实卡题序=新序
    await expect.poll(async () => (await slotOf(TITLES[0]!)).slot, { timeout: 10_000 }).toBe(1)
    await expect.poll(async () => (await slotOf(TITLES[1]!)).slot, { timeout: 10_000 }).toBe(0)
    await expect.poll(async () => viaRaw(), { timeout: 10_000 }).toBe(null) // 变化帧 manual via 整清
    expect((await slotOf(TITLES[2]!)).slot).toBe(2) // 未变成员同值不写
    expect((await slotOf(TITLES[0]!)).x).toBe(null) // 对比 W3 位移：slot 重排不产生 x/y
    expect((await slotOf(TITLES[1]!)).y).toBe(null)
    expect((await topicSnapshot(win)).past.at(-1)).toMatchObject({ command: 'slot-reroute', domain: 'lineage', scopeId: ['w9-folder-r'] })
    // 键盘撤=恢复冻结原 slot/via；重做按原组操作（不跑 UI 清线启发式）。
    // [W9⑦ 续派修复] Z1 与后续键间留一拍 settle 等待：undo 的 observeAndRefresh/
    // acknowledge 尾链在桥上多走两轮，紧贴的下一键会撞上 owner/游标未释放窗。
    await win.keyboard.press('Control+z')
    await expect.poll(async () => (await slotOf(TITLES[0]!)).slot, { timeout: 10_000 }).toBe(0)
    await expect.poll(async () => viaRaw(), { timeout: 10_000 }).toBe('[{"x":1,"y":1}]')
    await expect.poll(async () => await frameTitles(), { timeout: 10_000 }).toEqual(TITLES)
    await win.waitForTimeout(1200)
    await win.keyboard.press('Control+y')
    await expect.poll(async () => (await slotOf(TITLES[0]!)).slot, { timeout: 10_000 }).toBe(1)
    await expect.poll(async () => viaRaw(), { timeout: 10_000 }).toBe(null)
    await expect.poll(async () => await frameTitles(), { timeout: 10_000 }).toEqual([TITLES[1]!, TITLES[0]!, TITLES[2]!])
    const snapEnd = await topicSnapshot(win)
    expect(snapEnd.past.map((u) => u.command)).toEqual(['node-move', 'slot-reroute']) // 两族单元同栈分立
    expect((await slotOf(TITLES[2]!)).x).toBe(30) // W3 位移不被拖放撤重吞并
    expect(snapEnd.future).toEqual([])
  } finally {
    await app.close()
  }
})

// [W9⑧] 删节点级联复合项：真实节点右键菜单「删除节点」入隔离链（旅程体在兄弟
// helper w9-remove-node-journey——本例只装配种子并发起，⑥⑦例零改动）。独立夹
// 三卡同年月＋甲→乙级联边＋乙→丙存留 via 边；SQLite 三集合端态与键盘撤重对称、
// 文献行全程原样、恢复的原节点实字定位。
test('W9⑧ 删节点级联：真实节点菜单入链、SQLite 三集合同步、键盘撤重与恢复原节点', async () => {
  guardHistoryCase()
  const TITLES = ['W9 删除甲卡', 'W9 删除乙卡', 'W9 删除丙卡'] as [string, string, string]
  const R_PAPERS = ['w9-rm-p1', 'w9-rm-p2', 'w9-rm-p3']
  const { app, win, userData } = await setupStage(async (u) => {
    await seedTwoGraphs(u, false)
    // ⑧专属独立夹（混入 FOLDER_A 会与 W8 甲卡互扰——⑦独立夹同理由）
    for (let i = 0; i < 3; i += 1) {
      await seedPaperPdf(u, R_PAPERS[i]!, `W9 删除文献${'一二三'[i]}`, `${PDF_KNOWN_TEXT} D${i}`)
    }
    await seedGraph(u, {
      folders: [{ id: 'w9-folder-rm', name: 'W9 删除图' }],
      nodes: R_PAPERS.map((paperId, i) => ({ paperId, title: TITLES[i]!, year: 2026, month: null, slot: i, folderId: 'w9-folder-rm' })),
      edges: [
        { from: R_PAPERS[0]!, to: R_PAPERS[1]!, label: 'W9 删除级联边', kind: 'manual' as const },
        { from: R_PAPERS[1]!, to: R_PAPERS[2]!, label: 'W9 删除存留边', kind: 'manual' as const }
      ]
    })
    // seed-lineage 无 via 面——活库单源直写预置（测试预置条件，非运行时写点）
    await liveDbScript(u, 'run', 'UPDATE lineage_edges SET via = ? WHERE label = ?', ['[{"x":3,"y":3}]', 'W9 删除存留边'])
  })
  try {
    await runRemoveNodeJourney(win, userData, TITLES)
  } finally {
    await app.close()
  }
})

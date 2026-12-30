/**
 * W8 隔离联验二（场景 3/3b——W5 定稿、W6 切换门；W9⑥⑦⑧ 宿主业务例）：显式
 * 隔离构建＋临时课题目录（w8-history-fixture 单源；每例独立 mkdtemp=独立进程/
 * 临时库）。B→A 定稿切换链（W6b 拦→真实定稿→双侧空→放行→A 实字→旧记录不可
 * 逆→A 新项可撤→失败窗仍拦）。[W12-E1① 批三] 拆出的两格见
 * w8-wrong-graph-isolation.spec.ts，按 V02b 验证异夹拒写和原图撤销、重做。
 * 断言真实图名/卡题与双侧完整单元顺序。R10：每个 test 函数
 * 体首条可执行语句=启用守卫；无 suite 级钩子，一切 mkdtemp/launch 只在守卫
 * 后经夹具执行。
 */
import { test, expect, type Page } from '@playwright/test'
import { guardHistoryCase } from '../utils/history-e2e-case'
import { PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import { liveDbScript, seedAnnotation } from './e2e-env'
import { expectGraphSwitchBlocked, reopenSourceGraph, switchGraphViaDirectory } from './helpers/directory-graph'
import { annotationIdOf, armAnnotationWriteRejection, assertRejectionsAttributed, disarmAnnotationWriteRejection,
  installFinalizeIoGate, sessionGenerationOf, waitAnnotationRejectionObserved } from './helpers/w11-t-finalize-io'
import {
  highlightOnce, scalarQuery, seedGraph, seedPaperPdf, setupStage, topicSnapshot
} from './helpers/w8-history-fixture'
import { dragCardOntoCard, renameEdgeViaMenu } from './helpers/w8-graph-gestures'
import { addViaByDoubleClick, finalizeGraph } from './helpers/w11-x-history-ui'
import { expectStoredVia, expectSwappedEdge } from './helpers/history-slot-via'
import { runRemoveNodeJourney } from './w9-remove-node-journey'

const PAPER_A = 'w8-scope-paper-a'
/** W9⑥：原图 floating_notes 行实读（活库子进程单源 liveDbScript；按正文查） */
async function noteRows(userData: string, content: string): Promise<Array<{ id: string; content: string }>> {
  return await liveDbScript(userData, 'all', 'SELECT id, content FROM floating_notes WHERE content = ?', [content]) as Array<{ id: string; content: string }>
}

const PAPER_B = 'w8-scope-paper-b'
const PAPER_A2 = 'w8-scope-paper-a2'
const PAPER_B2 = 'w8-scope-paper-b2'
const TITLE_A = 'W8 甲卡'
const TITLE_A2 = 'W8 甲二卡'
const TITLE_B = 'W8 乙卡'
const TITLE_B2 = 'W8 乙二卡'
const FOLDER_A = 'w8-folder-a'
const FOLDER_B = 'w8-folder-b'
const GRAPH_A = 'W8 甲图'
const GRAPH_B = 'W8 乙图'

/** 槽位读数（活库单源；[W12-E1① 批三] 拖卡迁移后 x/y 断言面换 slot 断言面）。 */
async function slotOf(userData: string, title: string): Promise<number | null> {
  const row = (await liveDbScript(userData, 'get', 'SELECT slot FROM lineage_nodes WHERE title = ?', [title])) as { slot: number | null } | null
  return row === null ? null : row.slot
}

/** 两夹各两节点（A2/B2=[W12-E1① 批三] 真实拖卡的落点卡——slot-reroute 月组
 *  重排需第二卡；slot 显式 0 基=断言确定性；场景4 错图两格已迁独立件，原
 *  aInMain 参数随迁出删除）。各篇 PDF 文本必须不同——papers.sha256 唯一约束
 *  （W6 seedTwoFolderPapers 同款规避）。 */
async function seedTwoGraphs(u: Parameters<typeof seedPaperPdf>[0]): Promise<void> {
  await seedPaperPdf(u, PAPER_A, 'W8 甲文献', PDF_KNOWN_TEXT)
  await seedPaperPdf(u, PAPER_B, 'W8 乙文献', `${PDF_KNOWN_TEXT} B`)
  await seedPaperPdf(u, PAPER_A2, 'W8 甲二文献', `${PDF_KNOWN_TEXT} A2`)
  await seedPaperPdf(u, PAPER_B2, 'W8 乙二文献', `${PDF_KNOWN_TEXT} B2`)
  await seedGraph(u, {
    folders: [{ id: FOLDER_A, name: GRAPH_A }, { id: FOLDER_B, name: GRAPH_B }],
    nodes: [
      { paperId: PAPER_A, title: TITLE_A, year: 2026, slot: 0, folderId: FOLDER_A },
      { paperId: PAPER_A2, title: TITLE_A2, year: 2026, slot: 1, folderId: FOLDER_A },
      { paperId: PAPER_B, title: TITLE_B, year: 2026, slot: 0, folderId: FOLDER_B },
      { paperId: PAPER_B2, title: TITLE_B2, year: 2026, slot: 1, folderId: FOLDER_B }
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

test('W8 场景3 B→A 定稿切换链：W6b 拦→定稿清双侧→放行→A 实字→A 新项可撤', async () => {
  guardHistoryCase()
  const { app, win, userData } = await setupStage(async (u) => { await seedTwoGraphs(u) })
  try {
    await gotoLineage(win)
    await switchGraphViaDirectory(win, FOLDER_B, GRAPH_B) // 只浏览过主图，可以直接换夹
    // [W12-E1① 批三] B 正向位移×2→两次真实拖卡（乙二卡=落点；0.75 右半插其后
    // /0.25 左半插其前）→恰两条 slot-reroute；x/y 断言换槽位断言（等强换面）
    await gotoGraphCard(win, TITLE_B)
    await dragCardOntoCard(win, TITLE_B, TITLE_B2, 0.75) // 乙→乙二右半：[乙二,乙]
    await expect.poll(async () => await slotOf(userData, TITLE_B), { timeout: 10_000 }).toBe(1)
    await expect.poll(async () => await slotOf(userData, TITLE_B2), { timeout: 10_000 }).toBe(0)
    await dragCardOntoCard(win, TITLE_B, TITLE_B2, 0.25) // 乙→乙二左半：回[乙,乙二]
    await expect.poll(async () => await slotOf(userData, TITLE_B), { timeout: 10_000 }).toBe(0)
    await expect.poll(async () => await slotOf(userData, TITLE_B2), { timeout: 10_000 }).toBe(1)
    await win.keyboard.press('Control+z') // 撤第二次拖卡→回第一次拖卡后布局
    await expect.poll(async () => await slotOf(userData, TITLE_B), { timeout: 10_000 }).toBe(1)
    await expect.poll(async () => await slotOf(userData, TITLE_B2), { timeout: 10_000 }).toBe(0)
    const beforeBlock = await topicSnapshot(win)
    expect(beforeBlock.past).toHaveLength(1)
    expect(beforeBlock.past[0]).toMatchObject({ command: 'slot-reroute', domain: 'lineage', scopeId: [FOLDER_B] })
    expect(beforeBlock.future).toHaveLength(1)
    expect(beforeBlock.future[0]).toMatchObject({ command: 'slot-reroute' })

    // [UI01] 目录拒绝进入甲图。回到乙图核对卡题、槽位和双侧历史的原始顺序。
    await expectGraphSwitchBlocked(win, FOLDER_B, FOLDER_A)
    await reopenSourceGraph(win, GRAPH_B)
    await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: TITLE_B })).toBeVisible()
    expect(await slotOf(userData, TITLE_B)).toBe(1)
    expect(await slotOf(userData, TITLE_B2)).toBe(0)
    expect(await topicSnapshot(win)).toMatchObject({ past: beforeBlock.past, future: beforeBlock.future })

    // 经真实定稿（图页 Ctrl+S=W5 命令）成功；切前断言双方为空
    await win.keyboard.press('Control+s')
    await expect(win.getByTestId('lineage-finalize-result')).toContainText('当前文件夹已定稿', { timeout: 15_000 })
    const finalized = await topicSnapshot(win)
    expect(finalized.past).toEqual([])
    expect(finalized.future).toEqual([])

    // 主动定稿后手动再选甲图，旧记录不能带入甲图。
    await switchGraphViaDirectory(win, FOLDER_A, GRAPH_A)
    await gotoGraphCard(win, TITLE_A)
    // A 未新增前两方向键 0 有效写：双侧仍空、A/B 组槽位不变；B 撤态保持且不入
    // A 栈（B 组=(乙1,乙二0)+栈空=旧记录不可逆的证据面）
    await win.keyboard.press('Control+z')
    await win.keyboard.press('Control+y')
    const emptySides = await topicSnapshot(win)
    expect(emptySides.past).toEqual([])
    expect(emptySides.future).toEqual([])
    expect(await slotOf(userData, TITLE_A)).toBe(0)
    expect(await slotOf(userData, TITLE_A2)).toBe(1)
    expect(await slotOf(userData, TITLE_B)).toBe(1)
    expect(await slotOf(userData, TITLE_B2)).toBe(0)

    // 再造 A 本图新项仍可撤（B 记录不带入：栈内只有 A 的新单元）——真实拖卡
    await dragCardOntoCard(win, TITLE_A, TITLE_A2, 0.75)
    await expect.poll(async () => await slotOf(userData, TITLE_A), { timeout: 10_000 }).toBe(1)
    await win.keyboard.press('Control+z')
    await expect.poll(async () => await slotOf(userData, TITLE_A), { timeout: 10_000 }).toBe(0)
    const snapEnd = await topicSnapshot(win)
    expect(snapEnd.past).toEqual([])
    expect(snapEnd.future).toHaveLength(1)
    expect(snapEnd.future[0]).toMatchObject({ command: 'slot-reroute', domain: 'lineage', scopeId: [FOLDER_A] })
    expect(await slotOf(userData, TITLE_B)).toBe(1)
    expect(await slotOf(userData, TITLE_B2)).toBe(0)
  } finally {
    await app.close()
  }
})

test('W8 场景3b 定稿失败窗：仍在 B、双侧保持、无定位、目录仍拦（[W11-T] 真实写一次被拒）', async () => {
  guardHistoryCase()
  // 私有起始种子：B 预留一条可编辑既有批注（原值非空——失败窗后 comment 保持旧值；
  // 不能在两移动及 future 就位后用成功新业务项造脏——会真清 redo）
  const SEED_COMMENT = 'W8 乙批注原值'
  const { app, win, userData } = await setupStage(async (u) => {
    await seedTwoGraphs(u)
    await seedAnnotation(u, {
      id: 'w8-scope-b-seed', paperId: PAPER_B, page: 0, kind: 'highlight', color: 'yellow',
      quoteText: `${PDF_KNOWN_TEXT} B`, prefixText: '', suffixText: '', startOffset: 0,
      endOffset: `${PDF_KNOWN_TEXT} B`.length, comment: SEED_COMMENT
    })
  })
  try {
    await gotoLineage(win)
    await switchGraphViaDirectory(win, FOLDER_B, GRAPH_B)
    await gotoGraphCard(win, TITLE_B)
    // [W12-E1① 批三] B 两次正向位移→两次真实拖卡（乙二卡落点）→两条 slot-reroute
    await dragCardOntoCard(win, TITLE_B, TITLE_B2, 0.75)
    await expect.poll(async () => await slotOf(userData, TITLE_B), { timeout: 10_000 }).toBe(1)
    await dragCardOntoCard(win, TITLE_B, TITLE_B2, 0.25)
    await expect.poll(async () => await slotOf(userData, TITLE_B), { timeout: 10_000 }).toBe(0)
    await expect.poll(async () => await slotOf(userData, TITLE_B2), { timeout: 10_000 }).toBe(1)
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
    await expect(win.getByTestId('lineage-finalize-result')).toContainText('当前文件夹未定稿', { timeout: 15_000 })
    // 失败写零新增/零改：种子批注 comment 保持库内旧值
    const seedRow = (await liveDbScript(userData, 'all', 'SELECT comment FROM annotations WHERE id = ?', ['w8-scope-b-seed'])) as Array<{ comment: string }>
    expect(seedRow[0]?.comment).toBe(SEED_COMMENT)
    // 失败窗：仍在 B（卡/图名不变）、双侧保持（past=两拖卡重排、future=撤回的
    // 新增）、B 组槽位不变、无定位无切换
    await expect(win.getByTestId('lineage-graph-title')).toHaveText(GRAPH_B)
    await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: TITLE_B })).toBeVisible()
    const kept = await topicSnapshot(win)
    expect(kept.past).toHaveLength(2)
    expect(kept.past.every((u) => u.command === 'slot-reroute' && u.scopeId[0] === FOLDER_B)).toBe(true)
    expect(kept.future).toHaveLength(1)
    expect(kept.future[0]).toMatchObject({ command: 'annotation-create' })
    expect(await slotOf(userData, TITLE_B)).toBe(0)
    expect(await slotOf(userData, TITLE_B2)).toBe(1)
    await expectGraphSwitchBlocked(win, FOLDER_B, FOLDER_A)
    await reopenSourceGraph(win, GRAPH_B)
    await expect(win.locator('.tl-card', { hasText: TITLE_B })).toBeVisible()
    expect(await slotOf(userData, TITLE_B)).toBe(0)
    expect(await slotOf(userData, TITLE_B2)).toBe(1)
    expect(await topicSnapshot(win)).toMatchObject({ past: kept.past, future: kept.future })
    // 武装窗收口归属断言（解除前——失败终态集逐笔可归属目标行）
    await assertRejectionsAttributed(app, { paperId: PAPER_B, annotationId: e11TargetId })
  } finally {
    await disarmAnnotationWriteRejection(userData)
    await app.close()
  }
})

// [W9⑥] 悬浮笔记（建/改正文/删）入隔离链：真实右键菜单创建→定案文本 blur 提交
// →原图 SQLite 行；W8 键盘撤/重各行同步（undo 撤 edit 正文回空→再撤删行，redo
// 对称恢复）；菜单删除=remove 单元且 undo 恢复同 id。真实笔记文字断言（非几何
// 全绿）；1024×768 下右键点内容区右下空白避卡。
test('W9⑥ 悬浮笔记：创建/编辑入链、键盘撤重与原图 SQLite 行同步、菜单删除往返', async () => {
  guardHistoryCase()
  const { app, win, userData } = await setupStage(async (u) => { await seedTwoGraphs(u) })
  try {
    await gotoLineage(win)
    await switchGraphViaDirectory(win, FOLDER_A, GRAPH_A)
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

// [W9⑦] 拖放重排（独立 reorder）：真实指针链拖放（1024×768 拖前滚动锚定、
// 拖拽时点实测 rect——禁拖前快照）→隔离链恰一条 slot-reroute 单元＋SQLite
// slot/via 同步；[W12-E1① 批三] 对比 W3 位移迁保留成员 edge-label（乙→丙对
// 照边真实改名；edge-label 不动 slot、slot-reroute 不动边行标签=互不越族；丙卡 x/y
// 断言随 node-move 退役删除，申报）；真实卡题序断言（非几何全绿）；W8 键盘
// 撤重恢复冻结原 slot/via。
test('W9⑦ 拖放重排：真实拖放入链、SQLite slot/via 同步、对比边改名族、键盘撤重往返', async () => {
  guardHistoryCase()
  const TITLES = ['W9 重排甲卡', 'W9 重排乙卡', 'W9 重排丙卡']
  const R_EDGE = 'W9 重排边'
  // [UI02、W12-E1① 批三] 甲→乙实际加点后换槽；原已受阻的旧折点另放在甲→丙，
  // 不因换槽或撤重而被改写。乙→丙仍由真实菜单改名，恰一 edge-label。
  const R_BLOCKED = 'W9 旧受阻边'
  const blockedVia = '[{"x":1,"y":1}]'
  const R_MIRROR = 'W9 对照边'
  const R_MIRROR_NEW = 'W9 对照边改'
  const slotOf = async (title: string): Promise<number | null> =>
    ((await liveDbScript(userData, 'get', 'SELECT slot FROM lineage_nodes WHERE title = ?', [title])) as { slot: number | null } | null)?.slot ?? null
  const edgeIdOf = async (label: string): Promise<string | null> =>
    ((await liveDbScript(userData, 'get', 'SELECT id FROM lineage_edges WHERE label = ?', [label])) as { id: string } | null)?.id ?? null
  const viaRaw = async (label = R_EDGE): Promise<string | null> =>
    ((await liveDbScript(userData, 'get', 'SELECT via FROM lineage_edges WHERE label = ?', [label])) as { via: string | null } | null)?.via ?? null
  const expectBlockedUnchanged = async (): Promise<void> => {
    expectStoredVia(await viaRaw(R_BLOCKED), blockedVia, '甲→丙旧受阻边')
  }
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
    await seedTwoGraphs(u)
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
      edges: [
        { from: R_PAPERS[0]!, to: R_PAPERS[1]!, label: R_EDGE, kind: 'manual' as const },
        { from: R_PAPERS[0]!, to: R_PAPERS[2]!, label: R_BLOCKED, kind: 'manual' as const },
        { from: R_PAPERS[1]!, to: R_PAPERS[2]!, label: R_MIRROR, kind: 'manual' as const }
      ]
    })
    // seed-lineage 无 via 和锚面——只在启动前预置；甲→乙的折点必须来自双击。
    await liveDbScript(u, 'run', 'UPDATE lineage_edges SET via = ? WHERE label = ?', [blockedVia, R_BLOCKED])
    await liveDbScript(u, 'run', 'UPDATE lineage_edges SET from_anchor = ?, to_anchor = ? WHERE label = ?', [
      JSON.stringify({ side: 'right', slot: 1 }), JSON.stringify({ side: 'left', slot: 1 }), R_EDGE
    ])
  })
  try {
    await gotoLineage(win)
    await switchGraphViaDirectory(win, 'w9-folder-r', 'W9 重排图')
    // 布防卫：初序=种子序
    await expect.poll(async () => await frameTitles().then((t) => t.join('|')), { timeout: 10_000 }).toBe(`${TITLES[0]!}|${TITLES[1]!}|${TITLES[2]!}`)
    const swapId = (await edgeIdOf(R_EDGE))!
    expect(swapId).not.toBeNull()
    expect(await viaRaw()).toBeNull()
    await addViaByDoubleClick(win, async () => (await viaRaw()) !== null, swapId)
    await finalizeGraph(win)
    expect((await topicSnapshot(win)).past).toEqual([])
    const viaBefore = await viaRaw()
    await expectBlockedUnchanged()
    // [W12-E1① 批三] 对比族换真实边改名（node-move 随退役消失）：乙→丙对照边
    // 真实改名——恰一 edge-label 单元、不动槽位；再拖甲乙重排 slot——两族单元
    // 同栈可分、互不吞并（互不越族：edge-label 不动 slot、slot-reroute 不动边行
    // 标签——重排边与对照边标签均保持）
    const reEdgeId = (await edgeIdOf(R_MIRROR))!
    await renameEdgeViaMenu(win, reEdgeId, R_MIRROR, R_MIRROR_NEW)
    await expect.poll(async () => await edgeIdOf(R_MIRROR_NEW), { timeout: 10_000 }).toBe(reEdgeId)
    expect(await edgeIdOf(R_MIRROR)).toBeNull()
    await expect((await topicSnapshot(win)).past.at(-1)).toMatchObject({ command: 'edge-label', domain: 'lineage', scopeId: ['w9-folder-r'] })
    await expect.poll(async () => await slotOf(TITLES[0]!), { timeout: 10_000 }).toBe(0) // 改名不动槽位
    expectStoredVia(await viaRaw(), viaBefore, '乙→丙改名不改甲→乙折点')
    // 拖甲（slot0）至乙右半（slot0→1）——拖拽时点实测 rect，无拖前快照
    await dragCardOntoCard(win, TITLES[0]!, TITLES[1]!, 0.75)
    await expect
      .poll(async () => await frameTitles(), { timeout: 10_000 })
      .toEqual([TITLES[1]!, TITLES[0]!, TITLES[2]!]) // 真实卡题序=新序
    await expect.poll(async () => await slotOf(TITLES[0]!), { timeout: 10_000 }).toBe(1)
    await expect.poll(async () => await slotOf(TITLES[1]!), { timeout: 10_000 }).toBe(0)
    const viaAfter = await viaRaw()
    await expectSwappedEdge(win, swapId, [TITLES[0]!, TITLES[1]!], viaBefore, viaAfter)
    await expectBlockedUnchanged()
    expect(await slotOf(TITLES[2]!)).toBe(2) // 未变成员同值不写
    // 互不越族对照（等强换面申报）：slot-reroute 不动边行标签（改名值保持）；
    // 原丙卡 x/y 断言随 node-move 退役删除（坐标语义不再存在）
    expect(await edgeIdOf(R_MIRROR_NEW)).toBe(reEdgeId)
    expect((await topicSnapshot(win)).past.at(-1)).toMatchObject({ command: 'slot-reroute', domain: 'lineage', scopeId: ['w9-folder-r'] })
    // 键盘撤=恢复冻结原 slot/via；重做按原组操作（不跑 UI 清线启发式）。
    // [W9⑦ 续派修复] Z1 与后续键间留一拍 settle 等待：undo 的 observeAndRefresh/
    // acknowledge 尾链在桥上多走两轮，紧贴的下一键会撞上 owner/游标未释放窗。
    await win.keyboard.press('Control+z')
    await expect.poll(async () => await slotOf(TITLES[0]!), { timeout: 10_000 }).toBe(0)
    expectStoredVia(await viaRaw(), viaBefore, '撤销恢复甲→乙原折点')
    await expectBlockedUnchanged()
    await expect.poll(async () => await frameTitles(), { timeout: 10_000 }).toEqual(TITLES)
    await win.waitForTimeout(1200)
    await win.keyboard.press('Control+y')
    await expect.poll(async () => await slotOf(TITLES[0]!), { timeout: 10_000 }).toBe(1)
    expectStoredVia(await viaRaw(), viaAfter, '重做恢复甲→乙绕行折点')
    await expectBlockedUnchanged()
    await expect.poll(async () => await frameTitles(), { timeout: 10_000 }).toEqual([TITLES[1]!, TITLES[0]!, TITLES[2]!])
    const snapEnd = await topicSnapshot(win)
    expect(snapEnd.past.map((u) => u.command)).toEqual(['edge-label', 'slot-reroute']) // 两族单元同栈分立
    expect(await edgeIdOf(R_MIRROR_NEW)).toBe(reEdgeId) // 改名族不被拖放撤重吞并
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
    await seedTwoGraphs(u)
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

/**
 * W3 隔离验收：显式隔离构建 + 临时课题目录。真实阅读器批注后，正向位移经真实
 * 拖卡（编辑态拖卡入槽=slot-reroute，W9⑦ 同型 mouse 链），撤重经工具栏撤销/
 * 重做钮（真实入口——[W12-E1① 批一] W3 专口 `__synapseW3TopicHistory` 消费者
 * 迁离，专口退役前提=消费者清零）；断言真实图卡文本、SQLite 槽位、批注留存和
 * 课题栈。
 */
import { test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { guardHistoryCase, historyActiveRuntime } from '../utils/history-e2e-case'
import { runW9GraphStyleJourney } from './w9-graph-style-journey'
import { runEdgeReconnectJourney, RC_FOLDER } from './w9-edge-reconnect-journey'
import { runEdgeDrawJourney } from './w9-edge-draw-journey'
import { runTwoDomainJourney, seedTwoDomainFixture, TWO_DOMAIN_TITLES } from './w11-x-two-domain-journeys'
import { nodeRows, seedPaperPdf, seedGraph, setupStage, topicSnapshot } from './helpers/w8-history-fixture'
import { mkdtemp } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createTinyPdf, PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import { seedPaperRow, seedLineageGraph, liveDbScript } from './e2e-env'
import { launchSynapse } from '../utils/e2e-launch'

const PAPER_ID = 'w3-isolation-paper'
const NODE_TITLE = 'W3 隔离图卡'
// [W12-E1① 批一] 拖卡落点第二卡（真实拖卡=slot-reroute 需同组落点卡——W9⑦ 同型）
const PAPER_B_ID = 'w3-isolation-paper-b'
const NODE_B_TITLE = 'W3 隔离落点卡'

async function launchIsolation(userData: string): Promise<ElectronApplication> {
  // [F-TESTSYS-01 T2] 生命周期迁驻统一启动器（单源=tests/utils/e2e-launch.ts）。
  // ③-B：包目录由选择协议固定布局派生（historyActiveRuntime——守卫通过后才到
  // 达）。缺省启动不注入 rollout（W12-E3 §6.1：撤销历史恒交付，缺省 launch 不
  // 传旧参数）；cwd＋args:['.']、退出确认 seam 默认开、首窗显式 show 兜底＋
  // DOMContentLoaded 等待。
  const active = historyActiveRuntime()
  return launchSynapse<ElectronApplication>({
    userData,
    groupPhase: active.groupPhase,
    buildDir: active.buildDir,
    waitDomContentLoaded: true
  })
}

// [W12-E1① 批一] 位移断言换面：node-move 的 x/y 随成员退役消失，改锁 slot 列
// （等强换面——SQLite 行写入、行数、两侧顺序保留；坐标语义退役已申报）
async function graphRows(userData: string, title: string = NODE_TITLE): Promise<Array<{ id: string; title: string; slot: number | null }>> {
  return await liveDbScript(
    userData, 'all',
    'SELECT id, title, slot FROM lineage_nodes WHERE title = ?',
    [title]
  ) as Array<{ id: string; title: string; slot: number | null }>
}

async function edgeRows(userData: string): Promise<Array<{ id: string; from_node: string; to_node: string; label: string; via: string | null }>> {
  return await liveDbScript(userData, 'all', 'SELECT id, from_node, to_node, label, via FROM lineage_edges', []) as Array<{ id: string; from_node: string; to_node: string; label: string; via: string | null }>
}

async function annotationCount(userData: string): Promise<number> {
  const rows = await liveDbScript(
    userData, 'all', 'SELECT id FROM annotations WHERE paper_id = ?', [PAPER_ID]
  ) as Array<{ id: string }>
  return rows.length
}

async function topicStack(win: Page): Promise<{ version: number; past: number; future: number }> {
  return win.evaluate(async () => {
    const api = window.apiHistoryIsolation
    if (api === undefined) throw new Error('隔离桥缺失')
    const started = await api.start()
    if (!started.ok) throw new Error(started.error.message)
    const snapshot = await api.snapshot({ generation: started.data.snapshot.generation })
    if (!snapshot.ok) throw new Error(snapshot.error.message)
    return {
      version: snapshot.data.version, past: snapshot.data.past.length, future: snapshot.data.future.length
    }
  })
}

test('W3 隔离真实图位移与批注保持同一权威顺序', async () => {
  guardHistoryCase()
  const userData = await mkdtemp(join(tmpdir(), 'synapse-w3-isolation-'))
  const migrationApp = await launchIsolation(userData)
  const migrationWindow = await migrationApp.firstWindow()
  await expect(migrationWindow.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
  await migrationApp.close()

  const bytes = createTinyPdf()
  const sha = createHash('sha256').update(bytes).digest('hex')
  const fileRef = `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`
  const abs = join(userData, 'files', ...fileRef.split('/'))
  mkdirSync(dirname(abs), { recursive: true })
  writeFileSync(abs, bytes)
  await seedPaperRow(userData, fileRef, sha, NODE_TITLE, PAPER_ID)
  await seedPaperPdf(userData, PAPER_B_ID, NODE_B_TITLE, `${PDF_KNOWN_TEXT} W3B`)
  // slot 显式 0 基（W9⑦ 同因：seed-lineage 缺省补号=组内 max+1 的 1 基，与
  // slot-reroute 重排写的 0 基序错位——隐式种子会令槽位断言错值）
  await seedLineageGraph(userData, {
    nodes: [
      { paperId: PAPER_ID, title: NODE_TITLE, year: 2026, slot: 0 },
      { paperId: PAPER_B_ID, title: NODE_B_TITLE, year: 2026, slot: 1 }
    ]
  })

  const app = await launchIsolation(userData)
  const win = await app.firstWindow()
  try {
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.getByText(NODE_TITLE).first().dblclick()
    const line = win.getByText(PDF_KNOWN_TEXT).first()
    await expect(line).toBeVisible({ timeout: 20_000 })
    await line.scrollIntoViewIfNeeded()
    await line.selectText()
    await expect(win.getByTestId('selection-toolbar')).toBeVisible({ timeout: 5_000 })
    await win.locator('[data-testid="selection-toolbar"] button[title="高亮"]').click()
    await expect(win.getByText('标注 1 条')).toBeVisible({ timeout: 10_000 })

    await win.getByRole('button', { name: '脉络', exact: true }).click()
    const card = win.locator('.tl-card[data-node-id]').filter({ hasText: NODE_TITLE })
    await expect(card).toBeVisible({ timeout: 10_000 })
    await expect(card).toContainText(NODE_TITLE)
    const nodeId = await card.getAttribute('data-node-id')
    expect(nodeId).toBeTruthy()
    // [W12-E1① 批一] 正向位移迁真实拖卡：编辑态拖目标卡至落点卡右半（W9⑦ :430-436
    // 同型 mouse 链）→恰一 slot-reroute（图帧无边——无伴随单元，版本算术不变）。
    // 拖卡为编辑态专属（browse pointerdown 即拒），先真实入编辑态。
    await win.getByTestId('lineage-mode-edit').click()
    const boxOf = async (title: string): Promise<{ x: number; y: number; width: number; height: number }> => {
      const c = win.locator('.tl-card[data-node-id]').filter({ hasText: title })
      await c.scrollIntoViewIfNeeded()
      const b = await c.boundingBox()
      if (b === null) throw new Error(`卡不可见：${title}`)
      return b
    }
    const aBox = await boxOf(NODE_TITLE)
    const bBox = await boxOf(NODE_B_TITLE)
    await win.mouse.move(aBox.x + aBox.width / 2, aBox.y + aBox.height / 2)
    await win.mouse.down()
    await win.mouse.move(bBox.x + bBox.width * 0.75, bBox.y + bBox.height / 2, { steps: 8 })
    await expect(win.locator('.drag-slot:not(.cand)')).toHaveText('置 入', { timeout: 5_000 })
    await win.mouse.up()
    // 拖甲（slot0）至乙右半=插乙后→新序 [乙,甲]：甲 0→1、乙 1→0（slot-reroute
    // 0 基重排写；两侧同翻=两侧顺序强度）
    await expect.poll(async () => (await graphRows(userData))[0], { timeout: 10_000 }).toMatchObject({ id: nodeId, slot: 1 })
    await expect.poll(async () => (await graphRows(userData, NODE_B_TITLE))[0], { timeout: 10_000 }).toMatchObject({ slot: 0 })
    expect(await topicStack(win)).toEqual({ version: 2, past: 2, future: 0 })
    expect(await annotationCount(userData)).toBe(1)
    // [W11 片 U] 隔离档 lineage 撤销/重做钮与 W8 键面同头：钮态=课题级方向可执
    // 行态——本图顶在场（slot-reroute，可见图同图）撤销有顶可点、重做无顶禁。旧负
    // 锚「B8 本地栈未入项/不启第二头」等价保有：隔离位移零 recorder 入栈（B8 栈
    // 深恒 0 锁在单元件 w11-u-lineage-toolbar-topic-history）；下方 W3 驱动逆向
    // 仍走唯一课题头（版本恰进 1）。
    await expect(win.getByTitle('撤销')).toBeEnabled({ timeout: 5_000 })
    await expect(win.getByTitle('重做')).toBeDisabled()

    // [W12-E1① 批一] 逆向迁工具栏撤销钮（真实入口——点击走 runGlobalHistory
    // 同一入场槽；可用性断言承接原端口 undo()==true 返回值强度）
    await expect(win.getByTitle('撤销')).toBeEnabled({ timeout: 5_000 })
    await win.getByTitle('撤销').click()
    await expect.poll(async () => (await graphRows(userData))[0], { timeout: 10_000 }).toMatchObject({ id: nodeId, slot: 0 })
    expect(await annotationCount(userData)).toBe(1)

    await expect(win.getByTitle('重做')).toBeEnabled({ timeout: 5_000 })
    await win.getByTitle('重做').click()
    await expect.poll(async () => (await graphRows(userData))[0], { timeout: 10_000 }).toMatchObject({ id: nodeId, slot: 1 })
    await expect(card).toContainText(NODE_TITLE)
    expect(await topicStack(win)).toEqual({ version: 4, past: 2, future: 0 })
    expect(await annotationCount(userData)).toBe(1)

    // [W11 片 U] 新正锚：图撤销钮有顶可点，点击走同一课题头恰好一逆写（真实
    // 文本+SQLite；B8 本地栈零入项由版本恰进与单元件共同承载）。
    await expect(win.getByTitle('撤销')).toBeEnabled({ timeout: 5_000 })
    await win.getByTitle('撤销').click()
    await expect.poll(async () => (await graphRows(userData))[0], { timeout: 10_000 }).toMatchObject({ id: nodeId, slot: 0 })
    expect(await annotationCount(userData)).toBe(1)
    expect(await topicStack(win)).toEqual({ version: 5, past: 1, future: 1 })
  } finally {
    await app.close()
  }
})

const EDGE_LABEL = 'W9 边名'
const NODE_A = 'W9 边端甲卡'
const NODE_B = 'W9 边端乙卡'
const PAPER_A = 'w9-edge-paper-a'
const PAPER_B = 'w9-edge-paper-b'

test('W9④ 隔离真实边编辑删除与双击加点（菜单实字＋SQLite 行＋栈版本）', async () => {
  guardHistoryCase()
  const userData = await mkdtemp(join(tmpdir(), 'synapse-w9-edge-'))
  const migrationApp = await launchIsolation(userData)
  const migrationWindow = await migrationApp.firstWindow()
  await expect(migrationWindow.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
  await migrationApp.close()

  for (const [paperId, title] of [[PAPER_A, NODE_A], [PAPER_B, NODE_B]] as const) {
    const bytes = createTinyPdf(`${PDF_KNOWN_TEXT} ${paperId}`) // sha UNIQUE——按 id 区分内容
    const sha = createHash('sha256').update(bytes).digest('hex')
    const fileRef = `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`
    const abs = join(userData, 'files', ...fileRef.split('/'))
    mkdirSync(dirname(abs), { recursive: true })
    writeFileSync(abs, bytes)
    await seedPaperRow(userData, fileRef, sha, title, paperId)
  }
  await seedLineageGraph(userData, {
    nodes: [
      { paperId: PAPER_A, title: NODE_A, year: 2026 },
      { paperId: PAPER_B, title: NODE_B, year: 2026 }
    ],
    edges: [{ from: PAPER_A, to: PAPER_B, label: EDGE_LABEL }]
  })

  const app = await launchIsolation(userData)
  const win = await app.firstWindow()
  try {
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: NODE_A })).toBeVisible({ timeout: 10_000 })
    // 编辑模式开命中层（.timeline.editing）——右键菜单/双击加点为真实手势
    await win.getByTestId('lineage-mode-edit').click()
    const hit = win.locator('[data-testid="tl-edge-hits"] path[data-edge-id]').first()
    await expect(hit).toBeAttached({ timeout: 10_000 })
    await win.locator('.tl-card[data-node-id]').first().scrollIntoViewIfNeeded()
    // 命中路径=零高线段（stroke 透明+fill none）——Playwright 可见性判否，
    // 按几何用 mouse 坐标直点（真实浏览器命中，坐标=线段起端 20px 处）
    const edgePointAt = async (offset: number): Promise<{ x: number; y: number }> => {
      const box = await hit.boundingBox()
      if (box === null || box.width <= 0) throw new Error('边命中层无几何')
      return { x: box.x + Math.min(offset, box.width / 2), y: box.y + box.height / 2 }
    }
    const menuPoint = await edgePointAt(20)
    await win.mouse.click(menuPoint.x, menuPoint.y, { button: 'right' })
    // 菜单标题=边名实字（非单看 SVG）
    await expect(win.getByTestId('edge-menu-title')).toContainText(`线「${EDGE_LABEL}」`)
    // 真实菜单改名→W1 单元＋SQLite 行
    await win.getByRole('menuitem', { name: '命名' }).click()
    const input = win.getByTestId('edge-rename-input')
    await expect(input).toBeVisible()
    await input.fill('改名边名')
    await input.press('Enter')
    await expect(win.getByTestId('edge-menu')).toBeHidden() // 提交后菜单收口——双击/右键直达命中层
    await expect.poll(async () => (await edgeRows(userData))[0]?.label).toBe('改名边名')
    expect(await topicStack(win)).toEqual({ version: 1, past: 1, future: 0 })
    // P2 双击加点：一次真实双击=一次实际写（via 落库非空；双击点=线段中点）
    const dblPoint = await edgePointAt(36)
    await win.mouse.dblclick(dblPoint.x, dblPoint.y)
    await expect.poll(async () => (await edgeRows(userData))[0]?.via).not.toBeNull()
    await win.keyboard.press('Escape') // 收编辑态/弹层（双击首拍开的线型选择器）——后续右键直达命中层
    expect(await topicStack(win)).toEqual({ version: 2, past: 2, future: 0 })
    // 菜单删除→行消失；工具栏撤销→原行恢复（改名保留）；重做再删
    // （[W12-E1① 批一] 撤重入口迁工具栏真实钮——原专口 undo()/redo() 消费者迁离）
    // 双击点已落新路点（中点）——右键点位避开顶点柄（菜单须为线态才有「删除连线」）
    const delPoint = await edgePointAt(12)
    await win.mouse.click(delPoint.x, delPoint.y, { button: 'right' })
    await win.getByRole('menuitem', { name: '删除连线' }).click()
    await expect.poll(async () => (await edgeRows(userData)).length).toBe(0)
    expect(await topicStack(win)).toEqual({ version: 3, past: 3, future: 0 })
    await expect(win.getByTitle('撤销')).toBeEnabled({ timeout: 5_000 })
    await win.getByTitle('撤销').click()
    await expect.poll(async () => (await edgeRows(userData))[0]?.label).toBe('改名边名')
    expect(await topicStack(win)).toEqual({ version: 4, past: 2, future: 1 })
    await expect(win.getByTitle('重做')).toBeEnabled({ timeout: 5_000 })
    await win.getByTitle('重做').click()
    await expect.poll(async () => (await edgeRows(userData)).length).toBe(0)
    expect(await topicStack(win)).toEqual({ version: 5, past: 3, future: 0 })
    await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: NODE_A })).toContainText(NODE_A)
    await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: NODE_B })).toContainText(NODE_B)
    expect((await graphRows(userData, NODE_A)).length).toBe(1)
  } finally {
    await app.close()
  }
})

test('W9⑤ 隔离边线形/颜色与色行名（菜单真字＋lineTypeNames 行＋栈版本）', async () => {
  guardHistoryCase()
  await runW9GraphStyleJourney()
})

// [W11-G] 换端（edge-reconnect）真实拖拽旅程（兄弟 helper——w9-remove-node-journey
// 同型发起）：④七子型各自真手势＋双方向的换端子型补口（既有④例只覆盖命名/加点/
// 删边；换端真实拖拽在 B8 层有 UI 件单测，W1 隔离档此前无真实手势证据）。
test('W11-G 隔离换端真实拖拽入链、SQLite 双锚/via 同步、键盘撤重与恢复原 via', async () => {
  guardHistoryCase()
  const TITLES = ['W11 换端甲卡', 'W11 换端乙卡', 'W11 换端丙卡'] as [string, string, string]
  const R_PAPERS = ['w11-rc-p1', 'w11-rc-p2', 'w11-rc-p3']
  const { app, win, userData } = await setupStage(async (u) => {
    for (let i = 0; i < 3; i += 1) {
      await seedPaperPdf(u, R_PAPERS[i]!, `W11 换端文献${'一二三'[i]}`, `${PDF_KNOWN_TEXT} RC${i}`)
    }
    await seedGraph(u, {
      folders: [{ id: RC_FOLDER, name: 'W11 换端图' }],
      nodes: R_PAPERS.map((paperId, i) => ({ paperId, title: TITLES[i]!, year: 2026, month: null, slot: i, folderId: RC_FOLDER })),
      edges: [{ from: R_PAPERS[0]!, to: R_PAPERS[1]!, label: 'W11 换端边', kind: 'manual' as const }]
    })
    // 无 via 预置——直写坐标会造 blocked 路由（manual-override 折线穿卡）；
    // via 改由旅程内真实双击手势落点（W9④ 同径），换端清 via／撤回恢复原拐点
  })
  try {
    await runEdgeReconnectJourney(win, userData, TITLES)
  } finally {
    await app.close()
  }
})

// [W11-G 回炉 B1] 画线（edge-draw）真实拖拽旅程（兄弟 helper 同换端旅程模式）：
// ④七子型的画线子型 W1 隔离档真实入口补口（既有④例零画线手势；store 直调与
// B8 画线 e2e 不构成正常入口正证）。
test('W11-G 隔离真实画线入链、恰一条 edge-draw＋SQLite 行＋唯一 unitId、真实键撤重往返', async () => {
  guardHistoryCase()
  const TITLES = ['W11 画线甲卡', 'W11 画线乙卡'] as [string, string]
  const { app, win, userData } = await setupStage(async (u) => {
    await seedPaperPdf(u, 'w11-draw-p1', 'W11 画线文献一', `${PDF_KNOWN_TEXT} D1`)
    await seedPaperPdf(u, 'w11-draw-p2', 'W11 画线文献二', `${PDF_KNOWN_TEXT} D2`)
    await seedGraph(u, {
      nodes: [
        { paperId: 'w11-draw-p1', title: TITLES[0]!, year: 2026 },
        { paperId: 'w11-draw-p2', title: TITLES[1]!, year: 2026 }
      ],
      edges: []
    })
  })
  try {
    await runEdgeDrawJourney(win, userData, TITLES)
  } finally {
    await app.close()
  }
})

// [W11-G 回炉 B3] W10 星标零业务项（图卡星标真实 toggle）：星标域为库域即时提
// 交（库与只读投影不迁移——计划 §1.2 第四行终裁口径），隔离链零业务记录＝课题
// 侧快照前后逐字段不变（version/past/future）＋aria-pressed 真实翻转。
test('W11-G 隔离图卡星标真实 toggle：库域翻转生效、W1 侧快照前后零变化', async () => {
  guardHistoryCase()
  const { app, win, userData } = await setupStage(async (u) => {
    await seedPaperPdf(u, 'w11-star-p1', 'W11 星标卡', `${PDF_KNOWN_TEXT} S1`)
    await seedGraph(u, { nodes: [{ paperId: 'w11-star-p1', title: 'W11 星标卡', year: 2026 }], edges: [] })
  })
  try {
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await expect(win.locator('.tl-content')).toBeVisible({ timeout: 10_000 })
    const star = win.getByTestId('card-star')
    await expect(star).toBeVisible({ timeout: 10_000 })
    await expect(star).toHaveAttribute('aria-pressed', 'false')
    const before = await topicSnapshot(win)
    await star.click() // 真实星标 toggle（库域即时提交路径）
    await expect(star).toHaveAttribute('aria-pressed', 'true', { timeout: 10_000 }) // 翻转生效（真实动作证据）
    const after = await topicSnapshot(win)
    expect(after.version).toBe(before.version) // W1 零业务项：version 不动
    expect(after.past).toEqual(before.past)
    expect(after.future).toEqual(before.future)
    await win.waitForTimeout(1500) // 越过 idle 窗再取样（排除延迟入栈假阴）
    expect(await topicSnapshot(win)).toEqual(after)
    expect((await nodeRows(userData, 'W11 星标卡')).length).toBe(1) // 图卡行原样
  } finally {
    await app.close()
  }
})

// [W11-X] 两域提交顺序三旅程（①已见/未见——旧撤销被截；②提交/交付反序四步逆顺）：
// 旅程体在兄弟件 w11-x-two-domain-journeys（双时点传输门＋真实手势＋只读行断言）——
// 本例只装配种子并发起；每模式独立夹=每旅程新 profile。
for (const mode of ['seen', 'unseen', 'late'] as const) {
  test(`W11-X 两域提交顺序 ${mode}：旧撤销截获／交付反序四步逆顺`, async () => {
    guardHistoryCase()
    const { app, win, userData } = await setupStage(seedTwoDomainFixture)
    try {
      await runTwoDomainJourney(app, win, userData, mode, TWO_DOMAIN_TITLES)
    } finally {
      await app.close()
    }
  })
}

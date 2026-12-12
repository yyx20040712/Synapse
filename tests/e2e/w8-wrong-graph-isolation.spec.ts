/**
 * W8 场景4 错图注入独立件（undo/redo 两格自 w8-graph-scope-isolation.spec 迁
 * 出——拆件申报：原件 498/500 行硬上限，错图前置例外必增行）。显式隔离构建＋
 * 临时课题目录（w8-history-fixture 单源）。正确 B scope/来源实例探针身份，A
 * 可见 B 顶一次判定：0 submit 0 切图 0 选择；拒绝原因=scope/top 而非
 * request-payload-conflict——注入响应必为 committed。断言真实图名/卡题/边行与
 * 双侧完整单元顺序。R10：每个 test 函数体首条可执行语句=启用守卫；无 suite 级
 * 钩子，一切 mkdtemp/launch 只在守卫后经夹具执行。
 *
 * [W12-E1① 批三·受控置态唯一例外]（计划 E1①.2——有历史时正常换图被拦、定稿
 * 又清双侧，无法真实手势置 B 顶）：夹具预置 A/B 各自实边；A 全程可见；A 低位
 * 项=A 边真实改名（右键命中层→命名→fill→Enter，W9④ 同型；renderer 低位 #1）；
 * B 顶项=高位探针经既有 submit→真实协调器提交（载荷=保留成员 edge-label：B
 * scope/来源实例、B 实边 expected 9 字段）。不换图、不改栈、不直写 DB 冒充
 * 提交、不增产品钩子。
 */
import { test, expect, type Page } from '@playwright/test'
import { guardHistoryCase } from '../utils/history-e2e-case'
import { PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import { liveDbScript } from './e2e-env'
import { seedGraph, seedPaperPdf, setupStage, topicSnapshot,
  submitForwardEdgeLabelProbe, submitUndoProbe } from './helpers/w8-history-fixture'
import { ensureEditMode, exitToBrowse, renameEdgeViaMenu } from './helpers/w8-graph-gestures'
// [W8 返工 r1 非阻断收口] 错图键的独立证据面：完整单元比对＋低号无登记终态。
import { fullSnapshot, lowNumberUnregistered } from './helpers/w8-topic-bridge-audit'
import type { LineageEdgeState } from '../../src/shared/history/lineage-edge-contract'

const PAPER_A = 'w8-scope-paper-a'
const PAPER_A2 = 'w8-scope-paper-a2'
const PAPER_B = 'w8-scope-paper-b'
const PAPER_B2 = 'w8-scope-paper-b2'
const TITLE_A = 'W8 甲卡'
const TITLE_A2 = 'W8 甲二卡'
const TITLE_B = 'W8 乙卡'
const TITLE_B2 = 'W8 乙二卡'
const FOLDER_B = 'w8-folder-b'
const EDGE_A = 'W8 甲边'
const EDGE_A_R1 = 'W8 甲边改一'
const EDGE_A_R2 = 'W8 甲边改二'
const EDGE_B = 'W8 乙边'
const EDGE_B_NEW = 'W8 乙边注一'
const PROBE_UNIT = 'w8-probe-inj-b'
const PROBE_ORIGIN = 'w8-scope-probe'

interface WgEdgeRow { id: string; from_node: string; to_node: string; label: string; dashed: number; color: string; via: string | null; from_anchor: string | null; to_anchor: string | null }

/** 边行实读（活库子进程单源；按 label 查——种子 label 唯一）。 */
async function edgeRows(userData: string, label: string): Promise<WgEdgeRow[]> {
  return await liveDbScript(userData, 'all',
    'SELECT id, from_node, to_node, label, dashed, color, via, from_anchor, to_anchor FROM lineage_edges WHERE label = ?', [label]) as WgEdgeRow[]
}

/** 行→冻结业务形状（lineageEdgeStateOf 同口径：via 空归 null、双锚缺省 null）。 */
function frozenStateOf(r: WgEdgeRow): LineageEdgeState {
  const parseAnchor = (s: string | null): LineageEdgeState['fromAnchor'] => (s === null ? null : (JSON.parse(s) as LineageEdgeState['fromAnchor']))
  return {
    id: r.id, fromNode: r.from_node, toNode: r.to_node, label: r.label,
    dashed: r.dashed === 1, color: r.color,
    via: r.via === null || r.via.length === 0 ? null : (JSON.parse(r.via) as Array<{ x: number; y: number }>),
    fromAnchor: parseAnchor(r.from_anchor), toAnchor: parseAnchor(r.to_anchor)
  }
}

/** 错图前置夹具（受控置态例外预置面）：A 落主图全程可见（甲→甲二主图边承载
 *  低位改名项），B→B2 乙图边承载高位注入。slot 显式 0 基=布局确定性；各篇
 *  PDF 文本必须不同——papers.sha256 唯一约束。 */
async function seedWrongGraphs(u: Parameters<typeof seedPaperPdf>[0]): Promise<void> {
  await seedPaperPdf(u, PAPER_A, 'W8 甲文献', PDF_KNOWN_TEXT)
  await seedPaperPdf(u, PAPER_A2, 'W8 甲二文献', `${PDF_KNOWN_TEXT} A2`)
  await seedPaperPdf(u, PAPER_B, 'W8 乙文献', `${PDF_KNOWN_TEXT} B`)
  await seedPaperPdf(u, PAPER_B2, 'W8 乙二文献', `${PDF_KNOWN_TEXT} B2`)
  await seedGraph(u, {
    folders: [{ id: 'w8-folder-a', name: 'W8 甲图' }, { id: FOLDER_B, name: 'W8 乙图' }],
    nodes: [
      { paperId: PAPER_A, title: TITLE_A, year: 2026, slot: 0 },
      { paperId: PAPER_A2, title: TITLE_A2, year: 2026, slot: 1 },
      { paperId: PAPER_B, title: TITLE_B, year: 2026, slot: 0, folderId: FOLDER_B },
      { paperId: PAPER_B2, title: TITLE_B2, year: 2026, slot: 1, folderId: FOLDER_B }
    ],
    edges: [
      { from: PAPER_A, to: PAPER_A2, label: EDGE_A },
      { from: PAPER_B, to: PAPER_B2, label: EDGE_B }
    ]
  })
  // seed-lineage 无 color 面——DDL 遗留默认 '#3a5bd9' 域外，main 读面钳制归一
  // 色板首色（F-UIRES-03 C1；w9-graph-style-journey 同款先例）。预置应用可见
  // 值：探针 expected 冻结原行与 main 语义比对读面逐字一致。
  await liveDbScript(u, 'run', 'UPDATE lineage_edges SET color = ? WHERE label = ?', ['#1e3a8a', EDGE_B])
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

test('W8 场景4 错图注入（undo 侧）：A 可见 B 顶，一次键判定拒绝零写零切图', async () => {
  guardHistoryCase()
  const { app, win, userData } = await setupStage(seedWrongGraphs)
  try {
    // 保持 A 可见（主图缺省），不调用 setFolder、不绕过 W6 正常导航
    await gotoGraphCard(win, TITLE_A)
    await expect(win.getByTestId('lineage-nav-graph')).toContainText('主图') // A 图名实字前置
    // A 同域低位项=甲边真实改名（越顶诱饵语义不变——node-move 退役后由保留成
    // 员 edge-label 承载；renderer 低位 #1）
    await ensureEditMode(win)
    const aEdge = (await edgeRows(userData, EDGE_A))[0]!
    await renameEdgeViaMenu(win, aEdge.id, EDGE_A, EDGE_A_R1)
    await expect.poll(async () => (await edgeRows(userData, EDGE_A_R1))[0]?.id).toBe(aEdge.id)
    await exitToBrowse(win)
    await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: TITLE_A })).toBeVisible() // A 卡题实字前置
    const base = await topicSnapshot(win)
    expect(base.past).toHaveLength(1)
    expect(base.past[0]).toMatchObject({ command: 'edge-label', domain: 'lineage', scopeId: ['__main__'] })
    // 高位探针号正向注入（W7 900003 先例）：真实存在 B 边、正确 B scope/来源实
    // 例、expected=乙边冻结原行（错值须红在 committed 前置——批三红证档）
    const bEdge = (await edgeRows(userData, EDGE_B))[0]!
    const probe = await submitForwardEdgeLabelProbe(win, base.generation, 900003, PROBE_ORIGIN, {
      unitId: PROBE_UNIT, workspaceId: base.workspaceId, folderId: FOLDER_B, edgeId: bEdge.id,
      expected: frozenStateOf(bEdge), label: EDGE_B_NEW
    })
    // 注入必为 committed（拒绝原因为 scope/top 的对照面：排除 request-payload-conflict 假阳）
    expect(probe).toMatchObject({ status: 'committed', committedVersion: 2 })
    expect(probe.reason).toBeUndefined()
    await expect.poll(async () => (await edgeRows(userData, EDGE_B_NEW))[0]?.id).toBe(bEdge.id) // B 同 ID 边 DB 新标签
    const injected = await topicSnapshot(win)
    expect(injected.version).toBe(2)
    expect(injected.past.map((u) => u.unitId)).toEqual([base.past[0]!.unitId, PROBE_UNIT]) // B.unitId 居 past 顶（下有 A 项）
    expect(injected.past[1]).toMatchObject({ command: 'edge-label', domain: 'lineage', scopeId: [FOLDER_B] })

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
    // [W8 返工 r1] 低号无可确认终态：renderer 低位序列下一号=2（甲边改名占 #1，
    // 探针为高位 900003）——acknowledgeThrough(2)=false=该键无可确认终态的账本
    // 证据（不单独证明零派发；零提交计数由单元级 w8-lineage-direction 等承载）
    expect(await lowNumberUnregistered(win, base.generation, 2)).toBe(true)
    // 零写证据面：甲边改名保持（A 低位项未被动）、乙边新标签保持（B 顶未被动）
    expect(await edgeRows(userData, EDGE_A_R1)).toHaveLength(1)
    expect(await edgeRows(userData, EDGE_B_NEW)).toHaveLength(1)
    expect(await edgeRows(userData, EDGE_B)).toHaveLength(0)
    await expect(win.getByTestId('lineage-nav-graph')).toContainText('主图')
    await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: TITLE_A })).toBeVisible()
    await expect(win.locator('.tl-card.sel')).toHaveCount(0) // 0 选择
  } finally {
    await app.close()
  }
})

test('W8 场景4 对称 redo 侧：测试桥先撤 B 至 future 首，真实键拒绝零写零切图', async () => {
  guardHistoryCase()
  const { app, win, userData } = await setupStage(seedWrongGraphs)
  try {
    await gotoGraphCard(win, TITLE_A)
    await expect(win.getByTestId('lineage-nav-graph')).toContainText('主图')
    // A 低位项=甲边真实改名 #1（renderer 低位 #1）
    await ensureEditMode(win)
    const aEdge = (await edgeRows(userData, EDGE_A))[0]!
    await renameEdgeViaMenu(win, aEdge.id, EDGE_A, EDGE_A_R1)
    await expect.poll(async () => (await edgeRows(userData, EDGE_A_R1))[0]?.id).toBe(aEdge.id)
    const base = await topicSnapshot(win)
    // B edge-label 注入（同 undo 侧口径）
    const bEdge = (await edgeRows(userData, EDGE_B))[0]!
    const probe = await submitForwardEdgeLabelProbe(win, base.generation, 900003, PROBE_ORIGIN, {
      unitId: PROBE_UNIT, workspaceId: base.workspaceId, folderId: FOLDER_B, edgeId: bEdge.id,
      expected: frozenStateOf(bEdge), label: EDGE_B_NEW
    })
    expect(probe).toMatchObject({ status: 'committed', committedVersion: 2 })
    expect(probe.reason).toBeUndefined()
    // 再真改甲边标签（第二个 A 项，renderer 低位 #2）并真实 Ctrl+Z 撤该 A 项
    await renameEdgeViaMenu(win, aEdge.id, EDGE_A_R1, EDGE_A_R2)
    await expect.poll(async () => (await edgeRows(userData, EDGE_A_R2))[0]?.id).toBe(aEdge.id)
    await exitToBrowse(win)
    const shiftedA = await topicSnapshot(win)
    expect(shiftedA.version).toBe(3)
    await win.keyboard.press('Control+z') // 撤改名#2（可见 A 图同域=放行）
    await expect.poll(async () => (await edgeRows(userData, EDGE_A_R1))[0]?.id).toBe(aEdge.id)
    expect(await edgeRows(userData, EDGE_A_R2)).toHaveLength(0)
    const undoneA = await topicSnapshot(win)
    expect(undoneA.version).toBe(4)
    expect(undoneA.future.map((u) => u.unitId)).toEqual([shiftedA.past[2]!.unitId])
    // 测试桥以另一高位号按原单元/当前版本真撤 B（原号核账；真实乙边行回原标签）
    const undone = await submitUndoProbe(win, base.generation, 900005, PROBE_ORIGIN, PROBE_UNIT, 4)
    expect(undone).toMatchObject({ status: 'committed' })
    await expect.poll(async () => (await edgeRows(userData, EDGE_B))[0]?.id).toBe(bEdge.id)
    expect(await edgeRows(userData, EDGE_B_NEW)).toHaveLength(0)
    const shifted = await topicSnapshot(win)
    expect(shifted.version).toBe(5)
    // future 前两项依次为 B、刚撤的 A 项（topic-history-stack undo unshift 语义）
    expect(shifted.future.map((u) => u.unitId)).toEqual([PROBE_UNIT, shiftedA.past[2]!.unitId])
    expect(shifted.future[0]).toMatchObject({ scopeId: [FOLDER_B] })
    expect(shifted.future[1]).toMatchObject({ scopeId: ['__main__'] })
    expect(shifted.past.map((u) => u.unitId)).toEqual([base.past[0]!.unitId])

    // 真实 Ctrl+Y：future 首=错图 B → scope/top 拒绝——全部状态不变
    const fullBeforeRedo = await fullSnapshot(win) // 完整单元基线（含 forward/inverse 载荷）
    await win.keyboard.press('Control+y')
    await win.waitForTimeout(1500)
    // [W12-E1 回炉 F3] 冻结契约补步：首次拒绝落定后再按一次——证不跳过 B 执行
    // 可达 A 项（不扫描越过栈顶）。先证首拒已落定且零派发（低位下一号仍 4），
    // 再按第二键后走完整不变量断言段。
    expect(await lowNumberUnregistered(win, base.generation, 4)).toBe(true)
    await win.keyboard.press('Control+y')
    await win.waitForTimeout(1500)
    const after = await topicSnapshot(win)
    expect(after.version).toBe(5)
    expect(after.future.map((u) => u.unitId)).toEqual([PROBE_UNIT, shiftedA.past[2]!.unitId])
    expect(after.past.map((u) => u.unitId)).toEqual([base.past[0]!.unitId])
    // [W8 返工 r1] 按键前后两侧完整单元逐字段一致（载荷/版本；非仅 unitId 序列）
    expect(await fullSnapshot(win)).toEqual(fullBeforeRedo)
    // [W8 返工 r1] 低号无登记终态：renderer 低位序列下一号=4（改名#1/#2 与真实
    // Ctrl+Z 占 #1..#3；注入/撤销为高位 900003/900005）
    expect(await lowNumberUnregistered(win, base.generation, 4)).toBe(true)
    // 零写证据面：甲边保持改一（#2 已被真实撤回）、乙边保持原标签（B 顶未被动）
    expect(await edgeRows(userData, EDGE_A_R1)).toHaveLength(1)
    expect(await edgeRows(userData, EDGE_B)).toHaveLength(1)
    await expect(win.getByTestId('lineage-nav-graph')).toContainText('主图')
    await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: TITLE_A })).toBeVisible()
    await expect(win.locator('.tl-card.sel')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

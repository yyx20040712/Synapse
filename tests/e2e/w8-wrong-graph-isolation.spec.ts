/**
 * W8 场景4（W12-E1① 拆件，T6.3/V02b）：主图改名走真实菜单，另一图用实边
 * 和原夹来源经隔离桥尝试改名。异夹写不能成为新的撤销顶，也不能清除重做侧。
 * 存量混合历史的按键拒绝另见 w8-lineage-history-scope.test.ts。
 * R10：各题先过启用守卫，再由 setupStage 建独立临时库并启动真窗。
 */
import { test, expect, type Page } from '@playwright/test'
import { guardHistoryCase } from '../utils/history-e2e-case'
import { PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import { liveDbScript } from './e2e-env'
import { seedGraph, seedPaperPdf, setupStage, topicSnapshot, submitForwardEdgeLabelProbe } from './helpers/w8-history-fixture'
import { ensureEditMode, exitToBrowse, renameEdgeViaMenu } from './helpers/w8-graph-gestures'
import { fullSnapshot, lowNumberUnregistered } from './helpers/w8-topic-bridge-audit'
import type { LineageEdgeState } from '../../src/shared/history/lineage-edge-contract'
import { MAIN_GRAPH_ID } from '../../src/shared/models/lineage'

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

interface WgEdgeRow { id: string; from_node: string; to_node: string; label: string; dashed: number; color: string; via: string | null; from_anchor: string | null; to_anchor: string | null }

/** 边行实读（活库子进程单源；按 label 查——种子 label 唯一）。 */
async function edgeRows(userData: string, label: string): Promise<WgEdgeRow[]> {
  return await liveDbScript(userData, 'all', 'SELECT * FROM lineage_edges WHERE label = ?', [label]) as WgEdgeRow[]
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

/** 甲边在主图，乙边在另一夹。slot 显式 0 基使布局确定；各篇 PDF 文本不同，满足 sha256 唯一约束。 */
async function seedWrongGraphs(u: Parameters<typeof seedPaperPdf>[0]): Promise<void> {
  await seedPaperPdf(u, PAPER_A, 'W8 甲文献', PDF_KNOWN_TEXT)
  await seedPaperPdf(u, PAPER_A2, 'W8 甲二文献', `${PDF_KNOWN_TEXT} A2`)
  await seedPaperPdf(u, PAPER_B, 'W8 乙文献', `${PDF_KNOWN_TEXT} B`)
  await seedPaperPdf(u, PAPER_B2, 'W8 乙二文献', `${PDF_KNOWN_TEXT} B2`)
  await seedGraph(u, {
    folders: [{ id: FOLDER_B, name: 'W8 乙图' }],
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

async function expectMainGraph(win: Page): Promise<void> {
  await expect(win.getByTestId('lineage-nav-graph')).toContainText('主图')
  await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: TITLE_A })).toBeVisible()
  await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: TITLE_B })).toHaveCount(0)
  await expect(win.locator('.tl-card.sel')).toHaveCount(0)
}

async function checkForeignWrite(direction: 'undo' | 'redo'): Promise<void> {
  const { app, win, userData } = await setupStage(seedWrongGraphs)
  try {
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await expect(win.locator('.tl-content')).toBeVisible({ timeout: 10_000 })
    await expectMainGraph(win)
    await ensureEditMode(win)
    const aEdge = (await edgeRows(userData, EDGE_A))[0]!
    await renameEdgeViaMenu(win, aEdge.id, EDGE_A, EDGE_A_R1)
    await expect.poll(async () => (await edgeRows(userData, EDGE_A_R1))[0]?.id).toBe(aEdge.id)
    if (direction === 'redo') {
      await renameEdgeViaMenu(win, aEdge.id, EDGE_A_R1, EDGE_A_R2)
      await expect.poll(async () => (await edgeRows(userData, EDGE_A_R2))[0]?.id).toBe(aEdge.id)
    }
    await exitToBrowse(win)
    if (direction === 'redo') {
      await win.keyboard.press('Control+z')
      await expect.poll(async () => (await edgeRows(userData, EDGE_A_R1))[0]?.id).toBe(aEdge.id)
      expect(await edgeRows(userData, EDGE_A_R2)).toHaveLength(0)
    }

    const before = await fullSnapshot(win)
    expect(before.version).toBe(direction === 'undo' ? 1 : 3)
    expect(before.past).toHaveLength(1)
    expect(before.future).toHaveLength(direction === 'undo' ? 0 : 1)
    const top = direction === 'undo' ? before.past[0]! : before.future[0]!
    expect(top).toMatchObject({ command: 'edge-label', domain: 'lineage', scopeId: [MAIN_GRAPH_ID] })
    if (!top.sourceInstance) throw new Error('主图历史缺少原实例')
    const aRows = await edgeRows(userData, EDGE_A_R1)
    const bRows = await edgeRows(userData, EDGE_B)
    expect(aRows).toHaveLength(1)
    expect(bRows).toHaveLength(1)
    const bEdge = bRows[0]!
    await expectMainGraph(win)
    const source = await win.evaluate(async () => {
      const active = await window.api.workspaces.list({})
      if (!active.ok) throw new Error(active.error.message)
      const result = await window.api.workspaces.folderContext({ kind: 'resolve', workspaceId: active.data.currentId })
      if (!result.ok) throw new Error(result.error.message)
      return result.data
    })
    expect(source).toMatchObject({ generation: before.generation, folderId: MAIN_GRAPH_ID })
    const denied = await submitForwardEdgeLabelProbe(win, source, 900003, top.sourceInstance, {
      unitId: 'w8-probe-inj-b', folderId: FOLDER_B, edgeId: bEdge.id,
      expected: frozenStateOf(bEdge), label: EDGE_B_NEW
    })
    expect(denied).toMatchObject({ status: 'rejected', reason: 'source-scope-conflict' })
    expect(await fullSnapshot(win)).toEqual(before)
    // [W8 返工 r1] 高位请求不占用 renderer 的下一号。真正的零派发另有按键计数验证。
    expect(await lowNumberUnregistered(win, before.generation, direction === 'undo' ? 2 : 4)).toBe(true)
    expect(await edgeRows(userData, EDGE_A_R1)).toEqual(aRows)
    expect(await edgeRows(userData, EDGE_B)).toEqual(bRows)
    expect(await edgeRows(userData, EDGE_B_NEW)).toHaveLength(0)
    await expectMainGraph(win)

    await win.keyboard.press(direction === 'undo' ? 'Control+z' : 'Control+y')
    const label = direction === 'undo' ? EDGE_A : EDGE_A_R2
    await expect.poll(async () => (await edgeRows(userData, label))[0]?.id).toBe(aEdge.id)
    const after = await topicSnapshot(win)
    expect(after.version).toBe(before.version + 1)
    expect(after.past.map(u => u.unitId)).toEqual(direction === 'undo' ? [] : [before.past[0]!.unitId, top.unitId])
    expect(after.future.map(u => u.unitId)).toEqual(direction === 'undo' ? [top.unitId] : [])
    expect(await edgeRows(userData, EDGE_B)).toEqual(bRows)
    await expectMainGraph(win)
  } finally {
    await app.close()
  }
}

test('W8 场景4 异夹改名被拒，主图的撤销顶和两图数据不变，Ctrl+Z 只撤主图', async () => {
  guardHistoryCase()
  await checkForeignWrite('undo')
})

test('W8 场景4 异夹改名被拒，主图的重做侧不被清空，Ctrl+Y 只重做主图', async () => {
  guardHistoryCase()
  await checkForeignWrite('redo')
})

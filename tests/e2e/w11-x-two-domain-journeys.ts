/**
 * [W11-X] 两域提交顺序三旅程（①已见/未见——旧撤销被截；②提交与交付反序四步逆顺）。
 * 旅程体=兄弟件（不注册 test、不 import .spec.ts），由登记 spec
 * tests/e2e/w3-lineage-isolation.spec.ts 发起（guardHistoryCase 在任何启动前）。
 * 基线=真画线→双击 via→图主定稿（空栈）；A=真实阅读器高亮（点击与回显等待分离）；
 * B=真实拖卡槽位重排。断言以传输门事件＋权威只读快照＋SQLite 只读行为准
 * （计划 §3 状态/动作/断言表；x/y 不变的正常反例强度=原 W3 精确例保留口径）。
 */
import { expect, type ElectronApplication, type Page } from '@playwright/test'
import { PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import { seedGraph, seedPaperPdf } from './helpers/w8-history-fixture'
import {
  installOrderGate, orderSnapshot, orderTrace, releaseAllGate, releaseGate, waitForOrderEvent,
  type OrderGateBase
} from './helpers/w11-x-order-transport'
import {
  addViaByDoubleClick, annotationRows, clickHighlight, deletionCount, dragCardToSlot,
  drawEdgeGesture, edgeIdOf, edgeViaRaw, finalizeGraph, frameTitles, openGraphEdit, slotRows
} from './helpers/w11-x-history-ui'
import { expectStoredVia, expectSwappedEdge } from './helpers/history-slot-via'

export type OrderMode = 'seen' | 'unseen' | 'late'

export const TWO_DOMAIN_TITLES: [string, string] = ['W11 排序甲卡', 'W11 排序乙卡']

/** 独立夹种子（两卡同年月组 slot 0 基显式＋两篇不同内容 PDF——sha 唯一）。 */
export async function seedTwoDomainFixture(u: string): Promise<void> {
  const papers = ['w11-order-p1', 'w11-order-p2']
  for (let i = 0; i < 2; i += 1) await seedPaperPdf(u, papers[i]!, TWO_DOMAIN_TITLES[i]!, `${PDF_KNOWN_TEXT} O${i}`)
  await seedGraph(u, { nodes: papers.map((p, i) => ({ paperId: p, title: TWO_DOMAIN_TITLES[i]!, year: 2026, month: null, slot: i })), edges: [] })
}

/** 权威栈终态等值（轮询至快照稳定后返回末样）。 */
async function historyIs(app: ElectronApplication, p: string[][], f: string[][], v: number): Promise<OrderGateBase> {
  await expect.poll(() => orderSnapshot(app), { timeout: 10_000 }).toEqual({ v, p, f })
  return orderSnapshot(app)
}

export async function runTwoDomainJourney(app: ElectronApplication, win: Page, userData: string, mode: OrderMode, titles: [string, string]): Promise<void> {
  const [t0, t1] = titles
  // ── 基线：真画线→双击 via→图主定稿（空栈；定稿前两动作=隔离域真实入链） ──
  await openGraphEdit(win)
  await drawEdgeGesture(win, t0, t1)
  // [UI02] 两域顺序例沿用选择工具下双击加点的基线；保留线型直接调线由 UI02 专项验证。
  await win.getByTestId('lineage-tool-select').click()
  await addViaByDoubleClick(win, async () => (await edgeViaRaw(userData)) !== null)
  await finalizeGraph(win)
  const base = await installOrderGate(app, {
    beforeUndo: mode !== 'late',
    replyAnnotation: mode === 'late',
    replySlotReroute: mode === 'unseen'
  })
  expect(base.p).toEqual([])
  expect(base.f).toEqual([])
  expect(base.v).toBeGreaterThan(0)
  const original = await slotRows(userData) // 原槽序/原 x/y（终态对照）
  const edgeId = await edgeIdOf(userData)
  expect(edgeId).not.toBeNull()
  const viaBefore = await edgeViaRaw(userData)
  try {
    // ── A：真实高亮（点击与回显分离——等待由传输门事件承载） ──
    await win.getByRole('button', { name: '文献库', exact: true }).click()
    await clickHighlight(win, t0, `${PDF_KNOWN_TEXT} O0`)
    await waitForOrderEvent(app, mode === 'late' ? 'hold-reply' : 'return', 'annotation-create')
    const aRows = await annotationRows(userData)
    expect(aRows).toHaveLength(1)
    // A 行按独立期望断言（值取自种子夹具×真实选区，非行自身回读——计划 §3 基线行
    // 「正式件并核颜色、prefix/suffix、起止、rects」）：种子 PDF 单页 0 基、整行选择
    // =引文全长、行前/行后无文、tab 默认黄、归一化 rects 非空
    const aQuote = `${PDF_KNOWN_TEXT} O0`
    expect(aRows[0]!.paper_id).toBe('w11-order-p1')
    expect(aRows[0]!.quote_text).toBe(aQuote)
    expect(aRows[0]!.page).toBe(0)
    expect(aRows[0]!.kind).toBe('highlight')
    expect(aRows[0]!.color).toBe('yellow')
    expect(aRows[0]!.prefix_text).toBe('')
    expect(aRows[0]!.suffix_text).toBe('')
    expect(aRows[0]!.start_offset).toBe(0)
    expect(aRows[0]!.end_offset).toBe(aQuote.length)
    expect(JSON.parse(aRows[0]!.rects_json)).not.toHaveLength(0)
    const sA = await orderSnapshot(app)
    expect(sA.v).toBe(base.v + 1)
    const aId = sA.p[0]![0]
    expect(sA.p).toEqual([[aId, 'annotation-create']])
    expect(sA.f).toEqual([]) // 基线→A 已提交：P=[a] F=[] v+1（计划 §3 行 1）
    let rReq: number | undefined // 旧 R 请求号——贯穿 receive/hold/result 锁定同一号（跨 ① 两段）
    // ── ① seen/unseen：旧撤销到达即截（未委托） ──
    if (mode !== 'late') {
      await expect(win.getByText(/标注 1 条/)).toBeVisible()
      await expect(win.getByTestId('reader-toolbar-undo')).toBeEnabled()
      await win.getByTestId('reader-toolbar-undo').click()
      const held = await waitForOrderEvent(app, 'hold-before', 'undo')
      expect(held.unit).toBe(aId) // 同代原顶（expectedUnitId=a）
      expect(held.expected).toBe(sA.v) // expectedHistoryVersion=v+1
      rReq = held.id
      expect(typeof rReq).toBe('number')
      expect((await orderTrace(app)).filter((e) => e.op === 'undo' && e.where === 'delegate')).toHaveLength(0) // R 未委托
      expect(await annotationRows(userData)).toEqual(aRows) // A 尚在
    }
    // ── B：真实拖卡槽位重排 ──
    await openGraphEdit(win)
    await win.getByTestId('lineage-tool-select').click()
    await dragCardToSlot(win, t0, t1)
    await waitForOrderEvent(app, mode === 'unseen' ? 'hold-reply' : 'return', 'slot-reroute')
    const sB = await orderSnapshot(app)
    const bId = sB.p[1]![0]
    expect(sB.v).toBe(sA.v + 1)
    expect(sB.p).toEqual([[aId, 'annotation-create'], [bId, 'slot-reroute']])
    expect(sB.f).toEqual([])
    const moved = await slotRows(userData)
    expect(moved.map((r) => r.title)).toEqual([t1, t0]) // 实际卡序颠倒
    expect(moved.map((r) => r.slot)).toEqual([0, 1])
    const viaAfter = await edgeViaRaw(userData)
    await expectSwappedEdge(win, edgeId!, titles, viaBefore, viaAfter)
    expect(moved.map((r) => [r.x, r.y])).toEqual(original.map((r) => [r.x, r.y])) // x/y 保存原值
    await expect.poll(() => frameTitles(win, titles), { timeout: 10_000 }).toEqual([t1, t0])
    if (mode === 'unseen') {
      await expect(win.getByTestId('lineage-tool-select')).toBeDisabled() // 图工具仍锁
      expect((await orderTrace(app)).some((e) => e.where === 'return' && (e.v ?? 0) >= sB.v)).toBe(false) // v+2 未交付
    } else {
      await expect(win.getByTestId('lineage-tool-select')).toBeEnabled()
      expect((await orderTrace(app)).some((e) => e.name === 'snapshot' && e.where === 'return' && e.v === sB.v)).toBe(true) // v+2 快照已返回
    }
    if (mode !== 'late') {
      // ── ① 放 R：旧 R 落定=rejected，权威/行全等、恰一次逆请求 ──
      const delBefore = await deletionCount(userData, 'annotations', aRows[0]!.id) // 基线在释放前取——覆盖旧 R 执行窗（增量恰 0）
      await releaseGate(app, 'R')
      const r = await waitForOrderEvent(app, 'result', 'undo')
      expect(r.status).toBe('rejected')
      expect(r.reason).toBe('history-top-conflict')
      expect(r.cv).toBeUndefined()
      expect(r.id).toBe(rReq) // 旧号贯穿：result=hold 同号
      expect((await orderTrace(app)).find((e) => e.op === 'undo' && e.where === 'receive')?.id).toBe(rReq) // receive 同号——一原载荷
      if (mode === 'unseen') await releaseGate(app, 'B') // 未见变体再释放 B
      await expect(win.getByTestId('lineage-tool-select')).toBeEnabled({ timeout: 10_000 })
      await expect(win.getByTestId('lineage-undo')).toHaveAttribute('aria-busy', 'false')
      expect(await historyIs(app, sB.p, sB.f, sB.v)).toEqual(sB) // R 释放前后权威全等
      expect(await annotationRows(userData)).toEqual(aRows) // A 内容/行原样
      expect(await deletionCount(userData, 'annotations', aRows[0]!.id)).toBe(delBefore) // 删除事件增量 0
      expect(await slotRows(userData)).toEqual(moved) // B 槽位原样
      expectStoredVia(await edgeViaRaw(userData), viaAfter, '旧撤销被拒后仍是换槽后的线')
      expect((await orderTrace(app)).filter((e) => e.op === 'undo' && e.where === 'receive')).toHaveLength(1) // 仅一旧号/一原载荷——无自动补撤
      return
    }
    // ── ② 放 A：committedVersion 序 [a,b]、交付序 [b,a]、连续确认到位 ──
    await releaseGate(app, 'A')
    await waitForOrderEvent(app, 'return', 'annotation-create')
    const forwards = (await orderTrace(app)).filter((e) => e.name === 'submit' && ['annotation-create', 'slot-reroute'].includes(e.op))
    expect(forwards.filter((e) => e.where === 'result').map((e) => e.cv)).toEqual([sA.v, sB.v])
    expect(forwards.filter((e) => e.where === 'return').map((e) => e.op)).toEqual(['slot-reroute', 'annotation-create'])
    const bRequest = forwards.filter((e) => e.where === 'result').at(-1)!.id!
    expect((await orderTrace(app)).some((e) => e.name === 'acknowledge' && e.where === 'return' && (e.id ?? 0) >= bRequest)).toBe(true)
    // ── ② 迟到 A 的可见回显：普通导航阅读器核真实标注文本/计数（计划 §3 ②行——
    // 不关 tab、不重开文献、不换图、不定稿），再回同一脉络 ──
    await win.getByRole('button', { name: '阅读器', exact: true }).click()
    await expect(win.locator('.textLayer span').filter({ hasText: `${PDF_KNOWN_TEXT} O0` }).first()).toBeVisible({ timeout: 20_000 })
    await expect(win.getByText(/标注 1 条/)).toBeVisible()
    await expect(win.getByTestId('annotation-rect')).toHaveCount(1)
    await openGraphEdit(win)
    // ── ② 四步：撤 B→撤 A→重做 A→重做 B（每步一号＋实字/库逐次验） ──
    await win.getByTestId('lineage-undo').click()
    await historyIs(app, [[aId, 'annotation-create']], [[bId, 'slot-reroute']], sB.v + 1)
    await expect.poll(async () => await slotRows(userData), { timeout: 10_000 }).toEqual(original) // 原槽位恢复
    expect(await edgeViaRaw(userData)).toBe(viaBefore) // 原 via 复原
    expect(await annotationRows(userData)).toEqual(aRows) // A 原行在
    await expect.poll(() => frameTitles(win, titles), { timeout: 10_000 }).toEqual(titles)
    await expect(win.getByTestId('lineage-undo')).toHaveAttribute('aria-busy', 'false')
    await win.keyboard.press('Control+z') // 撤 A
    await historyIs(app, [], [[aId, 'annotation-create'], [bId, 'slot-reroute']], sB.v + 2)
    await expect.poll(async () => (await annotationRows(userData)).length, { timeout: 10_000 }).toBe(0) // 旧 UUID 恰一次删除
    expect(await deletionCount(userData, 'annotations', aRows[0]!.id)).toBe(1)
    await win.getByRole('button', { name: '阅读器', exact: true }).click() // 普通导航回原图（reader 定位）
    await expect(win.locator('.textLayer span').filter({ hasText: `${PDF_KNOWN_TEXT} O0` }).first()).toBeVisible({ timeout: 20_000 })
    await expect(win.getByText(/标注 0 条/)).toBeVisible()
    await expect(win.getByTestId('reader-toolbar-redo')).toBeEnabled()
    await win.getByTestId('reader-toolbar-redo').click() // 重做 A
    await expect(win.getByText(/标注 1 条/)).toBeVisible()
    const rebuilt = await annotationRows(userData)
    expect(rebuilt).toHaveLength(1)
    expect(rebuilt[0]!.id).not.toBe(aRows[0]!.id) // 新行 UUID
    expect({ ...rebuilt[0]!, id: aRows[0]!.id }).toEqual(aRows[0]!) // 同篇/正文锚/字段全等
    await historyIs(app, [[aId, 'annotation-create']], [[bId, 'slot-reroute']], sB.v + 3)
    await openGraphEdit(win)
    await expect(win.getByTestId('lineage-redo')).toHaveAttribute('aria-busy', 'false')
    await win.keyboard.press('Control+y') // 重做 B
    await historyIs(app, [[aId, 'annotation-create'], [bId, 'slot-reroute']], [], sB.v + 4)
    await expect.poll(async () => await slotRows(userData), { timeout: 10_000 }).toEqual(moved) // 新槽序
    expectStoredVia(await edgeViaRaw(userData), viaAfter, '重做 B 恢复换槽时写入的折点')
    await expect.poll(() => frameTitles(win, titles), { timeout: 10_000 }).toEqual([t1, t0])
    expect(await annotationRows(userData)).toEqual(rebuilt) // A 新行留存
    const steps = (await orderTrace(app)).filter((e) => e.name === 'submit' && e.where === 'result' && (e.op === 'undo' || e.op === 'redo'))
    expect(steps.map((e) => [e.unit, e.expected])).toEqual([[bId, sB.v], [aId, sB.v + 1], [aId, sB.v + 2], [bId, sB.v + 3]]) // (expectedUnitId, expectedHistoryVersion) 逐次
    expect(steps.map((e) => [e.op, e.status, e.unit]))
      .toEqual([['undo', 'committed', bId], ['undo', 'committed', aId], ['redo', 'committed', aId], ['redo', 'committed', bId]])
    const stepIds = steps.map((e) => e.id) // 四次逆向各自请求号：存在且互不重用
    expect(stepIds).toEqual([expect.any(Number), expect.any(Number), expect.any(Number), expect.any(Number)])
    expect(new Set(stepIds).size).toBe(4)
  } finally {
    await releaseAllGate(app)
  }
}

/**
 * W7c 图与阅读器历史隔离验收（F-UNDOHIST-02 W7c；显式隔离构建＋受控 profile，F5 纪律：
 * 每例独立 profile＋1024×768 滚动锚定）。等量接替已退役的恢复替换隔离件
 * （w7-recovery-isolation.spec）：磁盘恢复副本退役（R23、R24）后，本例在无链接
 * 混放旧根上启动——旧件由 Task 4-B 守卫预置并全程受护（统一出口=
 * tests/e2e/helpers/lineage-disk-fixture；本件不另写样本、不自行起窗），旅程不再有
 * 替换确认与恢复门。
 * 保留的非磁盘义务：真实 reader 划注→编辑态真实拖卡调序（slot-reroute）→图卡 DOM 序
 * 与 SQLite 槽位→两侧堆栈顺序→切走再回历史不清→先撤图核回原序、再撤 reader 核定位
 * 与库行→与旧槽无关的真实悬浮笔记＋显式定稿结果。
 * 退役带来的义务：旧域零注册通道、无恢复入口、无图替换（旧槽正文不上图不入库、历史
 * 不被清）、零图域 scope-boundary、受护树与基线逐项一致。
 * 断言一律真实文本＋隔离桥权威快照＋真实库回读＋写观测门迹线。「历史仍在」类断言全部
 * 取自定稿之前；定稿清两侧另由 finalize-topic 真实 committed 回执作证，不以清双侧制造
 * 幸存。受控 profile 的注册通道与退出事实只能取自首窗之后——本件不声称启动前监测。
 */
import { test, expect, type Page } from '@playwright/test'
import { guardHistoryCase } from '../utils/history-e2e-case'
import { PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import { finalizeTopicS } from './helpers/lineage-finalize-s'
import {
  PROBE_BUSINESS_CHANNELS,
  RETIRED_DOMAIN,
  expectedCleanExit,
  openMixedRootGuard,
  openProfile,
  type GuardedProfile,
  type ProfileSession
} from './helpers/lineage-disk-fixture'
import { dragCardOntoCard, ensureEditMode, exitToBrowse } from './helpers/w8-graph-gestures'
import { highlightOnce, nodeRows, topicSnapshot, type W8TopicSnapshot } from './helpers/w8-history-fixture'
import { pressReaderUndoKey } from './helpers/w11-t-history-controls'
import { installTopicGate } from './helpers/topic-submit-gate'
import { createNote } from './workspaces-l2-fixture'
import { annotationRowsOf, launchIsolation, scalarQuery, seedGraph, seedPaperPdf } from './w7-lifecycle-env'
import {
  expectLegacyUntouched,
  expectNoRecoveryEntry,
  floatingNoteRows,
  graphBoundaryReceives,
  legacyNoteTexts
} from './w7-regular-env'

const PAPER_A = 'w7c-iso-paper'
const TITLE_A = 'W7C 旁项文献'
const NODE_TITLE = 'W7C 目标图卡'
// 拖卡落点第二卡（真实拖卡=slot-reroute 需同组落点卡——W9⑦ 同型）
const PAPER_B = 'w7c-iso-paper-b'
const TITLE_B = 'W7C 落点卡'
const NOTE_TEXT = 'W7C 原图新建的悬浮笔记'

type StackLabels = { past: string[]; future: string[] }

/** 两侧单元身份序（域/命令——past 末位=撤销顶、future 首位=重做顶）。 */
function stackLabels(snapshot: W8TopicSnapshot): StackLabels {
  const label = (unit: W8TopicSnapshot['past'][number]): string => `${unit.domain}/${unit.command}`
  return { past: snapshot.past.map(label), future: snapshot.future.map(label) }
}

/** 图卡 DOM 序（卡题映射——同月组 slot 全序的呈现面）。读用 page.evaluate：
 * locator.evaluateAll 的注入 eval 在本 runner×Electron 组合会触发主进程误关窗
 * （w8-graph-scope-isolation W9⑦ 定位适配同因）。 */
const cardOrder = (win: Page): Promise<string[]> =>
  win.evaluate(
    (titles) =>
      [...document.querySelectorAll('.month-frame .tl-card')].map(
        (el) => titles.find((title) => (el.textContent ?? '').includes(title)) ?? ''
      ),
    [NODE_TITLE, TITLE_B]
  )

/** 图卡槽位（SQLite 行态——seedGraph 显式 0 基）。 */
const slotOf = async (userData: string, title: string): Promise<number | null> =>
  (await nodeRows(userData, title))[0]?.slot ?? null

async function gotoLineage(win: Page): Promise<void> {
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await expect(win.getByText(NODE_TITLE).first()).toBeVisible({ timeout: 15_000 })
}

async function graphReaderJourney(session: ProfileSession, guard: GuardedProfile, legacyTexts: readonly string[]): Promise<void> {
  const { app, win } = session
  const userData = guard.profile
  const labels = async (): Promise<StackLabels> => stackLabels(await topicSnapshot(win))
  // 写观测门：全程记录 topic-history 通道到达（图域 scope-boundary 零到达的观测面）
  await installTopicGate(app)
  // 首窗后最早可观测：旧域零注册（业务对照通道在场=注册表读数真实）；受护面与基线一致
  const channels = await session.channels()
  expect(channels.filter((channel) => channel.startsWith(`${RETIRED_DOMAIN}/`)), '旧域零注册通道').toEqual([])
  expect(PROBE_BUSINESS_CHANNELS.filter((channel) => !channels.includes(channel)), '业务对照通道在场').toEqual([])
  await expectLegacyUntouched(guard, '再开首窗后')
  await expectNoRecoveryEntry(win, '再开首窗后')

  // ── 真实 reader 划注：reader 域单元先行入链、批注行落库 ──
  await win.getByRole('button', { name: '文献库', exact: true }).click()
  await highlightOnce(win, TITLE_A)
  await expect.poll(async () => (await annotationRowsOf(userData, PAPER_A)).length, { timeout: 10_000 }).toBe(1)
  await expect.poll(labels, { timeout: 10_000 }).toEqual({ past: ['reader/annotation-create'], future: [] })

  // ── 进图：种子两卡按种子序在场；旧槽正文不上图；无恢复入口 ──
  await gotoLineage(win)
  await expect.poll(() => cardOrder(win), { timeout: 10_000 }).toEqual([NODE_TITLE, TITLE_B])
  await expect(win.locator('.tl-note-text'), '主图零悬浮笔记——旧槽正文不上图').toHaveCount(0)
  for (const text of legacyTexts) await expect(win.getByText(text), '旧副本正文不出现在界面').toHaveCount(0)
  await expectNoRecoveryEntry(win, '进图后')

  // ── 编辑态真实拖卡调序：拖目标卡至落点卡右半=插乙后→新序 [乙,甲]（甲 0→1、乙 1→0；
  //    slot-reroute 0 基重排写，两侧同翻）。DOM 序、SQLite 槽位与两侧堆栈顺序同证 ──
  await ensureEditMode(win)
  await dragCardOntoCard(win, NODE_TITLE, TITLE_B, 0.75)
  await expect.poll(() => slotOf(userData, NODE_TITLE), { timeout: 10_000 }).toBe(1)
  expect(await slotOf(userData, TITLE_B), '落点卡槽位同翻').toBe(0)
  await expect.poll(() => cardOrder(win), { timeout: 10_000 }).toEqual([TITLE_B, NODE_TITLE])
  await expect.poll(labels, { timeout: 10_000 }).toEqual({
    past: ['reader/annotation-create', 'lineage/slot-reroute'],
    future: []
  })
  expect((await annotationRowsOf(userData, PAPER_A)).length, '调序不动 reader 行').toBe(1)
  await expectNoRecoveryEntry(win, '调序后')
  await exitToBrowse(win)

  // ── 切走再回不清：同图 ready 重挂零 graph IPC——权威快照逐字段不变，调序结果不被
  //    改写或替换 ──
  const beforeSwitch = await topicSnapshot(win)
  await win.getByRole('button', { name: '文献库', exact: true }).click()
  await expect(win.getByText(TITLE_A).first()).toBeVisible({ timeout: 10_000 })
  await gotoLineage(win)
  expect(await topicSnapshot(win), '切走再回：历史快照（代际/版本/两侧单元）不变').toEqual(beforeSwitch)
  expect([await slotOf(userData, NODE_TITLE), await slotOf(userData, TITLE_B)], '切走再回：槽位不变').toEqual([1, 0])
  await expect.poll(() => cardOrder(win), { timeout: 10_000 }).toEqual([TITLE_B, NODE_TITLE])

  // ── 先撤图核回原序：工具栏撤销钮真实逆写 slot-reroute（目标卡与落点卡各回原槽、
  //    两侧同翻）；两侧顺序=reader 单元仍在 past、图单元移 future 顶 ──
  await expect(win.getByTestId('lineage-undo')).toBeEnabled({ timeout: 5_000 })
  await win.getByTestId('lineage-undo').click()
  await expect.poll(() => slotOf(userData, NODE_TITLE), { timeout: 10_000 }).toBe(0)
  expect(await slotOf(userData, TITLE_B), '落点卡回原槽').toBe(1)
  await expect.poll(() => cardOrder(win), { timeout: 10_000 }).toEqual([NODE_TITLE, TITLE_B])
  await expect.poll(labels, { timeout: 10_000 }).toEqual({
    past: ['reader/annotation-create'],
    future: ['lineage/slot-reroute']
  })

  // ── 再撤 reader 核定位和库行：上一笔在途结束后，从图页非编辑区真实 Ctrl+Z 撤 reader
  //    顶（[W11-T] 真实键面）——批注行灭、撤销定位到阅读器（PDF 实字与「标注 0 条」可见、
  //    图页离场）；两侧顺序=past 空、future=[reader 顶, 图顶] ──
  await expect(win.getByTestId('lineage-undo')).toHaveAttribute('aria-busy', 'false', { timeout: 10_000 })
  await pressReaderUndoKey(win)
  await expect.poll(async () => (await annotationRowsOf(userData, PAPER_A)).length, { timeout: 10_000 }).toBe(0)
  await expect(win.getByText(PDF_KNOWN_TEXT).first(), '撤销定位到阅读器').toBeVisible({ timeout: 10_000 })
  await expect(win.getByText('标注 0 条')).toBeVisible({ timeout: 10_000 })
  await expect(win.getByTestId('lineage-mode-edit'), '图页已离场').toHaveCount(0)
  await expect.poll(labels, { timeout: 10_000 }).toEqual({
    past: [],
    future: ['reader/annotation-create', 'lineage/slot-reroute']
  })

  // ── 与旧槽无关的真实追加笔记：回图后主图右键新建悬浮笔记（空行建行＋正文定案=两条
  //    真实单元；正向提交按栈语义清 future）。库恰一行、旧槽正文零行 ──
  await gotoLineage(win)
  await ensureEditMode(win)
  await win.getByTestId('lineage-tool-select').click()
  await createNote(win, NOTE_TEXT)
  await expect.poll(labels, { timeout: 10_000 }).toEqual({
    past: ['lineage/floating-note-add', 'lineage/floating-note-edit'],
    future: []
  })
  expect(await floatingNoteRows(userData), '笔记恰一行').toEqual([{ folder_id: '__main__', content: NOTE_TEXT }])
  await expectNoRecoveryEntry(win, '建笔记后')

  // ── 显式定稿结果：结果行实字＋finalize-topic 真实 committed＋定稿后两侧空（清两侧
  //    归于定稿回执）；定稿不改写笔记行与槽位；全程零图域 scope-boundary ──
  await finalizeTopicS(win, app)
  expect(await floatingNoteRows(userData), '定稿不重写、不重复笔记行').toEqual([
    { folder_id: '__main__', content: NOTE_TEXT }
  ])
  for (const text of legacyTexts) {
    expect(
      await scalarQuery(userData, 'SELECT COUNT(*) c FROM floating_notes WHERE content = ?', [text]),
      '旧槽正文不入库'
    ).toBe(0)
  }
  expect([await slotOf(userData, NODE_TITLE), await slotOf(userData, TITLE_B)], '定稿不改槽位').toEqual([0, 1])
  await expect(win.locator('.tl-note-text'), '图上恰本例一条笔记').toHaveText(NOTE_TEXT)
  expect(await graphBoundaryReceives(app), '全程零图域 scope-boundary').toBe(0)
  await expectNoRecoveryEntry(win, '定稿后')
}

test('W7c 混放旧根图与阅读器旅程：无恢复入口/无替换/零图边界＋真实划注与拖卡调序（DOM 序·SQLite·两侧栈序）＋切走再回不清＋先撤图回原序再撤 reader 定位与库行＋真实追加笔记与显式定稿', async () => {
  guardHistoryCase()
  // 无链接混放旧根：Task 4-B 守卫新建受控 profile 并预置已知旧样本（含退役前置——
  // 产品接线表仍含 recovery 域即抛错、零启动；旧版红证只走 B 的空根例）
  const guard = await openMixedRootGuard()
  try {
    const legacyTexts = legacyNoteTexts(guard)
    const open = (): Promise<ProfileSession> => openProfile(guard.profile, (userData) => launchIsolation(userData))
    // 首启：该 profile 的第一次启动落在旧件在场（不经 bootstrapMigrations 预跑）；
    // 真实关窗并核干净退出后才写种子（种子直写 profile 根库，再启动时由应用搬入课题目录）
    const first = await open()
    try {
      await expect(first.win.locator('.rail-ws .lb'), '首启应用挂载').toBeVisible({ timeout: 20_000 })
      expect(await first.closeNormally(), '首启干净正常退出').toEqual(expectedCleanExit())
    } finally {
      await first.closeForCleanup()
    }
    await seedPaperPdf(guard.profile, PAPER_A, TITLE_A, `${PDF_KNOWN_TEXT} A`)
    await seedPaperPdf(guard.profile, PAPER_B, TITLE_B, `${PDF_KNOWN_TEXT} B`)
    // slot 显式 0 基（W9⑦ 同因：缺省补号 1 基与 slot-reroute 0 基重排写错位）
    await seedGraph(guard.profile, {
      nodes: [
        { paperId: PAPER_A, title: NODE_TITLE, year: 2026, slot: 0 },
        { paperId: PAPER_B, title: TITLE_B, year: 2026, slot: 1 }
      ]
    })
    const second = await open()
    try {
      await expect(second.win.getByRole('button', { name: '文献库', exact: true })).toBeVisible({ timeout: 20_000 })
      await graphReaderJourney(second, guard, legacyTexts)
    } finally {
      await second.closeForCleanup()
    }
    await expectLegacyUntouched(guard, '进程退出后')
  } finally {
    guard.close()
  }
})

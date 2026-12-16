/**
 * W7 e2e 共享环境与旅程单源（常规档 launch/setup/删页/关页/旧根旅程＋两档共用的旧根
 * 取证助手；快照旅程在 w7-snapshot-regular.spec 自持源卷构建）。[W12-E3 §6.1] 旧
 * 「零隔离桥」负证随唯一交付档死亡（批00 h-w7.log 首败实况），翻为完整桥与实际事件
 * 验证：桥恒常显七方法；删除独立观察 evicted 事件与目标单元消失（测量区分后续关
 * 页）；关页取消→零边界、关闭→原实例恰一次边界。
 * [Task 4 W7c] 恢复旅程随磁盘恢复副本退役（R23、R24）：旧槽不再被读取、替换或释放，
 * 旧件一律不处理。替代=混放旧根旅程——默认与显式 lineage 各一独立受控 profile，旧件由
 * Task 4-B 无链接样本预置（openMixedRootGuard：产品接线表仍含 recovery 域即抛错、零
 * 启动）并在全程受护。原「点保存钮后 toBeDisabled」完成锚退役：finalize 档主钮
 * disabled=定稿单飞 busy ∨ quit 冻结，IO saving 仅进 busy 指示（LineageSaveButton:52–56）；
 * 禁用只描述在途或冻结，不证明定稿已提交；改以结果行实字、finalize-topic 真实
 * committed 回执、库行与两侧实证为完成锚。断言一律真实文本＋真实库回读。
 * [T6.1-B 等强对照] 普通列表无虚拟行（首启已核主图、篇在 FOLDER_A）：删页/关页
 * 旅程各自先经唯一选夹入口进入 FOLDER_A 再开 A；共享 setup 不强选夹——同一造数
 * 的旧根 W7c 旅程必须落空主图（无盘和快照语义不改）。
 */
import { expect, type ElectronApplication, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import { liveDbScript } from './e2e-env'
import { launchSynapse } from '../utils/e2e-launch'
import { historyActiveRuntime } from '../utils/history-e2e-case'
import { createNote } from './workspaces-l2-fixture'
import { finalizeTopicS } from './helpers/lineage-finalize-s'
import { LEGACY_ROOT_DIR, openMixedRootGuard, type GuardedProfile } from './helpers/lineage-disk-fixture'
import { installTopicGate, topicGateTrace } from './helpers/topic-submit-gate'
import { scalarQuery, seedGraph, seedPaperPdf } from './w7-lifecycle-env'

export const PAPER_A = 'w7r-paper-a'
export const TITLE_A = 'W7R 甲文献'
export const PAPER_B = 'w7r-paper-b'
export const TITLE_B = 'W7R 乙文献'
export const FOLDER_A = 'w7r-folder-a'
export const FOLDER_A_NAME = 'W7R 甲夹'
/** W7c 混放旧根旅程：主图真实新建的悬浮笔记正文（与旧槽正文无关） */
const LEGACY_ROOT_NOTE = 'W7R 原图新建的悬浮笔记'

export async function launchRegular(userData: string, explicitLineage = false): Promise<ElectronApplication> {
  // [F-TESTSYS-01 T2] 生命周期迁驻统一启动器（单源=tests/utils/e2e-launch.ts）。
  // 缺省启动不传 rollout；显式对照仅 lineage（W12-E3 §6.1——两套删/关/旧根旅程=
  // 默认与显式各一独立 profile、两次启动同参数）。cwd＋args:['.']、退出确认 seam 默认
  // 开、首窗显式 show 兜底＋DOMContentLoaded 等待。③-B：包目录由选择协议固定布局
  // 派生（historyActiveRuntime——守卫通过后才到达）。
  const active = historyActiveRuntime()
  return launchSynapse<ElectronApplication>({
    userData,
    groupPhase: active.groupPhase,
    buildDir: active.buildDir,
    ...(explicitLineage ? { rollout: 'lineage' as const } : {}),
    waitDomContentLoaded: true
  })
}

/** 一次常规启动并等库页导航在场（首窗）。 */
async function openRegular(userData: string, explicitLineage: boolean): Promise<{ app: ElectronApplication; win: Page }> {
  const app = await launchRegular(userData, explicitLineage)
  const win = await app.firstWindow()
  await expect(win.getByRole('button', { name: '文献库', exact: true })).toBeVisible({ timeout: 20_000 })
  return { app, win }
}

/** 常规旅程种子：两篇各带真实 PDF；两篇同夹＋A—B 边（A 的 edgeCount>0 → 删除走
 *  保护弹窗路径——非静默直删）。 */
async function seedRegularFixture(userData: string): Promise<void> {
  await seedPaperPdf(userData, PAPER_A, TITLE_A, `${PDF_KNOWN_TEXT} A`)
  await seedPaperPdf(userData, PAPER_B, TITLE_B, `${PDF_KNOWN_TEXT} B`)
  await seedGraph(userData, {
    folders: [{ id: FOLDER_A, name: FOLDER_A_NAME }],
    nodes: [
      { paperId: PAPER_A, title: TITLE_A, year: 2026, folderId: FOLDER_A },
      { paperId: PAPER_B, title: TITLE_B, year: 2026, folderId: FOLDER_A }
    ],
    edges: [{ from: PAPER_A, to: PAPER_B }]
  })
}

/** 首启迁移→真实关闭→种子→同库再开（种子直写 profile 根库，再启动时由应用搬入
 *  课题目录——e2e-env 种子链的时序契约）。 */
async function setupRegularOn(
  userData: string,
  explicitLineage: boolean
): Promise<{ app: ElectronApplication; win: Page; userData: string }> {
  const migration = await openRegular(userData, explicitLineage)
  await migration.app.close()
  await seedRegularFixture(userData)
  const second = await openRegular(userData, explicitLineage)
  return { app: second.app, win: second.win, userData }
}

export async function setupRegular(explicitLineage: boolean): Promise<{ app: ElectronApplication; win: Page; userData: string }> {
  const userData = await mkdtemp(join(tmpdir(), `synapse-w7-regular-${explicitLineage ? 'lineage' : 'default'}-`))
  return setupRegularOn(userData, explicitLineage)
}

export interface LegacyRootStage {
  app: ElectronApplication
  win: Page
  userData: string
  guard: GuardedProfile
  /** 收尾：只关本例 app、收本例守卫的目录监测（不清任何文件） */
  dispose(): Promise<void>
}

/** 混放旧根上的常规两段启动：Task 4-B 守卫新建受控 profile 并预置无链接旧样本
 *  （openMixedRootGuard 内含退役前置——产品接线表仍含 recovery 域即抛错、零启动），
 *  该 profile 的第一次启动即落在旧件在场；首启真实关闭后才写种子，再同库启动。 */
export async function setupRegularLegacyRoot(explicitLineage: boolean): Promise<LegacyRootStage> {
  const guard = await openMixedRootGuard()
  try {
    const { app, win } = await setupRegularOn(guard.profile, explicitLineage)
    return {
      app,
      win,
      userData: guard.profile,
      guard,
      dispose: async () => {
        try {
          await app.close()
        } finally {
          guard.close()
        }
      }
    }
  } catch (e) {
    guard.close()
    throw e
  }
}

/** 完整桥断言（唯一交付档恒常显——七方法可调用；订退成对由 onEvicted 返回值承载）。 */
export async function expectFullIsolationBridge(win: Page): Promise<void> {
  const kinds = await win.evaluate(() => {
    const api = window.apiHistoryIsolation as Record<string, unknown> | undefined
    if (api === undefined) throw new Error('课题历史桥缺失（唯一交付档下恒常显）')
    return ['start', 'submit', 'snapshot', 'acknowledge', 'cancel', 'scopeBoundary', 'onEvicted'].map((k) => typeof api[k])
  })
  expect(kinds).toEqual(Array<string>(7).fill('function'))
}

/** 权威只读快照（renderer 侧原具名桥——P/F 双侧 command 序）。 */
async function topicSides(win: Page): Promise<{ past: string[]; future: string[] }> {
  return win.evaluate(async () => {
    const api = window.apiHistoryIsolation
    if (api === undefined) throw new Error('课题历史桥缺失')
    const started = await api.start()
    if (!started.ok) throw new Error(started.error.message)
    const generation = started.data.snapshot.generation
    const snapshot = await api.snapshot({ generation })
    if (!snapshot.ok) throw new Error(snapshot.error.message)
    if (snapshot.data.status !== 'active') throw new Error('课题历史会话过期')
    return {
      past: snapshot.data.past.map((unit) => unit.command),
      future: snapshot.data.future.map((unit) => unit.command)
    }
  })
}

/** W7a 常规真删旅程（保护弹窗路径＋AI 级联门＋永久删除＋双播序＋幸存实字＋库端
 * 态＋evicted 事件与目标单元消失独立观察）。[T6.1-B 等强对照] 普通列表无虚拟行
 * （首启已核主图，篇在 FOLDER_A）：删页旅程先经唯一选夹入口进入 FOLDER_A 再开
 * A——共享 setup 不强选夹（同造数旧根 W7c 必须落空主图）。 */
export async function regularDeleteJourney(win: Page, userData: string): Promise<void> {
  await expectFullIsolationBridge(win)
  await win.locator(`.lib-fn-row[data-folder-id="${FOLDER_A}"]`).click()
  await expect(win.getByText(TITLE_A)).toBeVisible({ timeout: 10_000 })
  await win.getByText(TITLE_A).first().dblclick()
  const line = win.getByText(PDF_KNOWN_TEXT).first()
  await expect(line).toBeVisible({ timeout: 20_000 })
  await line.scrollIntoViewIfNeeded()
  await line.selectText()
  await expect(win.getByTestId('selection-toolbar')).toBeVisible({ timeout: 5_000 })
  await win.locator('[data-testid="selection-toolbar"] button[title="高亮"]').click()
  await expect(win.getByText(/标注 \d+ 条/)).toBeVisible({ timeout: 10_000 })
  // 目标单元先真实入链（删除→evicted 观察的前提=有可淘汰目标）
  await expect.poll(async () => (await topicSides(win)).past, { timeout: 10_000 }).toEqual(['annotation-create'])
  // evicted 订阅探针（删除前挂；订阅面=window.apiHistoryIsolation.onEvicted）
  await win.evaluate(() => {
    const w = window as unknown as Record<string, unknown>
    const evicted: Array<{ generation: string; version: number }> = []
    const api = (window as unknown as {
      apiHistoryIsolation?: { onEvicted(cb: (e: { generation: string; version: number }) => void): () => void }
    }).apiHistoryIsolation
    if (api === undefined || api.onEvicted === undefined) throw new Error('onEvicted 订阅面缺失')
    w.__w7rEvicted = evicted
    w.__w7rEvictedOff = api.onEvicted((e) => evicted.push({ generation: e.generation, version: e.version }))
  })
  // 双播顺序探针（删除前挂；事件面=window.apiEvents）
  await win.evaluate(() => {
    const w = window as unknown as Record<string, unknown>
    const order: string[] = []
    const events = (window as unknown as {
      apiEvents?: { onFoldersChanged(cb: () => void): () => void; onLineageChanged(cb: () => void): () => void }
    }).apiEvents
    if (events === undefined) throw new Error('apiEvents 桥缺失')
    w.__w7rOrder = order
    events.onFoldersChanged(() => order.push('folders'))
    events.onLineageChanged(() => order.push('lineage'))
  })
  await win.getByRole('button', { name: '文献库', exact: true }).click()
  const rowA = win.locator('.lib-row', { hasText: TITLE_A })
  await expect(rowA).toBeVisible({ timeout: 10_000 })
  await rowA.scrollIntoViewIfNeeded()
  await rowA.click({ button: 'right' })
  await win.locator('[data-testid="paper-row-menu"] button', { hasText: '删除文献' }).click()
  await expect(win.getByText('删除文献？')).toBeVisible({ timeout: 5_000 })
  await win.getByRole('button', { name: '删除文献', exact: true }).last().click()
  // AI 域级联门第二窗（合计>0 直出——有则放行，无则已直删）
  try {
    await win.getByRole('button', { name: '确认删除', exact: true }).click({ timeout: 5_000 })
  } catch {
    // 零 AI 资产：无第二窗
  }
  await expect(win.getByText(TITLE_B)).toBeVisible({ timeout: 10_000 })
  await expect(win.getByText(TITLE_A)).toHaveCount(0)
  // 双播顺序（IPC 事件异步到达——轮询至相等）
  await expect(async () => {
    expect(await win.evaluate(() => (window as unknown as { __w7rOrder: string[] }).__w7rOrder)).toEqual(['folders', 'lineage'])
  }).toPass({ timeout: 10_000 })
  // 库端态：永久删除＋批注级联清零
  const papers = (await liveDbScript(userData, 'get', 'SELECT COUNT(*) c FROM papers WHERE id = ?', [PAPER_A])) as { c: number }
  expect(papers.c).toBe(0)
  const annotations = (await liveDbScript(userData, 'get', 'SELECT COUNT(*) c FROM annotations WHERE paper_id = ?', [PAPER_A])) as { c: number }
  expect(annotations.c).toBe(0)
  // evicted 事件独立观察（onEvicted 实际到达≥1——G 投影缺口单向清除通知）
  await expect(async () => {
    const evicted = await win.evaluate(() => (window as unknown as { __w7rEvicted?: Array<{ generation: string; version: number }> }).__w7rEvicted ?? [])
    expect(evicted.length, 'evicted 事件到达').toBeGreaterThan(0)
  }).toPass({ timeout: 10_000 })
  // 目标单元消失：past 侧不再有 annotation-create（与后续关篇测度区分——以
  // evicted 事件+快照两侧为据，不以 tab 移除为据）
  await expect.poll(async () => (await topicSides(win)).past, { timeout: 10_000 }).not.toContain('annotation-create')
  await win.evaluate(() => {
    const w = window as unknown as { __w7rEvictedOff?: () => void }
    w.__w7rEvictedOff?.()
  })
  await expectFullIsolationBridge(win)
}

/** W7d 常规关页旅程（取消→零边界、关闭→原实例恰一次边界、重开保留行）。
 *  [T6.1-B 等强对照] 同删页旅程：先经唯一选夹入口进入 FOLDER_A 再开 A。 */
export async function regularCloseJourney(app: ElectronApplication, win: Page, userData: string): Promise<void> {
  await expectFullIsolationBridge(win)
  await win.locator(`.lib-fn-row[data-folder-id="${FOLDER_A}"]`).click()
  await expect(win.getByText(TITLE_A)).toBeVisible({ timeout: 10_000 })
  await win.getByText(TITLE_A).first().dblclick()
  const line = win.getByText(PDF_KNOWN_TEXT).first()
  await expect(line).toBeVisible({ timeout: 20_000 })
  await line.scrollIntoViewIfNeeded()
  await line.selectText()
  await expect(win.getByTestId('selection-toolbar')).toBeVisible({ timeout: 5_000 })
  await win.locator('[data-testid="selection-toolbar"] button[title="高亮"]').click()
  await expect(win.getByText(/标注 \d+ 条/)).toBeVisible({ timeout: 10_000 })
  await expect.poll(async () => (await topicSides(win)).past, { timeout: 10_000 }).toEqual(['annotation-create'])
  // 边界观察门（scope-boundary 通道透传计数——关页边界唯一观测面）
  await installTopicGate(app)
  const boundaryReceives = async (): Promise<number> =>
    (await topicGateTrace(app)).filter((e) => e.ch === 'scope-boundary' && e.where === 'receive').length
  expect(await boundaryReceives(), '关页前零边界').toBe(0)
  // 关页取消一次（「取消」）：tab 仍在、行保留、零边界、历史不动
  const tab = win.locator('.rdr-tab', { hasText: TITLE_A })
  await tab.scrollIntoViewIfNeeded()
  await tab.locator('.rdr-tab-close').click()
  await expect(win.getByText('修改已自动保存。关闭后，将无法撤销或重做本次打开期间对该文献批注和笔记的修改。', { exact: true })).toBeVisible({ timeout: 5_000 })
  await win.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click()
  await expect(tab).toBeVisible({ timeout: 5_000 })
  expect(await boundaryReceives(), '取消=零边界').toBe(0)
  const sidesAfterCancel = await topicSides(win)
  expect(sidesAfterCancel.past).toEqual(['annotation-create'])
  // 真关页（「关闭」）：tab 移除；原实例恰一次边界；已提交批注行保留（关页不清库）
  await tab.locator('.rdr-tab-close').click()
  await expect(win.getByRole('dialog').getByRole('button', { name: '关闭', exact: true })).toBeVisible({ timeout: 5_000 })
  await expect(win.getByTestId('close-tab-confirm-yes')).toBeVisible({ timeout: 5_000 })
  await win.getByTestId('close-tab-confirm-yes').click()
  await expect(win.locator('.rdr-tab', { hasText: TITLE_A })).toHaveCount(0)
  await expect.poll(boundaryReceives, { timeout: 10_000 }).toBe(1)
  const rows = (await liveDbScript(userData, 'get', 'SELECT COUNT(*) c FROM annotations WHERE paper_id = ?', [PAPER_A])) as { c: number }
  expect(rows.c).toBe(1)
  // 重开：旧行可见（标注 1 条）
  await win.getByRole('button', { name: '文献库', exact: true }).click()
  await win.getByText(TITLE_A).first().dblclick()
  await expect(win.locator('.rdr-tab', { hasText: TITLE_A })).toBeVisible({ timeout: 10_000 })
  await expect(win.getByText('标注 1 条')).toBeVisible({ timeout: 10_000 })
  await expectFullIsolationBridge(win)
}

// ── 旧根取证助手（两档共用：常规旧根旅程与 w7-graph-reader-isolation 隔离旅程） ──

/** 图域 scope-boundary 到达数（写观测门迹线）。图替换请求已随恢复载入退役，无图
 *  替换=全程 0；reader 真关闭边界不属本域，不计入。 */
export async function graphBoundaryReceives(app: ElectronApplication): Promise<number> {
  return (await topicGateTrace(app)).filter((e) => e.where === 'receive' && e.op === 'scope-boundary:lineage').length
}

/** 混放样本活课题槽里的旧正文（读自本例自己的样本文件——「不上图、不入库」断言面；
 *  非空核验=缺席断言的对照前提，防空转）。 */
export function legacyNoteTexts(guard: GuardedProfile): string[] {
  const manifest = guard.manifest
  if (manifest === null) throw new Error('混放旧根守卫缺样本清单（本助手只用于混放根）')
  const slot = JSON.parse(readFileSync(join(guard.profile, LEGACY_ROOT_DIR, manifest.slotRel), 'utf-8')) as {
    payload: { graph: { floatingNotes: Array<{ content: string }> } }
  }
  const texts = slot.payload.graph.floatingNotes.map((note) => note.content)
  expect(texts.length, '混放样本活课题槽带旧正文（缺席断言的对照前提）').toBeGreaterThan(0)
  return texts
}

/** 受护面核对：混放根全程零受护事件、监测器零错误、清单与基线逐项一致、硬链接对照
 *  仍共用实体（期望值同 Task 4-B 混放根；只比标量与短字符串数组）。 */
export async function expectLegacyUntouched(guard: GuardedProfile, stage: string): Promise<void> {
  const watch = await guard.readWatch()
  const now = guard.inspect()
  expect(
    {
      protectedCount: watch.protectedCount,
      watchErrors: watch.errors,
      present: now.present,
      entryCount: now.entryCount,
      diff: now.diff,
      twin: now.twin
    },
    `${stage}：旧件零接触`
  ).toEqual({
    protectedCount: 0,
    watchErrors: 0,
    present: true,
    entryCount: guard.baseline.entryCount,
    diff: [],
    twin: { exists: true, sameEntity: true, nlink: 2, contentUnchanged: true }
  })
}

/** 无恢复入口（DOM）：恢复确认条、恢复状态条、恢复/放弃/稍后/重开等入口与「恢复副本」
 *  可见文字、图替换确认全零。对照前提=本例混放根带合法活课题槽（旧码在其上亮条并
 *  提示替换）；旅途中多点复查，缺席断言不靠单次采样。 */
export async function expectNoRecoveryEntry(win: Page, stage: string): Promise<void> {
  await expect(win.getByTestId('recovery-bar'), `${stage}：无恢复确认条`).toHaveCount(0)
  await expect(win.getByTestId('recovery-chips'), `${stage}：无恢复状态条`).toHaveCount(0)
  await expect(win.locator('.recovery-bar, .recovery-chip'), `${stage}：无恢复条/状态条皮肤`).toHaveCount(0)
  await expect(win.locator('[role="region"][aria-label^="恢复副本"]'), `${stage}：无恢复区域`).toHaveCount(0)
  for (const id of ['recovery-restore', 'recovery-discard', 'recovery-defer', 'recovery-reopen', 'recovery-freeze-note', 'recovery-unprotected-chip']) {
    await expect(win.getByTestId(id), `${stage}：无恢复入口 ${id}`).toHaveCount(0)
  }
  await expect(win.getByText('恢复副本'), `${stage}：无恢复入口文字`).toHaveCount(0)
  await expect(win.getByText('用副本替换当前图？'), `${stage}：无图替换确认`).toHaveCount(0)
}

/** 悬浮笔记行（folder_id＋content；稳定排序——恰一行/零旧行断言面）。 */
export async function floatingNoteRows(userData: string): Promise<Array<{ folder_id: string; content: string }>> {
  return (await liveDbScript(
    userData,
    'all',
    'SELECT folder_id, content FROM floating_notes ORDER BY folder_id, id'
  )) as Array<{ folder_id: string; content: string }>
}

/** W7c 常规旧根旅程（混放旧根两段启动后）：无恢复入口、无图替换（旧槽所指的主图保持
 *  种子态——零卡零笔记、旧槽正文不上图不入库、两侧零伪造单元）、零图域
 *  scope-boundary；真实新建悬浮笔记=库恰一行＋两条真实单元（空行建行＋正文定案）；
 *  显式定稿=结果行实字＋finalize-topic 真实 committed＋定稿后两侧空；定稿不改写笔记
 *  行；全程业务桥七方法在场。 */
export async function regularLegacyRootJourney(app: ElectronApplication, win: Page, guard: GuardedProfile): Promise<void> {
  const userData = guard.profile
  await expectFullIsolationBridge(win)
  // 写观测门：全程记录 topic-history 通道到达（图域 scope-boundary 零到达的观测面）
  await installTopicGate(app)
  await expectLegacyUntouched(guard, '常规再开首窗后')
  const legacyTexts = legacyNoteTexts(guard)
  // 主图=旧槽所指的图（旧恢复旅程的替换目标）：保持种子态。种子两卡在甲夹，主图零卡
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await expect(win.getByTestId('lineage-nav-graph'), '当前图=主图').toContainText('主图', { timeout: 15_000 })
  await expect(win.getByTestId('lineage-timeline')).not.toHaveAttribute('aria-busy', 'true')
  await expect(win.locator('.tl-card[data-node-id]'), '主图零卡——未被旧槽图替换').toHaveCount(0)
  await expect(win.locator('.tl-note-text'), '旧槽正文不上图').toHaveCount(0)
  for (const text of legacyTexts) await expect(win.getByText(text), '旧副本正文不出现在界面').toHaveCount(0)
  await expectNoRecoveryEntry(win, '进图后')
  expect(await topicSides(win), '两侧零单元——旧件不生成状态（无替换、无伪造单元）').toEqual({ past: [], future: [] })
  // 真实新建悬浮笔记：空行建行（add）＋正文定案（edit）两条真实单元；库恰一行
  await win.getByTestId('lineage-mode-edit').click()
  await win.getByTestId('lineage-tool-select').click()
  await createNote(win, LEGACY_ROOT_NOTE)
  await expect.poll(() => topicSides(win), { timeout: 10_000 }).toEqual({
    past: ['floating-note-add', 'floating-note-edit'],
    future: []
  })
  expect(await floatingNoteRows(userData), '笔记恰一行').toEqual([{ folder_id: '__main__', content: LEGACY_ROOT_NOTE }])
  await expectNoRecoveryEntry(win, '建笔记后')
  // 显式定稿：结果行实字＋finalize-topic 真实 committed＋双侧空（清两侧归于定稿回执——
  // 非替换）；定稿不重写、不重复笔记行
  await finalizeTopicS(win, app)
  expect(await topicSides(win), '定稿后两侧空').toEqual({ past: [], future: [] })
  expect(await floatingNoteRows(userData), '定稿不改写、不重复笔记行').toEqual([
    { folder_id: '__main__', content: LEGACY_ROOT_NOTE }
  ])
  for (const text of legacyTexts) {
    expect(
      await scalarQuery(userData, 'SELECT COUNT(*) c FROM floating_notes WHERE content = ?', [text]),
      '旧槽正文不入库'
    ).toBe(0)
  }
  await expect(win.locator('.tl-note-text'), '图上恰本例一条笔记').toHaveText(LEGACY_ROOT_NOTE)
  expect(await graphBoundaryReceives(app), '全程零图域 scope-boundary').toBe(0)
  await expectNoRecoveryEntry(win, '定稿后')
  await expectLegacyUntouched(guard, '定稿后')
  await expectFullIsolationBridge(win)
}

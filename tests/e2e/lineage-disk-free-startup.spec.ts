/**
 * [Task 4-B / V09-B] 旧脉络图恢复文件退役后的真窗取证：启动、课题切换、正常退出、同目录新进程再开。
 *
 * 两例各自独立，按标题可精确过滤（-g T4B-empty-root / -g T4B-mixed-root，互不为子串）：
 * - T4B-empty-root：该 profile 的第一次启动落在真空根（不经 bootstrapMigrations 预跑）。旧码在这一步
 *   就建出恢复根、注册并暴露旧域——旧版红证只跑这一例。
 * - T4B-mixed-root：预置本例已知旧样本（无链接）后启动。旧码的启动扫会删改样本，所以夹具在本例
 *   启动前先过静态前置：产品接线表仍含退役域即抛错，不启动。
 *
 * 每例三个进程：首启（空库引导态）→真实退出→业务种子→同目录再开（图卡/标题/标签真文字、主图建
 * 悬浮笔记并显式定稿落库、新建课题并切过去、切回）→真实退出→同目录再开（已落库内容回读）→真实退出。
 * 每个观测点核四件事：
 * - 受护面：恢复根下的目录事件恒 0，受护树清单与基线逐项一致（空根=始终缺席；混放根=样本的身份与
 *   内容不变、硬链接对照仍共用实体）。每次启动前后各做一次监测存活自检。
 * - 入口面：main 实际注册通道无旧域、保留的快照六通道在；window.api 无旧域且快照方法面精确闭合；DOM
 *   无恢复条/chip/恢复/稍后/放弃入口（探针每次自带合成条对照，证明确实能指认）。
 * - 业务面：库页计数、图卡标题与标签为真实文字；笔记落库并经课题切换与重启回读；两库数据隔离。
 * - 退出面：真实关窗后真实子进程 exit、退出码 0；Linux 另核全程零对话框调用（干净退出，不靠自动确认）。
 *
 * 边界（如实声明）：
 * - 注册通道、window.api、受控身份只能在首窗之后读取——这是测试侧最早可观测时点，不称启动前监测；
 *   启动全段的 Node 文件访问由 V09-A 证明。
 * - 目录事件监测见不到纯读取；本例证明的是不创建、不改动。
 * - 非受控平台没有受控身份，「新进程」的证明只剩「上一进程的真实退出已断言在先」这一条。
 * - 本文件不含重复启动格（第二实例在装配前就被单实例锁拒绝，不进启动链，归 A）与硬终止格（归 C）。
 */
import { createWorkspaceAndSwitch, expectTopicTotal, topicRow, workspaceName } from './helpers/workspace-directory'
import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { liveDbScript } from './e2e-env'
import { finalizeTopicS } from './helpers/lineage-finalize-s'
import {
  BUSINESS_PAPER,
  BUSINESS_TAGS,
  LEGACY_ROOT_DIR,
  PROBE_BUSINESS_CHANNELS,
  RETIRED_CHANNELS,
  RETIRED_DOMAIN,
  RETAINED_SNAPSHOT_CHANNELS,
  RETAINED_SNAPSHOT_METHODS,
  expectedCleanExit,
  openEmptyRootGuard,
  openMixedRootGuard,
  openProfile,
  seedBusinessFixture,
  verifyFixtureSensitivity,
  type GuardedProfile,
  type LaunchIdentity,
  type ProfileSession,
  type TwinState,
  type WatchSummary
} from './helpers/lineage-disk-fixture'
import { MAIN_GRAPH, createNote, expectFolderView } from './workspaces-l2-fixture'

/** 两例标题里的过滤名：互不为子串，-g 可精确只选一例 */
const EMPTY_ROOT = 'T4B-empty-root'
const MIXED_ROOT = 'T4B-mixed-root'
const NOTE_TEXT = 'T4B 原图保存的悬浮笔记'
const OTHER_WORKSPACE = 'T4B隔离另库'
const DEFAULT_WORKSPACE = '默认课题'
const BOOT_PENDING_NAME = '待选择'

type DomCounts = {
  bar: number; chips: number; restore: number; discard: number; defer: number; reopen: number
  freezeNote: number; unprotected: number; classHits: number; regions: number; dialogs: number; bodyMentions: number
}
type ProbeDetects = { bar: boolean; discard: boolean; defer: boolean; classHits: boolean; regions: boolean; bodyMentions: boolean }
interface SurfaceEvidence {
  /** 四个旧通道里仍被注册的 */
  retiredChannels: string[]
  /** 以旧域为前缀的已注册通道数 */
  legacyPrefixedChannels: number
  missingSnapshotChannels: string[]
  missingBusinessChannels: string[]
  /** window.api.recovery 的 typeof */
  apiRecoveryKind: string
  /** window.api.snapshot 的方法名（排序） */
  apiSnapshotMethods: string[]
  consoleMentions: number
  dom: DomCounts
  probeDetects: ProbeDetects
  domRestored: boolean
  wordmark: string
}
interface GuardEvidence {
  present: boolean
  entryCount: number
  protectedCount: number
  watchErrors: number
  diff: string[]
  twin: TwinState | null
}
interface LaunchFacts {
  identity: LaunchIdentity | null
  pid: number | null
}

const ZERO_DOM: DomCounts = {
  bar: 0, chips: 0, restore: 0, discard: 0, defer: 0, reopen: 0, freezeNote: 0, unprotected: 0,
  classHits: 0, regions: 0, dialogs: 0, bodyMentions: 0
}
const PROBE_DETECTS_ALL: ProbeDetects = { bar: true, discard: true, defer: true, classHits: true, regions: true, bodyMentions: true }
/** 入口面干净时的期望值（快照方法面写死，不从产品表推导） */
const CLEAN_SURFACE: SurfaceEvidence = {
  retiredChannels: [], legacyPrefixedChannels: 0, missingSnapshotChannels: [], missingBusinessChannels: [],
  apiRecoveryKind: 'undefined', apiSnapshotMethods: [...RETAINED_SNAPSHOT_METHODS], consoleMentions: 0,
  dom: { ...ZERO_DOM }, probeDetects: { ...PROBE_DETECTS_ALL }, domRestored: true, wordmark: 'Synapse'
}

const evid = (stage: string, data: unknown): void => console.log(`T4B-EVID ${stage} ${JSON.stringify(data)}`)

/** 恢复入口的 DOM 探针（页面内执行）。先数产品 DOM，再挂一个合成条核探针确实能指认，同一调用内移除 */
async function probeRecoveryDom(page: Page): Promise<{ dom: DomCounts; probeDetects: ProbeDetects; domRestored: boolean; wordmark: string }> {
  return page.evaluate(() => {
    const INJECTED_BUTTONS: Array<[string, string]> = [['recovery-discard', '放弃'], ['recovery-defer', '稍后处理']]
    const count = (selector: string): number => document.querySelectorAll(selector).length
    const byTestId = (id: string): number => count(`[data-testid="${id}"]`)
    const dialogHits = (): number =>
      [...document.querySelectorAll('[role="dialog"]')].filter((d) => /恢复副本|用副本替换当前图|无法原样恢复/.test(d.textContent ?? '')).length
    const probe = (): DomCounts => ({
      bar: byTestId('recovery-bar'), chips: byTestId('recovery-chips'), restore: byTestId('recovery-restore'),
      discard: byTestId('recovery-discard'), defer: byTestId('recovery-defer'), reopen: byTestId('recovery-reopen'),
      freezeNote: byTestId('recovery-freeze-note'), unprotected: byTestId('recovery-unprotected-chip'),
      classHits: count('.recovery-bar, .recovery-chip'), regions: count('[role="region"][aria-label^="恢复副本"]'),
      dialogs: dialogHits(), bodyMentions: (document.body.innerText.match(/恢复副本/g) ?? []).length
    })
    const before = probe()
    const injected = document.createElement('div')
    injected.setAttribute('data-testid', 'recovery-bar')
    injected.className = 'recovery-bar'
    injected.setAttribute('role', 'region')
    injected.setAttribute('aria-label', '恢复副本确认条')
    for (const [id, label] of INJECTED_BUTTONS) {
      const button = document.createElement('button')
      button.setAttribute('data-testid', id)
      button.textContent = label
      injected.appendChild(button)
    }
    injected.appendChild(document.createTextNode('恢复副本'))
    document.body.appendChild(injected)
    const during = probe()
    injected.remove()
    const after = probe()
    return {
      dom: before,
      probeDetects: {
        bar: during.bar > before.bar, discard: during.discard > before.discard, defer: during.defer > before.defer,
        classHits: during.classHits > before.classHits, regions: during.regions > before.regions, bodyMentions: during.bodyMentions > before.bodyMentions
      },
      domRestored: JSON.stringify(after) === JSON.stringify(before),
      wordmark: document.querySelector('.wordmark')?.textContent ?? ''
    }
  })
}

/** 入口面证据：已注册通道、window.api、DOM、console——全部是标量或短字符串数组 */
async function surfaceEvidence(session: ProfileSession): Promise<{ surface: SurfaceEvidence; channelCount: number }> {
  const channels = await session.channels()
  const api = await session.win.evaluate(() => {
    const bridge = (window as unknown as { api?: Record<string, unknown> }).api
    const snapshot = bridge?.snapshot
    return { recoveryKind: typeof bridge?.recovery, snapshotMethods: typeof snapshot === 'object' && snapshot !== null ? Object.keys(snapshot).sort() : [] }
  })
  const probe = await probeRecoveryDom(session.win)
  return {
    channelCount: channels.length,
    surface: {
      retiredChannels: RETIRED_CHANNELS.filter((channel) => channels.includes(channel)),
      legacyPrefixedChannels: channels.filter((channel) => channel.startsWith(`${RETIRED_DOMAIN}/`)).length,
      missingSnapshotChannels: RETAINED_SNAPSHOT_CHANNELS.filter((channel) => !channels.includes(channel)),
      missingBusinessChannels: PROBE_BUSINESS_CHANNELS.filter((channel) => !channels.includes(channel)),
      apiRecoveryKind: api.recoveryKind,
      apiSnapshotMethods: api.snapshotMethods,
      consoleMentions: session.legacyConsoleMentions(),
      dom: probe.dom,
      probeDetects: probe.probeDetects,
      domRestored: probe.domRestored,
      wordmark: probe.wordmark
    }
  }
}

/** 受护面证据：监测累计＋清单差异＋硬链接对照 */
async function guardEvidence(guard: GuardedProfile): Promise<{ guard: GuardEvidence; watch: WatchSummary }> {
  const watch = await guard.readWatch()
  const inspection = guard.inspect()
  return {
    watch,
    guard: {
      present: inspection.present, entryCount: inspection.entryCount, protectedCount: watch.protectedCount,
      watchErrors: watch.errors, diff: inspection.diff, twin: inspection.twin
    }
  }
}

/** 受护面干净时的期望值：零事件、零监测器错误、清单与基线一致；混放根另含硬链接对照 */
function expectedGuard(guard: GuardedProfile): GuardEvidence {
  return guard.manifest === null
    ? { present: false, entryCount: 0, protectedCount: 0, watchErrors: 0, diff: [], twin: null }
    : { present: true, entryCount: guard.baseline.entryCount, protectedCount: 0, watchErrors: 0, diff: [], twin: { exists: true, sameEntity: true, nlink: 2, contentUnchanged: true } }
}

/** 旅程内与进程退出后的观测点。会话在场时连入口面一起核；证据只落标量 */
async function expectCleanAt(guard: GuardedProfile, session: ProfileSession | null, stage: string): Promise<void> {
  const { guard: current, watch } = await guardEvidence(guard)
  const surface = session === null ? null : (await surfaceEvidence(session)).surface
  evid(stage, { ...current, total: watch.total, business: watch.business, protectedEvents: watch.protectedEvents, surface })
  expect(current, `${stage}：受护根零事件、监测器零错误、清单与基线一致`).toEqual(expectedGuard(guard))
  if (surface !== null) expect(surface, `${stage}：无恢复入口与旧域`).toEqual(CLEAN_SURFACE)
}

let probeSeq = 0

/**
 * 监测存活自检（只在应用未运行时调用）：往 profile 根写一个探针文件再删掉，同一监测面的事件总数必须
 * 增加。恢复根若被创建正是由 profile 根上的这个 watch 指认。探针是本例刚建的文件，不在受护根内。
 */
async function expectWatchAlive(guard: GuardedProfile, stage: string): Promise<void> {
  const before = await guard.readWatch()
  probeSeq += 1
  const probe = join(guard.profile, `t4b-watch-probe-${probeSeq}`)
  await writeFile(probe, 'probe', 'utf-8')
  const during = await guard.readWatch()
  await rm(probe)
  evid(`${stage}:alive`, { before: before.total, during: during.total })
  expect(during.total, `${stage}：订阅先就绪——profile 根上的监测记到探针文件的创建`).toBeGreaterThan(before.total)
}

/** 基线自洽：空根=恢复根缺席；混放根=基线清单恰是样本落位的全部路径，且不含链接或非常规对象 */
function expectBaseline(guard: GuardedProfile): void {
  const manifest = guard.manifest
  if (manifest === null) {
    expect(guard.baseline.present, '空根基线：恢复根缺席').toBe(false)
    return
  }
  expect(guard.baseline.present, '混放根基线：恢复根在场').toBe(true)
  expect(manifest.files, '混放根样本文件数').toHaveLength(17)
  expect(manifest.dirs, '混放根样本目录数').toHaveLength(11)
  const listed = [...manifest.dirs, ...manifest.files].sort()
  expect(guard.baseline.entries.map((entry) => entry.rel).filter((rel) => rel !== '.').sort(), '基线清单=样本落位的全部路径').toEqual(listed)
  expect(guard.baseline.entries.every((entry) => entry.kind !== 'other'), '样本不含链接或其他非常规对象').toBe(true)
  expect(guard.baseline.entryCount, '基线条目数=根＋目录＋文件').toBe(1 + listed.length)
}

/** 混放样本活课题槽里的旧正文——从本例自己的样本文件读出，不在测试里另抄一份；空根=空数组 */
function legacyNoteTexts(guard: GuardedProfile): string[] {
  if (guard.manifest === null) return []
  const slot = JSON.parse(readFileSync(join(guard.profile, LEGACY_ROOT_DIR, guard.manifest.slotRel), 'utf-8')) as {
    payload: { graph: { floatingNotes: Array<{ content: string }> } }
  }
  const texts = slot.payload.graph.floatingNotes.map((note) => note.content)
  expect(texts, '混放样本的活课题槽里恰有一条旧正文').toHaveLength(1)
  return texts
}

/**
 * 一次完整启动：开窗→首窗后最早可观测时点核受护面与入口面→旅程→真实关窗并核干净退出。
 * 返回本次的身份，供下一进程对比。finally 里的清理只收进程，不作证据。
 */
async function runLaunch(
  guard: GuardedProfile,
  stage: string,
  body: (session: ProfileSession, watch: WatchSummary) => Promise<void>
): Promise<LaunchFacts> {
  const session = await openProfile(guard.profile)
  try {
    await expect(session.win.locator('.rail').getByText('文献库', { exact: true }), `${stage}：应用挂载`).toBeVisible({ timeout: 20_000 })
    const { guard: current, watch } = await guardEvidence(guard)
    const { surface, channelCount } = await surfaceEvidence(session)
    evid(stage, { ...current, total: watch.total, business: watch.business, protectedEvents: watch.protectedEvents, channelCount, surface })
    expect(
      { guard: current, surface },
      `${stage}：首窗后最早可观测——不建/不改受护根、无恢复入口与旧域`
    ).toEqual({ guard: expectedGuard(guard), surface: CLEAN_SURFACE })
    if (session.identity !== null) {
      expect(session.identity.userDataDir, `${stage}：启动器登记的目录就是本例 profile`).toBe(guard.profile)
    }
    await body(session, watch)
    const exit = await session.closeNormally()
    evid(`${stage}:exit`, { exit, pid: session.pid, identity: session.identity })
    expect(exit, `${stage}：干净正常退出（真实 exit、退出码 0、Linux 全程零对话框）`).toEqual(expectedCleanExit())
    return { identity: session.identity, pid: session.pid }
  } finally {
    await session.closeForCleanup()
  }
}

/** 上一进程的真实退出已在它的 runLaunch 里断言在先；有受控身份时再核本次是新 attempt、新 launch */
function expectNewProcess(previous: LaunchFacts, session: ProfileSession, stage: string): void {
  evid(`${stage}:process`, { previousPid: previous.pid, pid: session.pid })
  if (previous.identity === null || session.identity === null) return
  expect(session.identity.attemptId, `${stage}：新的受控 attempt`).not.toBe(previous.identity.attemptId)
  expect(session.identity.launchId, `${stage}：新的 launch`).not.toBe(previous.identity.launchId)
}

/**
 * [T6.1-B] 加载结束后核真空态或种子题名、主图行唯一选中（实 ID/真名/目录计数）。
 * 最后核整课题实名和篇数，不离开首屏，不用普通列表行数代替。
 */
async function expectLibrary(
  win: Page,
  wsName: string,
  total: string,
  paperShown: boolean,
  stage: string
): Promise<void> {
  await expect(win.getByText('正在加载文献列表…'), `${stage}：加载结束`).toBeHidden({ timeout: 10_000 })
  const paper = win.getByText(BUSINESS_PAPER.title)
  if (paperShown) await expect(paper, `${stage}：种子文献标题在场`).toBeVisible()
  else {
    await expect(paper, `${stage}：种子文献不在这一库`).toHaveCount(0)
    await expect(win.getByText('暂无文献', { exact: true }), `${stage}：真空态实字`).toBeVisible()
  }
  await expectFolderView(
    win,
    MAIN_GRAPH.id,
    MAIN_GRAPH.name,
    paperShown ? [BUSINESS_PAPER.title] : []
  )
  await expectTopicTotal(win, wsName, `${total} 篇`, stage)
}

/** 首启空库=引导态：课题名位显示「待选择」，库页已渲染且为零篇，课题入口可用 */
async function expectBootState(win: Page): Promise<void> {
  await expect(win.locator('.ws-tree-guide strong'), '空库首启的引导态课题名').toHaveText(BOOT_PENDING_NAME)
  await expect(win.locator('main'), '库页内容区已渲染').not.toBeEmpty()
  // [T6.1-B] 先验空库（引导态导航行隐藏面=INV-87，夹行/选中不在本阶段观测面）
  await expect(win.getByText('正在加载文献列表…'), '首启库页：加载结束').toBeHidden({ timeout: 10_000 })
  await expect(win.getByText(BUSINESS_PAPER.title), '首启真空：种子文献不在').toHaveCount(0)
  await expect(win.getByText('暂无文献', { exact: true }), '首启真空空态实字').toBeVisible()
  await expect(win.getByRole('button', { name: '新建课题', exact: true })).toBeEnabled()
  const original = topicRow(win, DEFAULT_WORKSPACE)
  await expect(original).toBeVisible()
  await expect(original.locator('.ws-tree-count')).toHaveText('0 篇')
  await expect(win.locator('.ws-tree-guide'), '引导提示行在场').toBeVisible()
}

/** 进脉络页：图卡、卡标题、卡上标签都是真实文字，内容区可用；旧副本正文不出现在图上 */
async function openGraphWithCard(win: Page, stage: string, legacyTexts: readonly string[]): Promise<void> {
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  const card = win.locator('.tl-card[data-node-id]').filter({ hasText: BUSINESS_PAPER.title })
  await expect(card, `${stage}：图卡在场`).toBeVisible({ timeout: 10_000 })
  await expect(card.locator('.c-title'), `${stage}：卡标题真实文字`).toHaveText(BUSINESS_PAPER.title)
  // 标签按名集合比对（不依赖标签映射的返回顺序），轮询到图卡标签映射加载完成
  await expect
    .poll(async () => (await card.locator('.c-tag').allTextContents()).sort(), `${stage}：卡上标签真实文字`)
    .toEqual([...BUSINESS_TAGS].sort())
  await expect(card.locator('.c-tag-more')).toHaveCount(0)
  await expect(win.locator('.tl-content'), `${stage}：内容区可用`).toBeVisible()
  await expect(win.getByTestId('lineage-timeline')).not.toHaveAttribute('aria-busy', 'true')
  for (const text of legacyTexts) await expect(win.getByText(text), `${stage}：旧副本正文不出现在界面`).toHaveCount(0)
}

async function expectEmptyCanvas(win: Page, stage: string): Promise<void> {
  await expect(win.locator('.tl-content'), `${stage}：画布在场`).toBeVisible({ timeout: 10_000 })
  await expect(win.getByTestId('lineage-timeline')).not.toHaveAttribute('aria-busy', 'true')
  await expect(win.locator('.tl-card'), `${stage}：零图卡`).toHaveCount(0)
  await expect(win.locator('.tl-note-text'), `${stage}：零悬浮笔记`).toHaveCount(0)
}

/** 原图可保存＋真正课题切换与切回。每个阶段后调用 clean 取一次受护面与入口面证据 */
async function editAndSwitchJourney(
  guard: GuardedProfile,
  session: ProfileSession,
  tag: string,
  legacyTexts: readonly string[],
  clean: (stage: string, session?: ProfileSession | null) => Promise<void>
): Promise<void> {
  const win = session.win
  await expect(workspaceName(win)).toHaveText(DEFAULT_WORKSPACE, { timeout: 20_000 })
  await expectLibrary(win, DEFAULT_WORKSPACE, '1', true, `${tag}：默认课题库页`)
  await openGraphWithCard(win, `${tag}：原图`, legacyTexts)
  await clean(`${tag}:graph-open`, session)

  await win.getByTestId('lineage-tool-select').click()
  await createNote(win, NOTE_TEXT)
  await finalizeTopicS(win)
  const rows: unknown = await liveDbScript(guard.profile, 'all', 'SELECT folder_id, content FROM floating_notes ORDER BY folder_id')
  expect(rows, `${tag}：主图笔记经显式定稿落库`).toEqual([{ folder_id: '__main__', content: NOTE_TEXT }])
  await clean(`${tag}:after-save`, session)

  const confirms: string[] = []
  win.on('dialog', (dialog) => {
    confirms.push(dialog.message())
    void dialog.dismiss()
  })
  await createWorkspaceAndSwitch(win, OTHER_WORKSPACE)
  await expect(workspaceName(win)).toHaveText(OTHER_WORKSPACE, { timeout: 20_000 })
  expect(confirms, `${tag}：干净课题切换零确认框`).toEqual([])
  await expectLibrary(win, OTHER_WORKSPACE, '0', false, `${tag}：另一库`)
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await expectEmptyCanvas(win, `${tag}：另一库脉络`)
  await clean(`${tag}:other-workspace`, session)

  await win.getByRole('button', { name: '文献库', exact: true }).click()
  await topicRow(win, DEFAULT_WORKSPACE).click()
  await expect(workspaceName(win)).toHaveText(DEFAULT_WORKSPACE, { timeout: 20_000 })
  await expectLibrary(win, DEFAULT_WORKSPACE, '1', true, `${tag}：切回默认课题`)
  await openGraphWithCard(win, `${tag}：切回后原图`, legacyTexts)
  await expect(win.locator('.tl-note-text'), `${tag}：切回后原图笔记回读`).toHaveText(NOTE_TEXT)
  await clean(`${tag}:switched-back`, session)
}

/** Windows：用两个不启动应用的独立样本区分订阅本身和清单取样的通知。不得从正式旅程减去对照事件。 */
async function compareWindowsInspection(): Promise<void> {
  for (const inspect of [false, true]) {
    const control = await openMixedRootGuard()
    try {
      await expectWatchAlive(control, `T4B-control:${inspect}`)
      const before = await control.readWatch()
      if (inspect) control.inspect()
      const after = await control.readWatch()
      evid('T4B-control', {
        inspect, before: before.protectedCount, after: after.protectedCount, errors: after.errors,
        events: after.protectedEvents.map(({ seq, type, rel }) => ({
          seq, type, slot: rel === `${LEGACY_ROOT_DIR}/${control.manifest?.slotRel}`
        }))
      })
    } finally {
      control.close()
    }
  }
}

async function runStartupJourney(kind: 'empty' | 'mixed'): Promise<void> {
  const tag = `T4B-${kind}-root`
  const sensitivity = await verifyFixtureSensitivity(test.info())
  evid(`${tag}:sensitivity`, sensitivity)
  expect(
    sensitivity.snapshotDetectsContentChange && sensitivity.snapshotDetectsReplace && sensitivity.snapshotDetectsRemove,
    '灵敏度哨兵：清单能指认内容改写、同名替换与删除'
  ).toBe(true)
  expect(sensitivity.watchChangeEvents, '灵敏度哨兵：监测记到内容改写事件').toBeGreaterThanOrEqual(1)
  expect(sensitivity.watchRenameEvents, '灵敏度哨兵：监测记到创建/改名/删除事件').toBeGreaterThanOrEqual(3)
  expect(sensitivity.watchErrors, '灵敏度哨兵：监测器零错误').toBe(0)

  const guard = kind === 'empty' ? await openEmptyRootGuard() : await openMixedRootGuard()
  const clean = (stage: string, session: ProfileSession | null = null): Promise<void> => expectCleanAt(guard, session, stage)
  try {
    expectBaseline(guard)
    const legacyTexts = legacyNoteTexts(guard)

    await expectWatchAlive(guard, `${tag}:before-first`)
    const first = await runLaunch(guard, `${tag}:first`, async (session, watch) => {
      expect(watch.business.db, '对照业务：同一监测面看到首启建库').toBeGreaterThanOrEqual(1)
      await expectBootState(session.win)
    })
    await clean(`${tag}:after-first-exit`)
    await expectWatchAlive(guard, `${tag}:after-first-exit`)

    await seedBusinessFixture(guard.profile)
    const second = await runLaunch(guard, `${tag}:second`, async (session, watch) => {
      expect(watch.business.workspaces, '对照业务：同一监测面看到再开时建课题目录').toBeGreaterThanOrEqual(1)
      expectNewProcess(first, session, `${tag}:second`)
      await editAndSwitchJourney(guard, session, tag, legacyTexts, clean)
    })
    await clean(`${tag}:after-second-exit`)
    await expectWatchAlive(guard, `${tag}:after-second-exit`)

    await runLaunch(guard, `${tag}:third`, async (session) => {
      expectNewProcess(second, session, `${tag}:third`)
      await expect(workspaceName(session.win)).toHaveText(DEFAULT_WORKSPACE, { timeout: 20_000 })
      await expectLibrary(session.win, DEFAULT_WORKSPACE, '1', true, `${tag}：再开库页`)
      await openGraphWithCard(session.win, `${tag}：再开原图`, legacyTexts)
      await expect(session.win.locator('.tl-note-text'), `${tag}：重启后原图笔记回读`).toHaveText(NOTE_TEXT)
      await clean(`${tag}:persisted-view`, session)
    })
    await clean(`${tag}:after-third-exit`)
    await expectWatchAlive(guard, `${tag}:after-third-exit`)
  } finally {
    guard.close()
  }
}

test(`${EMPTY_ROOT} 真空根首次启动不建恢复根、无恢复入口；同目录新进程再开后原图可存、课题切换并切回、干净退出，全程受护零变化`, async () => {
  test.slow()
  await runStartupJourney('empty')
})

test(`${MIXED_ROOT} 混放旧根（无链接）启动不读不提升不改旧件、无恢复入口；课题切换并切回、干净退出、同目录再开后受护树与基线一致`, async () => {
  test.slow()
  if (process.platform === 'win32') await compareWindowsInspection()
  await runStartupJourney('mixed')
})

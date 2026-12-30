// @vitest-environment jsdom
/**
 * Task 5 A（A2）：未决前驱下回到已落库基线的等值清待写边界与保存/关页核实。
 *
 * 输入全部经真实已挂载的 ReaderNotesPanel textarea 事件（不直接调用 store 方法）：
 * - 基线行由 SQLite 预置并经面板真实 load 载入；真实 textarea 输入改动稿后空闲
 *   提交经 W1 桥丢回执，留下未决原件（库内已提交改动稿）；
 * - 恢复传输后真实 textarea 输入回基线：待写保留、显示「未保存」，库仍为改动稿；
 * - textarea Ctrl+Z / Ctrl+Y 经 matchTextLayerKey → draft.undoEdit/redoEdit →
 *   TextController.capturePreflightStart → 面板注入的 captureRawWriteStart；
 *   相邻入口为 textarea Ctrl+S、工具栏保存钮与 TabBar 真实关闭叉。
 *
 * 约束：有未决前驱时，等值清待写不得把 pending 清成 false、显示「已保存」而与库
 * 改动稿不一致；保存/关页必须在成功/入确认前按原号核实并落回基线（原号复领仅
 * 一次事务写、一条对应历史，确认水位追平、原件清零）。无前驱时等值清待写保留，
 * 且不产生等值写。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  IDLE, beginNoteWorld, createNoteWorld, endNoteWorld, notesSave, type NoteWorld
} from './reader-note-reconcile-world'
import { settleAfterClick } from './reader-note-reconcile-assert'
import { TabBar } from '../../../src/renderer/features/reader/view/TabBar'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { tabNoteAwaitingVerify } from '../../../src/renderer/features/reader/state/reader-close-tab'
import {
  resetTopicScopeBoundaryForTests
} from '../../../src/renderer/shared/history/topic-scope-boundary'
import { ensureTopicHistorySession } from '../../../src/renderer/shared/history/topic-history-client'
import { createTopicScopeBoundaryService } from '../../../src/main/services/history/topic-scope-boundary'
import { topicScopeBoundaryResSchema } from '../../../src/shared/history/topic-scope-boundary'
import { seedPaper } from '../../utils/lineage-history-db'
import { coordinator, db, generation, repos } from '../../utils/w4-isolation-fixture'

const BASELINE = '总评-基线'
const CHANGED = '总评-改动稿'

let world: NoteWorld
let tabRoot: Root | null = null
let tabHost: HTMLDivElement | null = null
let boundaryCalls: Array<{ scopeId: string; closedInstance: string; generation: string }> = []
/** 预置基线行是种子期真实 SQL 写（审计触发器已随世界安装）；后续按增量核对 */
let baselineWrites = 0

beforeEach(async () => {
  await beginNoteWorld()
  resetTopicScopeBoundaryForTests()
  boundaryCalls = []
  baselineWrites = 0
})

afterEach(async () => {
  act(() => { tabRoot?.unmount() })
  tabHost?.remove()
  tabRoot = null
  tabHost = null
  resetTopicScopeBoundaryForTests()
  await endNoteWorld()
})

function bindRealBoundary(): void {
  const service = createTopicScopeBoundaryService({
    isGenerationActive: (gen) => coordinator.getSnapshot(gen).status === 'active',
    currentWorkspaceId: () => 'default',
    isHistoryFaulted: () => false,
    evict: (gen, cause) => coordinator.evict(gen, cause),
    markHistoryFault: () => undefined
  })
  const bridge = window.apiHistoryIsolation as NonNullable<typeof window.apiHistoryIsolation>
  bridge.scopeBoundary = async (req) => {
    boundaryCalls.push({
      scopeId: req.scopeId,
      closedInstance: req.closedInstance,
      generation: req.sessionGeneration
    })
    return { ok: true as const, data: topicScopeBoundaryResSchema.parse(service.apply(req)) }
  }
}

async function settle(): Promise<void> {
  await world.pass(0)
  await world.pass(0)
}

async function boot(faults?: { afterMain?: number }): Promise<void> {
  world = createNoteWorld(faults === undefined ? {} : { faults })
  bindRealBoundary()
  await ensureTopicHistorySession()
}

/** 历史身份投影：[单元数, 全部属于本篇与同一打开实例且带 unitId, 不同 unitId 数] */
function historyIdentity(history: string, paperId: string): [number, boolean, number] {
  const entries = history === '' ? [] : history.split('|')
  const prefix = `paper-note-save:${paperId}:tab-${paperId}:`
  return [
    entries.length,
    entries.length > 0 && entries.every((entry) => entry.startsWith(prefix) && entry.length > prefix.length),
    new Set(entries.map((entry) => entry.slice(prefix.length))).size
  ]
}

async function seedBaselineNote(paperId: string): Promise<void> {
  seedPaper(db, paperId)
  repos.notes.upsert({ paperId, contentMd: BASELINE })
  baselineWrites = world.sample(paperId).writes
  expect(baselineWrites).toBe(1)
  world.open(paperId, `tab-${paperId}`)
  await settle()
  const loaded = world.sample(paperId)
  expect({
    text: loaded.text, draft: loaded.draft, pending: loaded.pending, dbText: loaded.dbText,
    writes: loaded.writes - baselineWrites, history: historyIdentity(loaded.history, paperId)
  }).toEqual({
    text: BASELINE, draft: BASELINE, pending: false, dbText: BASELINE,
    writes: 0, history: [0, false, 0]
  })
}

/**
 * 基线载入 → 真实输入改动稿并空闲提交丢回执（未决原件）→ 恢复传输并真实输入回基线。
 * 返回时显示「未保存」、待写保留、库仍改动稿、原件未决。
 */
async function unresolvedThenReturnBaseline(paperId: string): Promise<void> {
  await seedBaselineNote(paperId)
  world.type(CHANGED)
  expect(useReaderStore.getState().tabs[paperId]?.unfinalized).toBe(true)
  expect(useReaderStore.getState().tabs[paperId]?.editRevision).toBe(1)
  await world.pass(IDLE + 1)
  await settle()
  const lost = world.sample(paperId)
  expect({
    dbText: lost.dbText, draft: lost.draft, writes: lost.writes - baselineWrites,
    past: lost.past, future: lost.future, pending: lost.pending, failed: lost.failed,
    display: lost.display, distinctSent: lost.distinctSent, maxSent: lost.maxSent,
    history: historyIdentity(lost.history, paperId), rendererUnsettled: lost.rendererUnsettled
  }).toEqual({
    dbText: CHANGED, draft: CHANGED, writes: 1,
    past: 1, future: 0, pending: true, failed: true,
    display: '笔记保存结果待确认', distinctSent: 1, maxSent: 1,
    history: [1, true, 1], rendererUnsettled: true
  })
  expect(tabNoteAwaitingVerify(paperId)).toBe(true)
  expect(world.log.dropped).toBe(2)
  expect(world.log.noteSubmits).toEqual([1, 1])

  world.recover()
  world.type(BASELINE)
  await settle()
  const returned = world.sample(paperId)
  expect({
    text: returned.text, draft: returned.draft, pending: returned.pending, failed: returned.failed,
    display: returned.display, dbText: returned.dbText, writes: returned.writes - baselineWrites,
    past: returned.past, future: returned.future,
    distinctSent: returned.distinctSent, maxSent: returned.maxSent,
    history: historyIdentity(returned.history, paperId), rendererUnsettled: returned.rendererUnsettled
  }).toEqual({
    text: BASELINE, draft: BASELINE, pending: true, failed: false,
    display: '未保存', dbText: CHANGED, writes: 1,
    past: 1, future: 0, distinctSent: 1, maxSent: 1,
    history: [1, true, 1], rendererUnsettled: true
  })
  expect(tabNoteAwaitingVerify(paperId)).toBe(true)
  expect(useReaderStore.getState().tabs[paperId]?.editRevision).toBe(2)
  expect(useReaderStore.getState().tabs[paperId]?.unfinalized).toBe(true)
}

function noteTextarea(): HTMLTextAreaElement {
  const el = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="笔记正文"]')
  if (el === null) throw new Error('笔记正文不在场')
  return el
}

/** 向真实挂载且已聚焦的总评 textarea 派发 ctrl 组合键（z=undo、y=redo、s=保存）。 */
async function pressNoteKey(key: 'z' | 'y' | 's', shift = false): Promise<void> {
  expect(document.activeElement).toBe(noteTextarea())
  world.pressKey(key, shift)
  await settle()
}

function mountTabBar(): void {
  tabHost = document.createElement('div')
  document.body.appendChild(tabHost)
  tabRoot = createRoot(tabHost)
  act(() => { tabRoot!.render(<TabBar />) })
}

function closeButton(paperId: string): HTMLButtonElement {
  const button = tabHost?.querySelector<HTMLButtonElement>(
    `[data-tab-id="${paperId}"] .rdr-tab-close`
  )
  if (button === null || button === undefined) throw new Error('关闭叉不在场')
  return button
}

async function click(el: HTMLElement): Promise<void> {
  await act(async () => { el.click() })
  await settle()
}

function confirmYesButton(): HTMLButtonElement {
  const button = document.querySelector<HTMLButtonElement>('[data-testid="close-tab-confirm-yes"]')
  if (button === null) throw new Error('确认关闭按钮不在场')
  return button
}

describe('未决前驱下回基线的等值清待写与保存/关页核实', () => {
  it.each([
    { key: 'z', label: 'Ctrl+Z' },
    { key: 'y', label: 'Ctrl+Y' }
  ] as const)('有未决前驱时回到基线后按 $label：保留待写，不误报已保存', async ({ key }) => {
    const paperId = `p-key-${key}-immediate`
    await boot({ afterMain: 2 })
    await unresolvedThenReturnBaseline(paperId)
    await pressNoteKey(key)
    const afterKey = world.sample(paperId)
    expect({
      draft: afterKey.draft, pending: afterKey.pending, display: afterKey.display, failed: afterKey.failed,
      dbText: afterKey.dbText, past: afterKey.past, future: afterKey.future,
      writes: afterKey.writes - baselineWrites, distinctSent: afterKey.distinctSent, maxSent: afterKey.maxSent,
      history: historyIdentity(afterKey.history, paperId),
      rendererUnsettled: afterKey.rendererUnsettled, awaitingVerify: tabNoteAwaitingVerify(paperId)
    }).toEqual({
      draft: BASELINE, pending: true, display: '未保存', failed: false,
      dbText: CHANGED, past: 1, future: 0,
      writes: 1, distinctSent: 1, maxSent: 1,
      history: [1, true, 1],
      rendererUnsettled: true, awaitingVerify: true
    })
    expect(world.log.noteSubmits).toEqual([1, 1])
    expect(world.log.cancelStatuses).toEqual([])
    expect(notesSave).not.toHaveBeenCalled()
  })

  it('有未决前驱时回到基线后按 Ctrl+Z 再保存：核实原号并落回基线', async () => {
    const paperId = 'p-key-save'
    await boot({ afterMain: 2 })
    await unresolvedThenReturnBaseline(paperId)
    await pressNoteKey('z')
    world.saveClick()
    await settleAfterClick(world)
    const saved = world.sample(paperId)
    expect({
      dbText: saved.dbText, draft: saved.draft, pending: saved.pending, failed: saved.failed,
      writeState: saved.writeState, display: saved.display, unfinalized: saved.unfinalized, revision: saved.revision,
      writes: saved.writes - baselineWrites, past: saved.past, future: saved.future,
      distinctSent: saved.distinctSent, maxSent: saved.maxSent,
      ackMatchesMaxSent: saved.ack === saved.maxSent,
      history: historyIdentity(saved.history, paperId),
      rendererUnsettled: saved.rendererUnsettled, awaitingVerify: tabNoteAwaitingVerify(paperId)
    }).toEqual({
      dbText: BASELINE, draft: BASELINE, pending: false, failed: false,
      writeState: 'saved', display: '', unfinalized: false, revision: 2,
      writes: 2, past: 2, future: 0,
      distinctSent: 2, maxSent: 2,
      ackMatchesMaxSent: true,
      history: [2, true, 2],
      rendererUnsettled: false, awaitingVerify: false
    })
    expect(saved.ack).toBe(saved.maxSent)
    expect(world.log.noteSubmits).toEqual([1, 1, 1, 2])
    expect(world.log.cancelStatuses).toEqual(['committed'])
    expect(world.log.dropped).toBe(2)
    expect(notesSave).not.toHaveBeenCalled()
  })

  it('有未决前驱时回到基线后按 Ctrl+Y 再关页：确认前核实原号并落回基线，确认后真关一次', async () => {
    const paperId = 'p-key-close'
    const instanceId = `tab-${paperId}`
    await boot({ afterMain: 2 })
    await unresolvedThenReturnBaseline(paperId)
    await pressNoteKey('y')
    mountTabBar()
    await click(closeButton(paperId))
    const confirming = useReaderStore.getState().tabs[paperId]
    expect(confirming?.closing?.phase).toBe('confirm')
    expect(confirming?.unfinalized).toBe(true)
    expect(confirming?.dirty).not.toBe(true)
    expect(document.querySelector('[role="dialog"]')?.textContent ?? '').not.toBe('')
    const verified = world.sample(paperId)
    expect({
      dbText: verified.dbText, draft: verified.draft, pending: verified.pending, failed: verified.failed,
      writeState: verified.writeState, display: verified.display, unfinalized: verified.unfinalized, revision: verified.revision,
      writes: verified.writes - baselineWrites, past: verified.past, future: verified.future,
      distinctSent: verified.distinctSent, maxSent: verified.maxSent,
      ackMatchesMaxSent: verified.ack === verified.maxSent,
      history: historyIdentity(verified.history, paperId),
      rendererUnsettled: verified.rendererUnsettled, awaitingVerify: tabNoteAwaitingVerify(paperId)
    }).toEqual({
      dbText: BASELINE, draft: BASELINE, pending: false, failed: false,
      writeState: 'saved', display: '', unfinalized: true, revision: 2,
      writes: 2, past: 2, future: 0,
      distinctSent: 2, maxSent: 2,
      ackMatchesMaxSent: true,
      history: [2, true, 2],
      rendererUnsettled: false, awaitingVerify: false
    })
    expect(verified.ack).toBe(verified.maxSent)
    expect(world.log.noteSubmits).toEqual([1, 1, 1, 2])
    expect(world.log.cancelStatuses).toEqual(['committed'])
    expect(world.log.dropped).toBe(2)
    expect(notesSave).not.toHaveBeenCalled()
    expect(boundaryCalls).toEqual([])

    await click(confirmYesButton())
    expect(useReaderStore.getState().tabs[paperId]).toBeUndefined()
    expect(useReaderStore.getState().order).toEqual([])
    expect(boundaryCalls).toEqual([{ scopeId: paperId, closedInstance: instanceId, generation }])
  })

  it('有未决前驱时回到基线后按 Ctrl+S：核实原号并落回基线', async () => {
    const paperId = 'p-key-ctrls'
    await boot({ afterMain: 2 })
    await unresolvedThenReturnBaseline(paperId)
    await pressNoteKey('s')
    const saved = world.sample(paperId)
    expect({
      dbText: saved.dbText, draft: saved.draft, pending: saved.pending, failed: saved.failed,
      writeState: saved.writeState, display: saved.display, unfinalized: saved.unfinalized, revision: saved.revision,
      writes: saved.writes - baselineWrites, past: saved.past, future: saved.future,
      distinctSent: saved.distinctSent, maxSent: saved.maxSent,
      ackMatchesMaxSent: saved.ack === saved.maxSent,
      history: historyIdentity(saved.history, paperId),
      rendererUnsettled: saved.rendererUnsettled, awaitingVerify: tabNoteAwaitingVerify(paperId)
    }).toEqual({
      dbText: BASELINE, draft: BASELINE, pending: false, failed: false,
      writeState: 'saved', display: '', unfinalized: false, revision: 2,
      writes: 2, past: 2, future: 0,
      distinctSent: 2, maxSent: 2,
      ackMatchesMaxSent: true,
      history: [2, true, 2],
      rendererUnsettled: false, awaitingVerify: false
    })
    expect(saved.ack).toBe(saved.maxSent)
    expect(world.log.noteSubmits).toEqual([1, 1, 1, 2])
    expect(world.log.cancelStatuses).toEqual(['committed'])
    expect(world.log.dropped).toBe(2)
    expect(notesSave).not.toHaveBeenCalled()
  })

  it('无未决前驱时回到基线后按 Ctrl+Y：等值清待写，显示与库一致且零写入', async () => {
    const paperId = 'p-key-control'
    await boot()
    await seedBaselineNote(paperId)
    world.type(CHANGED)
    world.type(BASELINE)
    await settle()
    const returned = world.sample(paperId)
    expect({
      draft: returned.draft, pending: returned.pending, display: returned.display,
      dbText: returned.dbText, writes: returned.writes - baselineWrites,
      past: returned.past, distinctSent: returned.distinctSent,
      history: historyIdentity(returned.history, paperId)
    }).toEqual({
      draft: BASELINE, pending: true, display: '未保存',
      dbText: BASELINE, writes: 0,
      past: 0, distinctSent: 0,
      history: [0, false, 0]
    })
    expect(returned.writes).toBe(baselineWrites)
    expect(tabNoteAwaitingVerify(paperId)).toBe(false)
    expect(world.log.noteSubmits).toEqual([])

    await pressNoteKey('y')
    const cleared = world.sample(paperId)
    expect({
      pending: cleared.pending, writeState: cleared.writeState, display: cleared.display, draft: cleared.draft,
      dbText: cleared.dbText, writes: cleared.writes - baselineWrites,
      past: cleared.past, distinctSent: cleared.distinctSent,
      history: historyIdentity(cleared.history, paperId),
      unfinalized: cleared.unfinalized, revision: cleared.revision
    }).toEqual({
      pending: false, writeState: 'saved', display: '', draft: BASELINE,
      dbText: BASELINE, writes: 0,
      past: 0, distinctSent: 0,
      history: [0, false, 0],
      unfinalized: true, revision: 2
    })
    expect(cleared.writes).toBe(baselineWrites)
    expect(world.log.noteSubmits).toEqual([])
    expect(world.log.cancelStatuses).toEqual([])
    expect(notesSave).not.toHaveBeenCalled()

    world.saveClick()
    await settleAfterClick(world)
    const saved = world.sample(paperId)
    expect({
      dbText: saved.dbText, draft: saved.draft, pending: saved.pending, failed: saved.failed,
      writeState: saved.writeState, display: saved.display, unfinalized: saved.unfinalized, revision: saved.revision,
      writes: saved.writes - baselineWrites, past: saved.past, future: saved.future,
      history: historyIdentity(saved.history, paperId), rendererUnsettled: saved.rendererUnsettled
    }).toEqual({
      dbText: BASELINE, draft: BASELINE, pending: false, failed: false,
      writeState: 'saved', display: '', unfinalized: false, revision: 2,
      writes: 0, past: 0, future: 0,
      history: [0, false, 0], rendererUnsettled: false
    })
    expect(saved.writes).toBe(baselineWrites)
    expect(world.log.noteSubmits).toEqual([])
    expect(notesSave).not.toHaveBeenCalled()
  })
})

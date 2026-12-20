// @vitest-environment jsdom
/**
 * W9① 总评隔离真入口（renderer 宿主写链/回执面，真实 SQLite＋真实 W1 协调器
 * 经隔离桥桩，夹具单源=w4-isolation-fixture）。断言：隔离档总评普通写经宿主
 * store 每实际保存恰一条 paper-note-save 单元（零 api.notes.save 降级）；同篇
 * 收口在途/无 blur 卸载收口时高亮等待、失败立即停高亮；他篇 C 在 A 挂起时先提
 * 交；扣住回执的新修订留 P 且落库后另成第二项；迟到权威读不覆当前正文；空定
 * 稿/重读零造行零项（缺行空文=零业务写确认、保后来 P）；局部逆写独走原裸写恰
 * 一次＋总评和解完全抵消；W8 撤销对 Note 回显（权威基线重锚、不塞
 * tab.annotations、新草稿在场只更新基线不覆盖输入、anchor:null 定位）；旁路改
 * 行拒绝零写保 saveFailed。配套：w4-comment-isolation「总评零 W1」已按 A2 改
 * 为显式 off 负锚——隔离真入口断言由本文件承载。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))

import { makeApiStub } from '../../utils/api-client-mock'
import { seedPaper } from '../../utils/lineage-history-db'
import {
  setupW4IsolationFixture,
  teardownW4IsolationFixture,
  paperId,
  tabInstanceId,
  db,
  repos,
  generation,
  coordinator,
  type W4SubmitGate
} from '../../utils/w4-isolation-fixture'
import { bindHistoryReader } from './reader-entry-fixture'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
// [W11-T] W2 受控对象退役：undo/redo 经 H=runGlobalHistorySurface（真实钮/键
// 同一生产入场槽）；总评回显/定位语义由同一共享执行体承载（联验 E3 与
// w11-r-locate-dispatch 不变）。
import { runGlobalHistorySurface, resetGlobalHistorySurfaceForTests } from '../../../src/renderer/app/topic-history/global-history-surface'
import { resetGlobalHistoryCommandForTests } from '../../../src/renderer/app/topic-history/global-history-command'
import { resetReaderReverseForTests } from '../../../src/renderer/features/reader/state/topic-reader-reverse'
import { readerHistoryLocateTarget } from '../../../src/renderer/features/reader/anchors/topic-history-locate'
import { saveSelectionViaTopicHistory } from '../../../src/renderer/features/reader/interact/selection-isolation-save'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { resetNoteAuthorityForTests, noteAuthorityAtCurrentEpoch, noteHistoryExpectedRow } from '../../../src/renderer/features/notes/notes-authority'
import { resetNoteTopicWriteForTests } from '../../../src/renderer/features/notes/notes-topic-write'
import { resetNoteAssociationsForTests } from '../../../src/renderer/features/notes/notes-topic-reconcile'
import { currentReaderAuthorityEpoch } from '../../../src/renderer/shared/history/reader-history-backend'
import { makeTab } from '../../utils/factories'
import type { Note } from '../../../src/shared/models/note'

let submitCalls: number[] = []
let submitCommands: string[] = []
let submitGate: W4SubmitGate | null = null
let failRequestIds: Set<number> = new Set()
let notesGetRow: Note | null = null
/**
 * 反向写裸体桩（局部逆写独走原裸写）：按 notes.save 同一严格条件写门复现
 * （指纹 id/paperId/contentMd/createdAt；updatedAt 独立刷新不参与）——正向隔离
 * 写经 W1 不触本桩，降级即 spy 可见零调用。get 桩读真实 SQLite（notesGetRow
 * 非空=用例显式覆盖基线——迟到读/旁路改行/干净草稿场景的权威视图）。
 */
const notesSave = vi.fn(async (req: { paperId: string; contentMd: string; expected?: { row: Note | null } }) => {
  const current = repos.notes.findByPaper(req.paperId)
  if (req.expected !== undefined) {
    const expectedRow = req.expected.row
    if ((expectedRow === null) !== (current === null)) throw new Error('HISTORY_STALE')
    if (
      current !== null &&
      expectedRow !== null &&
      (current.id !== expectedRow.id ||
        current.paperId !== expectedRow.paperId ||
        current.contentMd !== expectedRow.contentMd ||
        current.createdAt !== expectedRow.createdAt)
    ) {
      throw new Error('HISTORY_STALE')
    }
  }
  return { ok: true as const, data: repos.notes.upsert({ paperId: req.paperId, contentMd: req.contentMd }) }
})
const notesGet = vi.fn(async (req: { paperId: string }) => ({
  ok: true as const,
  data: notesGetRow ?? repos.notes.findByPaper(req.paperId)
}))

beforeEach(() => {
  submitCalls = []
  submitCommands = []
  submitGate = null
  failRequestIds = new Set()
  notesGetRow = null
  setupW4IsolationFixture({
    bindReaderEntry: bindHistoryReader,
    workspaceRef: { current: 'default' },
    submitCalls: () => submitCalls,
    submitCommands: () => submitCommands,
    submitGate: () => submitGate,
    failRequestIds: () => failRequestIds
  })
  makeApiStub({ notes: { get: notesGet, save: notesSave } })
  useReaderStore.setState({ tabs: { [paperId]: makeTab(paperId, { folderId: '__main__', instanceId: tabInstanceId, annotations: [] }) }, activeId: paperId })
  useNotesStore.getState().resetEditStateForTests()
  resetNoteAuthorityForTests()
  resetNoteTopicWriteForTests()
  resetNoteAssociationsForTests()
})

afterEach(() => {
  resetReaderReverseForTests()
  resetGlobalHistorySurfaceForTests()
  resetGlobalHistoryCommandForTests()
  teardownW4IsolationFixture()
})

const noteRow = (): Note | null => repos.notes.findByPaper(paperId)
const entryOf = () => useNotesStore.getState().noteByPaper[paperId]
const pastCommands = (): string[] => coordinator.getSnapshot(generation).past.map((item) => item.command)
const store = () => useNotesStore.getState()
const HIGHLIGHT_INPUT = { page: 0, kind: 'highlight' as const, color: 'yellow' as const, quoteText: 'q', prefixText: '', suffixText: '', startOffset: 0, endOffset: 1, rects: [], comment: '' }
/** 高亮派发入参三件套（选区意图镜像/冻结请求复用位——三例同构）。 */
const makeHighlightArgs = (): { intent: never; pendingRef: { current: unknown }; unknownCreate: { current: null } } => {
  const intent = { anchor: { quoteText: 'q', prefixText: '', suffixText: '', pageNo: 0, startOffset: 0, endOffset: 1 }, pageNo: 0, x: 1, y: 2 }
  return { intent: intent as never, pendingRef: { current: intent }, unknownCreate: { current: null } }
}
/** 隔离档普通写驱动：成功读（null=缺行）→edit。 */
const driveLoad = async (): Promise<void> => { await store().load(paperId) }
const gateOn = (requestId: number): void => { submitGate = { requestId, release: () => undefined, armed: false } }

describe('W9① 总评隔离真入口', () => {
  it('普通写经 W1：每次实际保存恰一条单元，零 api.notes.save 降级，回执清 P', async () => {
    await driveLoad()
    store().edit(paperId, { contentMd: 'A' })
    await store().persistNow(paperId)
    expect(submitCommands).toEqual(['paper-note-save'])
    expect(pastCommands()).toEqual(['paper-note-save'])
    expect(noteRow()?.contentMd).toBe('A')
    expect(notesSave).not.toHaveBeenCalled()
    expect(entryOf()).toMatchObject({ pending: false, saving: false, saveFailed: false })
    // 同值重复收口：main noop 折叠为 no_change，零第二项
    store().edit(paperId, { contentMd: 'A' })
    await store().persistNow(paperId)
    expect(pastCommands()).toEqual(['paper-note-save'])
    expect(coordinator.getSnapshot(generation).version).toBe(1)
  })

  it('同篇收口在途：高亮等前驱终态后才派发；收口失败立即停高亮零派发', async () => {
    await driveLoad()
    store().edit(paperId, { contentMd: 'A' })
    gateOn(1)
    const flight = store().persistNow(paperId)
    await vi.waitFor(() => expect(submitGate?.armed).toBe(true))
    const { intent, pendingRef, unknownCreate } = makeHighlightArgs()
    let highlightDone = false
    const highlight = saveSelectionViaTopicHistory({
      paperId, workspaceId: 'default', instanceId: tabInstanceId, frozenInput: HIGHLIGHT_INPUT,
      selectionIntent: intent as never, pendingRef: pendingRef as never, unknownCreate
    }).then((outcome) => { highlightDone = true; return outcome })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(highlightDone).toBe(false)
    submitGate?.release()
    await flight
    expect((await highlight).kind).toBe('saved')
    expect(submitCommands).toEqual(['paper-note-save', 'annotation-create'])
    // 失败对照：扣住回执的写两次到达均传输失败（真实业务失败）→ 收口终态 failed
    // → 等待中的高亮 aborted 零派发；失败凭据保留（先失败后点击不放行）。
    // 闸门按 submitCalls 到达数放行（armed 不随到达复位，不能作二次到达判据）
    gateOn(3)
    failRequestIds.add(3)
    store().edit(paperId, { contentMd: 'B' })
    const failedFlight = store().persistNow(paperId)
    const abortedFlight = saveSelectionViaTopicHistory({
      paperId, workspaceId: 'default', instanceId: tabInstanceId, frozenInput: HIGHLIGHT_INPUT,
      selectionIntent: intent as never, pendingRef: pendingRef as never, unknownCreate
    })
    await vi.waitFor(() => expect(submitCalls).toEqual([1, 2, 3]))
    submitGate?.release()
    await vi.waitFor(() => expect(submitCalls).toEqual([1, 2, 3, 3]))
    failRequestIds.add(3) // 同号核账重发也失败（重发已入闸挂起，add 先于放行）
    submitGate?.release()
    await expect(failedFlight).resolves.toBe(false)
    expect((await abortedFlight).kind).toBe('aborted')
    // [W11-R 回炉 B3] 文字失败留草稿实值＋选区身份保留：审核 mut-selection-loss
    // 变异=aborted 面清 pendingRef（选区丢失）——本断言红证。pendingRef=宿主
    // （SelectionLayer）持有的选区意图镜像；组件级工具条/Range 断言不在本件
    // 落点（宿主面覆盖状态在签收矩阵如实记=pendingRef 镜像级）。
    expect(pendingRef.current).toBe(intent)
    expect(entryOf()?.contentMd).toBe('B')
    expect(entryOf()).toMatchObject({ saveFailed: true, pending: true })
    expect(submitCommands).toEqual(['paper-note-save', 'annotation-create', 'paper-note-save', 'paper-note-save'])
    expect(pastCommands()).toEqual(['paper-note-save', 'annotation-create'])
  })

  it('他篇 C 在 A 挂起时可先提交（按实际提交顺序入栈）', async () => {
    seedPaper(db, 'p-2')
    useReaderStore.setState({
      tabs: {
        ...useReaderStore.getState().tabs,
        'p-2': makeTab('p-2', { folderId: '__main__', instanceId: 'tab-w4-p2', annotations: [] })
      }
    })
    await driveLoad()
    store().edit(paperId, { contentMd: 'A' })
    gateOn(1)
    const flightA = store().persistNow(paperId)
    await vi.waitFor(() => expect(submitGate?.armed).toBe(true))
    await store().load('p-2')
    store().edit('p-2', { contentMd: 'C' })
    await store().persistNow('p-2')
    expect(pastCommands()).toEqual(['paper-note-save'])
    expect(coordinator.getSnapshot(generation).past[0]?.scopeId).toEqual(['p-2'])
    submitGate?.release()
    await flightA
    expect(pastCommands()).toEqual(['paper-note-save', 'paper-note-save'])
    expect(coordinator.getSnapshot(generation).past[0]?.scopeId).toEqual(['p-2'])
    expect(coordinator.getSnapshot(generation).past[1]?.scopeId).toEqual([paperId])
  })

  it('等待中新输入留 P：扣住回执的新修订不改变冻结请求，落库后另成第二项', async () => {
    await driveLoad()
    store().edit(paperId, { contentMd: 'A' })
    gateOn(1)
    const flight = store().persistNow(paperId)
    await vi.waitFor(() => expect(submitGate?.armed).toBe(true))
    store().edit(paperId, { contentMd: 'B' })
    submitGate?.release()
    // 写成功但当前草稿已前进（新修订）——persistNow 契约=false（该值已落库、草稿未落库）
    expect(await flight).toBe(false)
    expect(noteRow()?.contentMd).toBe('A')
    expect(entryOf()).toMatchObject({ pending: true, contentMd: 'B' })
    // 新修订按独立单元收尾（两次实际保存两项）
    await store().persistNow(paperId)
    expect(pastCommands()).toEqual(['paper-note-save', 'paper-note-save'])
    expect(noteRow()?.contentMd).toBe('B')
    expect(entryOf()?.pending).toBe(false)
  })

  it('迟到权威读不覆当前正文：pending 合并保草稿，只更新基线', async () => {
    await driveLoad()
    store().edit(paperId, { contentMd: 'A' })
    gateOn(1)
    const flight = store().persistNow(paperId)
    await vi.waitFor(() => expect(submitGate?.armed).toBe(true))
    notesGetRow = { id: 'n-old', paperId, contentMd: '旧基线', createdAt: 'c', updatedAt: 'u' }
    await store().load(paperId)
    expect(entryOf()?.contentMd).toBe('A')
    expect(entryOf()?.pending).toBe(true)
    submitGate?.release()
    await flight
    expect(noteRow()?.contentMd).toBe('A')
    expect(entryOf()?.contentMd).toBe('A')
  })

  it('空定稿/重读零造行零项：缺行空文=零业务写确认，保后来 P', async () => {
    await driveLoad()
    store().edit(paperId, { contentMd: 'A' })
    store().edit(paperId, { contentMd: '' })
    expect(await store().persistNow(paperId)).toBe(true)
    expect(submitCommands).toEqual(['paper-note-save'])
    expect(pastCommands()).toEqual([])
    expect(noteRow()).toBeNull()
    expect(entryOf()).toMatchObject({ pending: true, saving: false, saveFailed: false })
    // 纯重读零写零项
    await store().load(paperId)
    expect(submitCommands).toEqual(['paper-note-save'])
    expect(noteRow()).toBeNull()
  })

  it('局部逆写独走原裸写恰一次＋总评和解完全抵消（零新增正向单元）', async () => {
    await driveLoad()
    store().edit(paperId, { contentMd: 'A' })
    await store().persistNow(paperId)
    const savedRow = noteRow()!
    // 局部撤销：严格整行条件写（expected=撤销方向端态基线），恰一次 SQLite 写
    const result = await store().historyWriteNow(paperId, '', {
      direction: 'undo',
      authorityEpochAtStart: currentReaderAuthorityEpoch(),
      workspaceId: 'default',
      expectedRow: noteHistoryExpectedRow(paperId, 'undo'),
      selectedUnitId: 'local-x',
      unitIds: [{ unitId: 'local-x', afterText: 'A' }],
      contentGeneration: 0
    })
    expect(result).toMatchObject({ ok: true })
    expect(noteRow()?.contentMd).toBe('')
    expect(noteRow()?.id).toBe(savedRow.id)
    expect(pastCommands()).toEqual(['paper-note-save'])
    // 和解（noteId 目标）：完全抵消移栈，零 SQL 零新正向单元
    await vi.waitFor(() => expect(pastCommands()).toEqual([]))
    expect(submitCommands).toEqual(['paper-note-save', 'reconcile'])
    expect(useReaderStore.getState().tabs[paperId]?.annotations).toEqual([])
  })

  it('W8 撤销对 Note 回显：权威基线重锚、不塞 tab.annotations、新草稿不覆盖、定位=篇级 null 锚', async () => {
    await driveLoad()
    store().edit(paperId, { contentMd: 'A' })
    await store().persistNow(paperId)
    // 新草稿在场（pending）：回显只更新权威基线不覆盖输入
    store().edit(paperId, { contentMd: 'C' })
    expect(await runGlobalHistorySurface('undo')).toBe(true)
    expect(noteRow()?.contentMd).toBe('')
    expect(noteAuthorityAtCurrentEpoch(paperId)?.contentMd).toBe('')
    expect(entryOf()?.contentMd).toBe('C')
    expect(entryOf()?.pending).toBe(true)
    expect(useReaderStore.getState().tabs[paperId]?.annotations).toEqual([])
    // 定位目标=篇级 anchor:null（不捏造批注锚）
    const apply = { type: 'note', note: { id: noteRow()!.id, paperId, contentMd: '', createdAt: 'c', updatedAt: 'u' } } as const
    expect(readerHistoryLocateTarget(apply, coordinator.getSnapshot(generation).future[0]!)).toEqual({ paperId, anchor: null })
    // 重做对称：写回 A，草稿仍保留
    expect(await runGlobalHistorySurface('redo')).toBe(true)
    expect(noteRow()?.contentMd).toBe('A')
    expect(entryOf()?.contentMd).toBe('C')
  })

  it('W8 撤销与干净草稿：显示值采纳已落库反向值（不产生未保存镜像）', async () => {
    await driveLoad()
    store().edit(paperId, { contentMd: 'A' })
    await store().persistNow(paperId)
    expect(entryOf()).toMatchObject({ contentMd: 'A', pending: false })
    expect(await runGlobalHistorySurface('undo')).toBe(true)
    expect(entryOf()).toMatchObject({ contentMd: '', pending: false })
    expect(noteAuthorityAtCurrentEpoch(paperId)?.contentMd).toBe('')
    expect(noteRow()?.contentMd).toBe('')
  })

  it('无 blur 卸载（flushNow 收口链）立存后高亮等终态：卸载面收口同样占篇级等待', async () => {
    await driveLoad()
    store().edit(paperId, { contentMd: 'A' })
    gateOn(1)
    // 卸载面收口=flushNow（防抖 timer 不承接关 tab/退出面——关闭/卸载面立存入口）
    const flushFlight = store().flushNow(paperId)
    await vi.waitFor(() => expect(submitGate?.armed).toBe(true))
    const { intent, pendingRef, unknownCreate } = makeHighlightArgs()
    let highlightDone = false
    const highlight = saveSelectionViaTopicHistory({
      paperId, workspaceId: 'default', instanceId: tabInstanceId, frozenInput: HIGHLIGHT_INPUT,
      selectionIntent: intent as never, pendingRef: pendingRef as never, unknownCreate
    }).then((outcome) => { highlightDone = true; return outcome })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(highlightDone).toBe(false)
    submitGate?.release()
    await flushFlight
    expect((await highlight).kind).toBe('saved')
    expect(submitCommands).toEqual(['paper-note-save', 'annotation-create'])
  })

  it('expected 旁路改行：拒绝零写零单元，保 saveFailed 与本地输入', async () => {
    notesGetRow = { id: 'n-1', paperId, contentMd: 'X', createdAt: 'c', updatedAt: 'u' }
    await driveLoad()
    repos.notes.upsert({ paperId, contentMd: '旁路值' })
    store().edit(paperId, { contentMd: 'Z' })
    expect(await store().persistNow(paperId)).toBe(false)
    expect(submitCommands).toEqual(['paper-note-save'])
    expect(pastCommands()).toEqual([])
    expect(noteRow()?.contentMd).toBe('旁路值')
    expect(entryOf()).toMatchObject({ contentMd: 'Z', saveFailed: true, pending: true })
  })
})

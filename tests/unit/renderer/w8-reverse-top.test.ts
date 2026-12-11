// @vitest-environment jsdom
/**
 * W8/S3 共享读顶 readTopicReverseTop（计划 S3「先红后绿」读顶子段）：冻结同一份
 * {session,generation,version,selected,direction} 描述符——一次 syncSnapshot、顶
 * 单元单读、不反查全栈、不按焦点 tab 猜领域；空顶/离代/未开放命令直接返回且零
 * 占号；冻结后栈推进描述符不变；[W11-T] 指名错篇负例保在具名协议
 * prepareTopicHistoryUnitReverse 的生产错 scope 门（W2 指名入口已退役）。真实 SQLite
 * + 真实 W1 协调器经隔离桥桩，夹具单源=tests/utils/w4-isolation-fixture.ts。
 */
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import {
  setupW4IsolationFixture,
  teardownW4IsolationFixture,
  paperId,
  generation,
  coordinator,
  db
} from '../../utils/w4-isolation-fixture'
import { seedPaper } from '../../utils/lineage-history-db'
import { readTopicReverseTop } from '../../../src/renderer/shared/history/topic-reverse-top'
import {
  prepareTopicAnnotationCreate,
  prepareTopicHistoryReverseFromTop,
  prepareTopicHistoryUnitReverse,
  submitPreparedTopicAnnotationCreate,
  submitPreparedTopicHistoryReverse
} from '../../../src/renderer/shared/history/topic-history-client'
import {
  topicHistorySnapshotSchema,
  type TopicHistoryIsolationApi
} from '../../../src/shared/history/topic-isolation-surface'

const topPaper = 'q-top'
let snapshotCalls = 0
let rawSnapshot: TopicHistoryIsolationApi['snapshot']
let snapshotHook: TopicHistoryIsolationApi['snapshot'] | null = null

beforeEach(() => {
  snapshotCalls = 0
  snapshotHook = null
  setupW4IsolationFixture({
    workspaceRef: { current: 'default' },
    submitCalls: () => [],
    submitCommands: () => [],
    submitGate: () => null,
    failRequestIds: () => new Set()
  })
  seedPaper(db, topPaper)
  const originalSnapshot = window.apiHistoryIsolation!.snapshot
  rawSnapshot = (req) => originalSnapshot(req)
  window.apiHistoryIsolation!.snapshot = async (req) => {
    snapshotCalls += 1
    if (snapshotHook !== null) return snapshotHook(req)
    return rawSnapshot(req)
  }
})

afterEach(() => teardownW4IsolationFixture())

function createInput(quote: string) {
  return { page: 0, kind: 'highlight' as const, color: 'yellow' as const, quoteText: quote, prefixText: '', suffixText: '', startOffset: 0, endOffset: 1, rects: [], comment: '' }
}

async function createOn(target: string, quote: string): Promise<string> {
  const prepared = await prepareTopicAnnotationCreate({ workspaceId: 'default', paperId: target, originInstance: 'tab-top', annotation: createInput(quote) })
  if (!prepared.done) throw new Error('create 准备失败')
  const created = await submitPreparedTopicAnnotationCreate(prepared.prepared)
  if (!created.done) throw new Error('create 提交失败')
  return prepared.prepared.unitId
}

/** 以合成顶替换单读视图的指定槽位（不动真实栈——后续零提交可证零写）。 */
function injectSyntheticTop(unit: { unitId: string; domain: 'reader' | 'lineage'; scopeId: string[]; command: string }, slot: 'past-tail' | 'future-head'): void {
  snapshotHook = async (req) => {
    const base = await rawSnapshot(req)
    if (!base.ok) throw new Error('snapshot 桩失败')
    const data = JSON.parse(JSON.stringify(base.data)) as { past: unknown[]; future: unknown[] }
    const synthetic = { ...unit, forward: {}, inverse: { undo: {}, redo: {} } }
    if (slot === 'past-tail') {
      if (data.past.length === 0) data.past = [synthetic]
      else data.past[data.past.length - 1] = synthetic
    } else {
      if (data.future.length === 0) data.future = [synthetic]
      else data.future[0] = synthetic
    }
    return { ok: true as const, data: topicHistorySnapshotSchema.parse(data) }
  }
}

it('undo 冻结 past 尾、redo 冻结 future 首，描述符完整且只读一次', async () => {
  await createOn(paperId, 'top-a')
  const second = await createOn(paperId, 'top-b')
  snapshotCalls = 0
  const undoTop = await readTopicReverseTop('undo')
  expect(undoTop.done).toBe(true)
  if (!undoTop.done) return
  expect(undoTop.top.selected.unitId).toBe(second)
  expect(undoTop.top.direction).toBe('undo')
  expect(undoTop.top.generation).toBe(generation)
  expect(undoTop.top.session.generation).toBe(generation)
  expect(undoTop.top.version).toBe(2)
  expect(snapshotCalls).toBe(1)
  // [W11-T] W2 指名 prepare 退役：预置复用同一次真实读顶（读顶一次不变）。
  const undo = await prepareTopicHistoryReverseFromTop({ workspaceId: 'default', top: undoTop.top, originInstance: 'tab-top' })
  if (!undo.done) throw new Error('undo 准备失败')
  await submitPreparedTopicHistoryReverse(undo.prepared)
  snapshotCalls = 0
  const redoTop = await readTopicReverseTop('redo')
  expect(redoTop.done).toBe(true)
  if (!redoTop.done) return
  expect(redoTop.top.selected.unitId).toBe(second)
  expect(redoTop.top.version).toBe(3)
  expect(snapshotCalls).toBe(1)
})

it('空顶与离代直接返回，失败读零占号', async () => {
  expect(await readTopicReverseTop('undo')).toEqual({ done: false, reason: 'empty' })
  const prepared = await prepareTopicAnnotationCreate({ workspaceId: 'default', paperId, originInstance: 'tab-top', annotation: createInput('top-a') })
  if (!prepared.done) throw new Error('准备失败')
  expect(prepared.prepared.request.request.requestId).toBe(1)
  const newGen = coordinator.newSession('default').sessionGeneration
  snapshotHook = async () => ({ ok: true as const, data: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(newGen)) })
  expect(await readTopicReverseTop('undo')).toEqual({ done: false, reason: 'stale', detail: '课题历史代际已变化' })
  const next = await prepareTopicAnnotationCreate({ workspaceId: 'default', paperId, originInstance: 'tab-top', annotation: createInput('top-b') })
  if (!next.done) throw new Error('准备失败')
  expect(next.prepared.request.request.requestId).toBe(2)
})

it('未开放合成命令直接返回空；W9③ 独立删除开放后真实载荷入顶可读', async () => {
  await createOn(paperId, 'top-a')
  await createOn(paperId, 'top-b')
  const undoTopForUndo = await readTopicReverseTop('undo')
  if (!undoTopForUndo.done) throw new Error('读顶失败')
  const undo = await prepareTopicHistoryReverseFromTop({ workspaceId: 'default', top: undoTopForUndo.top, originInstance: 'tab-top' })
  if (!undo.done) throw new Error('undo 准备失败')
  await submitPreparedTopicHistoryReverse(undo.prepared)
  // [W9③ 主控裁决 3（A2）] 原以独立 annotation-delete 代表「未开放」负控；该命令自 W9③ 起入开放集，负控换仍不开放的合成命令承载——scope/域强度不挪。
  injectSyntheticTop({ unitId: 'syn-closed', domain: 'reader', scopeId: [paperId], command: 'synthetic-unopened-cmd' }, 'past-tail')
  expect(await readTopicReverseTop('undo')).toEqual({ done: false, reason: 'empty' })
  // 开放后正向：真实删除有效载荷（冻结整行 forward＋重建 undo）入顶可读、描述符完整
  const row = { ...createInput('真实删除载荷'), id: 'anno-real-payload', paperId, createdAt: '2026-12-08T00:00:00.000Z', updatedAt: '2026-12-08T00:00:00.000Z' }
  injectSyntheticTop({
    unitId: 'syn-del-real', domain: 'reader', scopeId: [paperId], command: 'annotation-delete',
    forward: { kind: 'annotation-delete', workspaceId: 'default', paperId, annotationId: row.id, annotation: row },
    inverse: { undo: { kind: 'annotation-create', workspaceId: 'default', paperId, input: createInput('真实删除载荷'), annotation: null }, redo: {} }
  } as unknown as { unitId: string; domain: 'reader' | 'lineage'; scopeId: string[]; command: string }, 'past-tail')
  const opened = await readTopicReverseTop('undo')
  expect(opened.done).toBe(true)
  if (!opened.done) return
  expect(opened.top.selected.unitId).toBe('syn-del-real')
  expect(opened.top.selected.command).toBe('annotation-delete')
  expect(opened.top.version).toBe(3)
})

it('冻结后栈推进，描述符仍为旧 id/版本', async () => {
  const first = await createOn(paperId, 'top-a')
  const top = await readTopicReverseTop('undo')
  if (!top.done) throw new Error('读顶失败')
  expect(top.top.selected.unitId).toBe(first)
  await createOn(paperId, 'top-b')
  expect(top.top.selected.unitId).toBe(first)
  expect(top.top.version).toBe(1)
})

it('指名 P 与顶 Q 不符：生产错 scope 门 empty（零号零 SQL）＋正常读顶恰选 Q', async () => {
  await createOn(topPaper, 'q-unit')
  // [W11-T] W2 指名入口退役：错 scope 负例保在生产错 scope 门——具名协议
  // prepareTopicHistoryUnitReverse({domain:'reader',scopeId:P})（scope 不符
  // empty 先于占号——零请求号零 SQL；正常 H 恰撤 Q 由读顶单选与本件 undo 例承载）。
  const named = await prepareTopicHistoryUnitReverse({ workspaceId: 'default', domain: 'reader', scopeId: paperId, direction: 'undo', originInstance: 'tab-top' })
  expect(named).toEqual({ done: false, reason: 'empty' })
  const normalTop = await readTopicReverseTop('undo')
  expect(normalTop.done).toBe(true)
  if (!normalTop.done) return
  expect(normalTop.top.selected.scopeId).toEqual([topPaper])
})

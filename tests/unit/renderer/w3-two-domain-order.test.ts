// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import { openDatabase } from '../../../src/main/db/connection'
import { migrate } from '../../../src/main/db/migrate'
import { createRepos } from '../../../src/main/db/repos'
import { seedPaper } from '../../utils/lineage-history-db'
import { createReaderTopicAdapter } from '../../../src/main/services/history/reader-topic-adapter'
import { createLineageTopicAdapter } from '../../../src/main/services/history/lineage-topic-adapter'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import { configureReaderHistoryBackend, resetReaderHistoryBackendForTests } from '../../../src/renderer/shared/history/reader-history-backend'
import {
  prepareTopicAnnotationCreate,
  prepareTopicHistoryUnitReverse,
  resetTopicHistoryClientForTests,
  submitPreparedTopicHistoryUnitReverse,
  submitPreparedTopicAnnotationCreate
} from '../../../src/renderer/shared/history/topic-history-client'
// [批二 C17] 图域正向样本换保留成员 edge-label——W3 client builder 退役后改走
// 保留成员的手势冻结/提交对（lineage-topic-edge-intent，isolatedEdge 同链）。
import { prepareTopicEdgeIntent, submitPreparedTopicEdgeIntent } from '../../../src/renderer/features/lineage/lineage-topic-edge-intent'
import { lineageEdgeStateOf } from '../../../src/shared/history/lineage-edge-contract'
import { topicHistoryResponseSchema, topicHistorySnapshotSchema } from '../../../src/shared/history/topic-isolation-surface'
import { currentRendererHistorySource } from '../../../src/renderer/shared/history/renderer-history-source'
// [T6.3-B 旧合约接线] 局部真实主端两半（renderer 安装＋主端四字段核实/live repos；
// 种子篇与节点缺省夹='__main__'——固定范围与之同夹）。
import { resetFixtureFolder, installFixtureFolder, rendererFixtureFolderPorts } from '../../utils/renderer-fixture-folder'

let root: string
let db: ReturnType<typeof openDatabase>
let repos: ReturnType<typeof createRepos>
let coordinator: ReturnType<typeof createTopicHistoryCoordinator>
let generation: string
let node: ReturnType<ReturnType<typeof createRepos>['lineage']['upsertNode']>
let edge: ReturnType<ReturnType<typeof createRepos>['lineage']['upsertEdge']>
const submitted: number[] = []
const delivered: number[] = []
let holdReaderReverse = false
let resolveHeld: (() => void) | null = null
let releaseForwardA: (() => void) | null = null

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'w3-two-domain-'))
  db = openDatabase(join(root, 'test.db'))
  migrate(db)
  seedPaper(db, 'annotation-a')
  seedPaper(db, 'moved-b')
  repos = createRepos(db)
  node = repos.lineage.upsertNode({
    id: 'node-b', paperId: 'moved-b', title: 'B 图卡', year: 2026, month: 1, slot: 0, x: null, y: null
  })
  repos.lineage.upsertNode({ id: 'node-b2', paperId: null, title: 'B2 图卡', year: 2026, month: 1, slot: 1, x: null, y: null })
  edge = repos.lineage.upsertEdge({ id: 'edge-b', fromNode: 'node-b', toNode: 'node-b2', label: '原名' })
  const reader = createReaderTopicAdapter({ repos, currentWorkspaceId: () => 'default' })
  const lineage = createLineageTopicAdapter({ repos, currentWorkspaceId: () => 'default' })
  coordinator = createTopicHistoryCoordinator({
    domainAdapters: new Map([
      ['reader', {
        ...reader,
        async admit(request) {
          if (holdReaderReverse && !('unit' in request)) {
            await new Promise<void>((resolve) => { resolveHeld = resolve })
          }
          await reader.admit(request)
        }
      }],
      ['lineage', lineage]
    ]),
    withTransaction: <T>(fn: () => T): T => repos.withTransaction(fn),
    ...rendererFixtureFolderPorts(repos)
  })
  generation = coordinator.newSession('default').sessionGeneration
  installFixtureFolder('default', generation, '__main__')
  holdReaderReverse = false
  resolveHeld = null
  releaseForwardA = null
  submitted.length = 0
  delivered.length = 0
  resetTopicHistoryClientForTests()
  resetReaderHistoryBackendForTests()
  configureReaderHistoryBackend('reader')
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true, data: { workspaceId: 'default', acknowledgedRequestId: coordinator.getAcknowledgedRequestId(generation)!, snapshot: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(generation)) } }),
    submit: async req => {
      submitted.push(req.request.requestId)
      const response = await coordinator.submit(req.generation, req.request)
      const result = { ok: true as const, data: topicHistoryResponseSchema.parse(response) }
      if (req.request.requestId === 1 && 'unit' in req.request) {
        // A 先落库，但其客户端回执被传输夹具扣住；B 的回执必须先交付。
        return await new Promise<typeof result>((resolve) => {
          releaseForwardA = () => {
            delivered.push(1)
            resolve(result)
          }
        })
      }
      delivered.push(req.request.requestId)
      return result
    },
    snapshot: async req => ({ ok: true, data: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(req.generation)) }),
    acknowledge: async req => ({ ok: true, data: { ok: coordinator.acknowledgeThrough(req.generation, req.requestId) } }),
    cancel: async () => ({ ok: true as const, data: { generation: 'g', requestId: 1, status: 'cancelled' as const, currentGeneration: 'g', currentVersion: 0 } })
  }
})

afterEach(() => {
  holdReaderReverse = false
  resolveHeld?.()
  db.close()
  rmSync(root, { recursive: true, force: true })
  resetFixtureFolder()
  delete window.apiHistoryIsolation
  resetTopicHistoryClientForTests()
  resetReaderHistoryBackendForTests()
})

async function prepareAnnotation() {
  const prepared = await prepareTopicAnnotationCreate({
    workspaceId: 'default', paperId: 'annotation-a', originInstance: 'tab-order',
    annotation: {
      page: 0, kind: 'highlight', color: 'yellow', quoteText: '可见批注', prefixText: '', suffixText: '',
      startOffset: 0, endOffset: 1, rects: [], comment: ''
    }
  })
  if (!prepared.done) throw new Error('A 批注准备失败')
  return prepared.prepared
}

async function prepareUndoOrThrow(input: Parameters<typeof prepareTopicHistoryUnitReverse>[0]) {
  const prepared = await prepareTopicHistoryUnitReverse(input)
  if (!prepared.done) throw new Error(`逆向准备失败：${prepared.reason}`)
  return prepared.prepared
}

/** 图会话身份：图正向意图 generation 与图 undo/redo originInstance 同源——
 *  [T6.3-B] 逆向原顶 sourceInstance 等值核：undo/redo 必须来自建单元的同一
 *  图会话实例（生产=String(identity.sessionGeneration)，本格直接构造同径）。 */
const GRAPH_SESSION = 1

it('迟到的 A 撤销不越过 B，权威顺序支持两步撤销与重做', { timeout: 20_000 }, async () => {
  const forwardA = submitPreparedTopicAnnotationCreate(await prepareAnnotation())
  await vi.waitFor(() => expect(repos.annotations.listByPaper('annotation-a')).toHaveLength(1))
  const oldAnnotationId = repos.annotations.listByPaper('annotation-a')[0]!.id
  expect(coordinator.getSnapshot(generation)).toMatchObject({ version: 1 })
  await vi.waitFor(() => expect(releaseForwardA).not.toBeNull())

  const staleUndo = await prepareTopicHistoryUnitReverse({
    workspaceId: 'default', domain: 'reader', scopeId: 'annotation-a', direction: 'undo', originInstance: 'tab-order'
  })
  expect(staleUndo.done).toBe(true)
  if (!staleUndo.done) return

  holdReaderReverse = true
  const lateUndo = submitPreparedTopicHistoryUnitReverse(staleUndo.prepared)
  await vi.waitFor(() => expect(resolveHeld).not.toBeNull())

  const move = await prepareTopicEdgeIntent({
    payload: { kind: 'edge-label', workspaceId: 'default', folderId: node.folderId, edgeId: 'edge-b', expected: lineageEdgeStateOf(edge), label: '改B名' },
    // [T6.3-B] 直接构造意图按生产冻结件同径补已核来源（接纳刻读活动夹唯一状态源）
    epochAtFreeze: 0, generation: GRAPH_SESSION, folderId: node.folderId, session: null, source: currentRendererHistorySource()
  })
  expect(move.done).toBe(true)
  if (!move.done) return
  const moveOutcome = await submitPreparedTopicEdgeIntent(move.prepared)

  expect(moveOutcome).toMatchObject({ done: true, response: { status: 'committed', requestId: 3 } })
  expect(delivered).toEqual([3])
  releaseForwardA!()
  const annotationOutcome = await forwardA
  expect(annotationOutcome).toMatchObject({ done: true, annotation: { id: oldAnnotationId } })
  expect(delivered).toEqual([3, 1])
  expect(repos.lineageHistory.getEdge('edge-b')!.label).toBe('改B名')
  expect(repos.annotations.findById(oldAnnotationId)).not.toBeNull()
  expect(coordinator.getSnapshot(generation).past.at(-1)?.unitId).not.toBe(staleUndo.prepared.expectedUnitId)
  expect(coordinator.getSnapshot(generation).version).toBe(2)

  holdReaderReverse = false
  resolveHeld!()
  await expect(lateUndo).resolves.toMatchObject({ done: false, reason: 'rejected' })
  expect(delivered).toEqual([3, 1, 2])
  expect(repos.annotations.findById(oldAnnotationId)).not.toBeNull()
  expect(coordinator.getSnapshot(generation).past.at(-1)?.scopeId).toEqual([node.folderId])

  const undoB = await prepareUndoOrThrow({ workspaceId: 'default', domain: 'lineage', scopeId: node.folderId, direction: 'undo', originInstance: String(GRAPH_SESSION) })
  expect((await submitPreparedTopicHistoryUnitReverse(undoB)).done).toBe(true)
  expect(repos.lineageHistory.getEdge('edge-b')!.label).toBe('原名')
  const undoA = await prepareUndoOrThrow({ workspaceId: 'default', domain: 'reader', scopeId: 'annotation-a', direction: 'undo', originInstance: 'tab-order' })
  expect((await submitPreparedTopicHistoryUnitReverse(undoA)).done).toBe(true)
  expect(repos.annotations.findById(oldAnnotationId)).toBeNull()

  const redoA = await prepareUndoOrThrow({ workspaceId: 'default', domain: 'reader', scopeId: 'annotation-a', direction: 'redo', originInstance: 'tab-order' })
  expect((await submitPreparedTopicHistoryUnitReverse(redoA)).done).toBe(true)
  const rebuilt = repos.annotations.listByPaper('annotation-a')
  expect(rebuilt).toHaveLength(1)
  expect(rebuilt[0]!.id).not.toBe(oldAnnotationId)
  const redoB = await prepareUndoOrThrow({ workspaceId: 'default', domain: 'lineage', scopeId: node.folderId, direction: 'redo', originInstance: String(GRAPH_SESSION) })
  expect((await submitPreparedTopicHistoryUnitReverse(redoB)).done).toBe(true)
  expect(repos.lineageHistory.getEdge('edge-b')!.label).toBe('改B名')
  expect(coordinator.getSnapshot(generation)).toMatchObject({ version: 6, past: [expect.anything(), expect.anything()], future: [] })
})

/**
 * W7a 删除边界测试夹具（真实迁移 SQLite＋真实 W1 协调器/reader/lineage 适配器
 * /两删除服务装配单源——history-delete-boundary.test 与
 * history-delete-folder-boundary.test 共用；topic-history-coordinator-fixtures
 * 同型）。evictOutcomes/faults 供命中 unitId 与 F1 锁断言；probeReader 选项
 * 换装探针适配器（合成 entityDeps 单元入栈——未入库边用例）。
 */
import { vi } from 'vitest'
import { createTestDb } from '../../utils/fixtures'
import { fixtureFolderPorts, fixtureSource } from '../../utils/history-folder-fixture'
import type { FolderContext } from '../../../src/shared/history/folder-context'
import type { TopicEntityKey } from '../../../src/shared/history/topic-entity-deps'
import { MAIN_GRAPH_ID } from '../../../src/shared/models/lineage'
import { createRepos, type Repos } from '../../../src/main/db/repos'
import { createHistoryDeleteFootprintRepo } from '../../../src/main/db/repos/history-delete-footprint.repo'
import {
  createHistoryDeletePort,
  type HistoryDeleteEvictBinding,
  type HistoryDeletePort
} from '../../../src/main/services/history/history-delete-boundary'
import type { EvictionOutcome } from '../../../src/main/services/history/topic-history-eviction'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import { createReaderTopicAdapter } from '../../../src/main/services/history/reader-topic-adapter'
import { createLineageTopicAdapter } from '../../../src/main/services/history/lineage-topic-adapter'
import { createPapersService } from '../../../src/main/services/library.service'
import { createFoldersService } from '../../../src/main/services/folders.service'
import { createImportGate, type ImportGate } from '../../../src/main/import-gate'
import type { SqliteDb } from '../../../src/main/db/connection'
import type { TopicHistoryDomainAdapter, TopicHistoryUnit } from '../../../src/shared/history/topic-contract'
import { lineageEdgeStateOf } from '../../../src/shared/history/lineage-edge-contract'
import type { LineageEdge } from '../../../src/shared/models/lineage'
import { createProbeAdapter, setTopicHistoryFixtureDb, type ProbeControl } from '../main/topic-history-coordinator-fixtures'

export const WS = 'default'

export interface Harness {
  db: SqliteDb
  repos: Repos
  coordinator: ReturnType<typeof createTopicHistoryCoordinator>
  generation: string
  source: FolderContext
  port: HistoryDeletePort
  papers: ReturnType<typeof createPapersService>
  folders: ReturnType<typeof createFoldersService>
  evictOutcomes: EvictionOutcome[]
  faults: { count: number }
  foldersChanged: ReturnType<typeof vi.fn>
  lineageChanged: ReturnType<typeof vi.fn>
  gate: ImportGate
  pending: { value: boolean }
}

export function annInput(comment = 'c') {
  return {
    page: 0, kind: 'highlight' as const, color: 'yellow' as const, quoteText: 'W7a 锚',
    prefixText: '', suffixText: '', startOffset: 0, endOffset: 1,
    rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }], comment
  }
}

export function makeHarness(opts: {
  folderId?: string
  fileStore?: { moveToTrash(fileRef: string): Promise<void> }
  figureAssets?: { removePaperAssets(paperId: string): Promise<void> }
  evictThrows?: { value: boolean }
  probeReader?: boolean
} = {}): Harness {
  const db = createTestDb()
  const repos = createRepos(db)
  const adapters = new Map<TopicHistoryUnit['domain'], TopicHistoryDomainAdapter>([
    ['reader', createReaderTopicAdapter({ repos, currentWorkspaceId: () => WS })],
    ['lineage', createLineageTopicAdapter({ repos, currentWorkspaceId: () => WS })]
  ])
  if (opts.probeReader === true) {
    db.exec('CREATE TABLE history_probe (id TEXT PRIMARY KEY, value TEXT)')
    setTopicHistoryFixtureDb(db)
    const control: ProbeControl = { gates: new Map(), executions: [], transactionErrors: [] }
    adapters.set('reader', createProbeAdapter(control))
  }
  const coordinator = createTopicHistoryCoordinator({
    ...fixtureFolderPorts(repos, () => harness.source),
    processEpoch: 'w7a',
    domainAdapters: adapters,
    withTransaction: <T>(fn: () => T): T => repos.withTransaction(fn),
    // W7 返工 F3：锁读口与 bootstrap 同型（markHistoryFault 置锁→锁定期协调器
    // 入口/执行面/事务准入三面复核）
    isHistoryFaulted: () => faults.count > 0
  })
  const generation = coordinator.newSession(WS).sessionGeneration
  const evictOutcomes: EvictionOutcome[] = []
  const faults = { count: 0 }
  const binding: HistoryDeleteEvictBinding = {
    currentGeneration: () => generation,
    evict: (gen, cause) => {
      if (opts.evictThrows?.value === true) throw new Error('注入：evict 一致性故障')
      const outcome = coordinator.evict(gen, cause)
      evictOutcomes.push(outcome)
      return outcome
    },
    markHistoryFault: () => {
      faults.count += 1
    }
  }
  const gate = createImportGate()
  const pending = { value: false }
  const folderDeps = {
    repos,
    lineagePending: () => pending.value,
    sendFoldersChanged: vi.fn(),
    sendLineageChanged: vi.fn(),
    importGate: gate,
    fileStore: opts.fileStore,
    figureAssets: opts.figureAssets,
    historyDelete: createHistoryDeletePort(createHistoryDeleteFootprintRepo(db), binding)
  }
  const harness: Harness = {
    db, repos, coordinator, generation, port: folderDeps.historyDelete,
    source: fixtureSource(WS, generation, opts.folderId ?? MAIN_GRAPH_ID),
    papers: createPapersService(folderDeps),
    folders: createFoldersService(folderDeps),
    evictOutcomes, faults,
    foldersChanged: folderDeps.sendFoldersChanged,
    lineageChanged: folderDeps.sendLineageChanged,
    gate, pending
  }
  return harness
}

export function seedPaperRow(h: Harness, id: string, folderId = '__main__', title = `文献${id}`): void {
  h.db.prepare(
    "INSERT INTO papers (id, file_ref, sha256, title, added_at, updated_at, folder_id) VALUES (?, ?, ?, ?, 't', 't', ?)"
  ).run(id, `f/${id}.pdf`, `sha-${id}`, title, folderId)
}

export function count(h: Harness, table: string, where = '', ...params: unknown[]): number {
  return (h.db.prepare(`SELECT COUNT(*) c FROM ${table}${where}`).get(...params) as { c: number }).c
}

export async function createViaHistory(h: Harness, requestId: number, paperId: string, comment = 'c') {
  const unit: TopicHistoryUnit = {
    unitId: `u-${requestId}-${crypto.randomUUID()}`,
    domain: 'reader', scopeId: [paperId], command: 'annotation-create',
    forward: { kind: 'annotation-create', workspaceId: WS, paperId, input: annInput(comment) },
    inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
  }
  const res = await h.coordinator.submit(h.generation, {
    requestId, unit, source: h.source, originInstance: `tab-${paperId}`
  })
  if (res.status !== 'committed') throw new Error(`正向失败：${res.status}/${res.reason}`)
  return unit.unitId
}

export async function undoTop(h: Harness, requestId: number, expectedUnitId: string) {
  const snapshot = h.coordinator.getSnapshot(h.generation)
  const originInstance = snapshot.past.find(unit => unit.unitId === expectedUnitId)?.sourceInstance
  if (originInstance === undefined) throw new Error('待撤销原件缺少来源实例')
  return h.coordinator.submit(h.generation, {
    requestId, direction: 'undo' as const, expectedUnitId, originInstance, source: h.source,
    expectedHistoryVersion: snapshot.version
  })
}

/** 已登记的依赖键须先返回 history-entity-missing。未登记对照用同夹实篇和
 *  非法页码，确保到达适配器的 unit-payload-conflict 且零写。篇声明不符另验
 *  source-scope-conflict，不能用它代替适配器的拒绝。 */
export function probe(
  h: Pick<Harness, 'coordinator' | 'generation' | 'source'>,
  requestId: number, deps: TopicEntityKey[],
  opts: { scopePaper?: string; payloadPaper?: string; unitId?: string } = {}
) {
  const scopePaper = opts.scopePaper ?? 'probe-paper'
  const payloadPaper = opts.payloadPaper ?? scopePaper
  const input = payloadPaper === scopePaper ? { ...annInput(), page: -1 } : annInput()
  return h.coordinator.submit(h.generation, {
    requestId, originInstance: `tab-${scopePaper}`, source: h.source,
    unit: {
      unitId: opts.unitId ?? `probe-${requestId}`, domain: 'reader', scopeId: [scopePaper],
      command: 'annotation-create', entityDeps: { forward: deps, inverse: deps },
      forward: { kind: 'annotation-create', workspaceId: h.source.workspaceId, paperId: payloadPaper, input },
      inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
    }
  })
}

/** [批二 C11] 保留成员换形：删除边界样本单元载荷=edge-label（expected=调用方实行的
 *  冻结业务形状；原 nodeMovePayload 随 W3 载荷退役删除）。 */
export function edgeLabelPayload(folderId: string, row: LineageEdge, label: string) {
  return { kind: 'edge-label' as const, workspaceId: WS, folderId, edgeId: row.id, expected: lineageEdgeStateOf(row), label }
}

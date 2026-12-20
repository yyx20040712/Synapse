/**
 * [W12-E2 02c] 图域拖族真桥世界（计划 §5.4 行 321-322 落地面共享装配单源——
 * 真库/真 W1 协调器/七法隔离桥桩；lineage adapter 单域）。拖族五件的落位写
 * 已迁课题链（store.reorderMonthSlots 冻结→lane.reroute）——落库/撤重观察点
 * =桥 submit 记录与 repo 实读，B8 patchNode 桩仅供保留面（moveNode/排队格）。
 * 顺序契约（api-client-mock 同款）：依赖本件的测试先 import 本件、后 import
 * 被测模块。
 */
import { vi } from 'vitest'
// [W12-E2 02c] 隔离构建宏桩（测试构建无 define 注入——w9-edge-scope-fixture 同款；
// 逆向面 topic-reverse-top 的 active 判读需要真值——桥/后端已由本世界真实装配）
vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase, type SqliteDb } from '../../../src/main/db/connection'
import { migrate } from '../../../src/main/db/migrate'
import { createRepos } from '../../../src/main/db/repos'
import { seedFolder, seedPaper } from '../../utils/lineage-history-db'
import { createLineageTopicAdapter } from '../../../src/main/services/history/lineage-topic-adapter'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import { topicHistoryResponseSchema, topicHistorySnapshotSchema } from '../../../src/shared/history/topic-isolation-surface'
import type { LineageGraphRes } from '../../../src/shared/ipc/schemas'
import type { LineageEdge, LineageNode } from '../../../src/shared/models/lineage'
import { defaultLineTypeNames } from '../../../src/shared/models/lineage'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { lineagePageMounted, lineagePageUnmounted } from '../../../src/renderer/features/lineage/lineage-page-presence'
import { configureReaderHistoryBackend, resetReaderHistoryBackendForTests, setReaderHistoryWorkspaceId } from '../../../src/renderer/shared/history/reader-history-backend'
import { resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { runGlobalHistory, resetGlobalHistoryCommandForTests } from '../../../src/renderer/app/topic-history/global-history-command'
import { lineageGlobalHistoryPort } from '../../../src/renderer/features/lineage/lineage-global-history-port'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
// [T6.3-B 旧合约接线·B-fixture-3b] 局部真实主端两半：主端四字段核实＋live repos；
// renderer 半按本世界会话夹（remap 件='__main__'，常规拖族件=DRAG_FOLDER——
// papers/节点同夹）固定安装已核来源；showDragGraph 保持测试级投影激活不动。
import { resetFixtureFolder, installFixtureFolder, rendererFixtureFolderPorts } from '../../utils/renderer-fixture-folder'

export const DRAG_FOLDER = 'folder-drag'

export type DragSubmitRecord = { requestId: number; command?: string; direction?: 'undo' | 'redo'; originInstance?: string }

let root = ''
let worldFolder = DRAG_FOLDER
let db: SqliteDb
let repos: ReturnType<typeof createRepos>
let coordinator: ReturnType<typeof createTopicHistoryCoordinator>
let generation = ''
let holdSubmit = false
let releaseSubmit: (() => void) | null = null
const submitCalls: DragSubmitRecord[] = []

/** 真库直读口（个别件自种子非 world 常规节点时用）。 */
export const dragRepos = (): ReturnType<typeof createRepos> => repos
export const dragFolder = (): string => worldFolder

export const forwardSubmits = (): DragSubmitRecord[] => submitCalls.filter((c) => c.command !== undefined)
export const reverseSubmits = (): DragSubmitRecord[] => submitCalls.filter((c) => c.direction !== undefined)
export const requestIds = (): number[] => submitCalls.map((c) => c.requestId)
export const holdMain = (): void => { holdSubmit = true }
export const releaseMain = (): void => { holdSubmit = false; releaseSubmit!() }
export const snap = (): ReturnType<typeof coordinator.getSnapshot> => coordinator.getSnapshot(generation)
export const dbNode = (id: string): LineageNode | null => repos.lineageHistory.getNode(id)
export const dbEdge = (id: string): LineageEdge | null => repos.lineageHistory.getEdge(id)

/** 真库权威图响应（链尾和解 keyed 读真值面——api.lineage.graph 桩代理）。 */
export function dragGraphPayload(): LineageGraphRes {
  const graph = repos.lineage.listGraph()
  return {
    nodes: graph.nodes.map((n) => structuredClone(n)) as LineageNode[],
    edges: graph.edges.map((e) => structuredClone(e)) as LineageEdge[],
    floatingNotes: [],
    paperMetrics: {}, pubNos: {}, tagNames: {},
    lineTypeNames: repos.lineage.getLineTypeNames(lineageRegistry.activeFolder())
  }
}

/** 真桥世界装配（拖族通用）：真库+真协调器+桥桩（hold 旋钮=submitCalls；
 *  folder=会话与桥载荷的图身份——remap 件用 '__main__' 常规拖族件用缺省）。 */
export async function setupDragTopicWorld(opts?: { folder?: string }): Promise<void> {
  worldFolder = opts?.folder ?? DRAG_FOLDER
  resetLineageSessionsForTests()
  root = mkdtempSync(join(tmpdir(), 'w12-drag-'))
  db = openDatabase(join(root, 'test.db'))
  migrate(db)
  const exists = db.prepare('SELECT id FROM collections WHERE id = ?').get(worldFolder)
  if (exists === undefined) seedFolder(db, worldFolder, '拖族图') // 主图 '__main__' 由 migrate 预置
  seedPaper(db, 'pa', worldFolder)
  seedPaper(db, 'pb', worldFolder)
  repos = createRepos(db)
  submitCalls.length = 0
  holdSubmit = false
  releaseSubmit = null
  coordinator = createTopicHistoryCoordinator({
    domainAdapters: new Map([['lineage', createLineageTopicAdapter({ repos, currentWorkspaceId: () => 'default' })]]),
    withTransaction: <T,>(fn: () => T): T => repos.withTransaction(fn),
    ...rendererFixtureFolderPorts(repos)
  })
  generation = coordinator.newSession('default').sessionGeneration
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true as const, data: { workspaceId: 'default', acknowledgedRequestId: coordinator.getAcknowledgedRequestId(generation)!, snapshot: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(generation)) } }),
    submit: async (req) => {
      const r = req.request
      submitCalls.push('unit' in r
        ? { requestId: r.requestId, command: r.unit.command, originInstance: (r as { originInstance?: string }).originInstance }
        : { requestId: r.requestId, direction: (r as { direction?: 'undo' | 'redo' }).direction, originInstance: (r as { originInstance?: string }).originInstance })
      const send = async () => ({ ok: true as const, data: topicHistoryResponseSchema.parse(await coordinator.submit(req.generation, r)) })
      if (!holdSubmit) return await send()
      return await new Promise<Awaited<ReturnType<typeof send>>>((resolve) => { releaseSubmit = () => { void send().then(resolve) } })
    },
    snapshot: async (req) => ({ ok: true as const, data: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(req.generation)) }),
    acknowledge: async (req) => ({ ok: true as const, data: { ok: coordinator.acknowledgeThrough(req.generation, req.requestId) } }),
    cancel: async () => ({ ok: true as const, data: { generation: 'g', requestId: 1, status: 'cancelled' as const, currentGeneration: 'g', currentVersion: 0 } })
  }
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('default')
  resetTopicHistoryClientForTests()
  await window.apiHistoryIsolation.start()
  installFixtureFolder('default', generation, worldFolder)
  lineagePageMounted()
}

export function teardownDragTopicWorld(): void {
  resetLineageSessionsForTests()
  lineagePageUnmounted()
  resetGlobalHistoryCommandForTests()
  db.close()
  resetFixtureFolder()
  delete window.apiHistoryIsolation
  configureReaderHistoryBackend('off')
  resetTopicHistoryClientForTests()
  resetReaderHistoryBackendForTests()
  rmSync(root, { recursive: true, force: true })
}

/** 激活 folder 并把该图当前库态植入为 ready 活动会话（拖族投影基线）。 */
export function showDragGraph(nodes: LineageNode[], edges: LineageEdge[]): void {
  lineageRegistry.activate(worldFolder)
  useLineageStore.setState({
    nodes: nodes.map((n) => structuredClone(n)),
    edges: edges.map((e) => structuredClone(e)),
    floatingNotes: [],
    folderId: DRAG_FOLDER, status: 'ready', queue: [], undoStack: [], redoStack: [],
    saveStatus: 'clean', lastWriteError: null, lastWriteErrorSource: null, flushing: false, inflight: null,
    needsReload: false, unfinalized: false, editRevision: 0, staleHistory: null,
    lineTypeNames: defaultLineTypeNames()
  })
}

/** 真库节点种子（读图投影经 showDragGraph 再水化；一文献一节点守卫=每节点独享 paper 行）。 */
export function seedDragNode(id: string, slot: number | null, x: number | null, y: number | null): LineageNode {
  const paperId = `paper-${id}`
  const hasPaper = db.prepare('SELECT id FROM papers WHERE id = ?').get(paperId)
  if (hasPaper === undefined) seedPaper(db, paperId, worldFolder)
  repos.lineage.upsertNode({ id, paperId, title: `节点${id}`, year: 2022, month: 9, slot, folderId: worldFolder, x, y })
  return { id, paperId, title: `节点${id}`, year: 2022, x, y, month: 9, slot, folderId: worldFolder, createdAt: 't', updatedAt: 't' }
}

/** 真库边种子（independent-scope 撤销对象用——slot-reroute 帧外的已提交单元）。 */
export function seedDragEdge(id: string, from: string, to: string, label: string): LineageEdge {
  return repos.lineage.upsertEdge({ id, fromNode: from, toNode: to, label })
}

/** W8 键盘双向真实入口（全局命令+图端口；reader 端口=本世界静默桩）。 */
export function runDragKeyboard(direction: 'undo' | 'redo'): Promise<boolean> {
  const readerPort = {
    captureTabsRef: () => ({}),
    instanceIn: () => undefined,
    currentInstance: () => undefined,
    runFromTop: async () => false,
    reconcileUnresolved: async () => null
  }
  return runGlobalHistory(direction, { reader: readerPort, lineage: lineageGlobalHistoryPort })
}

/** 微任务轮转（写链/桥桩落定）。 */
export const dragSettle = async (turns = 12): Promise<void> => {
  for (let i = 0; i < turns; i++) await Promise.resolve()
}

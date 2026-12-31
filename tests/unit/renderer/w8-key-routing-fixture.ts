/**
 * [W8/S1 测试夹具] w8-history-key-routing.test.tsx 的装配单源（拆件申报：测试
 * 文件行数预算 ≤270，真库/真协调器/隔离桥桩与多 hook 挂载探针外移本件；断言全部
 * 留在测试文件，无弱化）。装配沿 w8-lineage-scope-fixture 先例（真 SQLite+真
 * W1 协调器+桥桩计数），差异件：
 * - [W12-E2 02d] HISTORY_ISOLATION_BUILD getter mock 与 isolationOn 切换器退役
 *   （产品档位门随 02d 逐位删除——键面唯一拥有者=App keymap，无档位分界可切）；
 * - finalize-coordinator 与 lineage-note-draft 只计数 mock（importOriginal 展开，
 *   其余导出原样）——lineage Ctrl+S 定稿单飞的可观察面；
 * - mountHooks 按传入次序挂载 App/reader/lineage 三个真实 hook 探针（挂载次序
 *   敏感性验收）；键面本身零 mock——计数只落在隔离桥与 store/actions 边界。
 * 顺序契约：测试文件必须先 import 本件、后 import 被测模块（api-client-mock 同款）。
 */
import { installCommandFolder } from './folder-command-fixture'
import { vi } from 'vitest'
import type * as finalizeModule from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import type * as noteDraftModule from '../../../src/renderer/features/lineage/lineage-note-draft'
import { act, createElement, type ReactElement } from 'react'
import { createRoot } from 'react-dom/client'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** [W12-E2 02c] 图域消费最小面：旧 IPC 桩读口（w11-g「旧 historyUnit/upsert=0」
 *  负锚）——导出取值函数见 makeApiStub 装配处（模块求值序=先工厂后被测模块
 *  契约不变）。 */

const finalizeCounter = vi.hoisted(() => ({ count: 0 }))
vi.mock('../../../src/renderer/app/topic-finalize/finalize-coordinator', async (importOriginal) => {
  const actual = await importOriginal<typeof finalizeModule>()
  return { ...actual, runTopicGlobalFinalize: () => { finalizeCounter.count += 1 } }
})
export const finalizeCount = (): number => finalizeCounter.count

const noteCounter = vi.hoisted(() => ({ commit: 0 }))
vi.mock('../../../src/renderer/features/lineage/lineage-note-draft', async (importOriginal) => {
  const actual = await importOriginal<typeof noteDraftModule>()
  return { ...actual, fireLineageNoteCommit: () => { noteCounter.commit += 1 } }
})
export const noteCommitCount = (): number => noteCounter.commit

import { makeApiStub } from '../../utils/api-client-mock'
import { createLineageHistoryUnitService } from '../../../src/main/services/lineage/lineage-history-unit.service'
import { toAppError, type AppError } from '../../../src/shared/app-error'
import type { LineageHistoryUnitReq, LineageHistoryUnitRes } from '../../../src/shared/ipc/lineage-history.schemas'
/** [W11-G 回炉 B2] B8 undo/redo 逆写面（main history-unit 真 service——setupW8Keys 装配）。 */
const historyUnitSvc: { current: ReturnType<typeof createLineageHistoryUnitService> | null } = { current: null }
const stubRef = makeApiStub({
  lineage: {
    graph: vi.fn(),
    patchNode: vi.fn(async () => ({ ok: true as const, data: { id: 'n-a', paperId: 'pa', title: 'A 图卡', year: 2026, month: 1, slot: 0, folderId: 'folder-a', x: 0, y: 0, createdAt: '', updatedAt: '' } })),
    // [W11-G 回炉 B2] upsertEdge 真写桩追加（B8 画边 flush 落库——B8 undo/redo
    // 逆写面经 main history-unit 需真实行在场，canned 返回会 missing 拒绝；追加
    // 面：既有消费零 upsertEdge 调用，行数账=w11-g-lineage-reader-off flush 面）。
    // 载荷映射=IPC 同构（from/to→fromNode/toNode、锚 wire 字符串反序列化——
    // src/main/ipc/lineage.ts:31-41 同形）
    upsertEdge: vi.fn(async (req: { id?: string; from: string; to: string; label?: string; dashed?: boolean; color?: string; via?: Array<{ x: number; y: number }> | null; fromAnchor?: unknown; toAnchor?: unknown }) => {
      await Promise.resolve()
      const row = repos.lineage.upsertEdge({
        id: req.id,
        fromNode: req.from,
        toNode: req.to,
        label: req.label ?? '',
        dashed: req.dashed === true,
        color: req.color,
        via: Array.isArray(req.via) ? req.via : null,
        // 锚 wire 形=对象（lineageUpsertEdgeReqSchema 沿 lineageEdgeUpsertSchema——
        // 非字符串；直传 repo，null=未钉定）
        fromAnchor: (req.fromAnchor ?? null) as never,
        toAnchor: (req.toAnchor ?? null) as never
      })
      return { ok: true as const, data: row }
    }),
    // [W11-G 回炉 B2] historyUnit 真链（Req→真 service→Res/Error；错误折叠=ipc/register
    // 同一 toAppError——lineage-history-stale-fixture wireRealChain 同构；域守卫/指纹/
    // 恢复时戳全在真 service，本桩只承载传输）
    historyUnit: vi.fn(async (req: LineageHistoryUnitReq): Promise<{ ok: true; data: LineageHistoryUnitRes } | { ok: false; error: AppError }> => {
      const svc = historyUnitSvc.current
      if (svc === null) return { ok: false as const, error: toAppError(new Error('history-unit service 未装配')) }
      try {
        return { ok: true as const, data: svc.unit(req) }
      } catch (e) {
        return { ok: false as const, error: toAppError(e) }
      }
    })
  }
})
/** [W12-E2 02c] 旧 IPC 桩读口（w11-g「旧 historyUnit/upsert=0」负锚）。 */
export const stubApi = (): typeof stubRef => stubRef
import { openDatabase, type SqliteDb } from '../../../src/main/db/connection'
import { migrate } from '../../../src/main/db/migrate'
import { createRepos } from '../../../src/main/db/repos'
import { seedFolder, seedPaper } from '../../utils/lineage-history-db'
import { createReaderTopicAdapter } from '../../../src/main/services/history/reader-topic-adapter'
import { createLineageTopicAdapter } from '../../../src/main/services/history/lineage-topic-adapter'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import { topicHistoryResponseSchema, topicHistorySnapshotSchema } from '../../../src/shared/history/topic-isolation-surface'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { lineagePageMounted, lineagePageUnmounted } from '../../../src/renderer/features/lineage/lineage-page-presence'
import { configureReaderHistoryBackend, resetReaderHistoryBackendForTests, setReaderHistoryWorkspaceId } from '../../../src/renderer/shared/history/reader-history-backend'
import { prepareTopicAnnotationCreate, resetTopicHistoryClientForTests, submitPreparedTopicAnnotationCreate } from '../../../src/renderer/shared/history/topic-history-client'
import { resetReaderReverseForTests } from '../../../src/renderer/features/reader/state/topic-reader-reverse'
import { resetGlobalHistoryCommandForTests } from '../../../src/renderer/app/topic-history/global-history-command'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { bindHistoryReader } from './reader-entry-fixture'
import { makeTab } from '../../utils/factories'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import { unregisterKeymap } from '../../../src/renderer/shared/keymap'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
// [T6.3-B 旧合约接线·B-fixture-3b] 主端半：四字段核实＋live repos 读口（renderer
// 半已由本件 installCommandFolder 经真实 store 公布通道安装已核 FOLDER_A 夹）。
import { rendererFixtureFolderPorts } from '../../utils/renderer-fixture-folder'
import { useGlobalHistoryShortcuts } from '../../../src/renderer/app/topic-history/global-history-shortcuts'
import { useReaderShortcuts } from '../../../src/renderer/features/reader/view/ReaderShortcuts'
import { useLineageHistoryShortcuts } from '../../../src/renderer/features/lineage/use-lineage-history-shortcuts'
import type { FloatingNote, LineageEdge, LineageNode } from '../../../src/shared/models/lineage'
import type { Annotation } from '../../../src/shared/models/annotation'

export const FOLDER_A = 'folder-a'
;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true // mountHooks act 语义（既有先例同款）
const ANNOTATION = { page: 0, kind: 'highlight' as const, color: 'yellow' as const, quoteText: 'W8 键面路由用例引文', prefixText: '', suffixText: '', startOffset: 0, endOffset: 1, rects: [], comment: '' }
export type SubmitRecord = { requestId: number; command?: string; direction?: 'undo' | 'redo'; originInstance?: string }

let root = ''
let releaseReaderEntry: () => void
let db!: SqliteDb
let repos!: ReturnType<typeof createRepos>
let coordinator!: ReturnType<typeof createTopicHistoryCoordinator>
let generation = ''
let snapshotCalls = 0
let startCalls = 0
const submitCalls: SubmitRecord[] = []

export const submitCount = (): number => submitCalls.length
export const submitDelta = (before: number): number => submitCalls.length - before
export const reverseSubmits = (): SubmitRecord[] => submitCalls.filter((c) => c.direction !== undefined)
/** [W12-E2 02c] 图域消费最小面：正向单元提交（w11-g 真画边/撤重的恰一提交断言）。 */
export const unitSubmits = (): SubmitRecord[] => submitCalls.filter((c) => c.command !== undefined)
export const snapshotCount = (): number => snapshotCalls
export const snapshotDelta = (before: number): number => snapshotCalls - before
/** [W12-E2 02c] 课题栈快照读口（w11-g「版本/两侧正确」断言面）。 */
export const snap = (): ReturnType<typeof coordinator.getSnapshot> => coordinator.getSnapshot(generation)
export const startCount = (): number => startCalls
export const startDelta = (before: number): number => startCalls - before

export const readerActions = {
  prevPage: vi.fn(), nextPage: vi.fn(), spaceScroll: vi.fn(), zoomStep: vi.fn(),
  undo: vi.fn(), redo: vi.fn(), save: vi.fn()
}

export async function setupW8Keys(): Promise<void> {
  finalizeCounter.count = 0
  noteCounter.commit = 0
  resetLineageSessionsForTests()
  root = mkdtempSync(join(tmpdir(), 'w8-key-'))
  db = openDatabase(join(root, 'test.db')); migrate(db)
  seedFolder(db, FOLDER_A, '图 A'); seedPaper(db, 'pa', FOLDER_A); seedPaper(db, 'q', FOLDER_A)
  repos = createRepos(db)
  repos.lineage.upsertNode({ id: 'n-a', paperId: 'pa', title: 'A 图卡', year: 2026, month: 1, slot: 0, folderId: FOLDER_A, x: 1, y: 2 })
  snapshotCalls = 0; startCalls = 0; submitCalls.length = 0
  coordinator = createTopicHistoryCoordinator({
    domainAdapters: new Map([
      ['reader', createReaderTopicAdapter({ repos, currentWorkspaceId: () => 'default' })],
      ['lineage', createLineageTopicAdapter({ repos, currentWorkspaceId: () => 'default' })]
    ]),
    withTransaction: <T,>(fn: () => T): T => repos.withTransaction(fn),
    ...rendererFixtureFolderPorts(repos)
  })
  generation = coordinator.newSession('default').sessionGeneration
  releaseReaderEntry = bindHistoryReader(db, generation, FOLDER_A)
  historyUnitSvc.current = createLineageHistoryUnitService({
    historyRepo: repos.lineageHistory,
    meta: repos.lineage,
    listGraph: () => repos.lineage.listGraph(),
    folderExists: (id) => repos.folders.findById(id) !== null,
    paperExists: (id) => repos.papers.findById(id) !== null,
    paperFolderIdOf: (id) => repos.papers.folderIdOf(id),
    withTransaction: repos.withTransaction
  })
  window.apiHistoryIsolation = {
    start: async () => {
      startCalls += 1
      return { ok: true as const, data: { workspaceId: 'default', acknowledgedRequestId: coordinator.getAcknowledgedRequestId(generation)!, snapshot: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(generation)) } }
    },
    submit: async (req) => {
      submitCalls.push('direction' in req.request
        ? { requestId: req.request.requestId, direction: req.request.direction, originInstance: req.request.originInstance }
        : { requestId: req.request.requestId, command: (req.request as { unit?: { command: string } }).unit?.command, originInstance: (req.request as { originInstance?: string }).originInstance })
      return { ok: true as const, data: topicHistoryResponseSchema.parse(await coordinator.submit(req.generation, req.request)) }
    },
    snapshot: async (req) => {
      snapshotCalls += 1
      return { ok: true as const, data: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(req.generation)) }
    },
    acknowledge: async (req) => ({ ok: true as const, data: { ok: coordinator.acknowledgeThrough(req.generation, req.requestId) } }),
    cancel: async () => ({ ok: true as const, data: { generation: 'g', requestId: 1, status: 'cancelled' as const, currentGeneration: 'g', currentVersion: 0 } })
  }
  configureReaderHistoryBackend('reader')
  resetTopicHistoryClientForTests()
  resetTabLanes()
  setReaderHistoryWorkspaceId('default')
  await window.apiHistoryIsolation.start()
  installCommandFolder('default', generation, FOLDER_A)
  lineagePageMounted()
}

export function teardownW8Keys(): void {
  unregisterKeymap('topic-history-global')
  unregisterKeymap('reader-shortcuts')
  resetLineageSessionsForTests()
  lineagePageUnmounted()
  historyUnitSvc.current = null
  releaseReaderEntry()
  db.close()
  delete window.apiHistoryIsolation
  configureReaderHistoryBackend('off')
  resetTopicHistoryClientForTests()
  resetReaderHistoryBackendForTests()
  resetReaderReverseForTests()
  resetGlobalHistoryCommandForTests()
  resetTabLanes()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  Object.values(readerActions).forEach((fn) => fn.mockClear())
  rmSync(root, { recursive: true, force: true })
}

/** 库/设置页模拟：图页边界卸载（R12——无可见本图的界面对图顶零写拒绝）。 */
export function leaveLineagePage(): void {
  lineagePageUnmounted()
}

/** 缺桥模拟（隔离构建但 preload 桥缺失——路由档位与常规构建同面）。 */
export function dropBridge(): void {
  delete window.apiHistoryIsolation
}

const dbNode = (id: string): LineageNode =>
  repos.lineage.listGraph().nodes.find((n) => n.id === id)!
/** [W12-E2 02c] 边行实读导出（w11-g 正格「同 ID/标签 store 与 DB 对翻」断言面）。 */
export const dbEdge = (id: string): LineageEdge | null => repos.lineageHistory.getEdge(id) ?? null

/** 激活 folder 并把该图当前库态植入为 ready 活动会话（w8-lineage-scope 同型；
 * 投影恒单卡 n-a 零边——见 seedSecondNode 头注的零扰动契约）。 */
export function show(folderId: string): void {
  installCommandFolder('default', generation, folderId)
  lineageRegistry.activate(folderId)
  useLineageStore.setState({
    nodes: [structuredClone(dbNode('n-a'))], edges: [], folderId, status: 'ready',
    queue: [], undoStack: [], redoStack: [], saveStatus: 'clean', lastWriteError: null, lastWriteErrorSource: null,
    flushing: false, inflight: null, unfinalized: false, editRevision: 0, needsReload: false
  })
}

/** [批二 §3.3] 正向隔离边改名建图顶（保留成员手势——isolatedEdge 同链；写链串行
 *  ——save 等隔离改名 submit 落定后再返回）。原 forwardMove（node-move 专口正向）随
 *  W3 载荷退役删除。e-a 边行与第二卡惰性种入本入口：共享 setup/show 保持零边契约
 * ——w11-g 的 B8 画边（n-a→n-b）依赖空 store pair 与 DB UNIQUE(from_node,to_node)
 * 不撞种子行（批二首版把种入放 setup曾 使该件 3 例红，见 batch2 偏离申报）。 */
export async function forwardEdgeLabel(folderId: string, label: string): Promise<void> {
  seedSecondNode()
  repos.lineage.upsertEdge({ id: 'e-a', fromNode: 'n-a', toNode: 'n-b', label: '边A' })
  show(folderId)
  useLineageStore.setState({ edges: [structuredClone(dbEdge('e-a')!)] })
  useLineageStore.getState().editManualEdgeLabel('e-a', label)
  await useLineageStore.getState().save()
}

/** [W11-G 回炉 B2] 第二卡种子追加（R7 画边 B8 flush 的 FK 端点面——lineage_edges
 *  to_node FK 需 n-b 行在场；既有消费零调用，show() 投影仍恒单卡 n-a 零扰动）。 */
export function seedSecondNode(): void {
  repos.lineage.upsertNode({ id: 'n-b', paperId: 'q', title: 'B 图卡', year: 2026, month: 1, slot: 1, folderId: FOLDER_A, x: 3, y: 4 })
}

/** 隔离档 reader 页操练前置：seed reader tab 并正向建一篇注（课题顶=annotation-create）。 */
export async function publishedReaderTop(): Promise<void> {
  seedReaderTab('q', 'inst-q')
  const prepared = await prepareTopicAnnotationCreate({ workspaceId: 'default', paperId: 'q', originInstance: 'inst-q', annotation: ANNOTATION })
  if (!prepared.done) throw new Error('create 准备失败')
  await submitPreparedTopicAnnotationCreate(prepared.prepared)
}

export function seedReaderTab(paperId: string, instanceId: string): void {
  useReaderStore.setState({ tabs: { [paperId]: makeTab(paperId, { folderId: FOLDER_A, instanceId }) }, order: [paperId], activeId: paperId })
}

export type ProbeHook = 'app' | 'reader' | 'lineage'
function AppProbe(): null { useGlobalHistoryShortcuts(); return null }
function ReaderProbe(): null { useReaderShortcuts(readerActions); return null }
function LineageProbe(): null { useLineageHistoryShortcuts(); return null }

/** 按传入次序挂载真实 hook 探针（挂载次序敏感性验收）；返回成对卸载句柄。 */
export function mountHooks(order: ProbeHook[]): () => void {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const reactRoot = createRoot(host)
  const probeFor = (name: ProbeHook): ReactElement =>
    name === 'app' ? createElement(AppProbe) : name === 'reader' ? createElement(ReaderProbe) : createElement(LineageProbe)
  act(() => { reactRoot.render(createElement('div', null, ...order.map(probeFor))) })
  return () => {
    act(() => { reactRoot.unmount() })
    host.remove()
  }
}

/** 真实 keydown（bubbles 到 document——keymap 与域监听的真实消费路径）。 */
export function pressKey(target: EventTarget, init: KeyboardEventInit): KeyboardEvent {
  const ev = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
  target.dispatchEvent(ev)
  return ev
}

/** 落定键盘触发的 fire-and-forget 异步链（桥桩全为立即 resolve 的微任务）。 */
export const settle = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0) })

/** lineage B8 入口计数桩（store 方法边界——键面与监听本体零 mock）。 */
export function spyLineageHistory(): {
  undo: ReturnType<typeof vi.spyOn>; redo: ReturnType<typeof vi.spyOn>; save: ReturnType<typeof vi.spyOn>; restore(): void
} {
  const state = useLineageStore.getState() as unknown as Record<string, (...args: unknown[]) => unknown>
  const undo = vi.spyOn(state, 'undo').mockImplementation(() => undefined)
  const redo = vi.spyOn(state, 'redo').mockImplementation(() => undefined)
  const save = vi.spyOn(state, 'saveActiveFolder').mockImplementation(() => undefined)
  return { undo, redo, save, restore: () => { undo.mockRestore(); redo.mockRestore(); save.mockRestore() } }
}

// ── [W12-E3 批01b ALLTYPES] 窄只读查询/按需种子（e3-impl-plan §5.2；既有消费面零改动）──
/** 节点行实读（history repo 同读口——store↔SQLite 中间态互证） */
export const dbNodeRow = (id: string): LineageNode | null => repos.lineageHistory.getNode(id)
/** 悬浮笔记行实读（history repo 同读口——W1 单元结算面同源） */
export const dbNoteRow = (id: string): FloatingNote | null => repos.lineageHistory.getFloatingNote(id)
export const dbNoteRows = (): FloatingNote[] => repos.floatingNotes.listAll()
/** 注解行实读（Test B reader 域实体核对） */
export const dbAnnotationRow = (id: string): Annotation | null => repos.annotations.findById(id)
/** 注解行集实读（Test B「同注解 comment 保存」目标行定位） */
export const dbAnnotationRowsOf = (paperId: string): Annotation[] => repos.annotations.listByPaper(paperId)
/** 色行名 meta 行实读（键=lineTypeNamesKey(folderId) 同字面量——w9-edge-scope 查询模式） */
export const dbLineTypeNamesMeta = (folderId: string): string[] | null => {
  const row = db.prepare('SELECT value FROM lineage_graph_meta WHERE key = ?').get(`lineTypeNames:${folderId}`) as { value: string } | undefined
  return row === undefined ? null : (JSON.parse(row.value) as string[])
}
/** ALLTYPES 种子：第二/三卡（各携本夹文献——INV-88 节点归属＝文献归属，undo
 *  恢复核验必过）＋独立空端点（paperId=null）＋预置边 e-seed(c→e)——
 *  edge-reconnect 合法空对与 remove-node 可复原邻接见证的种子面 */
export function seedGraphFamily(): void {
  db.prepare(
    `INSERT OR IGNORE INTO papers (id, file_ref, sha256, title, added_at, updated_at, folder_id)
     VALUES ('pc', 'f/pc.pdf', 'sha-pc', '文献pc', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', ?)`
  ).run(FOLDER_A)
  db.prepare(
    `INSERT OR IGNORE INTO papers (id, file_ref, sha256, title, added_at, updated_at, folder_id)
     VALUES ('pb', 'f/pb.pdf', 'sha-pb', '文献pb', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', ?)`
  ).run(FOLDER_A)
  repos.lineage.upsertNode({ id: 'n-b', paperId: 'pb', title: 'B 图卡', year: 2026, month: 1, slot: 1, folderId: FOLDER_A, x: 3, y: 4 })
  repos.lineage.upsertNode({ id: 'n-c', paperId: 'pc', title: 'C 图卡', year: 2026, month: 1, slot: 2, folderId: FOLDER_A, x: 5, y: 6 })
  repos.lineage.upsertNode({ id: 'n-e', paperId: null, title: '空端点', year: 2026, month: 1, slot: 3, folderId: FOLDER_A, x: 7, y: 8 })
  repos.lineage.upsertEdge({ id: 'e-seed', fromNode: 'n-c', toNode: 'n-e', label: '种子边' })
}
/** 活动图整幅再水化（w9-edge-scope show 同型——nodes/edges/notes/names 全投影） */
export function showGraph(folderId: string): void {
  installCommandFolder('default', generation, folderId)
  lineageRegistry.activate(folderId)
  const nodes = repos.lineage.listGraph().nodes.filter((n) => n.folderId === folderId)
  useLineageStore.setState({
    nodes: nodes.map((n) => structuredClone(n)) as LineageNode[],
    edges: repos.lineage.listGraph().edges.map((e) => structuredClone(e)) as LineageEdge[],
    floatingNotes: repos.floatingNotes.listByFolder(folderId).map((n) => structuredClone(n)),
    folderId, status: 'ready', queue: [], undoStack: [], redoStack: [], saveStatus: 'clean',
    lastWriteError: null, lastWriteErrorSource: null, flushing: false, inflight: null, unfinalized: false,
    editRevision: 0, needsReload: false,
    lineTypeNames: repos.lineage.getLineTypeNames(folderId)
  })
}
/** 注解行种子（真实库行——Test B reader 域 comment 写目标；store 造行路径已删） */
export function seedAnnotationRow(paperId: string, comment: string): Annotation {
  return repos.annotations.insert(paperId, {
    page: 0, kind: 'highlight', color: 'yellow', quoteText: 'ALLTYPES 引文',
    prefixText: '', suffixText: '', startOffset: 0, endOffset: 1, rects: [], comment
  })
}

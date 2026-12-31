/**
 * [Task 4 T8]（[V02b] 最简业务语义）作用域过期测试夹具单源（真实 SQLite＋真实
 * W3/W2 适配器＋真实协调器装配；请求构造、reader 关页边界请求与内部 typed
 * graph evict cause）。消费=topic-recovery-eviction.test.ts。
 *
 * 图域恢复替换公开边界随磁盘恢复载入退役（R23）：公开作用域边界请求只剩 reader
 * 关页（H），因此图域匹配由测试直接向协调器内部 `evict` 传入类型化 graph 键
 * cause 验证；不伪造旧图 RPC，也不在共享请求 schema 外扩第二域。
 * [V02b] 混合存量史不再经目标会话跨夹写（生产写前归属核拒绝，旧两夹混写前提
 * 退役）：正常路径=固定 F 夹经目标协调器真实提交/撤销建史；旁夹反例=固定 G 夹
 * 在独立旁夹会话（settled-history-fixture 单源，共用 helper 不修改）真实提交、
 * 撤销——单元带原来源实例与事务内可信依赖——再整批插入目标代栈，不经目标
 * 会话跨夹写。请求构造一律随 h.source() 携带最近安装代来源（startSession 后
 * 才可构造；跨会话场景先重新 startSession）。
 */
import { expect } from 'vitest'
import { fixtureFolderPorts, fixtureSource } from '../../utils/history-folder-fixture'
import { createPeerHistory, insertPeerHistory } from '../../utils/settled-history-fixture'
import { makeLineageDb, seedPaper } from '../../utils/lineage-history-db'
import { createReaderTopicAdapter } from '../../../src/main/services/history/reader-topic-adapter'
import { createLineageTopicAdapter } from '../../../src/main/services/history/lineage-topic-adapter'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import type { EvictionCause } from '../../../src/main/services/history/topic-history-eviction'
import { singleKindKey } from '../../../src/shared/history/topic-entity-deps'
import type { TopicScopeBoundaryRequest } from '../../../src/shared/history/topic-scope-boundary'
import type { TopicHistoryDomainAdapter, TopicHistoryRequest, TopicHistoryUnit } from '../../../src/shared/history/topic-contract'
import { lineageEdgeStateOf } from '../../../src/shared/history/lineage-edge-contract'

export const WS = 'default'
export const F = '__main__'
export const G = 'folder-other'
const annInput = {
  page: 0, kind: 'highlight' as const, color: 'yellow', quoteText: 'W7c 锚',
  prefixText: '', suffixText: '', startOffset: 0, endOffset: 1,
  rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }], comment: ''
}

export function makeHarness() {
  const { db, repos } = makeLineageDb()
  seedPaper(db, 'p-f')
  seedPaper(db, 'p-g')
  const nF1 = repos.lineage.upsertNode({ id: 'n-f1', paperId: 'p-f', title: '目标甲', year: 2026, month: 1, slot: 0, x: 1, y: 1 })
  const nF2 = repos.lineage.upsertNode({ id: 'n-f2', paperId: null, title: '目标乙', year: 2026, month: 1, slot: 0, x: 2, y: 2 })
  const nG1 = repos.lineage.upsertNode({ id: 'n-g1', paperId: 'p-g', title: '旁图甲', year: 2026, month: 1, slot: 0, x: 3, y: 3 })
  const nG2 = repos.lineage.upsertNode({ id: 'n-g2', paperId: null, title: '旁图乙', year: 2026, month: 1, slot: 0, x: 4, y: 4 })
  // [批二 C5] 保留成员换形备种：两图各一实边（edge-label 正向样本的 expected 载体）
  repos.lineage.upsertEdge({ id: 'e-f', fromNode: nF1.id, toNode: nF2.id, label: '名F' })
  repos.lineage.upsertEdge({ id: 'e-g', fromNode: nG1.id, toNode: nG2.id, label: '名G' })
  // 旁图节点归属真实第二图（upsertNode 缺省入主图——按 adapter 既有先例改归属）
  db.prepare('INSERT INTO collections (id, name, position) VALUES (?, ?, 0)').run(G, '旁图')
  repos.papers.setFolderId('p-g', G) // INV-88：旁图文献与绑定节点归属同一文件夹
  db.prepare('UPDATE lineage_nodes SET folder_id = ? WHERE id IN (?, ?)').run(G, 'n-g1', 'n-g2')
  const adapters = new Map<TopicHistoryUnit['domain'], TopicHistoryDomainAdapter>([
    ['reader', createReaderTopicAdapter({ repos, currentWorkspaceId: () => WS })],
    ['lineage', createLineageTopicAdapter({ repos, currentWorkspaceId: () => WS })]
  ])
  // [T6.3] 每次真实换代后重建主图夹来源；图命令声明的 folderId 不是授权依据。
  let current: ReturnType<typeof fixtureSource> | undefined
  function source() {
    if (!current) throw new Error('尚未建立历史会话')
    return current
  }
  const coordinator = createTopicHistoryCoordinator({
    ...fixtureFolderPorts(repos, source),
    processEpoch: 'w7c-epoch',
    domainAdapters: adapters,
    withTransaction: <T>(fn: () => T): T => repos.withTransaction(fn)
  })
  function startSession(): string {
    const { sessionGeneration } = coordinator.newSession(WS)
    current = fixtureSource(WS, sessionGeneration, F)
    return sessionGeneration
  }
  return { db, repos, coordinator, startSession, source, nodes: { nF1, nF2, nG1, nG2 } }
}

/** [V02b] 单元构造单源（旁夹结算与目标请求共用同形；pending 逆side=main 结算
 *  面重建）：图=edge-label（expected=构造时刻该边行的冻结业务形状——真协调器
 *  件逐字语义比对），reader=annotation-create。 */
function edgeLabelUnit(h: Harness, unitId: string, edgeId: string, folderId: string, label: string): TopicHistoryUnit {
  const expected = lineageEdgeStateOf(h.repos.lineageHistory.getEdge(edgeId)!)
  return {
    unitId, domain: 'lineage', command: 'edge-label', scopeId: [folderId],
    forward: { kind: 'edge-label', workspaceId: WS, folderId, edgeId, expected, label },
    inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
  }
}

function annotationUnit(unitId: string, paperId: string): TopicHistoryUnit {
  return {
    unitId, domain: 'reader', command: 'annotation-create', scopeId: [paperId],
    forward: { kind: 'annotation-create', workspaceId: WS, paperId, input: annInput },
    inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
  }
}

/** [批二 C5] 保留成员换形：探针请求=edge-label 正向成员（原 moveReq 随 W3
 *  载荷退役删除；单元形状单源=edgeLabelUnit）。 */
export function labelReq(h: Harness, requestId: number, edgeId: string, folderId: string, label: string, originInstance: string): TopicHistoryRequest {
  return {
    requestId,
    originInstance,
    source: h.source(),
    unit: edgeLabelUnit(h, `el-${edgeId}-${requestId}`, edgeId, folderId, label)
  }
}

export function annotationReq(h: Harness, requestId: number, paperId: string, originInstance: string): TopicHistoryRequest {
  return {
    requestId,
    originInstance,
    source: h.source(),
    unit: annotationUnit(`an-${paperId}-${requestId}`, paperId)
  }
}

export function undoReq(h: Harness, requestId: number, expectedUnitId: string, expectedHistoryVersion: number, originInstance: string): TopicHistoryRequest {
  return { requestId, direction: 'undo' as const, expectedUnitId, expectedHistoryVersion, originInstance, source: h.source() }
}

/** reader 关页真实边界请求（共享 schema 唯一域成员；scopeId=paperId、
 *  closedInstance=已关闭 tab 实例）。 */
export function readerBoundary(
  sessionGeneration: string,
  paperId: string,
  closedInstance: string,
  overrides: Partial<TopicScopeBoundaryRequest> = {}
): TopicScopeBoundaryRequest {
  return {
    workspaceId: WS,
    sessionGeneration,
    domain: 'reader',
    scopeId: paperId,
    closedInstance,
    boundaryId: 'b-reader',
    ...overrides
  }
}

/** 内部 typed graph evict cause：公开请求不再承载图域，测试直接喂协调器 evict，
 *  以类型化 graph 键（graph=folderId）＋来源实例等值验证 lineage 域匹配。 */
export function graphEvictCause(folderId: string, closedInstance: string): EvictionCause {
  return {
    kind: 'expire-scope',
    domain: 'lineage',
    keys: [singleKindKey('graph', folderId)],
    closedInstance
  }
}

/** 协调器装配句柄类型（测试文件断言面引用）。 */
export type Harness = ReturnType<typeof makeHarness>

/** [V02b] 真实 F 单夹建史：目标图与同夹 reader 各一 past 一 future——全部经
 *  目标协调器真实提交/撤销（图实例=gen-f-old、reader 实例=tab-same-folder）。
 *  请求号 1..6 连续每号恰提交一次：终态版本=6；被撤两件沿用原 unitId 入
 *  future 顶。库端态：e-f 改名回 改F1、p-f 恰一条批注。 */
export async function seedSingleFolderStack(h: Harness, generation: string): Promise<void> {
  const expectCommit = async (req: TopicHistoryRequest): Promise<void> => {
    expect(await h.coordinator.submit(generation, req)).toMatchObject({ status: 'committed' })
  }
  await expectCommit(labelReq(h, 1, 'e-f', F, '改F1', 'gen-f-old')) // 甲图 past（端态 改F1）
  await expectCommit(annotationReq(h, 2, 'p-f', 'tab-same-folder')) // 同夹 reader past
  await expectCommit(labelReq(h, 3, 'e-f', F, '改F2', 'gen-f-old')) // 甲图再改名
  await expectCommit(annotationReq(h, 4, 'p-f', 'tab-same-folder')) // 同夹 reader 再建
  await expectCommit(undoReq(h, 5, 'an-p-f-4', 4, 'tab-same-folder')) // reader future
  await expectCommit(undoReq(h, 6, 'el-e-f-3', 5, 'gen-f-old')) // 甲图 future（顶）
}

/** [V02b] 混合存量史=单夹建史＋固定 G 夹旁会话真实结算插入：旁夹在其自身会话
 *  真实提交、撤销（G 图与旁篇 reader 各一 past 一 future、带原实例依赖；旁夹
 *  请求号自 1 起记其私账），再整批插入目标代栈——past 接在 F 单夹史之后、
 *  future 置顶（原顺序原件；目标版本不加号）。不经目标会话跨夹写。 */
export async function seedMixedStackViaPeer(h: Harness, generation: string): Promise<void> {
  await seedSingleFolderStack(h, generation)
  const peer = createPeerHistory(h.repos, WS, G)
  await peer.forward(edgeLabelUnit(h, 'el-e-g-1', 'e-g', G, '改G1'), 'gen-g') // 旁图 past
  await peer.forward(annotationUnit('an-p-g-2', 'p-g'), 'tab-other') // 旁篇 reader past
  await peer.forward(edgeLabelUnit(h, 'el-e-g-3', 'e-g', G, '改G2'), 'gen-g')
  await peer.forward(annotationUnit('an-p-g-4', 'p-g'), 'tab-other')
  await peer.undo() // an-p-g-4 → future
  await peer.undo() // el-e-g-3 → future 顶
  insertPeerHistory(h.coordinator, generation, peer)
}

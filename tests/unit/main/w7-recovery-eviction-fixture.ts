/**
 * W7c 恢复替换过期测试夹具单源（真实 SQLite＋真实 W3/W2 适配器＋真实协调器
 * 装配；请求构造与建置栈 seedStack）。消费=topic-recovery-eviction.test.ts。
 */
/**
 * W7c 恢复替换作用域过期测试（真实 SQLite＋真实 W3 两图位移＋真实 W2 reader
 * ＋真实边界服务与协调器直连）。覆盖（计划独立验收清单）：边界只清目标图
 * lineage 域双侧（目标=活动/非活动共用同一主侧匹配面——栈位两侧夹杂）、其他
 * 图两侧顺序原样、同夹 reader 历史/批注全保留（W1 域限定）、其他 scope 水线
 * 与目标水线、课题 generation 不动、版本推进一次、剩余真实顶可继续执行；
 * 等值匹配不误清同图新会话（结算面登记 sourceInstance；旧代迟到正/逆意图
 * 零 SQL）；同 boundaryId 重复幂等返原终态不删后来新单元；未提交/旧代/
 * historyFault 零清；课题重建后 F 新动作可撤。grant 摘除与匹配算法由 G 的
 * topic-history-eviction 测试承载（同算法共用，W3 路径无 remount 资格源）。
 */
import { expect } from 'vitest'
import { makeLineageDb, seedPaper } from '../../utils/lineage-history-db'
import { createReaderTopicAdapter } from '../../../src/main/services/history/reader-topic-adapter'
import { createLineageTopicAdapter } from '../../../src/main/services/history/lineage-topic-adapter'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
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
  db.prepare('UPDATE lineage_nodes SET folder_id = ? WHERE id IN (?, ?)').run(G, 'n-g1', 'n-g2')
  const adapters = new Map<TopicHistoryUnit['domain'], TopicHistoryDomainAdapter>([
    ['reader', createReaderTopicAdapter({ repos, currentWorkspaceId: () => WS })],
    ['lineage', createLineageTopicAdapter({ repos, currentWorkspaceId: () => WS })]
  ])
  const coordinator = createTopicHistoryCoordinator({
    processEpoch: 'w7c-epoch',
    domainAdapters: adapters,
    withTransaction: <T>(fn: () => T): T => repos.withTransaction(fn)
  })
  return { db, repos, coordinator, nodes: { nF1, nF2, nG1, nG2 } }
}

/** [批二 C5] 保留成员换形：探针单元构造=edge-label（expected=构造时刻该边行的冻结
 *  业务形状——真协调器件逐字语义比对；原 moveReq 随 W3 载荷退役删除）。 */
export function labelReq(h: Harness, requestId: number, edgeId: string, folderId: string, label: string, originInstance: string): TopicHistoryRequest {
  const expected = lineageEdgeStateOf(h.repos.lineageHistory.getEdge(edgeId)!)
  return {
    requestId,
    originInstance,
    unit: {
      unitId: `el-${edgeId}-${requestId}`, domain: 'lineage', command: 'edge-label', scopeId: [folderId],
      forward: { kind: 'edge-label', workspaceId: WS, folderId, edgeId, expected, label },
      inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
    }
  }
}

export function annotationReq(requestId: number, paperId: string, originInstance: string): TopicHistoryRequest {
  return {
    requestId,
    originInstance,
    unit: {
      unitId: `an-${paperId}-${requestId}`, domain: 'reader', command: 'annotation-create', scopeId: [paperId],
      forward: { kind: 'annotation-create', workspaceId: WS, paperId, input: annInput },
      inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
    }
  }
}

export function undoReq(requestId: number, expectedUnitId: string, expectedHistoryVersion: number, originInstance: string): TopicHistoryRequest {
  return { requestId, direction: 'undo' as const, expectedUnitId, expectedHistoryVersion, originInstance }
}

export function lineageBoundary(sessionGeneration: string, overrides: Partial<TopicScopeBoundaryRequest> = {}): TopicScopeBoundaryRequest {
  return { workspaceId: WS, sessionGeneration, domain: 'lineage', scopeId: F, closedInstance: 'gen-old', boundaryId: 'b-replace', ...overrides }
}

/** 协调器装配句柄类型（测试文件断言面引用）。 */
export type Harness = ReturnType<typeof makeHarness>

/** 建置两图边改名（目标图与旁图各一 past 一 future）＋W2 reader 同夹与旁篇
 *  各一 past 一 future——全部 originInstance 随真实 renderer 契约携带。请求号
 *  1..9 连续（每号恰提交一次：终态版本=9；被撤单元的 unitId 含原请求号）。 */
export async function seedStack(h: ReturnType<typeof makeHarness>, generation: string, genF: string, genG: string): Promise<void> {
  const { coordinator } = h
  let id = 0
  const next = (): number => ++id
  const expectCommit = async (req: TopicHistoryRequest): Promise<void> => {
    expect(await coordinator.submit(generation, req)).toMatchObject({ status: 'committed' })
  }
  // 目标图 F：e-f 改名留 past（库端态 改F1）；撤顶后入 future（目标两侧）
  const r1 = next()
  await expectCommit(labelReq(h, r1, 'e-f', F, '改F1', genF))
  const r2 = next()
  await expectCommit(labelReq(h, r2, 'e-g', G, '改G1', genG)) // 旁图留 past
  const r3 = next()
  await expectCommit(annotationReq(r3, 'p-f', 'tab-same-folder')) // 同夹 reader 留 past
  const r4 = next()
  await expectCommit(labelReq(h, r4, 'e-f', F, '改F2', genF))
  const r5 = next()
  await expectCommit(annotationReq(r5, 'p-g', 'tab-other')) // 旁篇 reader
  const r6 = next()
  await expectCommit(labelReq(h, r6, 'e-g', G, '改G2', genG))
  await expectCommit(undoReq(next(), `el-e-g-${r6}`, r6, genG))
  await expectCommit(undoReq(next(), `an-p-g-${r5}`, r6 + 1, 'tab-other'))
  await expectCommit(undoReq(next(), `el-e-f-${r4}`, r6 + 2, genF))
}

/**
 * [T6.3-B] reader 域旧合约迁移的来源接线助手（tests/unit/main 专用）：严格来源
 * 门（submit 门/写前三次准入/和解门核顶层 source+originInstance 与活动夹 C）
 * 生效后，无来源请求先在入口拒绝。本件固定活动夹=主图 '__main__'（与
 * seedPaper 默认归属一致；实库 collections 行由迁移基线 026 预置——
 * requireCurrent 的 findFolder 在场核读真实行，无需测试造行）；
 * 来源 C 只从安装面构造（utils/history-folder-fixture fixtureSource——不从待
 * 测请求反推许可），读口经 fixtureFolderPorts 注入活仓储。和解请求构造器抽自
 * topic-history-reconcile.test.ts（行数锁 504）并与
 * topic-history-capacity-remount.test.ts 共用；顶层 originInstance=产生原件的
 * 提交实例（和解门核原件 sourceInstance 等值），局部撤销方向仍是载荷内
 * local-undo/local-redo 字段。
 */
import { expect } from 'vitest'
import { fixtureFolderPorts, fixtureSource } from '../../utils/history-folder-fixture'
import type { Repos } from '../../utils/lineage-history-db'
import {
  topicHistoryRequestSchema,
  topicHistoryResponseSchema,
  topicHistorySubmitReqSchema
} from '../../../src/shared/history/topic-isolation-surface'
import { lineageEdgeStateOf } from '../../../src/shared/history/lineage-edge-contract'
import type { FolderContext } from '../../../src/shared/history/folder-context'
import type { Annotation } from '../../../src/shared/models/annotation'
import type { Note } from '../../../src/shared/models/note'
import type { TopicHistoryRequest, TopicHistoryResponse, TopicHistoryUnit } from '../../../src/shared/history/topic-contract'

/** reader 域测试的固定活动夹（主图常量；实库行=迁移基线 026 预置） */
export const READER_HISTORY_FOLDER = '__main__'

/** 已安装的活动夹上下文（folderEpoch=0：新代首次安装从 0 起） */
export function readerHistorySource(workspaceId: string, generation: string): FolderContext {
  return fixtureSource(workspaceId, generation, READER_HISTORY_FOLDER)
}

/** requireCurrent + 实库读口（组合根同型注入；current 每次核当前安装值） */
export function readerHistoryPorts(repos: Repos, current: () => FolderContext) {
  return fixtureFolderPorts(repos, current)
}

/** 和解请求体（批注目标——与原测试内 builder 同形；actualEndRow=恰一次逆写后的实读行） */
export interface AnnotationReconcileBody {
  annotationId: string
  relatedUnitId: string
  source: 'local-undo' | 'local-redo'
  actualEndRow: Annotation
  expectedHistoryVersion: number
  remount?: { anchor: { side: 'past'; predecessorUnitId: string | null }; unit: TopicHistoryUnit }
}

/**
 * 和解请求构造器（原 topic-history-reconcile builder 同形迁移）：requestId 经
 * allocateRequestId 共享用例计数器；顶层 originInstance+source 为和解信封必填
 * （submit 门与和解门分别核 C、原件 sourceInstance 与归属）。
 */
export function createAnnotationReconcileRequestBuilder(input: {
  workspaceId: string
  paperId: string
  originInstance: string
  allocateRequestId: () => number
  current: () => FolderContext
}): (body: AnnotationReconcileBody) => TopicHistoryRequest {
  const { workspaceId, paperId, originInstance, allocateRequestId, current } = input
  return (body) => ({
    requestId: allocateRequestId(),
    originInstance,
    source: current(),
    reconcile: {
      kind: 'text-local-reconcile',
      workspaceId,
      paperId,
      annotationId: body.annotationId,
      relatedUnitId: body.relatedUnitId,
      source: body.source,
      actualEndRow: body.actualEndRow,
      expectedHistoryVersion: body.expectedHistoryVersion,
      ...(body.remount === undefined ? {} : { remount: body.remount })
    }
  })
}

/** 和解请求体（总评目标——与 w9-paper-note 原测试内 builder 同形；noteId 取实读行 ID） */
export interface NoteReconcileBody {
  relatedUnitId: string
  source: 'local-undo' | 'local-redo'
  actualEndRow: Note
  expectedHistoryVersion: number
  remount?: { anchor: { side: 'past'; predecessorUnitId: string | null }; unit: TopicHistoryUnit }
}

/** 总评和解请求构造器（原 w9-paper-note builder 同形迁移——信封必填同批注构造器） */
export function createNoteReconcileRequestBuilder(input: {
  workspaceId: string
  paperId: string
  originInstance: string
  allocateRequestId: () => number
  current: () => FolderContext
}): (body: NoteReconcileBody) => TopicHistoryRequest {
  const { workspaceId, paperId, originInstance, allocateRequestId, current } = input
  return (body) => ({
    requestId: allocateRequestId(),
    originInstance,
    source: current(),
    reconcile: {
      kind: 'text-local-reconcile',
      workspaceId,
      paperId,
      noteId: body.actualEndRow.id,
      relatedUnitId: body.relatedUnitId,
      source: body.source,
      actualEndRow: body.actualEndRow,
      expectedHistoryVersion: body.expectedHistoryVersion,
      ...(body.remount === undefined ? {} : { remount: body.remount })
    }
  })
}

/**
 * 传输面提交信封（reader 域套件共用同形 submitParsed 迁入——注释随原位迁移）：
 * 沿传输面校验：请求体与信封都过 schema（IPC 白名单同口径）。负例用例必须带
 * 合法固定来源与正确 originInstance 作背景，使 toThrow 归因于目标缺陷本身；
 * 专测缺身份的用例仍缺相应项。
 */
export function createSubmitParsed(
  getCoordinator: () => {
    submit(generation: string, request: TopicHistoryRequest): Promise<TopicHistoryResponse>
  },
  getGeneration: () => string
) {
  return (request: TopicHistoryRequest) => {
    const generation = getGeneration()
    const parsed = topicHistoryRequestSchema.parse(request)
    topicHistorySubmitReqSchema.parse({ generation, request: parsed })
    return getCoordinator().submit(generation, parsed).then(response => topicHistoryResponseSchema.parse(response))
  }
}

/**
 * 图域正向样本（[批二 C9] 保留成员 edge-label——真协调器件，两节点+实边行备种；
 * 自 w9-paper-note pushEdgeLabel 同形迁入，注释随迁）。两节点落主图（与
 * READER_HISTORY_FOLDER 同键），提交信封由调用方注入（submit=createSubmitParsed 件）。
 */
export function createEdgeLabelForward(input: {
  repos: () => Pick<Repos, 'lineage'>
  workspaceId: string
  paperId: string
  allocateRequestId: () => number
  originInstance?: string
  current: () => FolderContext
  submit: (request: TopicHistoryRequest) => Promise<TopicHistoryResponse>
}): (edgeId: string, label: string) => Promise<string> {
  const { repos, workspaceId, paperId, allocateRequestId, current, submit } = input
  const originInstance = input.originInstance ?? 'graph-w9'
  return async (edgeId, label) => {
    const lineage = repos().lineage
    lineage.upsertNode({ id: `${edgeId}-a`, paperId, title: `图卡${edgeId}A`, year: 2026, month: 1, slot: 0, x: null, y: null })
    lineage.upsertNode({ id: `${edgeId}-b`, paperId: null, title: `图卡${edgeId}B`, year: 2026, month: 1, slot: 1, x: null, y: null })
    const edge = lineage.upsertEdge({ id: edgeId, fromNode: `${edgeId}-a`, toNode: `${edgeId}-b`, label: '初始名' })
    const moved = await submit({
      requestId: allocateRequestId(), originInstance, source: current(),
      unit: {
        unitId: `label-${edgeId}`, domain: 'lineage', scopeId: [READER_HISTORY_FOLDER], command: 'edge-label',
        forward: { kind: 'edge-label', workspaceId, folderId: READER_HISTORY_FOLDER, edgeId, expected: lineageEdgeStateOf(edge), label },
        inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
      }
    })
    expect(moved.status).toBe('committed')
    return `label-${edgeId}`
  }
}

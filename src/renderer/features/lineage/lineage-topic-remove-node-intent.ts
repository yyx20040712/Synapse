/**
 * [W9⑧] 删节点级联意图件（renderer 冻结→W1 正向；执行体在 lineage-topic-
 * remove-node-run，回显判读在 lineage-topic-remove-node-echo——分件申报：
 * intent/run/echo 各≤190）。复用 lineage-topic-isolation-lane 既有链位与
 * per-graph owner（owner 槽经门面注入，本件不另造一套）。
 * - freeze：commands.removeNode 传手势原参（nodeId+冻结行），本件按手势捕获
 *   会话身份（workspace/folder/代/epoch）并构造 strict 载荷——三集合与 B8
 *   removeNodeWatches 同一纯函数单源（removeNodeCascadeSets）：related=触 N
 *   全部边（级联删除集）、surviving=同帧存留 via 边（via 清除集）、节点本身。
 *   冻结形状不符（status 非 ready/被删节点缺席）=null——落回既有 B8 路径
 *   （同④ removeEdge 缺行先例，不改变常规语义）。
 * - prepare：分配请求号即冻结载荷（同图族 prepare 形态；originInstance=图会话
 *   身份字符串形）；同号同载荷重试复用原冻结请求（structuredClone 深冻结）。
 * - submit：pending 逆side（main 结算面从实际行合成规范 delta 组）。
 * gates（flushing/dragPending/frozen/pageVisible）在 lane 薄壳先判——本件只
 * 构造载荷与提交。
 */
import { lineageEdgeStateOf } from '@shared/history/lineage-edge-contract'
import type { LineageRemoveNodeIntent } from '@shared/history/lineage-remove-node-contract'
import type { TopicHistoryRequest, TopicHistoryUnit } from '@shared/history/topic-contract'
import {
  acknowledgeReady,
  allocateTopicHistoryRequestId,
  api,
  ensureTopicHistorySession,
  observeAndRefresh,
  type TopicHistoryClientState,
  type TopicHistoryUnitOutcome
} from '../../shared/history/topic-history-client'
import { unwrap } from '../../api/client'
import { currentReaderHistoryWorkspaceId } from '../../shared/history/reader-history-backend'
import { removeNodeCascadeSets } from './lineage-history-commands'
import type { LineageNode } from '@shared/models/lineage'
import type { LineageSession } from './lineage-session-registry'

/** 命令层手势原参（lineage-edit-commands 薄传——冻结在本件完成；row=冻结行） */
export interface TopicRemoveNodeGesture {
  nodeId: string
  row: LineageNode
}

/** 冻结意图（payload=strict 正向载荷；epochAtFreeze=捕获的图结构失效代） */
export interface FrozenTopicRemoveNodeIntent {
  payload: LineageRemoveNodeIntent
  epochAtFreeze: number
  generation: number
  folderId: string
  session: TopicHistoryClientState | null
  request?: { generation: string; request: TopicHistoryRequest }
}

/**
 * 冻结（原 entry 数据——见本件头注；三集合=removeNodeCascadeSets 同源）。null=
 * 冻结形状不符（落回既有 B8 路径）。expectedCascadeEdges/expectedSurvivingViaEdges
 * 携两端完整冻结值（捕获面非执行面——main 实读邻接闭包独立重算集合与每行）。
 */
export function freezeTopicRemoveNodeIntent(gesture: TopicRemoveNodeGesture, session: LineageSession): FrozenTopicRemoveNodeIntent | null {
  if (session.status !== 'ready') return null
  const n = session.nodes.find((x) => x.id === gesture.nodeId)
  if (n === undefined) return null
  const sets = removeNodeCascadeSets(session.nodes, session.edges, n.id)
  const payload: LineageRemoveNodeIntent = {
    kind: 'remove-node',
    workspaceId: currentReaderHistoryWorkspaceId(),
    folderId: session.folderId,
    nodeId: n.id,
    frame: { year: n.year, month: n.month ?? null },
    expectedCascadeEdges: sets.related.map((e) => lineageEdgeStateOf(e)),
    expectedSurvivingViaEdges: sets.surviving.map((e) => lineageEdgeStateOf(e))
  }
  return { payload, epochAtFreeze: session.invalidationEpoch, generation: session.sessionGeneration, folderId: session.folderId, session: null }
}

export type PreparedTopicRemoveNodeIntent = { done: true; prepared: FrozenTopicRemoveNodeIntent } | { done: false }

export async function prepareTopicRemoveNodeIntent(intent: FrozenTopicRemoveNodeIntent): Promise<PreparedTopicRemoveNodeIntent> {
  const frozen: FrozenTopicRemoveNodeIntent = { ...intent, payload: structuredClone(intent.payload) }
  const session = await ensureTopicHistorySession()
  if (session.workspaceId !== frozen.payload.workspaceId) return { done: false }
  return { done: true, prepared: { ...frozen, session } }
}

export async function submitPreparedTopicRemoveNodeIntent(prepared: FrozenTopicRemoveNodeIntent): Promise<TopicHistoryUnitOutcome> {
  const session = prepared.session!
  const request = prepared.request ?? {
    generation: session.generation,
    request: {
      requestId: allocateTopicHistoryRequestId(session),
      originInstance: String(prepared.generation),
      unit: {
        unitId: crypto.randomUUID(),
        domain: 'lineage',
        command: prepared.payload.kind,
        scopeId: [prepared.folderId],
        forward: prepared.payload,
        inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
      } satisfies TopicHistoryUnit
    }
  }
  prepared.request = request
  const response = await unwrap(api().submit(request))
  await observeAndRefresh(session, response).catch(() => undefined)
  if (response.currentGeneration !== session.generation) return { done: false, reason: 'stale' }
  const confirmationOk = await acknowledgeReady(session).catch(() => false)
  void confirmationOk
  if (response.status === 'committed' || response.status === 'no_change') return { done: true, response }
  return {
    done: false,
    reason: response.status === 'stale' || response.status === 'cancelled' ? 'stale' : response.status === 'rejected' ? 'rejected' : 'failed',
    ...(response.reason === undefined ? {} : { detail: response.reason })
  }
}

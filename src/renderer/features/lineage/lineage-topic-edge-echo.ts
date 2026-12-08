/**
 * W9④ 独立边编辑的类型化回显判读件（正向提交与 W8 双向逆向共用单源；结构门
 * 复用 lineage-topic-node-echo 的准入谓词——不复制 per-graph owner）。
 * 判读单源=结算单元 forward（main 恒携带本方向实际端态——W3 node-move 同约定）：
 * - edge-create{edge}：边以该服务器行在场（精确恢复后=恢复时戳新 updatedAt）；
 * - edge-remove{edgeId}：该边缺席（删除后不选替代物）；
 * - edge-update{after}：边以 after 服务器行在场。
 * 门序与 node 回显一致：本图同代准入 → 结构失效 epoch 未推进（旧回执跳过旧 UI
 * 上下文，权威值随图和解重读）→ 定稿边界前且投影已推进的提交回执不回写（不覆
 * 新投影）。非本图/非本代/过期=零回显不反改业务。
 */
import {
  lineageEdgeExecutableSchema,
  type LineageEdgeExecutable
} from '@shared/history/lineage-edge-contract'
import { peekTopicFinalizeBoundary } from '../../shared/history/topic-finalize-boundary'
import { peekTopicHistorySession } from '../../shared/history/topic-history-client'
import type { TopicHistoryUnit } from '@shared/history/topic-contract'
import type { LineageEdge } from '@shared/models/lineage'
import { admissionFor, type TopicNodeEchoDeps } from './lineage-topic-node-echo'

/** 结算单元→边端态载荷（非本族单元=null——node-move 等由各自判读件消费）。 */
export function edgeEchoOf(unit: TopicHistoryUnit | undefined): LineageEdgeExecutable | null {
  if (unit === undefined) return null
  const parsed = lineageEdgeExecutableSchema.safeParse(unit.forward)
  return parsed.success ? parsed.data : null
}

/** 端态行（remove=null；update 取 after；create 取 edge）——UI 投影应用值 */
export function edgeEchoTarget(echo: LineageEdgeExecutable): { edgeId: string; edge: LineageEdge | null } {
  if (echo.kind === 'edge-remove') return { edgeId: echo.edgeId, edge: null }
  if (echo.kind === 'edge-update') return { edgeId: echo.edgeId, edge: echo.after }
  return { edgeId: echo.edge.id, edge: echo.edge }
}

/**
 * 边单元回显（lane 正向提交成功与 runReverse 成功共用）。返回 true=已应用；门
 * 任一不过=false（调用方照常结算，不定位不重试）。
 */
export function applyTopicEdgeEcho(
  deps: TopicNodeEchoDeps,
  unit: TopicHistoryUnit | undefined,
  folderId: string,
  generation: number,
  committedVersion?: number,
  /** 意图冻结时的目标图 invalidationEpoch；已推进=冻结前旧回执跳过目标图回显。 */
  epochAtFreeze?: number
): boolean {
  const echo = edgeEchoOf(unit)
  if (echo === null) return false
  if (!admissionFor(deps, folderId, generation, false)) return false
  // W7b/R6：结构失效已推进（快照导入/和解改写图）=不回写旧 UI 上下文。
  if (epochAtFreeze !== undefined && deps.get().invalidationEpoch !== epochAtFreeze) return false
  // W5r1（审核 #2）：定稿边界前的提交回执且投影已推进=单元已被定稿过期——不回
  // 写旧行覆盖新投影（边界后/无更晚投影照常回显）。
  if (committedVersion !== undefined) {
    const session = peekTopicHistorySession()
    const boundary = session !== null ? peekTopicFinalizeBoundary(session.generation) : null
    const projection = session?.projection.snapshot ?? null
    if (boundary !== null && committedVersion <= boundary.sealedVersion && projection !== null && projection.version > committedVersion) {
      return false
    }
  }
  const { edgeId, edge } = edgeEchoTarget(echo)
  deps.write((s) => ({
    // 删除=按 id 移除（不选替代物）；在场=整行替换；新边=插入（画边提交回显）
    edges: edge === null
      ? s.edges.filter((item) => item.id !== edgeId)
      : s.edges.some((item) => item.id === edgeId)
        ? s.edges.map((item) => (item.id === edgeId ? edge : item))
        : [...s.edges, edge],
    unfinalized: true,
    editRevision: s.editRevision + 1
  }))
  return true
}

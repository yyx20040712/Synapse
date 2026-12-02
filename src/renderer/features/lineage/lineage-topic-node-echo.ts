/**
 * W3/W8 图域课题隔离的准入与节点回显件（自 lineage-topic-isolation-lane 迁出
 * admissionFor、topicNodeMoveEcho、applyTopicNodeEcho 及随附注释——行为逐位一
 * 致；lane 只留编排。迁出为 W8 返工 F1 图域原号核账口腾行数预算：注释随其描
 * 述的代码迁移，不删注释凑数）。deps 只取准入/回显所需结构子集——本件不
 * import lane/store（防模块环）。
 */
import { peekTopicHistorySession } from '../../shared/history/topic-history-client'
import { peekTopicFinalizeBoundary } from '../../shared/history/topic-finalize-boundary'
import { lineageNodeMoveSchema, type LineageNodeMove } from '@shared/history/lineage-topic-contract'
import type { TopicHistoryUnit } from '@shared/history/topic-contract'
import type { LineageSession, SessionPatch } from './lineage-session-registry'

/** 课题隔离准入/回显所需的结构子集（createLineageTopicIsolationLane deps 可满足）。 */
export interface TopicNodeEchoDeps {
  get(): LineageSession
  write(patch: SessionPatch): void
  alive(): boolean
  isActive(): boolean
  pageVisible(): boolean
}

/** W7b/R6 事务前准入（requireActive=真实 submit 前复核 active+pageVisible）。 */
export function admissionFor(deps: TopicNodeEchoDeps, folderId: string, generation: number, requireActive: boolean): boolean {
  const s = deps.get()
  return deps.alive() && s.folderId === folderId && s.sessionGeneration === generation &&
    (!requireActive || (deps.isActive() && deps.pageVisible()))
}

function topicNodeMoveEcho(unit: TopicHistoryUnit | undefined): LineageNodeMove | null {
  if (unit === undefined) return null
  const parsed = lineageNodeMoveSchema.safeParse(unit.forward)
  return parsed.success ? parsed.data : null
}

export function applyTopicNodeEcho(
  deps: TopicNodeEchoDeps,
  unit: TopicHistoryUnit | undefined,
  folderId: string,
  generation: number,
  committedVersion?: number,
  /** [W7b/R6] 意图冻结时的目标图 invalidationEpoch；已推进=旧回执跳过目标图回显。 */
  epochAtFreeze?: number
): boolean {
  const echo = topicNodeMoveEcho(unit)
  if (echo === null || !admissionFor(deps, folderId, generation, false)) return false
  // W7b/R6：结构失效已推进（如快照导入改写坐标）=冻结前的旧回执跳过旧 UI 上
  // 下文（权威值随图和解重读；不重发 SQL、不构造 W1 快照代次）。
  if (epochAtFreeze !== undefined && deps.get().invalidationEpoch !== epochAtFreeze) return false
  // W5r1（审核 #2）：定稿边界前的提交回执且投影已推进=该单元已被定稿过期——
  // 坐标已在库且可能被后续编辑覆盖，不回写旧坐标覆盖新投影（边界后/无更晚投
  // 影照常回显）。
  if (committedVersion !== undefined) {
    const session = peekTopicHistorySession()
    const boundary = session !== null ? peekTopicFinalizeBoundary(session.generation) : null
    const projection = session?.projection.snapshot ?? null
    if (boundary !== null && committedVersion <= boundary.sealedVersion && projection !== null && projection.version > committedVersion) {
      return false
    }
  }
  deps.write((s) => ({
    nodes: s.nodes.map((item) => item.id === echo.nodeId
      ? { ...item, x: echo.after.x, y: echo.after.y }
      : item),
    unfinalized: true,
    editRevision: s.editRevision + 1
  }))
  return true
}

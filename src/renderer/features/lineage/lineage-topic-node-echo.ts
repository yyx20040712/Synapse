/**
 * 图域课题隔离的准入与回显结构门件（W8 返工 r1 自 lineage-topic-isolation-lane
 * 迁出 admissionFor、topicEchoAdmitted 及随附注释；W12-E1② 起 node 专用回显段
 * （topicNodeMoveEcho/applyTopicNodeEcho）已随 W3 node-move 专链退役，本件只留
 * node/edge/note 判读件共用的准入单源——防模块环结构不变）。
 * deps 只取准入/回显所需结构子集——本件不 import lane/store（防模块环）。
 */
import { peekTopicHistorySession } from '../../shared/history/topic-history-client'
import { peekTopicFinalizeBoundary } from '../../shared/history/topic-finalize-boundary'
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

/**
 * [W9⑤ 抽取——Rule of Three] 回显三道门单源（node/edge/line-names 三判读件共
 * 用；原 node 件内联判定迁移至此）：本图同代准入 → 结构失效 epoch 未推进
 * （W7b/R6——旧回执跳过旧 UI 上下文，权威值随图和解重读）→ 定稿边界前且投影
 * 已推进的提交回执不回写（W5r1 审核 #2——不覆新投影）。非本图/非本代/过期=
 * 零回显不反改业务。
 */
export function topicEchoAdmitted(
  deps: TopicNodeEchoDeps,
  folderId: string,
  generation: number,
  committedVersion: number | undefined,
  /** 意图冻结时的目标图 invalidationEpoch；已推进=冻结前旧回执跳过目标图回显。 */
  epochAtFreeze: number | undefined
): boolean {
  if (!admissionFor(deps, folderId, generation, false)) return false
  if (epochAtFreeze !== undefined && deps.get().invalidationEpoch !== epochAtFreeze) return false
  if (committedVersion !== undefined) {
    const session = peekTopicHistorySession()
    const boundary = session !== null ? peekTopicFinalizeBoundary(session.generation) : null
    const projection = session?.projection.snapshot ?? null
    if (boundary !== null && committedVersion <= boundary.sealedVersion && projection !== null && projection.version > committedVersion) {
      return false
    }
  }
  return true
}

/**
 * 图域 touched 回显判读分派单源（[W9⑧ 拆件申报] 自 lineage-topic-isolation-lane
 * runReverse 迁出——行为逐位一致，注释随迁；lane 只留编排，不复制 per-graph
 * owner）。正向提交与 W8 双向逆向共用一条链，按已验子型分派（非本族单元由各
 * 自判读件返回 null/false——链式短路至首个命中）：
 * - node-move 走既有判读（lineage-topic-node-echo）；
 * - 边族走类型化边回显（删除后不选替代物——edge/remove 端态缺席）；
 * - 色行名走本件整组六行回显（无既裁定位面——色板关闭不为定位强行打开编辑器）；
 * - 悬浮笔记走类型化笔记回显（bumpRevision 见下；同族无既裁定位面——只结算，
 *   不选代理不开编辑框）；
 * - 拖放重排一次应用全部 touched（服务器行整行替换、lineageOrder 重排）；
 * - 删节点级联按三集合端态回显（W9⑧：nodes/edges=本方向在场 touched 行、
 *   removedEdges=本方向缺席的级联边 id）。
 * bumpRevision 仅携旗判读件（note/slot-reroute/remove-node）消费：W8 逆向=true
 * （权威外部变化）；正向提交=false（接纳段已随乐观应用推进 editRevision——同一
 * 编辑修订不随 DB 回执再加一）。
 */
import type { TopicHistoryUnit } from '../../../shared/history/topic-contract'
import { applyTopicEdgeEcho } from './lineage-topic-edge-echo'
import { applyTopicLineNamesEcho } from './lineage-topic-line-names-echo'
import { applyTopicNoteEcho } from './lineage-topic-note-echo'
import { applyTopicRemoveNodeEcho } from './lineage-topic-remove-node-echo'
import { applyTopicSlotRerouteEcho } from './lineage-topic-slot-echo'
import { applyTopicNodeEcho, type TopicNodeEchoDeps } from './lineage-topic-node-echo'

/** 结算单元 touched 回显分派（返回 true=已应用；全不命中=false——调用方照常
 *  结算，不定位不重试）。 */
export function applyTopicReverseEcho(
  deps: TopicNodeEchoDeps,
  settledUnit: TopicHistoryUnit | undefined,
  folderId: string,
  generation: number,
  committedVersion: number | undefined,
  epochAtFreeze: number | undefined,
  bumpRevision: boolean
): boolean {
  return applyTopicNodeEcho(deps, settledUnit, folderId, generation, committedVersion, epochAtFreeze) ||
    applyTopicEdgeEcho(deps, settledUnit, folderId, generation, committedVersion, epochAtFreeze) ||
    applyTopicLineNamesEcho(deps, settledUnit, folderId, generation, committedVersion, epochAtFreeze) ||
    // note 判读返回端态行（FloatingNote | null）——null=未命中按 false 短路
    (applyTopicNoteEcho(deps, settledUnit, folderId, generation, committedVersion, epochAtFreeze, bumpRevision) !== null) ||
    applyTopicSlotRerouteEcho(deps, settledUnit, folderId, generation, committedVersion, epochAtFreeze, bumpRevision) ||
    applyTopicRemoveNodeEcho(deps, settledUnit, folderId, generation, committedVersion, epochAtFreeze, bumpRevision)
}

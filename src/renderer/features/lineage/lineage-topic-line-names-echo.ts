/**
 * W9⑤ 色行名的类型化回显判读件（正向提交与 W8 双向逆向共用单源；独立件——
 * 不 import ④动作开关/私有件，复用本域中性判读件 lineage-topic-node-echo 的
 * 三道门单源 topicEchoAdmitted）。
 * 判读单源=结算单元 forward（main 恒携带本方向实际端态——lineTypeNamesApply
 * {before,after}，undo/redo 槽同构）：本夹六行以 after 服务器归一值在场。
 * 门序与 node/edge 回显一致：本图同代准入 → 结构失效 epoch 未推进 → 定稿边界
 * 前且投影已推进的提交回执不回写。非本图/非本代/过期=零回显不反改业务。
 */
import { lineTypeNamesApplySchema } from '@shared/history/lineage-style-contract'
import type { TopicHistoryUnit } from '@shared/history/topic-contract'
import { topicEchoAdmitted, type TopicNodeEchoDeps } from './lineage-topic-node-echo'

/** 结算单元→色行名端态载荷（非本族单元=null——node-move/边族由各自判读件消费）。 */
export function lineNamesEchoOf(unit: TopicHistoryUnit | undefined): { before: string[]; after: string[] } | null {
  if (unit === undefined) return null
  const parsed = lineTypeNamesApplySchema.safeParse(unit.forward)
  return parsed.success ? { before: parsed.data.before, after: parsed.data.after } : null
}

/**
 * 色行名单元回显（lane 正向提交成功与 runReverse 成功共用）。返回 true=已应用；
 * 门任一不过=false（调用方照常结算，不定位不重试）。定位面：色行名无既裁定位
 * （色板关闭不为定位强行打开编辑器——新视觉反馈须主控/用户裁，不发明）。
 */
export function applyTopicLineNamesEcho(
  deps: TopicNodeEchoDeps,
  unit: TopicHistoryUnit | undefined,
  folderId: string,
  generation: number,
  committedVersion?: number,
  /** 意图冻结时的目标图 invalidationEpoch；已推进=冻结前旧回执跳过目标图回显。 */
  epochAtFreeze?: number
): boolean {
  const echo = lineNamesEchoOf(unit)
  if (echo === null) return false
  if (!topicEchoAdmitted(deps, folderId, generation, committedVersion, epochAtFreeze)) return false
  deps.write((s) => ({
    lineTypeNames: [...echo.after],
    unfinalized: true,
    editRevision: s.editRevision + 1
  }))
  return true
}

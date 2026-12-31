/**
 * [F-UNDOHIST-02 W6][F-FOLDERFLOW-01] 结构写的同步即时判据按课题参与者和凭证给出。
 * verdict 只是 structural-write-gate 的即时输入：参与者非空而无凭证时，移动与快照
 * 导入还须本次核实来源工作后才决定进入，不在本件提示或发起保存。普通选夹、选图和
 * 切课题由 folder-work 按来源工作决定，只共用下列文案（ADR-0034 决策 13）。
 * 测试：switch-gate.test.ts、switch-gate-isolation.test.ts、paper-move-gate.test.ts。
 */
import { hasTopicFinalizeUnknownFlight, isCurrentFinalized, topicFinalizeBusy } from './finalize-coordinator'
import { hasNoFinalizableWork } from './topic-work-empty'

/** 目录选夹、进图和切课题共用，忙提示与未定稿提示分开。 */
export const TOPIC_SWITCH_FINALIZE_REQUIRED = '请先在文献库、阅读器或脉络图定稿当前文件夹，再切换'
export const TOPIC_SWITCH_FINALIZE_BUSY = '定稿进行中，请稍候'

export type TopicSwitchGateVerdict = 'pass' | 'busy' | 'blocked'

/** 单一判定点（纯同步谓词无副作用——可在点击处理内同步判定）。finalized 可传入本次已算出的凭证结果，避免重复计算。 */
export function topicSwitchGateVerdict(finalized: boolean = isCurrentFinalized()): TopicSwitchGateVerdict {
  // W12-E2 02d：档位短路删除——verdict 按现态单点判定（缺桥/坏桥不直通）。
  if (topicFinalizeBusy()) return 'busy'
  if (hasTopicFinalizeUnknownFlight()) return 'blocked'
  // [裁决 13] 五类参与者与历史两侧全空时只免凭证，不代表已核实定稿结果。
  return hasNoFinalizableWork() || finalized ? 'pass' : 'blocked'
}

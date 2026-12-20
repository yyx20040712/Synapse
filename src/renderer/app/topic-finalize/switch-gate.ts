/**
 * [F-UNDOHIST-02 W6][F-FOLDERFLOW-01] 结构写仍须按课题参与者和凭证同步判断。
 * 移动与快照导入只读判定结果，不在这里提示或发起保存。普通选夹、选图和切课题
 * 由 folder-work 按来源工作决定，只共用下列文案（ADR-0034 决策 13）。
 * 测试：switch-gate.test.ts、switch-gate-isolation.test.ts、paper-move-gate.test.ts。
 */
import { isCurrentFinalized, topicFinalizeBusy } from './finalize-coordinator'
import { hasNoFinalizableWork } from './topic-work-empty'

/** W6a/W6c 门文案（界面裁决原文） */
export const TOPIC_SWITCH_FINALIZE_REQUIRED = '请先到脉络图定稿课题，再切换'
/** W6b 门文案（用户已在脉络图页——文案不指向当前页） */
export const TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH = '请先定稿课题，再切换'
/** busy 三面共用文案（预裁决 1） */
export const TOPIC_SWITCH_FINALIZE_BUSY = '定稿进行中，请稍候'

export type TopicSwitchGateVerdict = 'pass' | 'busy' | 'blocked'

/** 单一判定点（纯同步谓词无副作用——可在点击处理内同步判定） */
export function topicSwitchGateVerdict(): TopicSwitchGateVerdict {
  // W12-E2 02d：档位短路删除——verdict 按现态单点判定（缺桥/坏桥不直通）。
  // [裁决 13] 五类参与者与历史两侧全空时免凭证；不是 INV-87 引导态判断。
  if (hasNoFinalizableWork()) return 'pass'
  if (topicFinalizeBusy()) return 'busy'
  if (!isCurrentFinalized()) return 'blocked'
  return 'pass'
}

/**
 * [W9⑤ 色行名] 按手势冻结本图意图，提交与失败归属统一在 lineage-topic-forward。
 * - freeze：lineage-edit-commands 传六行 after（LineTypeMenu 行内改名提交——
 *   空名/未改/锁期已在 UI 面零写），本件捕获会话身份（workspace/folder/代/
 *   epoch）与六行 before=手势时会话 lineTypeNames（不读执行时的活动夹；数组
 *   序=行 index，固定色身份=LINE_TYPE_COLORS 同位序）。
 */
import type { LineTypeNamesIntentPayload } from '@shared/history/lineage-style-contract'
import type { TopicHistoryRequest } from '@shared/history/topic-contract'
import type { TopicHistoryClientState } from '../../shared/history/topic-history-client'
import { currentReaderHistoryWorkspaceId } from '../../shared/history/reader-history-backend'
import type { LineageSession } from './lineage-session-registry'

/** 冻结意图（payload=strict 正向载荷；epochAtFreeze=捕获的图结构失效代） */
export interface FrozenTopicLineNamesIntent {
  payload: LineTypeNamesIntentPayload
  epochAtFreeze: number
  generation: number
  folderId: string
  session: TopicHistoryClientState | null
  request?: { generation: string; request: TopicHistoryRequest }
}

export function freezeTopicLineNamesIntent(names: string[], session: LineageSession): FrozenTopicLineNamesIntent {
  const folderId = session.folderId
  return {
    payload: {
      kind: 'line-type-names', workspaceId: currentReaderHistoryWorkspaceId(), folderId,
      expected: [...session.lineTypeNames], // 手势时本夹六行 before（不读执行时的活动夹）
      names: [...names]
    },
    epochAtFreeze: session.invalidationEpoch,
    generation: session.sessionGeneration,
    folderId,
    session: null
  }
}

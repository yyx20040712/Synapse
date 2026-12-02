/**
 * [W8 返工 r1·非阻断收口] R11 定位资格纯谓词单源（reader/lineage 两域共用的无
 * 状态模块——消除两域各写一份判读的后续分歧面；本件零 store/会话/桥依赖）。
 * 资格=committed 且 reason 无零写标记（TOPIC_HISTORY_COMMITTED_ZERO_WRITE，
 * topic-contract 共享常量——负标记口径，已签裁决）：零写 committed、no_change、
 * rejected、failed、cancelled、stale 一律零定位。
 */
import { TOPIC_HISTORY_COMMITTED_ZERO_WRITE } from '../../../shared/history/topic-contract'

/** 定位判读单源：committed 且 reason 无零写标记（真写 committed）。 */
export function isLocateEligibleCommit(response: { status: string; reason?: string }): boolean {
  return response.status === 'committed' && response.reason !== TOPIC_HISTORY_COMMITTED_ZERO_WRITE
}

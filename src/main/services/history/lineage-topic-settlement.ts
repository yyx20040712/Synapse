/**
 * [SA5] 图命令按实际行提供载荷和依赖键。未提供新逆向载荷时保留原值。
 */
import type { TopicHistoryUnit } from '../../../shared/history/topic-contract'
import type { TopicEntityKey } from '../../../shared/history/topic-entity-deps'

/** [W9⑤] 同族分派导出：结算单元合成（entityDeps 两向同键＋可选三槽同载荷） */
export function settlementUnit(selected: TopicHistoryUnit, keys: TopicEntityKey[], forward: TopicHistoryUnit['forward'],
  inverse?: { undo: TopicHistoryUnit['forward']; redo: TopicHistoryUnit['forward'] }): TopicHistoryUnit {
  return { ...selected, entityDeps: { forward: keys, inverse: keys }, forward, ...(inverse === undefined ? {} : { inverse }) }
}

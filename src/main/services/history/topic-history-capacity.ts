/**
 * W11 片 K：课题会话有效历史容量合同。每课题会话有效历史
 * len(past)+len(future) ≤ 64（undo/redo 共享上限；两侧按原提交时序连续——
 * past 升序接 future 升序，undo/redo 只搬移不改序）。常量只服务 main 课题
 * 历史：src/shared/constants.ts 的 HISTORY_DEPTH_MAX=10 是 B8 文本值层/操作层
 * 每 target 限额，两者互不替代。拒绝表、确认水位、局部文字栈与重挂资格表
 * 不随容量截断；不加设置、SQL、文件缓存或持久化命令；不向 renderer 授写栈。
 */
import type { TopicHistoryUnit } from '../../../shared/history/topic-contract'
import type { TopicRemountGrant } from './topic-history-state'

/** 课题会话有效历史上限（W11 裁决：64 项，两方向共享，单源）。 */
export const TOPIC_HISTORY_CAPACITY = 64

/**
 * 纯函数：超出容量的最老业务身份（原提交时序前缀）。past/future 各自升序且
 * past 整体先于 future，时序序=两数组直接拼接；截深=保最近有效项、弃最老
 * 前缀。替换/改指（replaceUnits）保原位置不计第二项，与容量无关。
 */
export function capacityOverflowUnits(
  past: readonly TopicHistoryUnit[],
  future: readonly TopicHistoryUnit[]
): readonly TopicHistoryUnit[] {
  const total = past.length + future.length
  if (total <= TOPIC_HISTORY_CAPACITY) return []
  return [...past, ...future].slice(0, total - TOPIC_HISTORY_CAPACITY)
}

/**
 * 容量截断后的确定性死资格清理：合法重挂必须按锚前驱邻接插回（缺锚不猜新
 * 位置），锚前驱被截即该资格不可再消费；资格单元自身被截同理（防御——当前
 * 资格单元不在栈内）。null 锚恒可插回栈首，不受截断影响。返回被释放的资格
 * id（同步段内清理，不推进版本、不发布）。
 */
export function releaseUnusableRemountGrants(
  grants: Map<string, TopicRemountGrant>,
  droppedUnits: readonly TopicHistoryUnit[]
): string[] {
  if (droppedUnits.length === 0) return []
  const droppedIds = new Set(droppedUnits.map((unit) => unit.unitId))
  const released: string[] = []
  for (const [grantId, grant] of grants) {
    const anchorId = grant.anchor.predecessorUnitId
    const anchorDead = anchorId !== null && droppedIds.has(anchorId)
    if (anchorDead || droppedIds.has(grantId)) {
      grants.delete(grantId)
      released.push(grantId)
    }
  }
  return released
}

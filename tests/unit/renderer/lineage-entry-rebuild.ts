/**
 * [Task 4 T5／实施规划 §7.1] 测试侧造代助手：会话失活重建（真实移除＋同名新代）。
 *
 * 背景：registry 的会话替换入口（replace／replaceData）与 store 的弃会话、恢复载入动作随
 * 磁盘恢复域退役。测试里需要「同名新代」输入的格（旧代际的迟到回执、拖拽落位、命令不得写
 * 新会话）改由本助手经 registry 现有公开方法组合出同一身份事实——不手写旧替换的产品实现、
 * 不绕过代际、不复制会话状态机。
 *
 * 行为：
 * 1. 取旧会话句柄 previous（原无会话=undefined）。
 * 2. registry.remove：真实移除——旧 entry 置 deleted、lane dispose、出表。旧链的在途任务与
 *    未派发队列留在旧 entry 的物理账本（previous.data）；迟到回显只落这个孤儿、不投影。
 * 3. 同名新代（先移除后建：activate 对「活动键下已有会话」直接早退不投影）——
 *    · 目标=活动会话：registry.activate。新会话经统一整幅投影口写入活动投影，旧会话的投影
 *      字段（代际、队列、两栈、相位等）不残留；聚焦集回新会话初值空集并同步 view.store。
 *    · 目标=挂起会话：registry.ensure。只建不投影——活动投影与各图挂起集合不动。
 *    活动／挂起位置原样保留：重建不夺活动会话，也不把挂起会话的数据写到活动面。
 * 4. patch 经 registry.writeEntry（单一写路径）落到新会话：携 nodes 的 patch 先按 patch 后
 *    nodes 剪枝聚焦集（读源=patch 显式 focusSet，否则取新会话初值空集）；活动会话同步投影。
 *
 * 调用约束：
 * - patch 不得携带 sessionGeneration／deleted，folderId 须等于目标键或省略：同名新代的身份与
 *   活性由注册表建会话时分配，违反即抛错（不静默改写、不静默丢弃整条 patch）。
 * - 「同 entry 原位换代」（lineage-session-remap 的存活会话同型）不是本助手的输入，用
 *   registry.update(folderId, { sessionGeneration: ... })。两种输入的结论相反（例如拖拽落位：
 *   原位换代按 dragId 重锚后接纳，失活重建的新 entry 拒绝旧落位），不得互相替代。
 * - 需要保留原聚焦集时在调用前取 registry.focusSetOf(folderId) 作为 patch.focusSet 显式携带。
 * - 失败或未落定的队列不得借本助手清出后当作已落库：产品的删夹判据是「有写或稿的会话保留、
 *   干净才移除」（lineage-folder-reconcile）。断言旧会话的队列／错误读 previous.data；需要让
 *   未落定写先落库的清场用 resetLineageSessionsForTests。
 */
import type { LineageRegistry, LineageSession, SessionEntry } from '../../../src/renderer/features/lineage/lineage-session-registry'

export function rebuildLineageEntry(
  registry: LineageRegistry,
  folderId: string,
  patch: Partial<LineageSession>
): { previous: SessionEntry | undefined; entry: SessionEntry } {
  if (patch.sessionGeneration !== undefined || patch.deleted !== undefined || (patch.folderId !== undefined && patch.folderId !== folderId)) {
    throw new Error('rebuildLineageEntry: patch 不得携带 sessionGeneration／deleted，folderId 须等于目标键——同名新代的身份与活性由注册表建会话时分配')
  }
  const previous = registry.entry(folderId)
  const active = registry.activeFolder() === folderId
  registry.remove(folderId)
  const entry = active ? registry.activate(folderId) : registry.ensure(folderId)
  registry.writeEntry(entry, patch)
  return { previous, entry }
}

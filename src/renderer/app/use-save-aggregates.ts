/**
 * [B4-A R2 §10.1/§11.1/§15 → B4 L1 接管] use-save-aggregates —— App 组合根保存聚合
 * hook（IO quitDirty / U 角标 / lineagePending 分列单源）。
 *
 * ── 行为层 ──
 * - quitDirty（INV-22/INV-187）：消费 IO、未决的图命令与悬浮笔记草稿
 *   （annotations 失败残留 ∪ notes pending ∪ lineage Q/F ∪ forwardWrite ∪ reverseUnknown ∪ draft）；
 *   unfinalized 不参与，已知历史拒绝与裸 error 不构成未决命令。
 * - lineagePending（INV-91 S1 队列闸）：=全 registry lineage 实际待写（任一会话 队列非空∨
 *   在途写在场——[B5 设计稿 §7 C2=B] 相位不再是输入：Q0/F0 的 error 只保留可见告警，不互斥
 *   结构写；普通写失败队首保留 Q≥1 继续互斥）——U 不参与 folders/papers 结构写互斥。
 * - readerUnfinalized：全部打开 tab 的 U OR（rail 阅读器角标输入）。
 * - lineageUnfinalized：[B4 L2] 全 registry 会话 unfinalized OR（rail 脉络角标）。
 *
 * ── 接口层 ──
 * - export function useSaveAggregates(): SaveAggregates
 * - export function readSaveAggregates(): SaveAggregates（[F-STRUCTGATE-01]
 *   只读即时入口——与 hook 共用同一布尔合成）
 *
 * ── 架构层 ──
 * - app 组合根件：可引各域 facade（tab-dirty/lineage.store hooks——App 同层
 *   先例）；hook 无条件调用（Rules of Hooks——app-quit-dirty 回归锁）。
 */
import { useSyncExternalStore } from 'react'
import { useTabAutosaveSignals, useTabUnfinalizedAggregate, readTabAutosaveSignals, readTabUnfinalizedAggregate } from '../features/reader/state/tab-dirty'
import { useLineageDirty, useLineageUnfinalized } from '../features/lineage/lineage.store'
import { useNoteDraftPending, noteDraftPending } from '../features/lineage/lineage-note-draft'
import { lineageRegistry } from '../features/lineage/lineage-session-registry'
import { lineageCommandOutstanding } from '../features/lineage/lineage-forward-exit'

export interface SaveAggregates {
  /** 退出拦截上报（Q/F、forwardWrite 与草稿分列——U 不入） */
  quitDirty: boolean
  /** rail 阅读器角标（全部打开 tab U OR） */
  readerUnfinalized: boolean
  /** rail 脉络角标（当前 lineage 会话 U） */
  lineageUnfinalized: boolean
  /** INV-91 结构写互斥输入（lineage IO 单源） */
  lineagePending: boolean
}

export function useSaveAggregates(): SaveAggregates {
  const { annoDirty, notePending } = useTabAutosaveSignals()
  const lineageDirty = useLineageDirty() // 全 registry 实际待写（Q∨F——[B5 C2=B]；registry 订阅单源）
  const commandDirty = useSyncExternalStore(lineageRegistry.subscribe, lineageCommandOutstanding)
  const lineageUnfinalized = useLineageUnfinalized() // 全 registry U OR
  const noteDraft = useNoteDraftPending()
  const readerUnfinalized = useTabUnfinalizedAggregate()
  return {
    quitDirty: annoDirty || notePending || lineageDirty || commandDirty || noteDraft,
    readerUnfinalized,
    lineageUnfinalized,
    lineagePending: lineageDirty
  }
}

// [F-STRUCTGATE-01] 只读即时聚合：移动门在首个业务动作、任何 await/IPC 之前
// getState 读现态——不用上一次 render/拖拽开始时的布尔；与 useSaveAggregates
// 共用同一布尔合成（本文件单源）。只读查询：lineage 直接用 registry 既有
// ioDirty()/unfinalizedAny()（不 ensure、不生成会话），不拿退出时会收口写入的
// runQuitFlush 代替只读查询。
export function readSaveAggregates(): SaveAggregates {
  const { annoDirty, notePending } = readTabAutosaveSignals()
  const lineageDirty = lineageRegistry.ioDirty()
  return {
    quitDirty: annoDirty || notePending || lineageDirty || lineageCommandOutstanding() || noteDraftPending(),
    readerUnfinalized: readTabUnfinalizedAggregate(),
    lineageUnfinalized: lineageRegistry.unfinalizedAny(),
    lineagePending: lineageDirty
  }
}

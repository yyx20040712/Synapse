/**
 * [W11 片 U] 工具栏撤销/重做的课题级方向可执行态（隔离档；常规档 inactive——
 * 两工具栏按档回落 B8 命令态与 B8 命令入口）。派生=同代只读投影的顶
 * （nextUndo/future.at(0)，与 readTopicReverseTop 同判据含开放命令集）＋原冻结
 * ／在途／可见图／原 tab 门——不另持 past/future、不为按钮各自选顶（点击仍走
 * runGlobalHistory 同一入场槽权威读顶；态只是可执行性投影）。
 *
 * 门（与命令入口判定同口径）：
 * - 冻结〔quit closing/recovery/conflict〕→ 两方向禁用（与 B8 按钮投影同谓词族；
 *   quit 用按钮投影视图 quitUserCommandFrozen）。
 * - 同向未决核账路径（reader pending／可见图 lane 的 running∨unknown）→ 保持
 *   可点——同向核账不能被双禁（点击经入场槽领取共享执行或原号核账）。
 * - 反向在途不静默失联（锁定口径）：在途≠反向钮禁用——有反向顶或反向核账路径
 *   时保持可点，点击命中入场槽安全拒绝（零写、栈不动）；无反向顶且无核账路径
 *   时如实禁用。
 * - 无顶/未绑定/非开放命令/无可见图（图顶）/错图（scopeId≠可见图）/无原 tab
 *   （reader 顶）→ 如实禁用。
 *
 * 订阅面=投影变更（含边界清史：删除 evicted→refresh、定稿→refresh、换代→重
 * 绑/首绑的 applied 改写）＋入口在途＋quit/recovery/conflict 冻结事件＋reader/
 * lineage 域 store（原 tab/可见图读点随域变更沿重推导）。派发落定经入口在途清
 * 除沿重推导。W10 只读投影消费零改动（本件只读，不 push 不订阅结构事件）。
 */
import { useSyncExternalStore } from 'react'
import {
  peekTopicHistorySession,
  topicHistoryIsolationActive
} from '../../shared/history/topic-history-client'
import { subscribeTopicHistoryProjectionChanges } from '../../shared/history/topic-history-projection'
import { OPEN_REVERSE_COMMANDS } from '../../shared/history/topic-reverse-top'
import { subscribeQuitFreezeChanged } from '../../shared/command-freeze-events'
import { hasUnresolvedReaderDispatches } from '../../features/reader/state/topic-reader-reverse'
import { useReaderStore } from '../../features/reader/state/reader.store'
import { useLineageStore } from '../../features/lineage/lineage.store'
import { captureVisibleGraphIdentity } from '../../features/lineage/lineage-history-locate'
import { conflictWaitBlocked, subscribeConflictState } from '../../features/lineage/conflictResolution'
import { recoveryBlocked, subscribeRecoveryState } from '../../features/lineage/recoveryScheduler'
import { quitUserCommandFrozen } from '../quit-closing-gate'
import { lineageGlobalHistoryPort } from '../../features/lineage/lineage-global-history-port'
import {
  peekGlobalHistorySurfaceFlight,
  runGlobalHistorySurface,
  subscribeGlobalHistorySurface
} from './global-history-surface'

/** 工具栏撤销/重做接线（隔离档驱动面；inactive=回落 B8 命令态/命令入口）。 */
export interface TopicToolbarHistoryState {
  active: boolean
  canUndo: boolean
  canRedo: boolean
  /** 任一方向命令在途（入口级短命槽观察——busy 指示，不作为禁用判据）。 */
  busy: boolean
  run: (direction: 'undo' | 'redo') => void
}

const runToolbarDirection = (direction: 'undo' | 'redo'): void => {
  void runGlobalHistorySurface(direction)
}

const TOPIC_TOOLBAR_INACTIVE: TopicToolbarHistoryState = {
  active: false,
  canUndo: false,
  canRedo: false,
  busy: false,
  run: runToolbarDirection
}

// ── 组合订阅与版本（模块级计数值=useSyncExternalStore 稳定快照；任一源变更沿 bump） ──

let revision = 0

function subscribeToolbarHistorySources(onStoreChange: () => void): () => void {
  // 常规档零订阅（inactive 态静态——B8 钮态由各工具栏既有 hook 自驱动；亦不对
  // 域 store 提订阅要求）。档位会话内恒定，订阅集以挂载时档位为准。
  if (!topicHistoryIsolationActive()) return () => undefined
  const bump = (): void => {
    revision += 1
    onStoreChange()
  }
  const offs = [
    subscribeGlobalHistorySurface(bump),
    subscribeTopicHistoryProjectionChanges(bump),
    subscribeQuitFreezeChanged(() => bump()),
    subscribeRecoveryState(bump),
    subscribeConflictState(bump),
    useReaderStore.subscribe(bump),
    useLineageStore.subscribe(bump)
  ]
  return () => {
    for (const off of offs) off()
  }
}

const readToolbarHistoryRevision = (): number => revision

/** 同向未决核账路径（reader pending／可见图 lane——与命令 reconcile 分派门同判据）。 */
function hasSameDirectionReconciliation(direction: 'undo' | 'redo'): boolean {
  if (hasUnresolvedReaderDispatches(direction)) return true
  return lineageGlobalHistoryPort.hasUnresolved(direction)
}

/** 课题顶按方向可执行（同代只读投影派生——不另持栈、不发起读顶）。 */
function topicTopExecutable(direction: 'undo' | 'redo'): boolean {
  const session = peekTopicHistorySession()
  if (session === null) return false
  const snapshot = session.projection.snapshot
  if (snapshot === null) return false
  const unit = direction === 'undo' ? session.projection.nextUndo() : snapshot.future.at(0)
  if (unit === null || unit === undefined) return false
  if (!OPEN_REVERSE_COMMANDS.has(unit.command)) return false
  if (unit.domain === 'reader') {
    // 单项 scope 无法定位 paperId 同拒（与命令入口同口径）；无原 tab=无执行许可。
    if (unit.scopeId.length !== 1) return false
    const paperId = unit.scopeId[0]
    if (paperId === undefined) return false
    return useReaderStore.getState().tabs[paperId]?.instanceId !== undefined
  }
  if (unit.domain === 'lineage') {
    // 无可见图/错图=零写拒绝面——按钮态如实禁用（焦点不决定业务头，点击仍会
    // 经命令入口再判定；本态只是如实投影）。
    const identity = captureVisibleGraphIdentity()
    return identity !== undefined && identity.folderId === unit.scopeId[0]
  }
  return false
}

function directionExecutable(direction: 'undo' | 'redo'): boolean {
  if (quitUserCommandFrozen() || recoveryBlocked() || conflictWaitBlocked()) return false
  if (hasSameDirectionReconciliation(direction)) return true
  return topicTopExecutable(direction)
}

/** 隔离档工具栏撤销/重做的课题级方向可执行态（hook——两工具栏同源消费；常规档返回 inactive）。 */
export function useTopicToolbarHistory(): TopicToolbarHistoryState {
  useSyncExternalStore(subscribeToolbarHistorySources, readToolbarHistoryRevision)
  if (!topicHistoryIsolationActive()) return TOPIC_TOOLBAR_INACTIVE
  return {
    active: true,
    canUndo: directionExecutable('undo'),
    canRedo: directionExecutable('redo'),
    busy: peekGlobalHistorySurfaceFlight() !== null,
    run: runToolbarDirection
  }
}

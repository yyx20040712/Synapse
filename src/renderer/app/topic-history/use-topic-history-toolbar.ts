/**
 * [W11 片 U→W12-E2 02d 唯一语义] 工具栏撤销/重做的课题级方向可执行态（三视图
 * 同源消费；B8 命令态/命令入口回落面已删——钮态只用课题面）。派生=同代只读
 * 投影的顶（nextUndo/future.at(0)，与 readTopicReverseTop 同判据含开放命令集）
 * ＋原冻结／在途／可见图／原 tab 门——不另持 past/future、不为按钮各自选顶
 * （点击仍走 runGlobalHistory 同一入场槽权威读顶；态只是可执行性投影）。
 *
 * 门（与命令入口判定同口径）：
 * - 冻结〔quit closing/conflict〕→ 两方向禁用（与 B8 按钮投影同谓词族；
 *   quit 用按钮投影视图 quitUserCommandFrozen；Task 4（R23）恢复冻结随常态
 *   恢复副本退役，不再订阅恢复状态）。
 * - 定稿或换夹时禁用两方向，不发起新命令。既有操作仍可结算。
 * - 其余情况下，同向未决核账路径（reader pending／可见图 lane 的 running∨unknown）保持
 *   可点——同向核账不能被双禁（点击经入场槽领取共享执行或原号核账）。
 * - 反向在途不静默失联（锁定口径）：在途≠反向钮禁用——有反向顶或反向核账路径
 *   时保持可点，点击命中入场槽安全拒绝（零写、栈不动）；无反向顶且无核账路径
 *   时如实禁用。
 * - 目标篇关闭相位（reader 顶，flushing/confirm/error）→ 该目标经共用选择器
 *   视同无可用实例而禁用；缺席/none 可用，他篇与上方同向核账路径不受影响。
 * - 无顶/未绑定/非开放命令/无可见图（图顶）/错图（scopeId≠可见图）/无原 tab
 *   或来源实例有值且不符（reader 顶）→ 如实禁用。
 *
 * 订阅面=投影变更（含边界清史：删除 evicted→refresh、定稿→refresh、换代→重
 * 绑/首绑的 applied 改写）＋入口在途＋quit/conflict 冻结事件＋reader/
 * lineage 域 store（原 tab 相位/可见图读点随域变更沿重推导；关闭相位变更与
 * 复位都经 reader store）。派发落定经入口在途清除沿重推导。W10 只读投影消费
 * 零改动（本件只读，不 push 不订阅结构事件）。
 */
import { useFolderTransitionBlocked } from '../folder-command-state'
import { useTopicFinalizeView } from '../topic-finalize/result-store'
import { useSyncExternalStore } from 'react'
import {
  peekTopicHistorySession
} from '../../shared/history/topic-history-client'
import { subscribeTopicHistoryProjectionChanges } from '../../shared/history/topic-history-projection'
import { OPEN_REVERSE_COMMANDS } from '../../shared/history/topic-reverse-top'
import { subscribeQuitFreezeChanged } from '../../shared/command-freeze-events'
import { hasUnresolvedReaderDispatches, reverseNeedsCommentReceipt } from '../../features/reader/state/topic-reader-reverse'
import { useReaderStore } from '../../features/reader/state/reader.store'
import { useLineageStore } from '../../features/lineage/lineage.store'
import { captureVisibleGraphIdentity } from '../../features/lineage/lineage-history-locate'
import { conflictWaitBlocked, subscribeConflictState } from '../../features/lineage/conflictResolution'
import { quitUserCommandFrozen } from '../quit-closing-gate'
import { lineageGlobalHistoryPort } from '../../features/lineage/lineage-global-history-port'
import {
  peekGlobalHistorySurfaceFlight,
  runGlobalHistorySurface,
  subscribeGlobalHistorySurface,
  usableReaderInstance
} from './global-history-surface'

/** 工具栏撤销/重做接线（课题驱动面；active 恒真——02d 起无档位分支）。 */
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

// ── 组合订阅与版本（模块级计数值=useSyncExternalStore 稳定快照；任一源变更沿 bump） ──

let revision = 0

function subscribeToolbarHistorySources(onStoreChange: () => void): () => void {
  // W12-E2 02d：档位判据删除——订阅恒装（同代投影订退成对；域 store 读点随域
  // 变更沿重推导）。
  const bump = (): void => {
    revision += 1
    onStoreChange()
  }
  const offs = [
    subscribeGlobalHistorySurface(bump),
    subscribeTopicHistoryProjectionChanges(bump),
    subscribeQuitFreezeChanged(() => bump()),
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
    // 共用选择器：无原 tab/无实例或关闭相位非 none 均无可用实例（同向核账路径
    // 已在上方先行放行），与命令入口起步/分配号前判据同源。
    const instance = usableReaderInstance(useReaderStore.getState().tabs[paperId])
    if (instance === undefined) return false
    // 来源实例可选：有值时须与当前可用实例相等（旧顶不因同篇重开而误开）。
    if (unit.sourceInstance !== undefined && unit.sourceInstance !== instance) return false
    return !reverseNeedsCommentReceipt(unit, instance)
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
  if (quitUserCommandFrozen() || conflictWaitBlocked()) return false
  if (hasSameDirectionReconciliation(direction)) return true
  return topicTopExecutable(direction)
}

/** 工具栏撤销/重做的课题级方向可执行态（hook——三个视图同源消费；W12-E2 02d
 *  起唯一语义：缺桥/空顶经可执行态如实禁用，无 inactive 分支）。 */
export function useTopicToolbarHistory(): TopicToolbarHistoryState {
  const changingFolder = useFolderTransitionBlocked()
  const blocked = useTopicFinalizeView().kind === 'busy' || changingFolder
  useSyncExternalStore(subscribeToolbarHistorySources, readToolbarHistoryRevision)
  return {
    active: true,
    canUndo: !blocked && directionExecutable('undo'),
    canRedo: !blocked && directionExecutable('redo'),
    busy: peekGlobalHistorySurfaceFlight() !== null,
    run: runToolbarDirection
  }
}

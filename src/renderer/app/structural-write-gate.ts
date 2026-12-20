/**
 * [F-STRUCTGATE-01] structural-write-gate —— 跨域结构写前置门（W7b 同族公式
 * 单点）：`B8 = quitDirty ∨ readerUnfinalized ∨ lineageUnfinalized ∨ 任一打开篇
 * laneDepth>0`；`block = folderTransitionBlocked() ∨ B8 ∨ topicSwitchGateVerdict()!=='pass'`。同步纯谓词：
 * 在首个业务动作、任何 await/IPC 之前调用，只读现态（readSaveAggregates 即时
 * 入口——非上一次 render/拖拽开始时的布尔），不 toast、不结算 IO/U 任一轴、
 * 不自动 flush/保存/定稿；被拦方自行提示一次。
 *
 * ── 架构层 ──
 * - app 组合件：复用既有导出（switch-gate 纯谓词、tab-write-lane 深度、
 *   use-save-aggregates 只读聚合）；不以普通导航放行代替结构写检查。
 * - 消费方=App 快照导入前置门（W7b 原口径零变化）与 paper-move 移动门（本票
 *   新增——INV-91 renderer 侧前置检查）。
 * - 测试：tests/unit/renderer/paper-move-gate.test.ts（常规档）+
 *   paper-move-gate-isolation.test.ts（隔离档——文件级 vi.mock 一文件一档位）。
 */
import { folderTransitionBlocked } from './folder-command-state'
import { readSaveAggregates } from './use-save-aggregates'
import { useReaderStore } from '../features/reader/state/reader.store'
import { laneDepth } from '../shared/tab-write-lane'
import { topicSwitchGateVerdict } from './topic-finalize/switch-gate'

/** W7b 同族结构写门（B8 ∨ W6 verdict；同步只读——调用点语义见头注） */
export function structuralWriteBlocked(): boolean {
  if (folderTransitionBlocked()) return true
  const a = readSaveAggregates()
  return (
    a.quitDirty ||
    a.readerUnfinalized ||
    a.lineageUnfinalized ||
    useReaderStore.getState().order.some((paperId) => laneDepth(paperId) > 0) ||
    topicSwitchGateVerdict() !== 'pass'
  )
}

/** [R13 移动前先关篇] 目标篇阅读器签是否在场（任意相位：活动/非活动/关闭中/
 *  关闭失败都算打开；定稿与保存不等于关闭）。同步只读现态查询，供移动门在
 *  首个业务动作前判「请先关闭该文献，再移动」。 */
export function readerTabPresent(paperId: string): boolean {
  return useReaderStore.getState().tabs[paperId] !== undefined
}

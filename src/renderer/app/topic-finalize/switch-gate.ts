/**
 * [F-UNDOHIST-02 W6] switch-gate —— 三类用户切换的课题定稿门（共享门件 G，
 * 计划 v2 §1；主控裁决书已决 3/4/6）。
 *
 * ── 行为层 ──
 * - topicSwitchGateVerdict：单一判定点纯谓词——常规构建与显式 off 在此**单点**
 *   短路 'pass'（零门装配，不依赖调用方判档）；〔裁决 13〕第零级空课题豁免
 *   （hasNoFinalizableWork——W5 参与面五类全空 ∧ W1 两侧零单元→pass 不要求
 *   凭证）；隔离档定稿 flight 在途='busy'；定稿凭证失配或缺失
 *   （isCurrentFinalized 四重核对）='blocked'。
 * - 文案三常量（界面裁决原文；W6b 用户已在脉络图页，文案不指向当前页）：
 *   W6a/W6c 用 TOPIC_SWITCH_FINALIZE_REQUIRED、W6b 用
 *   TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH、busy 三面共用 TOPIC_SWITCH_FINALIZE_BUSY。
 * - 四守卫（每调用点一行；toast kind='info'——已决⑥）：wrapper 各持本切片
 *   文案常量，经私有 gateBlocked(message) 机械出口统一 toast+return true
 *   〔裁决 4 追认形态——文案常量不跨切片穿透，verdict 保持纯谓词；第零级
 *   豁免与 busy 共用文案在出口内分流〕；值级豁免键先于门判定（同夹重选=
 *   sameFolderScope 值级同值、同图重选=同 id、右键进图=图变∨夹变组合键，
 *   原语义零触）。
 * - 内部收口不消费本门（豁免面=INV-197 W6 条款）：useFolderDelete/folders.changed
 *   选中夹消失回退、lineage-folder-reconcile fallbackToMain、applyRecoverySession
 *   恢复载入、open-lineage/open-library 总线消费。
 *
 * ── 接口层 ──
 * - export topicSwitchGateVerdict + 三个 block* 守卫 + 三个文案常量
 *
 * ── 架构层 ──
 * - app 组合件：只 import 既有导出（finalize-coordinator 零增行——计划 §1）；
 *   feature→app 薄 import 有 W5b 先例（lineage-finalize-ui）。
 * - toast 直连 toast-store（F5b 断言机制：组件测试用 toastStoreSpy——Toast.tsx
 *   模块入口 spy 捕获不到本件输出）。
 * - 测试：tests/unit/renderer/switch-gate.test.ts（常规档）+
 *   switch-gate-isolation.test.ts（隔离档——文件级 vi.mock 一文件一档位）。
 */
import { showToast } from '../../shared/ui/toast-store'
import { topicHistoryIsolationActive } from '../../shared/history/topic-history-client'
import { isCurrentFinalized, topicFinalizeBusy } from './finalize-coordinator'
import { hasNoFinalizableWork } from './topic-work-empty'
import { sameFolderScope } from '../../features/library/library.store'
import { lineageRegistry } from '../../features/lineage/lineage-session-registry'

/** W6a/W6c 门文案（界面裁决原文） */
export const TOPIC_SWITCH_FINALIZE_REQUIRED = '请先到脉络图定稿课题，再切换'
/** W6b 门文案（用户已在脉络图页——文案不指向当前页） */
export const TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH = '请先定稿课题，再切换'
/** busy 三面共用文案（预裁决 1） */
export const TOPIC_SWITCH_FINALIZE_BUSY = '定稿进行中，请稍候'

export type TopicSwitchGateVerdict = 'pass' | 'busy' | 'blocked'

/** 单一判定点（纯同步谓词无副作用——可在点击处理内同步判定） */
export function topicSwitchGateVerdict(): TopicSwitchGateVerdict {
  // 常规构建与显式 off：单点短路=零门装配（零行为变化的唯一豁免口）
  if (!topicHistoryIsolationActive()) return 'pass'
  // [裁决 13] 第零级空课题豁免：无任何可定稿对象 ∧ W1 两侧零有效单元→直接
  // pass（不要求凭证——全新空课题新建即切等场景；非 INV-87 判定、零捷径）
  if (hasNoFinalizableWork()) return 'pass'
  if (topicFinalizeBusy()) return 'busy'
  if (!isCurrentFinalized()) return 'blocked'
  return 'pass'
}

/** verdict≠pass → toast（kind=info——已决⑥）并返回 true=拦 */
function gateBlocked(message: string): boolean {
  const verdict = topicSwitchGateVerdict()
  if (verdict === 'pass') return false
  showToast(verdict === 'busy' ? TOPIC_SWITCH_FINALIZE_BUSY : message, 'info')
  return true
}

/** W6c 课题卡切换守卫（workspace.store gate 注入——ViewHost 组合根装配） */
export function blockTopicSwitchUnlessFinalized(): boolean {
  return gateBlocked(TOPIC_SWITCH_FINALIZE_REQUIRED)
}

/** W6a 文献库 folderScope 切换守卫：同值豁免（原语义零触）→ 委托核心守卫 */
export function blockFolderScopeSwitchUnlessFinalized(
  next: Parameters<typeof sameFolderScope>[0],
  current: Parameters<typeof sameFolderScope>[1]
): boolean {
  if (sameFolderScope(next, current)) return false
  return gateBlocked(TOPIC_SWITCH_FINALIZE_REQUIRED)
}

/** W6b 脉络图切换守卫：同图重选豁免 → 委托核心守卫（W6b 文案） */
export function blockGraphSwitchUnlessFinalized(targetFolderId: string, currentFolderId: string): boolean {
  if (targetFolderId === currentFolderId) return false
  return gateBlocked(TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH)
}

/**
 * [裁决 12] 右键进图组合预检（FolderNav.openInLineageGraph 消费——本次导航
 * 终态判两维度）：目标图≠当前活动图（graphWillChange）**或** folderScope 值
 * 级将变（scopeWillChange）任一变化＝进入门判定（非无条件拦——verdict=busy
 * 或 blocked 才拦；常规档、第零级空课题豁免命中、有效凭证放行均照常）；
 * 同图且同夹→豁免（原语义零触）。
 * 调用点守卫——不上总线；库页语境 toast=W6a 文案。activityFolder 读数在本
 * app 件内完成（feature 不跨域引 registry——组合根聚合先例）。
 */
export function blockLineageOpenUnlessFinalized(
  targetFolderId: string,
  nextScope: Parameters<typeof sameFolderScope>[0],
  currentScope: Parameters<typeof sameFolderScope>[1]
): boolean {
  const graphWillChange = targetFolderId !== lineageRegistry.activeFolder()
  if (!graphWillChange && sameFolderScope(nextScope, currentScope)) return false
  return gateBlocked(TOPIC_SWITCH_FINALIZE_REQUIRED)
}

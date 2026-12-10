/**
 * [W8/S2→返工 r1] 全局课题历史命令的图端口生产适配（消费点=global-history-
 * command 图分支；S1 装键；自 lineage.store 迁出——W8 返工 r1 拆件申报：F1 核
 * 账口加可见图凭据门，store 300 行预算不再扩，端口行为除新增核账口外不变）。
 * 可见图身份=图页挂载∧活动 registry 投影 ready 的实际会话三键（非 folderScope/
 * 栈顶 folder/挂起会话）；离页或未 ready=undefined——R12 零写拒绝。身份派生委
 * 托 lineage-history-locate 单源（lane→locate→store 曾成模块环，读口反向委托
 * 后环消除）。
 * [W8 返工 F1] reconcileUnresolved=当前可见本图未决意图的三态分派门（[W8 返工
 * r2 R2-3] 起携带本次按键 direction——同向领取/原号核账，反向安全拒绝；裁定=
 * 复审 r1-focus 回执＋主控 r2）：无可见本图/entry 不存活=无凭据——离图不代发
 * （图凭据不得跨离图保留成可执行待办；不同图/不可见时不代另一图发写，计划
 * 「未知窗专门验」），返回 null 让命令继续正常读顶流程（新顶若属他图由 prepare
 * 归属门拒绝）。
 * [W8 返工 r3] 图域对称（裁定=复审 r2-focus 回执＋主控 r3）：入口级同步在途槽
 * 在本命令入口（global-history-command）——图域键盘命令经同一入口对称获得同向
 * 并入/反向安全拒绝（快照窗竞态用例=w8-lineage-direction R3-G1/G2）；lane 核账
 * 口每图单 owner（同一时刻至多一条未决意图），同向优先语义天然成立（同向=
 * 领取/核账，反向=拒绝，不存在同向被反向遮蔽的第二条目），R2-3 三例回归保持。
 */
import type { PreparedTopicHistoryUnitReverse } from '../../shared/history/topic-history-client'
import type { LineageGraphIdentity } from './lineage-session-model'
import { captureVisibleGraphIdentity } from './lineage-history-locate'
import { lineageRegistry } from './lineage-session-registry'
import { useLineageStore } from './lineage.store'

export const lineageGlobalHistoryPort = {
  captureVisibleGraph(): LineageGraphIdentity | undefined {
    return captureVisibleGraphIdentity()
  },
  runFromTop: (prepared: PreparedTopicHistoryUnitReverse, identity: LineageGraphIdentity): Promise<boolean> =>
    useLineageStore.getState().isolationHistoryFromTop(prepared, identity),
  reconcileUnresolved: (direction: 'undo' | 'redo'): Promise<boolean | null> => {
    const identity = captureVisibleGraphIdentity()
    if (identity === undefined) return Promise.resolve(null)
    const entry = lineageRegistry.entry(identity.folderId)
    if (entry === undefined || !lineageRegistry.isAlive(entry)) return Promise.resolve(null)
    return entry.lane.isolationReconcileUnresolved(direction)
  },
  /**
   * [W11 片 U] 方向可执行态读面（只读零派发）：可见本图的已派发未决逆向意图。
   * 凭据前置与 reconcileUnresolved 同口径——无可见本图/entry 不存活=false（离图
   * 不把核账路径悬成可点）；工具栏按钮据此不把同向核账路径双禁。
   */
  hasUnresolved: (direction: 'undo' | 'redo'): boolean => {
    const identity = captureVisibleGraphIdentity()
    if (identity === undefined) return false
    const entry = lineageRegistry.entry(identity.folderId)
    if (entry === undefined || !lineageRegistry.isAlive(entry)) return false
    return entry.lane.isolationHasUnresolved(direction)
  }
}

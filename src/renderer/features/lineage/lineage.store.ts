// b3: P7-H
/**
 * lineage.store —— 脉络图数据+读面/会话写面状态单源（store；[B4 L2] 活动投影薄壳：
 * 数据面单源=lineage-session-registry（Map<folderId, 会话>），每会话写链=
 * lineage-session-lane；本件=活动会话的投影字段+公开动作转发——动作恒作用于调用
 * 时刻的活动会话，拖拽落位写除外〔携拖拽激活时捕获的身份，§9.3〕）。
 * 拆件来历（本件缩为投影薄壳前的组成；拆件仍在本件链路上）：暂存机制拆件=
 * lineage-write-queue.ts，编辑会话撤销/重做域件拆件=lineage-session-ops.ts
 * 〔F-VISFB-61——beginUnit/restore 纯移动迁出〕，悬浮笔记动作域件拆件=
 * lineage-note-ops.ts〔F-VISFB-62——三操作纯移动迁出〕，图入口星标命令域件
 * 拆件=lineage-paper-star.ts〔W10-S0——原 entry 捕获/乐观/回滚准入/toast 随
 * 实现迁出，store 只留委托；调用链与签名不变〕。
 *
 * ── 数据单源接缝声明（双向锚定：本行+LineagePage 头注）──
 * lineage/graph 取数=registry loader 单点；LineagePage/LineageTimeline/LineageBoard/
 * LineageSidePanel 一律经本 store 分发消费——**03/04 禁双取**（不得另行直连 window.api.lineage.graph 建第二取数点）。
 * 数据缓存：nodes/edges 驻 store（视图切换卸载不丢，03/04 消费面免二次取数）。
 * （[B4 L2] 数据面驻 registry 会话、本件为活动投影——缓存驻留语义不变）
 * [F-LGRAPH-01①U4] 图与库的文件夹归属同源（另见 library.store）。
 * LineagePage 经 useActiveGraphProjection 同步主进程核实的当前夹；
 * 未核实时不按查询条件或缓存图猜测目标。
 *
 * ── 读面状态（门一 N6）──
 * loading/ready/error 三态每会话独立；keyed 读身份（folderId+sessionGeneration+
 * loadSeq+读捕获 invalidationEpoch）全匹配才写原会话（§2.6 #43），不符即
 * 丢弃；**写面互锁（LG-03/[②U1] 会话扩面）**：暂存队列未清空（dirty）或
 * flushing 中 graph 落地同样丢弃（编辑会话暂存为准——跨页返回保留）。
 * 权威落地不清内存历史与 U（§2.5 #35）；needsReload 清位=权威应用分支（lineage-session-loader 和解应用）。
 *
 * ── [B4 L2] 写路径与切换（设计稿 docs/design/2026-11-22_b4-save-undo-core-design.md）──
 * - 一切会话写经 registry 单一 apply：本件 setState 被路由到 registry.patchActive
 *   （宿主/夹具植入不得绕过 registry 直写投影）；后台响应只写发起时所属的会话。
 * - setFolder（§2.5 #32/§8.1）：switchSeq++→提交 A 草稿+取消 A idle timer→
 *   hasUnsettledWrites(A) 真=A flush-first（不等回执、不弹弃改框）→B 有会话直接投影
 *   （needsReload 单飞和解/error 重载）、无会话才发 graph IPC→activeFolder 同步变 B；
 *   同值重选=既有会话不双取（§8.3）；saving 不阻切。
 * - 聚合：useLineageDirty=全 registry 实际待写（Q∨inflight——[B5 C2=B] saveStatus 不再是第三输入：
 *   Q0/F0 的 error 只保留可见告警与重试，不单独构成未落定；草稿由聚合 hook 并入）；
 *   useLineageUnfinalized=全 registry U OR。rail/quit 不以活动投影代替全集。
 * - IO 轴与 U 轴独立（§2.1）：undo/redo=flush-then-unit（async，失败不弹栈）；
 *   显式保存=saveActiveFolder（清 redo+U，undo 保留）；save()=IO 收口不定稿；
 *   1.5s idle-flush 只清 IO。
 * 错误契约：load 失败不上抛——失败态驻 store.error（列表型瞬态，消费方
 * 呈现+重试，INV-02 两型分清；动作型 toast 面=write-queue flush 内）。
 * （[B4 L2] error 为每会话独立字段；store.error=活动会话 error 的投影）
 * - 过期历史出口（[回炉 W-B3·R-D1]）：discardStaleHistory=用户在保存错误行点击并确认后，移除
 *   被 history-unit 以 CONFLICT 拒绝的栈顶历史项（纯内存，不写数据库）——原缺陷：栈顶项过期后
 *   其下更旧的历史都撤不到，唯一出口是重启应用。
 * [A1b] 标签编辑单元随脉络私有标签域退役删除（标签整组写 action 消亡）。
 */
import { create } from 'zustand'
import { useSyncExternalStore } from 'react'
import { showToast } from '../../shared/ui/toast-store'
import { bindLineageStoreApi, fireLineageNoteCommit, noteDraftPending, setNoteDraftChangeSink } from './lineage-note-draft'
import { settleNoteDraftResidual } from './lineage-note-draft-settle'
import { useLineageViewStore } from './lineage-view.store'
import { lineageRegistry as registry, type SessionEntry, type StorePatch } from './lineage-session-registry'
import type { SessionLane } from './lineage-session-lane'
import { toggleLineagePaperStar } from './lineage-paper-star'
import { installLineageStarProjection } from './lineage-star-projection'
import { dropStaleHistory } from './lineage-history-stale'
import { hasUnsettledWrites, settledIoPhase } from './lineage-io-phase'
import { canRetrySave, writeFailureCleared } from './lineage-write-failure'
import type { LineageLandingTarget, LineageStore } from './lineage-session-model'

export type { LineageHistoryEntry, LineageInflight, LineageSaveStatus, LineageStatus, LineageStore } from './lineage-session-model'
export type { DrawEdgeResult, ReconnectResult } from './lineage-edit-commands'
export type { LazyNodePatch, LineageNodePatchBody } from './lineage-write-actions'

/** IO 退出拦截聚合输入（INV-22/INV-91——全 registry：任一会话 Q∨inflight；[B5 C2=B] 相位不入、U 不入） */
export function useLineageDirty(): boolean {
  return useSyncExternalStore(registry.subscribe, registry.ioDirty)
}

/** rail 脉络角标（§10.1——全 registry 会话 unfinalized OR） */
export function useLineageUnfinalized(): boolean {
  return useSyncExternalStore(registry.subscribe, registry.unfinalizedAny)
}

const activeEntry = (): SessionEntry => registry.ensure(registry.activeFolder())
/** 草稿属活动图（悬浮笔记编辑器只随活动图挂载） */
const draftOf = (entry: SessionEntry): boolean => entry === activeEntry() && noteDraftPending()
const unsettled = (entry: SessionEntry): boolean => hasUnsettledWrites(entry.data, draftOf(entry))

/** 动作转发：恒作用于调用时刻的活动会话 */
const forward =
  <A extends unknown[], R>(pick: (lane: SessionLane) => (...args: A) => R) =>
  (...args: A): R =>
    pick(activeEntry().lane)(...args)

export const useLineageStore = create<LineageStore>()((set, get) => {
  registry.attachProjector({ set: (patch) => set(patch), get })
  return {
    ...registry.projected(),

    moveNode: forward((l) => l.commands.moveNode),
    applyObstacleReroute: forward((l) => l.commands.applyObstacleReroute),
    drawEdge: forward((l) => l.commands.drawEdge),
    editManualEdgeLabel: forward((l) => l.commands.editManualEdgeLabel),
    applyEdgeLineStyle: forward((l) => l.commands.applyEdgeLineStyle),
    setEdgeVia: forward((l) => l.commands.setEdgeVia),
    reconnectEdge: forward((l) => l.commands.reconnectEdge),
    saveLineTypeNames: forward((l) => l.commands.saveLineTypeNames),
    removeNode: forward((l) => l.commands.removeNode),
    removeEdge: forward((l) => l.commands.removeEdge),
    addFloatingNote: forward((l) => l.noteOps.addFloatingNote),
    updateFloatingNote: forward((l) => l.noteOps.updateFloatingNote),
    removeFloatingNote: forward((l) => l.noteOps.removeFloatingNote),

    /** 权威取数（挂载/重试/显式刷新；已有会话刷新不清历史与 U）——只写原会话 */
    async load() {
      await registry.loader.load(activeEntry())
    },

    /** [B5 设计稿 §2.2/§5.2] 同图 ready 重挂的活动投影同步口（registry 委托——恒等防御剪枝，零 graph IPC） */
    syncActiveSession() {
      registry.syncActiveSession()
    },

    setFolder(folderId) {
      const from = registry.activeFolder()
      const leaving = registry.entry(from) // 离场会话只查不建（后台删夹清出后无会话）
      fireLineageNoteCommit() // ① 提交 A 的悬浮笔记草稿（同步）
      // [回炉 W-B2b] 提交未能执行而草稿仍在（落库在途被跳过／编辑器已卸载无句柄）：正文经内部 settle 写路径
      // 串行入离场会话写链并落库——不随切图丢、不在目标图错位再水化（io-phase-inventory §11.3 R6）
      if (noteDraftPending()) void settleNoteDraftResidual()
      if (leaving !== undefined) {
        leaving.lane.cancelIdle() // ① 取消 A idle timer
        if (unsettled(leaving)) leaving.lane.flushFirst() // ② 对 A 发 flush-first（不等回执、不弹弃改框）
        // [§9.3] A 拖拽两态有界收口：落位数据写落原会话，随后补一次 flush-first
        void registry.awaitDragSettle(from).then(() => {
          if (registry.isAlive(leaving) && unsettled(leaving)) leaving.lane.flushFirst()
        })
      }
      const entry = registry.activate(folderId) // ③④ B 有会话直接投影；activeFolder 同步变 B
      // [UI02、INV-182] 同图重试和重读也走这里。照常交稿和激活，只有实际切图才取消线型。
      if (from !== folderId) useLineageViewStore.getState().resetTool()
      const decision = registry.loader.activate(entry)
      if (decision === 'reload') void registry.loader.load(entry)
      else if (decision === 'reconcile' && !noteDraftPending()) void entry.lane.reconcileNow() // #34：needsReload∧IO clean 单飞和解
    },

    save: () => activeEntry().lane.save(),
    saveActiveFolder: () => activeEntry().lane.finalize(),
    undo: () => activeEntry().lane.historyCommand('undo'),
    redo: () => activeEntry().lane.historyCommand('redo'),
    /** [W8/S2] 按冻结身份 folderId 解析同一 entry 入图 lane（不另找 activeEntry 代执行）。 */
    isolationHistoryFromTop(prepared, identity) {
      const entry = registry.entry(identity.folderId)
      if (entry === undefined || !registry.isAlive(entry)) return Promise.resolve(false)
      return entry.lane.isolationHistoryFromTop(prepared, identity)
    },

    // [B5 §6.1] 原操作显式重试与普通 Q 分开。二者都不是定稿，不清 U 或 redo。
    awaitForwardWrite: () => activeEntry().lane.awaitForwardWrite(),
    discardForwardWrite: (issue) => activeEntry().lane.resolveForwardWrite(issue, true),
    retrySave() {
      const entry = activeEntry()
      if (!canRetrySave(entry.data.lastWriteErrorSource)) return
      if (entry.data.forwardWrite) void entry.lane.resolveForwardWrite(entry.data.forwardWrite, false)
      else entry.lane.retryQueue()
    },

    /** [回炉 W-B3·R-D1] 丢弃过期历史（保存错误行出口——用户点击并确认后调用，不静默自动跳过；不写数据库）：
     *  只移除该方向栈顶的过期项并清该次失败的错误态；needsReload 保留（下次命令入链先和解）。不动另一
     *  方向栈、图四面、U 与 editRevision。项已不在栈顶（标记失效）或写链在途＝动作不适用、零副作用——
     *  写链在途时不与 history-unit 的移栈并发改栈（applyResponse 按位置弹栈顶） */
    discardStaleHistory() {
      const entry = activeEntry()
      const next = dropStaleHistory(entry.data)
      if (next === null || entry.data.inflight !== null) return
      registry.writeEntry(entry, {
        ...next,
        ...writeFailureCleared(
          // 该次失败的 error 已清——相位按 Q（settledIoPhase 见 error 即保留，故以 clean 为输入取「清后按 Q」）；[B5 §6.1] message 与 source 同清
          settledIoPhase({ queue: entry.data.queue, inflight: entry.data.inflight, saveStatus: 'clean' })
        )
      })
    },

    // 星标=非撤销维度直写：命令域件=W10-S0 lineage-paper-star（原 entry 捕获/乐观
    // 翻转/失败回滚准入/toast 随实现迁驻；本件 300 行预算不再内联第二职责）
    async toggleNodeStar(target) {
      await toggleLineagePaperStar(target)
    },

    /** [§9.3] 拖放落位写：只到拖拽激活时捕获的会话；会话已失效=丢弃并提示。
     *  身份准入=folderId+generation+drag id（registry.admitDragLanding：就地换代的存活会话按 dragId
     *  重锚——[回炉 W-B2·实验①]）。返回 true=落位已终结（入链或守卫拒绝零写）；
     *  false=会话已失效（丢弃并提示）。
     *  [W9⑦][W12-E2 02c] 唯一路由：落位准入已核、dragEnd 唤醒等待者**之前**从原 entry 数据同步冻结
     *  （月组原格位与基准/目标格与预览序/手调线完整值+dragId 手势身份——不给 dragEnd 后的闭包
     *  去另一活动会话取 before 的机会，也不回 settleEdit 内再 chainTask）；冻结成功=W1 入链
     *  （旧 patch/edge 串全不再排）；**冻结 null 或 reroute=false 终止零写**（计划行 109——不进
     *  settleEdit/applyObstacleReroute；形状不符=status 非 ready/被拖卡缺席/order≠成员集，
     *  均可真实产生——零写零提示，同拒绝语义不假成功）。 */
    reorderMonthSlots(target: LineageLandingTarget, nodeIds, draggedNodeId) {
      if (!registry.admitDragLanding(target)) {
        showToast('拖拽调整的目标图已不在当前会话，本次落位未写入', 'error')
        return false
      }
      const entry = registry.entry(target.folderId)
      if (entry === undefined) return false
      const intent = entry.lane.freezeReroute({ nodeIds, draggedNodeId, dragId: target.dragId, landing: target.landing })
      registry.dragEnd(target.folderId, target.generation, target.dragId) // 数据写前清两态（等待者唤醒）
      if (intent === null) return true // 冻结形状不符=终止零写（不进 B8 落位写）
      return entry.lane.reroute(intent) // 拒绝（busy/闸）=false 同样终止——零写
    }
  }
})

// [B4 L2] 活动投影写闸：外部 setState（宿主/夹具植入）同样经 registry 单一写路径
useLineageStore.setState = ((patch: StorePatch) => registry.patchActive(patch)) as typeof useLineageStore.setState
// [B4 L2 环拆] note-draft 访问面绑定（本件求值期末——见 lineage-note-draft 头注）
bindLineageStoreApi(useLineageStore)
// [回炉 W-B2·D-3] 草稿变更沿→活动会话 idle timer 重排（草稿属活动图；绑定位同上——注册族不静态
// import store/registry/lane）
setNoteDraftChangeSink(() => activeEntry().lane.draftChanged())
// [W10-SG] 图卡/侧板星标投影接收器装配（可卸读端：撤本调用+loader 读合并接缝=SG 整体
// 退役；与 SL 互不 import）。库发起的结算/批末核实按原 entry/代际准入就地更新节点
// ——未建图不 ensure、挂起图不双取、H/R/Q/U/editRevision 不动（lineage-star-projection；
// registry 窄口自本件注入——projection 对 registry 回边仅类型，免运行时模块环）
installLineageStarProjection(registry)
// [W8/S2] 全局命令图端口生产适配自本件迁出 lineage-global-history-port（W8 返工
// r1 拆件申报：F1 核账口在端口件加可见图凭据门——本件 300 行预算不再扩；消费
// 点 import 路径随迁移更新，端口行为不变）。

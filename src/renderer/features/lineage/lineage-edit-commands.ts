// b3: P7-H
/**
 * [B4 L1 / 设计稿 §2.5 #3/#4、§5.2] lineage-edit-commands —— 节点/边/色行名十个
 * 编辑入口的接线与同步单元边界（自 lineage.store 迁出；悬浮笔记三入口同型驻
 * lineage-note-ops）。
 *
 * ── 行为层（每入口=前置判定→路由）──
 * - [W12-E2 02c] 唯一路由：边/色行名/删节点七入口的隔离钩子恒 boolean（接纳/
 *  拒绝均结束——无缺桥 undefined 面，不落回 B8）；缺节点/边=先 noop（零写零
 *  队列——计划行 109）。既有 B8 单元路径仍承载：moveNode/applyObstacleReroute
 *  （图事务=低层直测实现保留）、无语境直调面。
 * - 前置判定（节点/边不在图、重复端点对、自环）在路由**之前**：拒写零副作用
 *   ——不得先清 redo 再拒写（§2.5 #4）。
 * - moveNode/applyObstacleReroute 的登记序=§5.2 矩阵：moveNode=该节点；
 *   applyObstacleReroute=月组全部传入节点（slot 全序）+被清 via 的变化帧边。
 * - 登记（捕获 before）必须先于该实体的乐观应用——乐观应用随 enqueue 即时发生。
 * - 物化纪律沿承：边动作全载荷物化（A8——via/双锚 null 归一）；[R16] 单源=
 *   lineage-write-actions materializeEdgeInput（B8 保留面）。
 * - 编辑单元=单次拖放/加点/删点/重置走线/端点重连（B8 保留面）；线型行内改名/
 *   线形变更/画线/删线/删卡=课题链正向（意图件冻结——见④⑤⑦⑧意图件头注）。
 *
 * ── 接口层 ──
 * - export function createEditCommands(deps): EditCommands
 * - export type DrawEdgeResult / ReconnectResult
 *
 * ── 架构层 ──
 * - 纯接线件：get/enqueue/editUnit 结构注入（宿主=lineage.store 装配位）。
 */
import type { LineageEditCommandKind } from '@shared/ipc/lineage-history.schemas'
import type { LineageAnchor, LineageEdge, LineageNode, LineageViaPoint } from '@shared/models/lineage'
import type { WriteAction } from '@shared/models/lineage-edit'
import type { EditUnit } from './lineage-session-ops'
import { frameViaClearEdges } from './lineage-history-commands'
import { materializeEdgeInput } from './lineage-write-actions'
import type { TopicEdgeGesture } from './lineage-topic-edge-intent'
import type { TopicRemoveNodeGesture } from './lineage-topic-remove-node-intent'

/** [F-VISFB-66 §C.3] 画线建边结果枚举（查重单点=store 层） */
export type DrawEdgeResult = { ok: true; id: string } | { ok: false; reason: 'duplicate' | 'busy' }
/** [F-VISFB-66 §C.3] 换端结果枚举（self-loop/duplicate 由 store 前置判） */
export type ReconnectResult = { ok: true } | { ok: false; reason: 'duplicate' | 'self-loop' | 'busy' }

export interface EditCommandHost {
  nodes: LineageNode[]
  edges: LineageEdge[]
}

export interface EditCommandsDeps {
  /**
   * [W9④] 独立边编辑五子型（画边/改标签/设或清 via/换端/独立删边）路由钩子：
   * [W12-E2 02c] 恒 boolean——true=已接纳入链（手势终结）；false=闸拒绝/busy
   * （接纳/拒绝均结束——无缺桥 undefined 面）。冻结（会话身份/载荷）在
   * lane.edge 完成，本层只传手势原参——一次手势多个 UI 事件经 lane owner 槽只
   * 接纳一次。
   */
  isolatedEdge(gesture: TopicEdgeGesture): boolean
  /**
   * [W9⑤] 色行名整批路由钩子：[W12-E2 02c] 恒 boolean（true=已接纳；false=闸
   * 拒绝）。六行 before 在 lane.names 薄壳按手势时会话冻结（不读执行时的活动
   * 夹）；空名/未改/锁期在 LineTypeMenu UI 面零写（不经本钩子）。
   */
  isolatedLineTypeNames(names: string[]): boolean
  /**
   * [W9⑧] 删节点级联路由钩子：[W12-E2 02c] 恒 boolean（true=已接纳入链——手势
   * 终结；false=闸拒绝/busy/冻结形状不符——接纳/拒绝均结束，不落回旧删除队列）。
   * 三集合冻结在 lane.removeNode 薄壳完成（removeNodeCascadeSets 同一纯函数单
   * 源），本层只传手势原参。
   */
  isolatedRemoveNode(gesture: TopicRemoveNodeGesture): boolean
  get(): EditCommandHost
  enqueue(action: WriteAction): void
  /** 同步编辑单元边界（gate 拒绝返回 false——零副作用） */
  editUnit(command: LineageEditCommandKind, body: (unit: EditUnit) => void): boolean
}

export interface EditCommands {
  /** 拖拽落点→x/y 覆盖（全字段载荷收口防半更新清字段；x/y 数据面未退役+直测
   *  =非孤儿，主控裁决 e 保留）。[F-ALIGN-01] 加节点两型 store 动作随手动
   *  建点路径退役删除——节点唯一来源=入库/移动两路（INV-NEW-1） */
  moveNode(id: string, x: number, y: number): void
  /** [F-LANEGRID-01 B3 §6.4] 障碍突变复合单元（拖放 settle 落位——card-drag-
   *  session settle 流单口）：单 beginUnit 内月组槽位全序透写（slot=0..n-1）
   *  +变化帧 manual 边 via 批清除——**一次拖放=一撤销单元**（多载荷一步回退）。
   *  清除域=端点卡落在该月组的边（裁决⑥ 月域语义：月内边+直连边；穿框边/
   *  集外月保留 via）。undo/redo=历史恢复不清 via（恢复的前布局=via 有效
   *  布局）；仅用户障碍突变（拖放 settle/删卡）经本族清除。旧
   *  reorderMonthSlots 拖放单口随本动作并入（编辑口 setEdgeVia 沿承不变）。
   *  [W12-E2 02c] 生产落位写入口已迁课题链（store.reorderMonthSlots 冻结→
   *  lane.reroute）；本动作=B8 图事务保留面（低层直测实现——计划行 109）。 */
  applyObstacleReroute(nodeIds: string[]): void
  /** [F-VISFB-66 裁定 1/2] 画线建边（唯一建边径=锚点显式拖拽——点两卡/右键
   *  链退役后 drawEdge 单径）：视觉字段=当前工具线型+label=当前色行名快照
   *  （P-14 继承制）；**双锚必填**（按下锚=fromAnchor/落点锚=toAnchor——
   *  两端锚用户钉定，设计书 §C.3）；查重单点驻本层（结果枚举——duplicate
   *  由调用方 toast「两节点间已存在连线」）；[W12-E2 02c] 隔离路由恒终结
   *  （课题链正向——接纳=手势终结，无即时落库 toast：接纳反馈不冒称落库成功） */
  drawEdge(
    from: string,
    to: string,
    payload: { dashed: boolean; color: string; label: string; fromAnchor: LineageAnchor; toAnchor: LineageAnchor }
  ): DrawEdgeResult
  editManualEdgeLabel(edgeId: string, label: string): void
  /** [F-LGRAPH-01②U8] 边视觉线型应用（课题链 edge-style 正向——dashed/color
   *  成对置，冻结行随手势捕获） */
  applyEdgeLineStyle(edgeId: string, dashed: boolean, color: string): void
  /** [F-LGRAPH-01②U5] 调线写路径（课题链 edge-via 正向；[F-VISFB-66] 约定
   *  迁移：显式 **via:null**=清除——调用面 use-edge-edit/EdgeMenuHost 同约定） */
  setEdgeVia(edgeId: string, via: LineageViaPoint[] | null): void
  /** [F-VISFB-66 裁定 3] 端点重连（换端=清 via 重算自动路径+重钉锚——语义
   *  反转自「via 保留」）：**end 导向签名**（[定点修 R3]——被抓端 end+新
   *  端点对+新锚；固定端不在载荷，main 从实际行保持现值）；内部：①from===to
   *  →self-loop；②hasPair 排除本边 id→duplicate；③[R6] saving/gate=busy（非
   *  假成功） */
  reconnectEdge(
    edgeId: string,
    next: { end: 'from' | 'to'; from: string; to: string; anchor: LineageAnchor }
  ): ReconnectResult
  saveLineTypeNames(names: string[]): void
  removeNode(id: string): void
  removeEdge(id: string): void
}

/** 写前防御：节点不在图中即抛（语义动作侧校验——薄壳共用） */
const mustNode = (nodes: LineageNode[], id: string): LineageNode => {
  const n = nodes.find((x) => x.id === id)
  if (n === undefined) throw new Error(`节点不在图中：${id}`)
  return n
}

const mustEdge = (edges: LineageEdge[], id: string): LineageEdge => {
  const e = edges.find((x) => x.id === id)
  if (e === undefined) throw new Error(`边不在图中：${id}`)
  return e
}

/** [F-VISFB-66] 同端点对无向查重（查重单点——useDrawLine/reconnect 共用） */
const hasPair = (edges: LineageEdge[], from: string, to: string): boolean =>
  edges.some((e) => (e.fromNode === from && e.toNode === to) || (e.fromNode === to && e.toNode === from))

export function createEditCommands(deps: EditCommandsDeps): EditCommands {
  const { get, enqueue, editUnit } = deps

  return {
    moveNode(id, x, y) {
      mustNode(get().nodes, id) // 拒写零副作用前置（节点不在图即抛——B8 保留面语义校验）
      editUnit('moveNode', (u) => {
        u.watchNode(id)
        enqueue({ kind: 'patch-node', id, patch: { x, y } })
      })
    },

    applyObstacleReroute(nodeIds) {
      // [F-LANEGRID-01 B3] 拖放 settle 复合单元（B8 图事务保留面）：槽位全序
      // 透写+变化帧 manual 边 via 批清除——单单元（一次拖放=一撤销步）；全部
      // 在场先判（拒写零副作用）
      for (const id of nodeIds) mustNode(get().nodes, id)
      const frame = new Set(nodeIds)
      const viaEdges = (): LineageEdge[] => frameViaClearEdges(get().edges, frame)
      const viaEdgeIds = viaEdges().map((e) => e.id)
      editUnit('applyObstacleReroute', (u) => {
        for (const id of nodeIds) u.watchNode(id)
        for (const id of viaEdgeIds) u.watchEdge(id)
        nodeIds.forEach((id, slot) => enqueue({ kind: 'patch-node', id, patch: {}, override: { slot } }))
        for (const e of viaEdges()) enqueue({ kind: 'upsert-edge', input: materializeEdgeInput(e, { via: null }) })
      })
    },

    drawEdge(from, to, payload) {
      // 查重单点（§C.3——service UNIQUE 兜底）；[R6] saving/gate=busy（非假成功）
      if (hasPair(get().edges, from, to)) return { ok: false, reason: 'duplicate' }
      const id = crypto.randomUUID() // [W9④] 新建 UUID 意图捕获一次
      const isolated = deps.isolatedEdge({ command: 'draw', edgeId: id, from, to, payload })
      return isolated ? { ok: true, id } : { ok: false, reason: 'busy' }
    },

    editManualEdgeLabel(edgeId, label) {
      const e = mustEdge(get().edges, edgeId)
      deps.isolatedEdge({ command: 'label', edgeId, row: e, label })
    },

    applyEdgeLineStyle(edgeId, dashed, color) {
      const e = mustEdge(get().edges, edgeId)
      // [W9⑤] 既有边线形/颜色路由（只允 dashed/color 变动——冻结行随手势捕获）
      deps.isolatedEdge({ command: 'style', edgeId, row: e, dashed, color })
    },

    setEdgeVia(edgeId, via) {
      const e = mustEdge(get().edges, edgeId)
      deps.isolatedEdge({ command: 'via', edgeId, row: e, via })
    },

    reconnectEdge(edgeId, next) {
      const e = mustEdge(get().edges, edgeId)
      // ①自环判（UI 对端卡格静默前置——store 兜底）；②同对查重（排除本边——
      // F14）；③[R6] saving/gate=busy（非假成功）
      if (next.from === next.to) return { ok: false, reason: 'self-loop' }
      const dup = get().edges.some(
        (x) => x.id !== edgeId && ((x.fromNode === next.from && x.toNode === next.to) || (x.fromNode === next.to && x.fromNode === next.from))
      )
      if (dup) return { ok: false, reason: 'duplicate' }
      // [W9④] 隔离路由：只传被抓端（end+新端点+新锚）——固定端由 main 从实际行保持
      const isolated = deps.isolatedEdge({
        command: 'reconnect', edgeId, row: e,
        next: { end: next.end, anchor: next.anchor, node: next.end === 'from' ? next.from : next.to }
      })
      return isolated ? { ok: true } : { ok: false, reason: 'busy' }
    },

    saveLineTypeNames(names) {
      // [W9⑤] 色行名整批路由（[W12-E2 02c] 接纳/拒绝均结束）：同值 noop/冲突/
      // 颜色约束在意图件与 main 结算面（六行 before=手势时会话冻结）
      deps.isolatedLineTypeNames(names)
    },

    removeNode(id) {
      // [W12-E2 02c] 缺节点先 noop（计划行 109——不进旧删除队列）；行在场=级联
      // 路由（三集合冻结——级联/存留 via 语义在 removeNodeCascadeSets 单源与
      // main 结算面复核）
      const n = get().nodes.find((x) => x.id === id)
      if (n === undefined) return
      deps.isolatedRemoveNode({ nodeId: id, row: n })
    },

    removeEdge(id) {
      // [W12-E2 02c] 缺边先 noop（同上——不进旧删除队列；不引入 mustEdge 改变
      // 常规 removeEdge 缺行语义——零写零副作用）
      const e = get().edges.find((x) => x.id === id)
      if (e === undefined) return
      deps.isolatedEdge({ command: 'delete', edgeId: id, row: e })
    }
  }
}

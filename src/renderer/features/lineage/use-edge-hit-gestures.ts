/**
 * [F-EDGEDBL-01] use-edge-hit-gestures —— 线身双击手势短时凭据（命中层 svg
 * 局部事件层的唯一双击分派消费面）。
 *
 * 缺陷形态（仓外 20261207-p2/edge-dbl/ 两拍真窗探针，与 20261122-b4 历史样本
 * 同形态换靶）：已选自动线第一拍零位移松手经段会话物化一个 via（提交门接受
 * +store 实际前进）；第二拍的原生 mousedown/click/detail=2 与 dblclick 的
 * target/composedPath[0] 均已换成第一拍刚物化的顶点方柄——path 上的旧双击
 * 分派不在冒泡路径上，onEdgeHitDbl 收不到（漏消费）；而首拍已物化同一点，
 * 若按线身再跑一次加点会写成第二个 via（再写）。
 *
 * 修复归属（INV-80 重写分句）：唯一双击分派驻稳定命中 svg 局部事件层；只在
 * 「首拍来自已选线身」时建立短时凭据；dblclick 三格裁决=①普通线身走既有
 * onEdgeHitDbl 加点一次（程序直派 path 合约不变，不用 detail===2 误伤）
 * ②同手势已提交=采纳该结果不再写 ③无确证来源的柄/跨边串=不接管。一个原生
 * 事件只消费一次；真实拖动/门拒/中断/换图换工具不冒充已提交；无等待时钟。
 *
 * [E2 回炉 r1-F3] 凭据两态（已接纳待回执→回执已确认）：课题链边写无同步乐观
 * 前进（真实 store 前进=提交回显段），门后同步 store 读数恒等于起始 via——
 * 旧 committed 记账在唯一课题路由下恒不置位（审核 r1 实测 D1 dblConsumed=[false]）。
 * 改法：零位移提交被门接受时只记「已接纳」目标 via（绑定 edgeId+起始 via+目标
 * via）；回执确认=消费时读权威 store（echo 落定后经由 equals 目标 via）——
 * 终局拒绝/结果未知的行保持旧 via=不确认，同值物化回显即确认。拖动（moved）、
 * 门拒（未记账）、跨边（edgeId 失配不查 store）仍作废；单槽短时凭据随臂替/消费/
 * 会话收尾清空，无等待时钟。
 */
import { useCallback, useMemo, useRef } from 'react'
import type { LineageEdge, LineageViaPoint } from '@shared/models/lineage'
import { viaEquals } from './edge-edit'
import { clientToOwnPt } from './timeline-zoom'
import type { EdgeEditState } from './edge-edit-session-model'
import type { Pt } from './routing/anchors'

/** store 读面端口（回执确认读权威 via——宿主传 useLineageStore.getState；缺席=不确认） */
type EdgeLookup = () => { edges: LineageEdge[] }

/** 原生双击来源（svg 层按实际 target 归类——事件归属单入口） */
export type EdgeDblSource =
  | { kind: 'line-body'; edgeId: string }
  | { kind: 'vertex-handle'; edgeId: string }
  | { kind: 'other' }

/** 三格裁决：add=普通线身加点一次；adopt=采纳该手势已提交结果（零写面）；
 *  ignore=不接管（事件不被消费） */
export type EdgeDblVerdict =
  | { action: 'add'; edgeId: string }
  | { action: 'adopt' }
  | { action: 'ignore' }

/** 一次主键点击串的短时凭据（首拍来自已选线身时建立） */
interface SegGesture {
  edgeId: string
  /** 首拍进入会话前的工作 via（物化提交的实际前进对账基准） */
  startVia: LineageViaPoint[]
  /** 真实拖动发生过（首拍段会话或第二拍顶点会话）——凭据作废 */
  moved: boolean
  /** [E2 回炉 r1-F3] 已接纳待回执：首拍零位移提交被提交门接受后的目标 via
   *  （提交门规范化实参；null=门拒/未提交——不记账）。回执确认在消费时经
   *  权威 store 判定（acceptedVia 状态+confirmLanded 谓词），不记门后同步读数 */
  acceptedVia: LineageViaPoint[] | null
}

export interface EdgeHitGestureApi {
  /** 首拍 pointerdown 命中已选线身（onSegDown 入口）——建立/替换凭据（替换前暂存
   *  旧凭据交串证人裁决，见 noteChordBeat） */
  armSegBeat(edgeId: string, startVia: LineageViaPoint[]): void
  /** [P2 返工 B3] svg 层 mousedown 串证人：detail=1 新串首拍=废弃被替旧凭据；≥2 同串第二拍=恢复首拍被整替凭据（P2-0 实测 pointerdown detail 恒 0——判别源=mousedown） */
  noteChordBeat(detail: number): void
  /** 任一相关会话出现真实 move——凭据声明作废 */
  markMoved(): void
  /** [E2 回炉 r1-F3] 首拍零位移提交路：提交门接受（非拒绝返回）后记「已接纳」
   *  目标 via（=门规范化实参）。不读 store——课题链回显异步，门后同步读数恒为
   *  起始 via（记账恒败的旧缺陷）；回执确认由 resolveDbl 消费时判定 */
  noteAcceptedCommit(edgeId: string, acceptedVia: LineageViaPoint[]): void
  /** 会话收尾（idle/Esc/中断/换图换工具/边失效）与卸载清残留 */
  clear(): void
  /** 唯一双击分派裁决（调用即消费凭据——一个原生事件只消费一次） */
  resolveDbl(source: EdgeDblSource): EdgeDblVerdict
}

/** 原生双击实际 target 归类（EdgeHitLayer svg 层消费——柄/线身/其他；
 *  顶点方柄属当前选中边——手柄集只对 selected 边渲染，免透传边 id） */
export function classifyEdgeDblSource(target: Element, selectedEdgeId: string | null): EdgeDblSource {
  if (target.closest('[data-testid="edge-handle-vertex"]') !== null) {
    return { kind: 'vertex-handle', edgeId: selectedEdgeId ?? '' }
  }
  const body = target.closest('.tl-edge-hit[data-edge-id]')
  if (body !== null) return { kind: 'line-body', edgeId: body.getAttribute('data-edge-id') ?? '' }
  return { kind: 'other' }
}

export function useEdgeHitGestures(store?: EdgeLookup): EdgeHitGestureApi {
  const ref = useRef<SegGesture | null>(null)
  /** [P2 返工 B3] armSegBeat 整替前暂存的旧凭据（串证人裁决：新串首拍废弃/同串第二拍恢复） */
  const pendingRef = useRef<SegGesture | null>(null)

  const armSegBeat = useCallback((edgeId: string, startVia: LineageViaPoint[]): void => {
    pendingRef.current = ref.current // 整替前暂存——去留由 noteChordBeat 按原生串 detail 裁决
    ref.current = { edgeId, startVia: startVia.map((v) => ({ ...v })), moved: false, acceptedVia: null }
  }, [])

  const noteChordBeat = useCallback((detail: number): void => {
    const pending = pendingRef.current
    pendingRef.current = null
    // detail=1 新串首拍=废弃被替旧凭据（下一普通串覆盖旧串）；≥2 同串第二拍=恢复首拍被整替凭据
    if (detail !== 1 && pending !== null) ref.current = pending
  }, [])

  const markMoved = useCallback((): void => {
    const g = ref.current
    if (g !== null) g.moved = true
  }, [])

  const noteAcceptedCommit = useCallback((edgeId: string, acceptedVia: LineageViaPoint[]): void => {
    const g = ref.current
    // 门拒不冒记（commitEdgeVia 拒绝=false 不到此处——调用点判 ok）；空 via=清除
    // 路不属物化记账；真实拖动过的凭据作废
    if (g === null || g.edgeId !== edgeId || g.moved) return
    if (acceptedVia.length === 0) return
    g.acceptedVia = acceptedVia.map((v) => ({ ...v }))
  }, [])

  /** [E2 回炉 r1-F3] 回执确认（消费时判）：权威 store 该边经由已等于已接纳目标
   *  via=回显落定（已落库）；终局拒绝/结果未知的行保持旧经=不确认（不冒充已提交）。
   *  store 端口缺席=无法确认（不 adopt——降级为普通加点的既有合约面） */
  const confirmLanded = (edgeId: string, via: LineageViaPoint[]): boolean => {
    const row = store?.().edges.find((x) => x.id === edgeId)
    return row !== undefined && viaEquals(row.via ?? [], via)
  }

  const clear = useCallback((): void => {
    ref.current = null
    pendingRef.current = null
  }, [])

  const resolveDbl = useCallback((source: EdgeDblSource): EdgeDblVerdict => {
    const g = ref.current
    ref.current = null
    if (source.kind === 'line-body') {
      // ②第二拍仍落线身但首拍已完成同一加点且回执确认=采纳该结果不再写
      if (g !== null && g.edgeId === source.edgeId && !g.moved && g.acceptedVia !== null && confirmLanded(g.edgeId, g.acceptedVia)) return { action: 'adopt' }
      // ③跨边串（另一条线的线身）不接管——不查 store（他边回执不外借）
      if (g !== null && g.edgeId !== source.edgeId && g.acceptedVia !== null) return { action: 'ignore' }
      // ①普通线身（含无凭据的程序直派 path dblclick=既有合法合约）
      return { action: 'add', edgeId: source.edgeId }
    }
    if (source.kind === 'vertex-handle') {
      // ②同手势刚产生的顶点覆盖线身且回执确认=采纳已提交结果；已存在的柄/跨边柄不借用
      if (g !== null && g.edgeId === source.edgeId && !g.moved && g.acceptedVia !== null && confirmLanded(g.edgeId, g.acceptedVia)) return { action: 'adopt' }
      return { action: 'ignore' }
    }
    return { action: 'ignore' }
  }, [store])

  return useMemo(() => ({ armSegBeat, noteChordBeat, markMoved, noteAcceptedCommit, clear, resolveDbl }), [armSegBeat, noteChordBeat, markMoved, noteAcceptedCommit, clear, resolveDbl])
}

/** [F-EDGEDBL-01] svg 局部事件层唯一双击分派（EdgeHitLayer onDoubleClick 消费
 *  ——第二拍换靶落首拍物化顶点柄时 path 处理器不在冒泡路径=历史漏消费面）；
 *  按原生实际 target 归类来源→凭据三格裁决，非 ignore 即消费 preventDefault。
 *  [UI02] 调线入口不随模式启停：原按编辑模式拒绝分派的入参退役，是否写入
 *  只由来源裁决与提交门判定 */
export function onSurfaceDbl(
  ev: { target: EventTarget | null; clientX: number; clientY: number; preventDefault(): void },
  edit: { state: EdgeEditState; onEdgeSurfaceDbl(source: EdgeDblSource, pt: Pt): EdgeDblVerdict },
  hostRef: React.RefObject<SVGSVGElement | null>
): void {
  const t = ev.target
  const content = hostRef.current?.parentElement
  if (!(t instanceof Element) || !(content instanceof HTMLElement)) return
  const source = classifyEdgeDblSource(t, edit.state.phase === 'idle' ? null : edit.state.edgeId)
  const pt = clientToOwnPt(content.getBoundingClientRect(), ev.clientX, ev.clientY)
  if (edit.onEdgeSurfaceDbl(source, pt).action !== 'ignore') ev.preventDefault()
}

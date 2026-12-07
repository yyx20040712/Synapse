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
 */
import { useCallback, useMemo, useRef } from 'react'
import type { LineageViaPoint } from '@shared/models/lineage'
import { viaEquals } from './edge-edit'
import { clientToOwnPt } from './timeline-zoom'
import type { EdgeEditState } from './edge-edit-session-model'
import type { Pt } from './routing/anchors'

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
  /** 首拍零位移提交被提交门接受且 store 实际前进后的 via（null=未提交） */
  committed: LineageViaPoint[] | null
}

export interface EdgeHitGestureApi {
  /** 首拍 pointerdown 命中已选线身（onSegDown 入口）——建立/替换凭据（替换前暂存
   *  旧凭据交串证人裁决，见 noteChordBeat） */
  armSegBeat(edgeId: string, startVia: LineageViaPoint[]): void
  /** [P2 返工 B3] svg 层 mousedown 串证人：detail=1 新串首拍=废弃被替旧凭据；≥2 同串第二拍=恢复首拍被整替凭据（P2-0 实测 pointerdown detail 恒 0——判别源=mousedown） */
  noteChordBeat(detail: number): void
  /** 任一相关会话出现真实 move——committed 声明作废 */
  markMoved(): void
  /** 首拍零位移提交路：expected=提交门实参；storeAfter=门后 store 读数——
   *  仅两者一致且相对起始 via 实际前进时记一次已提交（store 闸） */
  noteZeroMoveCommit(edgeId: string, expected: LineageViaPoint[], storeAfter: LineageViaPoint[]): void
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

export function useEdgeHitGestures(): EdgeHitGestureApi {
  const ref = useRef<SegGesture | null>(null)
  /** [P2 返工 B3] armSegBeat 整替前暂存的旧凭据（串证人裁决：新串首拍废弃/同串第二拍恢复） */
  const pendingRef = useRef<SegGesture | null>(null)

  const armSegBeat = useCallback((edgeId: string, startVia: LineageViaPoint[]): void => {
    pendingRef.current = ref.current // 整替前暂存——去留由 noteChordBeat 按原生串 detail 裁决
    ref.current = { edgeId, startVia: startVia.map((v) => ({ ...v })), moved: false, committed: null }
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

  const noteZeroMoveCommit = useCallback((edgeId: string, expected: LineageViaPoint[], storeAfter: LineageViaPoint[]): void => {
    const g = ref.current
    // 门后 store 闸：提交门非拒绝返回不冒记——须 expected 与 store 读数一致、
    // 非空且相对首拍起始 via 实际前进（EdgeHitLayer 首拍物化凭据）
    if (g === null || g.edgeId !== edgeId || g.moved) return
    if (expected.length === 0 || storeAfter.length === 0) return
    if (!viaEquals(expected, storeAfter)) return
    if (viaEquals(g.startVia, storeAfter)) return
    g.committed = storeAfter.map((v) => ({ ...v }))
  }, [])

  const clear = useCallback((): void => {
    ref.current = null
    pendingRef.current = null
  }, [])

  const resolveDbl = useCallback((source: EdgeDblSource): EdgeDblVerdict => {
    const g = ref.current
    ref.current = null
    if (source.kind === 'line-body') {
      // ②第二拍仍落线身但首拍已完成同一加点=采纳该手势已提交结果
      if (g !== null && g.edgeId === source.edgeId && !g.moved && g.committed !== null) return { action: 'adopt' }
      // ③跨边串（另一条线的线身）不接管——防借用的凭据冒充/跨边采纳
      if (g !== null && g.edgeId !== source.edgeId && g.committed !== null) return { action: 'ignore' }
      // ①普通线身（含无凭据的程序直派 path dblclick=既有合法合约）
      return { action: 'add', edgeId: source.edgeId }
    }
    if (source.kind === 'vertex-handle') {
      // ②同手势刚产生的顶点覆盖线身=采纳已提交结果；已存在的柄/跨边柄不借用
      if (g !== null && g.edgeId === source.edgeId && !g.moved && g.committed !== null) return { action: 'adopt' }
      return { action: 'ignore' }
    }
    return { action: 'ignore' }
  }, [])

  return useMemo(() => ({ armSegBeat, noteChordBeat, markMoved, noteZeroMoveCommit, clear, resolveDbl }), [armSegBeat, noteChordBeat, markMoved, noteZeroMoveCommit, clear, resolveDbl])
}

/** [F-EDGEDBL-01] svg 局部事件层唯一双击分派（EdgeHitLayer onDoubleClick 消费
 *  ——第二拍换靶落首拍物化顶点柄时 path 处理器不在冒泡路径=历史漏消费面）；
 *  按原生实际 target 归类来源→凭据三格裁决，非 ignore 即消费 preventDefault */
export function onSurfaceDbl(
  ev: { target: EventTarget | null; clientX: number; clientY: number; preventDefault(): void },
  editEnabled: boolean,
  edit: { state: EdgeEditState; onEdgeSurfaceDbl(source: EdgeDblSource, pt: Pt): EdgeDblVerdict },
  hostRef: React.RefObject<SVGSVGElement | null>
): void {
  if (editEnabled !== true) return
  const t = ev.target
  const content = hostRef.current?.parentElement
  if (!(t instanceof Element) || !(content instanceof HTMLElement)) return
  const source = classifyEdgeDblSource(t, edit.state.phase === 'idle' ? null : edit.state.edgeId)
  const pt = clientToOwnPt(content.getBoundingClientRect(), ev.clientX, ev.clientY)
  if (edit.onEdgeSurfaceDbl(source, pt).action !== 'ignore') ev.preventDefault()
}

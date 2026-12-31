/**
 * 脉络连线重算 hook：布局信号经 rAF 合并后采集快照，按 [F-LANEGRID-01 B3]
 * 增量计划执行（设计稿 §6 更新计算集——rerun.planRerun 决策单源）：
 * - zero（inputs 几何面全等+快照全等+全局信号未变=视觉字段-only/重复触发）
 *   → 零重算（paths/锚占用发布均不动）；
 * - single（恰一条边 via 变+布局未变）→ routeEdge 单边重投影（carried=其余
 *   边路径=当前占用快照）+其余边路径引用复用；
 * - full（布局变化/结构 diff/全局信号〔uiScale 档变/渲染组结构变〕/首算）
 *   → computeRerouteScope 计算集+routeAll 全集边（集外边 carried 直通——
 *   逐字节不变；viaClear 边的 via 已在 store 复合单元清除=自动边参算）。
 * blocked 边在一次连续阻塞期间只提示一次；恢复净空后再次阻塞可重新提示。
 */
import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { LineageEdge, LineageNode } from '@shared/models/lineage'
import { showToast } from '../../shared/ui/toast-store'
import { rememberRoutes, remountRoutes, routeOwner } from './last-lineage-routes'
import { publish } from './anchor-occupancy'
import { buildSnapshot } from './edge-overlay-geom'
import {
  planRerun,
  routeAll,
  routeEdge,
  type EdgeGeomInput,
  type RerunPrev,
  type RoutedPath
} from './lineage-routing'

export function useLineageRoutes(args: {
  hostRef: RefObject<SVGSVGElement | null>
  nodes: LineageNode[]
  edges: LineageEdge[]
  inputs: EdgeGeomInput[]
  shiftedIds: ReadonlySet<string>
  groups: readonly unknown[]
  routeEpoch: number
  uiScale?: number
  /** [B3 §3.5] 挂起窗 getter（dragging 激活起→布局终局止——ref-latest 稳定引用）：
   *  run 执行前查位，挂起期不 buildSnapshot/setPaths/publish；RO/rAF 保持连接（挂起不 disconnect），
   *  挂起期路由意图由布局终局 routeEpoch bump 归并（零重醒缺口——L1） */
  isSuspended?: () => boolean
}): RoutedPath[] {
  const [paths, setPaths] = useState<RoutedPath[]>([])
  const notifiedBlocked = useRef<Set<string>>(new Set())
  // 前次运行面（快照/输入/路径/全局信号键——增量差分基准；重挂载随 ref 重建）
  const prevRef = useRef<RerunPrev | null>(null)

  useLayoutEffect(() => {
    const content = args.hostRef.current?.parentElement
    if (!(content instanceof HTMLElement)) return
    let raf = 0
    const run = (): void => {
      raf = 0
      if (args.isSuspended?.() === true) return // [B3 §3.5] 挂起期早退——最终重算由布局终局 bump 承载
      const snap = buildSnapshot(content)
      const plan = planRerun({
        prev: prevRef.current,
        snap,
        inputs: args.inputs,
        uiScale: args.uiScale
      })
      // 视觉字段-only：零重算（路径引用/发布/blocked 提示面均不动）
      if (plan.mode === 'zero') return
      // [UX2] 增量计算预占的手调锚可能改变自动线，只允许无预占的完整结果供重挂使用。
      let owner = plan.mode === 'full' && plan.carried.length === 0 ? routeOwner(args.nodes, args.edges) : null
      const warn = (msg: string): void => {
        owner = null
        console.warn(msg)
      }
      // 本次挂载仍从空画布开始。命中只省去寻路，提示、首次发布和后续差分与冷算共用。
      const restored = prevRef.current === null ? remountRoutes(owner, snap, args.inputs, args.uiScale) : null
      const next = restored ?? (plan.mode === 'single'
        ? args.inputs.map((e) =>
            e.edgeId === plan.input.edgeId
              ? routeEdge(plan.input, snap, warn, plan.carried)
              : plan.keep.get(e.edgeId)!
          )
        : routeAll(args.inputs, snap, warn, plan.carried))
      const blocked = new Set(next.filter((p) => p.clearance === 'blocked').map((p) => p.edgeId))
      for (const edgeId of blocked) {
        if (!notifiedBlocked.current.has(edgeId)) showToast('该连线暂无可行走线', 'error')
      }
      notifiedBlocked.current = blocked
      setPaths(next)
      // 锚占用仍发布完整路由结果；blocked 只撤销线条，不删除边或钉定锚数据。
      publish(next)
      prevRef.current = {
        snap,
        inputs: args.inputs,
        paths: next,
        uiScale: args.uiScale
      }
      rememberRoutes(owner, prevRef.current)
    }
    raf = requestAnimationFrame(run)
    const ro =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => {
            if (raf !== 0) cancelAnimationFrame(raf)
            raf = requestAnimationFrame(run)
          })
    ro?.observe(content)
    return () => {
      if (raf !== 0) cancelAnimationFrame(raf)
      ro?.disconnect()
    }
  }, [args.hostRef, args.nodes, args.edges, args.inputs, args.shiftedIds, args.groups, args.routeEpoch, args.uiScale, args.isSuspended])

  return paths
}

/**
 * [F-EDGEDBL-01 P2 返工 W3] lineage-edge-geometry —— 边 e2e 几何辅助（自
 * lineage-edge-dbl.spec 抽出——spec 250 行门内迁；命中归属守卫+车道表观测）。
 * 坐标输入口径：水平 stroke-only path 客户矩形零高（Playwright 判不可见）——
 * 点/双击走 win.mouse 坐标通道，前置=elementFromPoint 归属实证（计划 §7 口径，
 * 非 force 对抗产品闸）。
 */
import { expect, type Page } from '@playwright/test'

/** 段身可命中验证：elementFromPoint 命中 .tl-edge-hit；edgeId 给定时加归属守卫 */
export async function expectSegmentAt(win: Page, x: number, y: number, edgeId?: string): Promise<void> {
  const desc = await win.evaluate(
    (pos: [number, number]) => {
      const el = document.elementFromPoint(pos[0], pos[1])
      return el instanceof Element
        ? `${el.getAttribute('data-testid') ?? el.getAttribute('class') ?? el.tagName}|${el.getAttribute('data-edge-id') ?? ''}`
        : String(el)
    },
    [x, y] as [number, number]
  )
  expect(desc, `段身 elementFromPoint 守卫 @(${String(x)},${String(y)})`).toContain('tl-edge-hit')
  if (edgeId !== undefined) expect(desc, `段身归属守卫 ${edgeId}`).toContain(edgeId)
}

/** 该边可见路线折线顶点（d 属性 own 域坐标序列——与提交门共用同一车道表，物化/
 *  加点落格值=路线顶点精确值；data-lane 占道观测可缺省不可靠，route d 恒在） */
export async function readRoutePts(win: Page, edgeId: string): Promise<Array<[number, number]>> {
  const d = await win.evaluate(
    (eid: string) => document.querySelector(`.tl-edge[data-edge-id="${eid}"]`)?.getAttribute('d') ?? '',
    edgeId
  )
  const nums = d.match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? []
  const pts: Array<[number, number]> = []
  for (let i = 0; i + 1 < nums.length; i += 2) pts.push([nums[i]!, nums[i + 1]!])
  return pts
}

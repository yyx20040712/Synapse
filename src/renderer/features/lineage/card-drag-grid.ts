/**
 * [F-SLOTGRID-01 U3] card-drag-grid —— 拖拽插入点/候选槽阵列算术域（设计书
 * docs/design/2026-10-07_f-slotgrid01-design.md v1.4 §5.5/§8-U3；INV-111
 * 消费面实现——简报预裁决 D1：capacity.ts 禁改，插入语义归本件）。
 *
 * [UI02] 月内实格命中由 drag-session-geometry 消费，候选集合由 month-frame-grid
 * 按预览占位生成，drag-slot-candidates 按格定位。含源布局在本次移动中保持原来的
 * 齐次格距与行数基准，不随让位反馈漂移。px/py 相对月框 padding-box 原点（INV-144）。
 * 计算不依赖 DOM，测试见 lineage-drag-grid、lineage-ui02-hits。
 */
import {
  CARD_W,
  FRAME_PAD_LEFT,
  FRAME_PAD_TOP,
  PITCH_X,
  PITCH_Y,
  capacityOfRow,
  hitTest,
  indexOf,
  partitionRows,
  phaseOfRow,
  positionOf
} from './capacity'

/**
 * 网格命中→others 序插入位（INV-111 算式消费面）：
 * 1. hitTest（capacity 同源）按含源 rowCounts 命中卡位 {row,col,index}——
 *    残行钳/行钳/防御守卫全部沿承 capacity 数学（U1 已 21 例锁）；
 * 2. 命中卡中心 x 前侧=插其前（p=index）/后侧=插其后（p=index+1）——p 为
 *    含源坐标插入位 [0,total]；
 * 3. 源卡剔除映射：p>srcIdx 时 others 序=p−1（源及其后卡整体左移一格），
 *    否则 p——p∈{srcIdx,srcIdx+1} 同归 srcIdx（源自身槽前后双侧恒稳=无
 *    双稳带，滞回治理数学锚）。
 * 防御：total≤0/srcIdx 出界→钳回 [0,total-1]；px/py 非有限经 hitTest 守卫
 * 归 {0,0,0}。返回值恒落 [0,total-1]（sweep 单测锁）。
 */
export function insertIndexFromGrid(
  px: number,
  py: number,
  w: number,
  total: number,
  srcIdx: number
): number {
  if (!(total > 0)) return 0
  const rowCounts = partitionRows(total, w).map((r) => r.length)
  const hit = hitTest(px, py, w, rowCounts)
  const centerX = FRAME_PAD_LEFT + phaseOfRow(hit.row) + PITCH_X * hit.col + CARD_W / 2
  const p = px < centerX ? hit.index : hit.index + 1
  const src = Math.max(0, Math.min(Math.round(srcIdx), total - 1))
  const idx = p > src ? p - 1 : p
  return Math.max(0, Math.min(idx, total - 1))
}

/** 候选槽左上角与实际格坐标同源，含奇行相位，单位为月框 padding-box 内的像素。 */
export function candidateSlotAt(k: number, w: number): { x: number; y: number } {
  const { row, col } = positionOf(k, w)
  return {
    x: FRAME_PAD_LEFT + phaseOfRow(row) + PITCH_X * col,
    y: FRAME_PAD_TOP + PITCH_Y * row
  }
}

/** [UI02] 含源行数不随预览变。空格直接命中；实卡仍按中心前后插入，
 *  在连续占用区间内向源格让位。扩展行延续奇偶相位，不经过末卡钳制。 */
export function gridDropSlot(
  x: number, y: number, width: number, slots: readonly number[], source: number, extend: boolean
): number {
  const last = slots[slots.length - 1]!
  if (!(width > 0) || !Number.isFinite(width)) {
    return extend ? last : insertIndexFromGrid(x, y, width, last + 1, source)
  }
  const lastRow = positionOf(last, width).row
  const row = extend ? lastRow + 1 : Math.min(lastRow, Math.max(0, Math.floor((y - FRAME_PAD_TOP) / PITCH_Y)))
  const col = Math.round((x - FRAME_PAD_LEFT - phaseOfRow(row) - CARD_W / 2) / PITCH_X)
  const cell = indexOf(row, Math.max(0, Math.min(col, capacityOfRow(row, width) - 1)), width)
  if (!slots.includes(cell)) return cell
  return insertIndexFromGrid(x, y, width, last + 1, source)
}

/** [INV-185] total 为原末格+1。拖动中的实际占位（含目标格）决定哪些格仍可选。 */
export function candidateCells(total: number, w: number, occupied?: readonly number[], extend = false): number[] {
  if (!(total > 0) || !Number.isFinite(w) || w <= 0) return []
  const end = indexOf(positionOf(total - 1, w).row + (extend ? 2 : 1), 0, w)
  const taken = new Set(occupied)
  const cells: number[] = []
  for (let i = occupied === undefined ? total : 0; i < end; i++) {
    if (!taken.has(i)) cells.push(i)
  }
  return cells
}

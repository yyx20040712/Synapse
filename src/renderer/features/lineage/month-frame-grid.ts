// ui02-6: [UI02 第 6 项·月内落槽] 月框格号投射纯函数（2026-12-21 新增；静态批建件，预览批扩为 frameView）。
/**
 * month-frame-grid —— 月框「格号→行列」投射与手调撑宽的纯函数（零 DOM 零 React）。
 * 格号语义单源=@shared/lineage/month-slots：monthGrid 给手调组按 slotWidth 的同一容量
 * 解释稀疏格号、给自动组紧凑序号；placeSlot 给让位投影。候选格单源=card-drag-grid
 * candidateCells（与候选坐标 candidateSlotAt 同一容量算式）。本件两件事：
 * - frameView：把静态／拖拽预览／settle 三相位统一成一张行内格位表（rows[行][列]）。
 *   · 静态与 settle：每卡实格——settle=placeSlot(拖前分布, 源格, 终格) 投影一次；行到
 *     最后一张卡所在行为止，落位后不留空尾行；行首、卡间与整行空位都占位不压紧（需求
 *     「保留手动空位」），行末空位不生成元素。
 *   · active：拖前行数不变（基准行恒在——框高不跳、拖卡的保育父节点常驻）；实态槽在流占
 *     被拖卡的目标格；extend 时新增一行在流。框外且不在下拉带时，陈旧的新行目标视作回弹
 *     源格——不残留临时行（零加深目标由类面承担）。
 *   · 候选=源月未占格（内部空位、末行空位、离流卡让出的源格）＋extend 的整行，不含目标格。
 * - tlContentMinWidth：图内最大手调宽需要的月框下限。月框是块级盒，随内容层同宽（「各框
 *   同宽」），所以只需在内容层抬高下限；地板与横滚沿承 theme-lineage.css 对
 *   var(--tl-frame-min) 的双消费式（月框 min-width／内容层 calc(+140)），这里让 CSS 用
 *   max() 现场比较——地板值 577 不进本件，手调宽不超过地板时结果与原规则相同。
 */
import { monthGrid, placeSlot } from '@shared/lineage/month-slots'
import type { LineageNode } from '@shared/models/lineage'
import { candidateCells } from './card-drag-grid'
import { FRAME_BORDER, FRAME_PAD_LEFT, positionOf } from './capacity'
import type { DragSlotPreview } from './drag-session-model'
import type { TimelineYearGroup } from './lineage-timeline'

/** 行内格位表的空位标记（该列无卡——渲染为只撑列距的占位盒，不是卡、不是槽） */
export const HOLE = -1
/** 行内格位表的实态槽标记（被拖卡的目标格——在流占位，类面 target／faded 由组件定） */
export const TARGET = -2

export interface FrameView {
  /** rows[行][列]=月组 nodes 下标／HOLE／TARGET；列序即行内兄弟序 */
  rows: number[][]
  /** 网格内容宽（候选坐标算式入参；自动组未量测=0） */
  width: number
  /** 被拖卡在 nodes 的下标（无拖拽=-1） */
  srcIdx: number
  /** active：拖卡保育行=拖前原格所在行；其余相位 -1 */
  fosterRow: number
  /** active：候选格号（升序，不含目标格）；其余相位为空 */
  cands: number[]
}

/** 格号→行列：mark 下标的成员记 TARGET，minRows 保证行数不少于拖前行（中间整行空位保留为空数组） */
function layout(cells: readonly number[], width: number, mark: number, minRows: number): number[][] {
  const byRow: number[][] = []
  cells.forEach((cell, idx) => {
    const { row, col } = positionOf(cell, width)
    ;(byRow[row] ??= [])[col] = idx === mark ? TARGET : idx
  })
  return Array.from({ length: Math.max(minRows, byRow.length) }, (_, row) => {
    const line = byRow[row]
    return Array.from({ length: line?.length ?? 0 }, (_, col) => line?.[col] ?? HOLE)
  })
}

/**
 * 月框行内格位表。grid 取值顺序：会话显式传入的拖前分布（slot.grid——手调组以 slotWidth
 * 为准、settle 传终局）优先；缺席时 monthGrid(nodes, frameW)——自动组拖中按最新 props.frameW
 * 重算，候选随容量实时重排。前置条件：nodes 已按 lineageOrder 排好、格号与成员同下标。
 */
export function frameView(nodes: readonly LineageNode[], slot: DragSlotPreview | null, frameW: number): FrameView {
  const grid = slot?.grid ?? monthGrid(nodes, frameW)
  const width = grid.width
  const srcIdx = slot === null ? -1 : nodes.findIndex((n) => n.id === slot.nodeId)
  const last = grid.slots[grid.slots.length - 1] ?? -1
  if (slot === null || srcIdx < 0) {
    return { rows: layout(grid.slots, width, -1, 0), width, srcIdx, fosterRow: -1, cands: [] }
  }
  const from = grid.slots[srcIdx] ?? 0
  const base = positionOf(last, width).row + 1 // 拖前行数
  let to = slot.insertIdx
  if (slot.active && slot.extend !== true && positionOf(to, width).row >= base) to = from
  const cells = placeSlot(grid.slots, from, to)
  if (!slot.active) return { rows: layout(cells, width, -1, 0), width, srcIdx, fosterRow: -1, cands: [] }
  return {
    rows: layout(cells, width, srcIdx, base),
    width,
    srcIdx,
    fosterRow: positionOf(from, width).row,
    // occupied=在流卡实格（离流卡除外）；total=最大原格+1 定原始行数上界；extend 追加整行
    cands: candidateCells(last + 1, width, cells.filter((_, i) => i !== srcIdx), slot.extend === true).filter(
      (k) => k !== to
    )
  }
}

/** 内容层相对月框的横向留白：.tl-month 横 margin 92＋.tl-content 横 padding 48
 *  （theme-lineage.css 两条规则的镜像——改那两处须同步本值） */
const CONTENT_CHROME_X = 140

/**
 * 图内存在手调组时返回 .tl-content 的 min-width 值，否则 undefined（内容层沿样式表规则）。
 * 表达式两支都带内容层留白：第一支=地板（月框地板 var(--tl-frame-min)＋留白，与样式表
 * calc(var(--tl-frame-min) + 140px) 同值），第二支=最大手调宽（内容宽＋框 chrome：左右
 * padding 与 border 取 capacity 常量）。月框自身不写——块级盒随内容层变宽。
 * 手调宽取 monthGrid(nodes, 0).width：自动组恒 0、手调组=slotWidth（规范宽），跨组取最大。
 * 不拿量测 frameW 作判据——视口可能恰等于手调宽，窗口收窄或重测量会先把地板判丢。
 */
export function tlContentMinWidth(groups: readonly TimelineYearGroup[]): string | undefined {
  let manual = 0
  for (const g of groups) {
    for (const m of g.months) manual = Math.max(manual, monthGrid(m.nodes, 0).width)
  }
  if (manual <= 0) return undefined
  const frame = `${manual}px + ${2 * (FRAME_PAD_LEFT + FRAME_BORDER)}px`
  return `max(calc(var(--tl-frame-min) + ${CONTENT_CHROME_X}px), calc(${frame} + ${CONTENT_CHROME_X}px))`
}

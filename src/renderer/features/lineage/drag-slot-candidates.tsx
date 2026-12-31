// b3: B3 commit C（2026-11-22）——G 空槽 occupancy mask（设计稿 §6.8：旧方案
// 「含源网格全体 cell 0..total−1 除 insertIdx 逐格 faded+被卡覆盖靠 .cand z3
// 提层兜可见」整体退役=方案切换删旧；候选不再与卡同 cell，覆盖场景不存在）。
// ui02-6: [UI02 第 6 项·月内落槽] 候选格改由 month-frame-grid frameView 给出（源月未占格
// ＋extend 整行，不含目标格），本件只负责坐标与类面——旧 insertIdx/total/frameW 入参与
// 内部 candidateCells 调用随方案切换删除（候选算式单源不变）。
/**
 * [F-LGRAPH-01②U6→B3 §6] DragCandidates —— 拖拽候选空槽族（occupancy mask
 * 形态：候选=源月未占格——内部空位、末行空位、离流卡让出的源格，以及 extend 时
 * 新增的一整行；目标格是实态槽，不在候选内）。坐标=candidateSlotAt（与候选落点
 * 同源单源——positionOf 同一数学，含 φ_r 奇偶相位）。
 * `.drag-slot.cand` z-index:3 层级声明保留（INV-145④ 层级契约不撤——旧
 * 「被卡覆盖」病灶描述随方案退役）。unmeasured（width≤0）→候选=∅（有限网格
 * 降级——由 candidateCells 给出）。
 */
import { candidateSlotAt } from './card-drag-grid'

export function DragCandidates(props: {
  /** 候选格号（升序；升序映射为文档序——e2e/单测按坐标字面断言） */
  cells: readonly number[]
  /** 网格内容宽（手调组=规范宽；自动组=月框量测宽——候选坐标算式入参） */
  width: number
}): JSX.Element {
  return (
    <>
      {props.cells.map((k) => {
        const pos = candidateSlotAt(k, props.width)
        return (
          <div
            className="drag-slot cand faded"
            data-testid="drag-slot-cand"
            key={k}
            style={{ position: 'absolute', left: `${pos.x}px`, top: `${pos.y}px` }}
          >
            置入
          </div>
        )
      })}
    </>
  )
}

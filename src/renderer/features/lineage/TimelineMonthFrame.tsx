// b3: B3 commit A 纯拆件（2026-11-22——自 TimelineYears.tsx 拆出；代码与锚
// 注释同迁，行为零变）
// b3: B3 commit B 子波 2（§8）：memo+isSrc 判定——slot 瞬态变化只重渲染源月框
// 子树（宿主 TimelineYears 仅向源框传 slot[其余=null]+renderCard useCallback
// 稳定——shallow 比较即等价 isSrc 判定；props 类型导出供 render-count 探针）。
// ui02-6: [UI02 第 6 项·月内落槽] 行内格位改由 month-frame-grid frameView 单源给出（格号
// 投射——手调组保留卡间/行首空位与整行空位；自动组=紧凑序号，与旧分行同形）。拖拽三相位：
// active=拖前行数不变＋实态槽在流占目标格＋extend 新增一行在流＋拖卡驻保育行末位；
// settle=placeSlot 投影后卡回流入目标实格。旧 kids/partitionRows 插入位渲染随方案切换删除。
/**
 * [B3 §4] TimelineMonthFrame —— 单月框件：月标（骑框线）+extend 类
 * （.month-frame.stretch——--lg-pull 消费）+foster row 编排（拖卡驻保育行）+
 * DragCandidates 接线（候选槽族挂源框）。行内格位=month-frame-grid frameView。
 * [T3-P8] 槽位拖拽渲染：active=拖起（.drag-slot「置 入」在流占目标格+拖卡驻原行
 * （keyed 同父保育——F-DRAGREMOUNT-01）.dragging **absolute 离流**（定位驻卡
 * 链 offsetParent——坐标域见 card-drag-session）+占位槽类面=overFrame 真实
 * .target 唯一加深/假 .faded 淡化——B3 §6.3）；
 * !active=settle 落位（卡回流入目标实格，FLIP 飞行由 useCardDrag 命令式接管）。
 * [lnfix2] 月组框 ref 注册链退役（跨月联动死码）；data-frame-key 属性保留
 * （e2e 断言锚沿承）。
 * [B3 §3.4] pullStyle（React inline --lg-pull）退役——pullPx 跟随量改拖拽会话帧批
 * 直写 frame.style（card-drag-session 段 0/段 1，extend=true 条件写/真变假
 * removeProperty）；本件只承载 .stretch 类挂载/摘除（slot.extend 真变化=提交面 4）。
 */
import { memo, type CSSProperties } from 'react'
import type { LineageNode } from '@shared/models/lineage'
import { frameKeyOf } from './lineage-timeline'
import { CARD_W } from './capacity'
import { HOLE, TARGET, frameView } from './month-frame-grid'
import { DragCandidates } from './drag-slot-candidates'
import { TimelineCardRow } from './TimelineCardRow'
import type { DragSlotPreview } from './useCardDrag'

/** [UI02 第 6 项] 空位占位盒：与卡同宽且不可压缩——行内 gap 72 把后续卡顶到自己的列 */
const HOLE_STYLE: CSSProperties = { width: CARD_W, flexShrink: 0 }

export interface TimelineMonthFrameProps {
  year: number | null
  month: number | null
  /** 月组卡序（组内序=nodes 序单源 INV-75） */
  nodes: LineageNode[]
  /** [T3-P8] 拖拽槽位预览（active/settle 两相位；[B3 §8] 宿主只传源框——非源框恒 null=memo 判定面） */
  slot: DragSlotPreview | null
  /** [F-SLOTGRID-01 U1] 月框内容宽（use-capacity-layout 量测；0=unmeasured
   *  降级=全部卡入首行单行——jsdom/空图同态） */
  frameW: number
  /** 卡面构造（父件闭包——pubNos/选中/拾取源高亮全经其注入；[B3 §8] useCallback 稳定引用） */
  renderCard: (n: LineageNode, dragging: boolean) => JSX.Element
}

export const TimelineMonthFrame = memo(function TimelineMonthFrame(props: TimelineMonthFrameProps): JSX.Element {
  const key = frameKeyOf(props.year, props.month)
  const slot = props.slot !== null && props.slot.srcKey === key ? props.slot : null
  const view = frameView(props.nodes, slot, props.frameW)
  const dragging = slot !== null && slot.active
  // 行内一格的三种形态：空位=占位盒；实态槽=被拖卡目标格的在流占位（[B3 §6.3] 唯一加深
  // target=仅 active∧overFrame，框外为 faded——零 target）；其余=卡
  const cell = (v: number, r: number, col: number): JSX.Element =>
    v === HOLE
      ? <div key={`hole-${r}-${col}`} className="tl-hole" style={HOLE_STYLE} />
      : v === TARGET
        ? <div key="__drag_ph" className={slot?.overFrame === true ? 'drag-slot target' : 'drag-slot faded'}>置 入</div>
        : props.renderCard(props.nodes[v]!, false)
  // [②U6] 框底缘下拉态（拖过底缘=stretch 框高动画腾新行——.38s 曲线 CSS 承载）；
  // 候选槽族（faded 多预览）挂源框内。
  // [F-VISFB-22 C6/B3 §3.4] 框底连续跟随量=会话帧批直写 frame inline --lg-pull
  //（未拉伸底缘起越过量，PULL_BAND_PX 封顶——card-drag-session 段 0/段 1 条件写），
  // theme-lineage-drag.css stretch 规则 calc(38px+var) 消费（基准随
  // FRAME_PAD_BOTTOM 38 同步——F-LANEGRID-01 B4）；缺省回落=旧全量 82px。
  //（--lg-pull=运行时注入动态量——check-quality C-4c DYNAMIC_TOKENS 白名单在册，
  // 双向互指=直写点 card-drag-session.ts）
  const stretching = dragging && slot?.extend === true
  const frameCls = ['month-frame', stretching ? 'stretch' : ''].filter((c) => c !== '').join(' ')
  return (
    <div className={props.month === null ? 'tl-month unknown' : 'tl-month'}>
      {/* [F-LANEGRID-01 B4] 月标骑框线（2026-11-20 用户裁决：中轴
          =框上边界）——注入位置从框内首位提至 .tl-month 直接首位
          （.month-frame overflow:hidden 会裁出框上半；.tl-month
          position:relative 无裁切=包含块基准，与框 border-box 顶
          同位）。原框内顶形态（[F-LINEAGE-02 裁决 7/D-L2-2]）的
          tag 底(框内 20.5px)压卡顶(18px) 2.5px——top ¼/½ 锚桩
          全埋障碍死区（普通跨年图整图 blocked 实证）；骑线后框内
          只占下半 10px，配合 FRAME_PAD_TOP=38 帧顶带两道
          （卡顶−10/−18 均在 tag 死区下缘 16px 之下）top 锚解封。
          框间通道：tag x 域内框间道损失 1 条（死区上缘=框顶−16），
          由帧顶带 +2 道覆盖（净增益） */}
      <span className="month-tag">
        {props.month === null
          ? `未定月 · ${props.nodes.length} 篇`
          : `${props.month} 月 · ${props.nodes.length} 篇`}
      </span>
      <div className={frameCls} data-frame-key={key}>
        {/* [F-SLOTGRID-01 U1] 行容器逐行渲染（.tl-row 保持 static
            position——拖拽 .dragging absolute 离流的包含块链不变）。
            [UI02 第 6 项] 行内格位=frameView：静态与 settle=每卡实格；
            active=拖前行数不变（[U3 RR1-1] 基准行恒在——框高不跳、
            不生幻影空行）＋实态槽在流占目标格（行内兄弟位=格序）＋
            extend 时新增一行在流（真实行撑高，padding 仍只承载连续
            跟随与回落）。空位渲染为只撑列距的占位盒，行末空位无元素。
            [F-DRAGREMOUNT-01/INV-140] 拖卡驻**保育行=拖前原格所在行**、
            挂该行 kids 数组末位：React 不跨父保育，换父即 remount、
            激活帧写入的 ghost inline 键随旧节点消亡——active 期行键与
            行数恒稳，拖卡跨目标行移动时父节点不变（absolute 定位与
            所在行无关，驻原行零视觉差）。settle（active=false）拖卡
            随投影回流入目标实格，不渲染拖尾。 */}
        {view.rows.map((cells, r) => (
          <TimelineCardRow
            key={r}
            index={r}
            row={cells.map((v, col) => cell(v, r, col))}
            dragTail={dragging && r === view.fosterRow ? props.renderCard(props.nodes[view.srcIdx]!, true) : null}
          />
        ))}
        {dragging && <DragCandidates cells={view.cands} width={view.width} />}
      </div>
    </div>
  )
})

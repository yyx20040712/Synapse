// b3: 回炉批（2026-11-22 B3 独立审查处置——自 card-drag-session.ts 迁驻：会话域
// 模型单源=相位类型+槽位预览+会话记录形状，零逻辑零 DOM；代码与锚注释同迁，
// 行为零变。迁出缘由=card-drag-session 350 行顶格，回炉修复（R1/R2/W2）需行数
// 余量——迁出申报见设计稿 §4 文件表补行）。
// [UI02] 会话记录增 pointerId；指针归属判定 isSessionPointer 驻本件（card-drag-session
// 与 timeline-pan 两处消费——同型判定第三次出现即抽函数）。
/**
 * drag-session-model —— 拖拽会话域模型单源。
 * 消费方：card-drag-session（本体）/useCardDrag（re-export 链保持——
 * TimelineYears/TimelineMonthFrame 经 useCardDrag 导入零改动）；
 * isSessionPointer 另由 timeline-pan 消费。
 */

import type { MonthGrid } from '@shared/lineage/month-slots'
import type { SlotScene } from '@shared/history/lineage-slot-reroute-contract'
import type { FrozenFrameBaseline } from './drag-session-geometry'

export type DragPhase = 'idle' | 'pending' | 'dragging' | 'settle'

/** 槽位预览（TimelineYears 渲染源：active=拖起[占位槽在场+拖卡离流]；active=false=settle 落位[卡回文档流@insertIdx+FLIP 飞行]） */
export interface DragSlotPreview {
  nodeId: string
  srcKey: string
  /** 目标实格号，不再是数组下标。 */
  insertIdx: number
  grid?: MonthGrid
  active: boolean
  /** 指针在源月框内（框外槽淡化 .55——[回炉观测] 旧文 .35 为 mask 方案前值，随本批校正） */
  overFrame: boolean
  /** [②U6] 框底缘下拉态（PULL_BAND_PX 详注=drag-session-geometry）；[B3 §3.4] 类面=提交面 4——跟随量 pullPx 不经 React（帧批直写 --lg-pull） */
  extend?: boolean
}

export interface DragSession {
  nodeId: string
  srcKey: string
  frameEl: HTMLDivElement | null
  srcIds: string[]
  grid: MonthGrid
  manual: boolean
  scene?: SlotScene
  scroll0: { x: number; y: number }
  sx: number
  sy: number
  /** [②U7→F-VISFB-31] 抓取偏移=own 域（÷s_eff——激活帧批覆写） */
  ox: number
  oy: number
  /** [B3 迁移 3/4] exceeded latch（事件时点纯算术置位；激活判定在帧批 4b） */
  exceeded: boolean
  /** [B3 迁移 4b] 激活帧批已执行（会话域 phase=dragging 镜像——终局批/泵/段 0 闸分流源） */
  activated: boolean
  /** [B3 §3.2] 待处理指针（事件记录→帧批消费；终局批据此判「未 flush」） */
  pointerDirty: boolean
  /** [②U7→F-VISFB-31] 拖影位置=own 域（flight job 同域传递） */
  ghost: { x: number; y: number }
  /** [B3 §5 Option A] 激活锚基准（grab 帧 own 域卡位——translate=ghost−ghost0；left/top=激活锚恒 gFrame）。pointerdown 时点占位=卡 rect client 域原值（激活帧批覆写为 act.ghost own 域——审查 R1 激活帧 ghost 冻结基准读此占位） */
  ghost0: { x: number; y: number }
  /** [C3 甲案] 包含块原点补偿（own 域——详注=drag-session-geometry ActivationFrameRead.frameOrigin；INV-96 族） */
  frameOrigin: { x: number; y: number }
  insertIdx: number
  /** [②U6] 原始槽位（回弹基准——源框外松手飞行落点） */
  srcIdx: number
  overFrame: boolean
  /** [②U6] 框底缘下拉态（冻结基准下拉带内——见 frame0） */
  extend: boolean
  /** [lnfix2] 冻结基准（grab 帧取值+激活帧批校准读——extend 判定源；实时 rect 被占位槽腾行/stretch padding 推高不可读——详注=FrozenFrameBaseline） */
  frame0: FrozenFrameBaseline
  /** [回炉 R1] 拖前 React inline marginLeft——拖起期压 0 防双计，清场恢复（详注=ActivationFrameRead.marginLeft0） */
  marginLeft0: string
  /** [F-VISFB-66 裁定 4] 光标缓存（自动滚动重算输入；B3 起兼帧批唯一判定输入） */
  lastClient: { x: number; y: number }
  /** [UI02] 会话主指（pointerdown 时点绑定）：move/up/cancel 只受理同 pointerId 的事件；无 pointerId 的事件
   *  （jsdom MouseEvent 型／注册表有界 settle 的合成 pointercancel——card-drag-registry requestPointercancelSettle）
   *  放行——合成件不携带会话指针身份 */
  pointerId: number
}

/** [UI02] 会话指针归属：事件 pointerId 与会话主指相同，或事件不带 pointerId（jsdom MouseEvent 型／注册表
 *  有界 settle 的合成 pointercancel——card-drag-registry requestPointercancelSettle）→ 属于本会话。
 *  他指的 move/up/cancel 一律不属于本会话。 */
export function isSessionPointer(eventPointerId: number | undefined, sessionPointerId: number | undefined): boolean {
  return eventPointerId === undefined || eventPointerId === sessionPointerId
}

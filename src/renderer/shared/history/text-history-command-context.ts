/**
 * 文本反向命令的起步上下文。控制器只做不可变透传；expectedRow 的领域类型由
 * 宿主解释（总评=Note、批注=Annotation）。
 */
export interface TextHistoryCommandContext {
  /** 命令起步时的结构权威代际 */
  /** 本命令方向；物理写回显按方向重锚对向端态。 */
  direction: 'undo' | 'redo'
  authorityEpochAtStart: number
  /** 命令起步时命中的课题 */
  workspaceId: string
  /** 命令起步时的语义端态；创建类目标可为 null */
  expectedRow: unknown
  selectedUnitId?: string
  /** 批注文本 unit 绑定的操作层身份；总评与未绑定 unit 缺省。 */
  operationUnitId?: string
  /** 普通回显的精确候选：只接受 afterText 等于本次物理写内容的连续逻辑单元。 */
  unitIds?: readonly { unitId: string; afterText: string }[]
  historyScope?: HistoryScope
  /** 宿主侧内容代序；总评当前取编辑序号 */
  contentGeneration: number
}
import type { HistoryScope } from './history-types'

/**
 * [F-NOTESRAW-01] 命令起步捕获的宿主裸预写票据：命令准入的同步段一次捕获同一刻的
 * 待写正文与宿主编辑序号，随链任务传递到裸预写结算（不进 IPC；总评宿主生产，
 * 控制器不可变透传）。r 判别「同字新修订」——结算按 seqAtStart 与 content 双确认。
 */
export interface RawWriteStartTicket {
  /** 起步待写正文（宿主草稿此刻值） */
  content: string
  /** 起步宿主编辑序号（notes 宿主=editSeq；非控制器私有序号） */
  seqAtStart: number
  /** 起步结构权威代际（排队期/回执期判废用） */
  authorityEpochAtStart: number
  /** 仅正向预写使用。返回 null 代表预期缺行，不回退到撤销或重做的历史端态。 */
  preflushRow?(): unknown
}

/** 物理写成功后的真实回显行；失败不得构造伪行。 */
export interface TextRawWriteEcho {
  ok: boolean
  row: unknown | null
  /** 本次物理写实际覆盖的 unit 身份；缺省=宿主未提供范围。 */
  echoUnits?: readonly { unitId: string }[]
  /** 仅局部逆写实际派出和解时携带。篇级写链等待关联回填，不改判物理写结果。 */
  reconciliation?: Promise<void>
}

/** off 档可继续返回 boolean；reader 档总评宿主返回结构化回执。 */
export type TextRawWriteResult = boolean | TextRawWriteEcho

export function normalizeTextRawWriteResult(value: TextRawWriteResult): TextRawWriteEcho {
  return typeof value === 'boolean' ? { ok: value, row: null } : value
}


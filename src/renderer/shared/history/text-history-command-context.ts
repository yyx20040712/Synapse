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

/** 物理写成功后的真实回显行；失败不得构造伪行。 */
export interface TextRawWriteEcho {
  ok: boolean
  row: unknown | null
  /** 本次物理写实际覆盖的 unit 身份；缺省=宿主未提供范围。 */
  echoUnits?: readonly { unitId: string }[]
}

/** off 档可继续返回 boolean；reader 档总评宿主返回结构化回执。 */
export type TextRawWriteResult = boolean | TextRawWriteEcho

export function normalizeTextRawWriteResult(value: TextRawWriteResult): TextRawWriteEcho {
  return typeof value === 'boolean' ? { ok: value, row: null } : value
}


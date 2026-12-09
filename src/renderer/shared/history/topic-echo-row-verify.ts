/**
 * W11 片 E：回显判读的权威行核实（截深≠业务行消失）。create/redo-create/
 * undo-delete 迟到回执判读共用：行在=回显当前权威行（正文/锚等全部字段=当前
 * 值，不拿旧载荷覆盖）；行确定不在=已撤销/已删（判空/none 不复活）；权威行
 * 通道在而读失败=未确认（调用方保未确认态，不伪造已撤销终态）；通道缺席=
 * 环境未装配该只读面——沿用既有保守判读（判空/none 不复活，W2 语义保留）。
 * 读面与 readAuthorityRow 同一通道（main 权威行只读 IPC，零写零历史）。
 */
import { annotationListResSchema } from '../../../shared/ipc/schemas'
import type { Annotation } from '../../../shared/models/annotation'

export type EchoRowVerification =
  | { kind: 'found'; row: Annotation }
  | { kind: 'absent' }
  /** 通道在而读失败（传输异常/响应非法）——判读保未确认。 */
  | { kind: 'unreadable' }
  /** 权威行只读通道缺席（环境未装配）——判读沿用既有保守判读（不复活）。 */
  | { kind: 'channel-unavailable' }

/** 按篇读权威行并按 annotationId 核实（区分确定缺席、读失败与通道缺席）。 */
export async function verifyEchoRow(
  paperId: string,
  annotationId: string
): Promise<EchoRowVerification> {
  const read = (window.api as { reader?: { listAnnotations?: unknown } } | undefined)?.reader
    ?.listAnnotations
  if (typeof read !== 'function') return { kind: 'channel-unavailable' }
  try {
    const res = await (read as (req: { paperId: string }) => Promise<{ ok: boolean; data?: unknown }>)({ paperId })
    if (!res.ok) return { kind: 'unreadable' }
    const parsedRows = annotationListResSchema.safeParse(res.data)
    if (!parsedRows.success) return { kind: 'unreadable' }
    const row = parsedRows.data.find((candidate) => candidate.id === annotationId) ?? null
    return row === null ? { kind: 'absent' } : { kind: 'found', row }
  } catch {
    return { kind: 'unreadable' }
  }
}

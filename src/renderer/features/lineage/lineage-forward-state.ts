/** 图正向写的会话投影。请求原件只在原图命令槽中；这里不保存第二份载荷。
 * pending=已接纳，unknown=已派发未取得结果，unsent=提交前受阻，rollback=已确认回滚，
 * conflict=原前提失效，reload=结构操作未生效、尚需重读。空闲为 null。
 * 普通队列与在途 IO（INV-91）不回答这笔修改是否解决。 */
export interface ForwardWrite {
  readonly kind: 'pending' | 'unknown' | 'unsent' | 'rollback' | 'conflict' | 'reload'
  readonly action: 'create' | 'text' | 'structure'
  readonly noteId: string | null
  readonly message: string
}

interface ForwardView {
  forwardWrite: ForwardWrite | null
}

export function hasOutstandingForward(s: ForwardView): boolean {
  return s.forwardWrite != null
}

export function hasFailedForward(s: ForwardView): boolean {
  return s.forwardWrite != null && s.forwardWrite.kind !== 'pending'
}

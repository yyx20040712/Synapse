import { useId } from 'react'

/** R13：在动作行下方说明未提交稿的处置，不改变删除按钮的位置和名称。 */
export function useAnnotationDeleteHint(show: boolean): { describedBy?: string; hint: JSX.Element | null } {
  const id = useId()
  if (!show) return { hint: null }
  return {
    describedBy: id,
    hint: <p id={id} className="w-0 min-w-full" style={{ color: 'var(--danger)' }}>删除会放弃未保存的批注</p>
  }
}

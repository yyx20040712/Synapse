import { useLayoutEffect, useRef, useState } from 'react'
import { insertFormula, type Insertion } from '../../../shared/note-formula-edit'
import { controlSpan, sourceSelection } from '../../../shared/note-textarea'

/** [F-FOLDERFLOW-01 RW6.3] 只管理本编辑框的原串选区。准入、组词和交稿由原编辑器决定。 */
export function useFormulaTextarea(source: string, applyEdit: (next: string) => void) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const [request, select] = useState<Insertion | null>(null)
  const [current, setCurrent] = useState<Insertion | null>(null)

  function remember(): void {
    if (ref.current) setCurrent({ value: source, selection: sourceSelection(source, ref.current) })
  }

  function insert(kind: Parameters<typeof insertFormula>[2]): void {
    const input = ref.current
    if (!input || input.disabled || input.readOnly) return
    const result = insertFormula(source, sourceSelection(source, input), kind)
    if (result.value === source) return
    applyEdit(result.value)
    select(result)
  }

  // 在本次受控值落到输入框后消费一次。输入门或草稿拒绝替换时也丢弃，不等以后同值再选。
  useLayoutEffect(() => {
    if (!request) return
    select(null)
    const input = ref.current
    if (!input || request.value !== source || input.disabled || input.readOnly) return
    const { start, end } = controlSpan(request)
    input.focus({ preventScroll: true })
    input.setSelectionRange(start, end)
    setCurrent(request)
  }, [request, source])

  return { ref, select, insert, remember, selection: current?.value === source ? current.selection : undefined }
}

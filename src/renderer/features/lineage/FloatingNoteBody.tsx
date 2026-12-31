import { useLayoutEffect, useRef, useState } from 'react'
import { quitWriteBlocked } from '../../app/quit-closing-gate'
import { NoteFormulaPreview } from '../../shared/NoteFormulaPreview'
import { NoteFormulaTools } from '../../shared/NoteFormulaTools'
import type { Span } from '../../shared/note-formula'
import { insertFormula, fromTextareaSpan, type Insertion } from '../../shared/note-formula-edit'
import { readNoteInput } from '../../shared/note-input'
import { controlSpan, sourceSelection, staysInside } from '../../shared/note-textarea'
import type { NoteEditSession } from './use-note-edit-session'

type Editor = Pick<NoteEditSession,
  'draft' | 'inputDraft' | 'closeEdit' | 'composing' | 'composeStart' | 'resetCompose' | 'createFocus'>

/** [F-FOLDERFLOW-01 RW6.5] 失败稿直接显示可复制的原串，不把排版结果当成保留稿。 */
export function FloatingNoteBody(props: {
  id: string
  source: string
  retained: boolean
  editor: Editor | null
  onEdit?: (inner: Span) => void
}): JSX.Element {
  const { id, source, retained, editor, onEdit } = props
  if (editor) return <FloatingNoteEditor id={id} editor={editor} />
  return (
    <div className="tl-note-text" style={retained ? { userSelect: 'text' } : undefined}>
      {retained ? source : <NoteFormulaPreview source={source} onEdit={onEdit} editOnPress />}
    </div>
  )
}

function FloatingNoteEditor({ id, editor }: { id: string; editor: Editor }): JSX.Element {
  const { draft, inputDraft, closeEdit, composing, composeStart, resetCompose, createFocus } = editor
  const body = useRef<HTMLDivElement>(null)
  const [selection, setSelection] = useState<Span>()
  const inserting = useRef<Insertion | null>(null)

  // 键盘激活后由开框效应设置首选区，React onSelect 不一定随这次程序化选择触发。
  useLayoutEffect(() => {
    const field = body.current!.querySelector('textarea')!
    const remember = (): void => setSelection({ start: field.selectionStart, end: field.selectionEnd })
    field.addEventListener('selectionchange', remember)
    return () => field.removeEventListener('selectionchange', remember)
  }, [])

  function insert(kind: Parameters<typeof insertFormula>[2]): void {
    const field = body.current?.querySelector('textarea')
    if (!field || composing || quitWriteBlocked()) return
    const span = sourceSelection(draft, field)
    const result = insertFormula(draft, span, kind)
    if (result.value === draft) return
    const replacement = result.value.slice(span.start, span.end + result.value.length - draft.length)
    field.focus({ preventScroll: true })
    if (document.activeElement !== field) return
    // Electron 的 insertText 同步派发原生 input，给框内 Ctrl+Z 留一个独立单元。
    // 只替换当前选区；原输入门未收到事件时不改稿、不选槽，也不重放。
    inserting.current = result
    try {
      document.execCommand('insertText', false, replacement)
    } finally {
      inserting.current = null
    }
  }

  return (
    <div
      ref={body}
      onPointerDown={e => {
        // [S4] 正文区点击止于编辑面（不达容器画线处理器——caret 定位不触画线链）
        e.stopPropagation()
      }}
      onBlur={e => {
        if (staysInside(e.currentTarget, e.relatedTarget)) return
        // [F-NOTEFOCUS-01] blur 先以发出事件的节点+容器判 C1 主动移焦（真正 blur
        // 仍走原 closeEdit——composition 复位/门序/空稿回收不动）
        createFocus.beforeEditorBlur(id, e.relatedTarget)
        closeEdit(id, draft)
      }}
    >
      <textarea
        className="tl-note-input"
        value={draft}
        title="输入笔记内容（清空原文会删除笔记，可撤销）"
        ref={createFocus.editorRef}
        onChange={e => {
          // [回炉 W-B4·R1] 非合成输入（isComposing=false）而合成状态仍在=compositionend 漏发
          // 的自愈：复位（快照随即跟随草稿）；isComposing 为 undefined（非 InputEvent）时不动。
          // [E1] 事件读取口换 readNoteInput 单源——复位范围不变（不限定 inputType）
          if (readNoteInput(e).isComposing === false) resetCompose()
          // [F-VISFB-64·回炉 W2] closing gate：草稿内容写入口（本地态先行于 pending 置真；
          // ②.5 收口同步域不受影响）
          if (quitWriteBlocked()) return
          const result = inserting.current
          if (result && e.target.value === result.value.replace(/\r\n?/g, '\n')) {
            // textarea 折叠 CRLF。插入时保留选区外原串，只换算控件选区。
            inputDraft(result.value)
            const { start, end } = controlSpan(result)
            e.target.setSelectionRange(start, end)
          } else inputDraft(e.target.value)
        }}
        // [回炉 W-B4·R1] 合成开始记组词前值／合成结束复位（状态机与守卫驻 use-note-edit-session）
        onCompositionStart={composeStart}
        onCompositionEnd={resetCompose}
      />
      {/* 选区以控件坐标存态，展示时按最新草稿换算（selectionchange 不读稿）。 */}
      <NoteFormulaTools compact source={draft} selection={selection && fromTextareaSpan(draft, selection)} onInsert={insert} />
    </div>
  )
}

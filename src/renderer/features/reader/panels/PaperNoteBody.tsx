import { useLayoutEffect, useState } from 'react'
import { takeFormulaEntry, useFormulaEntry } from '../anchors/formula-entry'
import { NoteFormulaPreview } from '../../../shared/NoteFormulaPreview'
import { NoteFormulaTools } from '../../../shared/NoteFormulaTools'
import { splitFormula, type Span } from '../../../shared/note-formula'
import { readNoteInput } from '../../../shared/note-input'
import { staysInside } from '../../../shared/note-textarea'
import { keepNativeButtonSpace } from '../../../shared/ui/native-button-keys'
import { matchTextLayerKey } from '../interact/text-layer-key'
import type { AnnotationDraft } from '../interact/use-annotation-draft'
import { useFormulaTextarea } from '../interact/use-formula-textarea'
import { finalizeActiveTab } from '../state/reader-save-coordinator'
import type { ReaderNoteInputGate } from './use-reader-note-input'

interface Props {
  draft: AnnotationDraft
  gate: ReaderNoteInputGate
  /** undefined 首读未完成，null 读取失败。 */
  loadedSource: string | null | undefined
  checkAdmission(): boolean
}

const inputStyle = { borderColor: 'var(--border)', background: 'var(--panel)' } // [flw-C] 控件态推导在 hook（disabled/readOnly——组词中冻结）
const bodyClass = 'syn-input w-full rounded border p-2 text-xs leading-relaxed'

/**
 * 只在查看时替换有显示差异的正文。普通总评直接聚焦；修改过程中不按内容重挂输入框。
 * - [B4-A R1 §10.3] textarea 内 ctrl+z/ctrl+y/ctrl+shift+z=文本值层 undo/redo、
 *   ctrl+s=定稿当前 tab（matchTextLayerKey 单源判定；非 editable 焦点走页面级
 *   keymap 的操作层命令）
 */
export function PaperNoteBody({ draft, gate, checkAdmission, loadedSource }: Props): JSX.Element {
  const [editing, setEditing] = useState(false)
  const source = draft.comment
  const field = useFormulaTextarea(source, gate.handleInput)
  const writable = !gate.inputReadOnly && !gate.inputDisabled

  function edit(inner?: Span): void {
    if (!checkAdmission()) return
    setEditing(true)
    field.select({ value: source, selection: inner ?? { start: source.length, end: source.length } })
  }

  const choice = useFormulaEntry('paper-note')
  useLayoutEffect(() => {
    if (!choice || loadedSource === undefined) return
    if (!writable || gate.compositionActive || loadedSource !== choice.target.source) {
      choice.cancel()
      return
    }
    // 父层的输入门在布局阶段把首读投影同步给草稿，等原编辑框取得同一原串。
    if (source === loadedSource && takeFormulaEntry(choice)) edit(choice.target.inner)
  })

  if (!editing && writable && !gate.compositionActive && splitFormula(source).some(
    part => part.kind !== 'text' || part.display !== source.slice(part.start, part.end)
  )) {
    return (
      <div
        role="group" aria-label="编辑笔记正文" tabIndex={0}
        className={`${bodyClass} h-full cursor-text overflow-auto`} style={inputStyle}
        onClick={e => {
          if (!e.detail || window.getSelection()?.isCollapsed) edit()
        }}
        onKeyDown={e => {
          keepNativeButtonSpace(e)
          if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return
          e.preventDefault()
          edit()
        }}
      >
        <NoteFormulaPreview source={source} onEdit={edit} />
      </div>
    )
  }

  return (
    <div
      className="flex h-full min-h-0 flex-col gap-1"
      onBlur={e => {
        if (staysInside(e.currentTarget, e.relatedTarget)) return
        setEditing(false)
        draft.handleBlur()
      }}
    >
      <textarea
        ref={field.ref}
        aria-label="笔记正文"
        className={`${bodyClass} min-h-0 flex-1 resize-none`}
        style={inputStyle}
        value={source}
        disabled={gate.inputDisabled}
        readOnly={gate.inputReadOnly}
        onFocus={() => {
          setEditing(true)
          field.remember()
        }}
        onSelect={field.remember}
        // [E1] 原生输入走读取口单源；程序化插入（field.insert）走字符串直改——
        // 两形入参经门内同一准入与收稿
        onChange={(e) => gate.handleInput(readNoteInput(e))}
        onCompositionStart={gate.handleCompositionStart}
        onCompositionEnd={gate.handleCompositionEnd}
        onPaste={() => gate.handlePaste()}
        onKeyDown={(e) => {
          // IME 组词期按键不消费（§3 组词期 Ctrl+Z/Y 不拦截）
          if (e.nativeEvent.isComposing) return
          const cmd = matchTextLayerKey(e.nativeEvent)
          if (cmd === null) return
          e.preventDefault()
          // [F-NOTESRAW-01] 准入：首载未就绪/最新加载失败时拒绝总评键命令——
          // 已 preventDefault，不漏给浏览器原生撤销/页面命令；加载重试只读，
          // 成功读（含合法 null）恢复准入
          if (!checkAdmission()) return
          if (cmd === 'undo') void draft.undoEdit()
          else if (cmd === 'redo') void draft.redoEdit()
          else void finalizeActiveTab()
        }}
      />
      {editing && (writable || source !== '') && (
        <NoteFormulaTools
          source={source} selection={field.selection}
          onInsert={writable ? kind => { if (!gate.compositionActive) field.insert(kind) } : undefined}
        />
      )}
    </div>
  )
}

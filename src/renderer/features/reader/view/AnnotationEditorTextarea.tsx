/**
 * [B4-A R1] AnnotationEditorTextarea —— 批注编辑器输入域纯接线件（自
 * AnnotationEditor 拆出 2026-11-23——§11.1 拆件：父件 ≤140/本件 ≤170，输入
 * 事件和按钮纯接线，状态机驻 use-annotation-draft）。
 *
 * ── 行为层 ──
 * - 受控 textarea：值/onChange/composition 双事件经 props 上交（draft 域件
 *   单源——本件零状态机）
 * - keydown 守卫族（语义随迁单源驻本件，F-RDR-02 原位）：
 *   · IME 组词期（nativeEvent.isComposing）按键不消费——Escape 不关弹层、
 *     ctrl+z 不打断组词（annotation-editor-ux IME 用例在档；§3 组词期
 *     Ctrl+Z/Y 不拦截）
 *   · Escape → onCancel（收层判定在宿主 requestCancel——flush 先行语义不变）
 *   · ctrl+z / ctrl+shift+z / ctrl+y：接管文本值层 undo/redo（受控组件原生
 *     undo 栈不可靠——F-A11；metaKey=macOS Cmd 对位）；重做优先 shift
 *   · [B4-A R1 §10.3] ctrl+s：接管并定稿当前 tab（tab 级 finalize 单源=
 *     reader-save-coordinator.finalizeActiveTab；keymap editable 避让使全局
 *     绑定不触发，本处即局部接管点）
 * - paste 事件打标（§3 粘贴判据——paste 事件同源）：onPaste→markPaste，下一个
 *   onChange 按粘贴独立单元处理
 * - [E1] onChange 经 readNoteInput 单源读取（onNativeInput）：判定需结束时与正常
 *   compositionend 调用同一结束函数——复位组词标记并只结束该控制器当前组一次
 *   （不只改工具布尔量）；程序化插入（insert）仍走 onValueChange 直改路径
 * - [RW6.3] 输入框与公式工具之间移动不交稿，真正离开才 blur→onBlur
 *   （同步关闭当前单元+立即落库——§3 blur 行）。组词期不接受插入。
 * - focus 自动置位（挂载即聚焦）随 textarea 迁驻本件；指定公式只选一次。
 */
import { useEffect, useLayoutEffect, useRef } from 'react'
import { NoteFormulaTools } from '../../../shared/NoteFormulaTools'
import { splitFormula, type AnnotationFormulaTarget } from '../../../shared/note-formula'
import { readNoteInput, type NoteInput } from '../../../shared/note-input'
import { staysInside } from '../../../shared/note-textarea'
import { matchTextLayerKey } from '../interact/text-layer-key'
import { useFormulaTextarea } from '../interact/use-formula-textarea'
import { finalizeActiveTab } from '../state/reader-save-coordinator'

export function AnnotationEditorTextarea(props: {
  value: string
  formulaTarget?: AnnotationFormulaTarget
  onValueChange(next: string): void
  /** [E1] 原生输入（readNoteInput 单源）：返回=本次应结束原组（不表示写入） */
  onNativeInput(input: NoteInput): boolean
  onCompositionStart(): void
  onCompositionEnd(): void
  onCancel(): void
  onUndo(): void
  onRedo(): void
  onPasteMark(): void
  onBlur(): void
}): JSX.Element {
  const { value, onValueChange, onNativeInput, onCompositionStart, onCompositionEnd, onCancel, onUndo, onRedo, onPasteMark, onBlur } = props
  const { formulaTarget } = props
  const composing = useRef(false)
  const { ref, select, insert, remember, selection } = useFormulaTextarea(value, onValueChange)

  // 打开即聚焦批注输入（Escape 收起=键盘可退出）——自宿主迁驻
  useEffect(() => {
    ref.current?.focus()
  }, [ref])

  // [E1] 组词结束函数（原生还原与正常 compositionend 同一口）：复位工具的组词
  // 标记并上交结束——只结束该控制器当前组一次（不只改工具布尔量）
  const endComposition = (): void => {
    composing.current = false
    onCompositionEnd()
  }

  useLayoutEffect(() => {
    if (!formulaTarget || composing.current) return
    const { source, inner } = formulaTarget
    const valid = splitFormula(source).some(p => p.kind !== 'text' &&
      p.inner.start === inner.start && p.inner.end === inner.end)
    if (valid) select({ value: source, selection: inner })
  }, [formulaTarget, select])

  return (
    <div
      className="flex min-w-0 flex-col gap-1"
      onBlur={e => {
        if (staysInside(e.currentTarget, e.relatedTarget)) return
        onBlur()
      }}
      onKeyDown={e => {
        // F-RDR-02：IME 组词期按键（229/keyCode）不消费——Escape 不关弹层、ctrl+z
        // 不打断组词（候选根因②；React onKeyDown 的 e.key 在组词期=Process/原键，
        // 需以 nativeEvent.isComposing 判定——annotation-editor-ux IME 用例在档）
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Escape') {
          onCancel()
          return
        }
        if (e.target !== ref.current) return
        // 受控组件原生 undo 栈不可靠（F-A11）——拦截接值栈
        const cmd = matchTextLayerKey(e.nativeEvent)
        if (cmd === null) return
        e.preventDefault()
        if (cmd === 'undo') onUndo()
        else if (cmd === 'redo') onRedo()
        // [B4-A R1 §10.3] ctrl+s 定稿当前 tab（浏览器默认「保存页面」阻断）
        else void finalizeActiveTab()
      }}
    >
      <textarea
        ref={ref}
        rows={3}
        aria-label="批注内容"
        className="w-full resize-none rounded border p-1 text-xs leading-relaxed"
        // [T3-P4] 弹层随族归一：底 var(--panel-2)（mockup .anno-pop textarea）
        style={{ borderColor: 'var(--border)', background: 'var(--panel-2)' }}
        value={value}
        onChange={e => {
          // [E1] 判定需结束时经同一结束函数收尾（与正常 compositionend 同一口）
          if (onNativeInput(readNoteInput(e))) endComposition()
        }}
        onPaste={onPasteMark}
        onSelect={remember}
        onCompositionStart={() => { composing.current = true; onCompositionStart() }}
        onCompositionEnd={endComposition}
      />
      <NoteFormulaTools
        source={value} selection={selection}
        onInsert={kind => { if (!composing.current) insert(kind) }}
      />
    </div>
  )
}

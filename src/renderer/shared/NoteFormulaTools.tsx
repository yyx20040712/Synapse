/**
 * [F-FOLDERFLOW-01 RW6.2] NoteFormulaTools —— 笔记公式工具栏（纯意图件）。
 *
 * ── 行为层 ──
 * - 只发出插入与复制意图：不写 store、不接管原生复制（无 copy/keydown 监听
 *   ——编辑框的复制交给原生选区），样式钩子仅外层 className。
 * - 插入：onInsert 缺省为只读面，不渲染插入按钮；在位时行内、独立、分式三
 *   个按钮各发一次对应意图，插入本身由调用方的编辑器输入门执行。
 * - 复制公式：selection（调用方已换算到原串坐标）能唯一指认某一完整式时，
 *   复制该式带界符的完整原串切片；复用 note-formula 的原串切分，不用预览
 *   文本偏移。式间文字、无选区、残式与空式都指认不到任何式，按钮禁用，
 *   不误取相邻式（空式按原文直出、不排版，归普通文本选区复制）。
 * - 复制全文：原样写当前正文原串（不含引文由调用方保证）。
 * - 复制经 navigator.clipboard.writeText，点击时取一次原串；同步异常与写
 *   入拒绝同走 ui-constants 的 CLIP_FAILED 错误提示，不误报成功，成功静默。
 *
 * ── 架构层 ──
 * - renderer 内部 shared 相对导入，零 Node/Electron API、零 IPC、零写链。
 * - 全部按钮 type=button、mousedown preventDefault——鼠标按下不移动焦点，
 *   编辑器选区保持原位；原生按钮键盘可聚焦，Enter/Space 激活，可读名取自
 *   中文按钮文字；悬浮笔记用同名图标按钮，提示和无障碍名称同源。和阅读器工具栏
 *   一样，空格不冒泡为 PDF 翻屏。
 * - 工具栏与预览共用界面样式，不加载排版模块或数学字体。
 */
import type { MouseEvent as ReactMouseEvent } from 'react'
import { splitFormula, type Part, type Span } from './note-formula'
import type { insertFormula } from './note-formula-edit'
import { CLIP_FAILED } from './ui-constants'
import { showToast } from './ui/toast-store'
import { keepNativeButtonSpace } from './ui/native-button-keys'
import './note-formula.css'

type InsertKind = Parameters<typeof insertFormula>[2]

export interface NoteFormulaToolsProps {
  /** 当前正文原串（不含引文，由调用方保证） */
  source: string
  /** 调用方换算到原串坐标的当前选区；缺省视为无选区 */
  selection?: Span
  /** 插入意图出口；缺省为只读面，不渲染插入按钮 */
  onInsert?: (kind: InsertKind) => void
  /** 窄悬浮框使用单排图标，不把工具名称混入正文。 */
  compact?: boolean
}

const icons = {
  插入行内公式: 'M2 12h4m12 0h4M9 5q-5 7 0 14M15 5q5 7 0 14M10 9l4 6m0-6-4 6',
  插入独立公式: 'M3 3h18M3 21h18M9 7H6v10h3m6-10h3v10h-3M10 9l4 6m0-6-4 6',
  插入分式: 'M5 12h14M9 3l6 6m0-6L9 9m0 6 3 3 3-3m-3 3v4',
  复制公式: 'M15 5V3H3v13h2M8 7h13v14H8zM12 11l5 6m0-6-5 6',
  复制全文: 'M15 5V3H3v13h2M8 7h13v14H8zM11 11h7m-7 3h7m-7 3h5'
}

/**
 * selection 能唯一指认的完整公式段（含界符的槽位范围）。非空选区整体落在
 * 某式槽位内即指认；光标须严格落在槽位内部，两端边界归属正文，不误取。
 */
function identifiedFormula(source: string, selection: Span | undefined): Part | undefined {
  if (selection === undefined) return undefined
  for (const part of splitFormula(source)) {
    if (part.kind === 'text') continue
    if (selection.start === selection.end) {
      if (selection.start > part.start && selection.start < part.end) return part
    } else if (selection.start >= part.start && selection.end <= part.end) {
      return part
    }
  }
  return undefined
}

/** 复制：点击即取一次原串；同步异常与写入拒绝同走现有错误提示，不误报成功。 */
async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    showToast(CLIP_FAILED, 'error')
  }
}

export function NoteFormulaTools(props: NoteFormulaToolsProps): JSX.Element {
  const { source, selection, onInsert } = props
  const formula = identifiedFormula(source, selection)
  // 鼠标按下不移动焦点，编辑器选区保持原位
  const keepFocus = (event: ReactMouseEvent<HTMLButtonElement>): void => {
    event.preventDefault()
  }
  function tool(name: keyof typeof icons, run: () => void, disabled = false): JSX.Element {
    const label = props.compact ? name : undefined
    return (
      <button
        type="button" onMouseDown={keepFocus} onClick={run} disabled={disabled}
        className={props.compact ? 'syn-icon-btn' : undefined} aria-label={label} title={label}
      >
        {props.compact ? <svg aria-hidden="true" viewBox="0 0 24 24"><path d={icons[name]} /></svg> : name}
      </button>
    )
  }
  return (
    <div className="note-formula-tools" role="group" aria-label="公式工具" onKeyDown={keepNativeButtonSpace}>
      {onInsert && <>
        {tool('插入行内公式', () => onInsert('inline'))}
        {tool('插入独立公式', () => onInsert('block'))}
        {tool('插入分式', () => onInsert('fraction'))}
      </>}
      {tool('复制公式', () => {
        if (formula) void copyText(source.slice(formula.start, formula.end))
      }, !formula)}
      {tool('复制全文', () => void copyText(source))}
    </div>
  )
}

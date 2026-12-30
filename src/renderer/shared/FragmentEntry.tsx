/** [F-FOLDERFLOW-01 RW6.4] 阅读器和图侧共用片段展示及操作，定位与编辑由各自宿主接收。 */
import { useEffect, useId, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode, type Ref } from 'react'
import type { Annotation } from '@shared/models/annotation'
import { NoteFormulaPreview } from './NoteFormulaPreview'
import { splitFormula, type AnnotationFormulaTarget } from './note-formula'
import { keepNativeButtonSpace } from './ui/native-button-keys'
import './fragment-entry.css'

const EXCERPT_MAX = 60
const KIND_LABEL: Record<Annotation['kind'], string> = {
  highlight: '高亮',
  underline: '下划线',
  note: '备注'
}

/** 批注摘要截断（显示策略） */
function excerpt(s: string): string {
  const oneLine = s.replace(/\r?\n/g, ' ')
  return oneLine.length > EXCERPT_MAX ? `${oneLine.slice(0, EXCERPT_MAX)}…` : oneLine
}

/** 长引文收起摘要：先取原始前 60 码元再单行化，换行不吞字符（RW3/UI04）。 */
function excerptHead(s: string): string {
  return `${s.slice(0, EXCERPT_MAX).replace(/\r?\n/g, ' ')}…`
}

/** 先在原串识别完整公式。摘要只取前缀，因此保留的公式仍指向原文坐标。 */
function previewEnd(source: string): number | null {
  const parts = splitFormula(source)
  if (!parts.some(p => p.kind !== 'text' || p.display !== source.slice(p.start, p.end))) return null
  if (source.length <= EXCERPT_MAX) return source.length
  const crossing = parts.find(p => p.kind !== 'text' && p.start < EXCERPT_MAX && p.end > EXCERPT_MAX)
  return crossing?.start ?? EXCERPT_MAX
}

/** 一个列表只监听一次。光标提示不参与操作判定，失焦时不依赖窗口外的按键释放事件。 */
export function FragmentList({ children, testId }: { children: ReactNode; testId?: string }): JSX.Element {
  const ref = useRef<HTMLUListElement>(null)
  useEffect(() => {
    const list = ref.current!
    const sync = (event: KeyboardEvent | PointerEvent): void => {
      list.toggleAttribute('data-locate', event.ctrlKey)
    }
    const clear = (): void => list.removeAttribute('data-locate')
    window.addEventListener('keydown', sync, true)
    window.addEventListener('keyup', sync, true)
    window.addEventListener('blur', clear)
    list.addEventListener('pointerover', sync)
    return () => {
      window.removeEventListener('keydown', sync, true)
      window.removeEventListener('keyup', sync, true)
      window.removeEventListener('blur', clear)
      list.removeEventListener('pointerover', sync)
    }
  }, [])
  return (
    <ul ref={ref} className="fragment-entries m-0 flex list-none flex-col gap-1 p-0" data-testid={testId}>
      {children}
    </ul>
  )
}

interface Props {
  annotation: Annotation
  color: string
  style: CSSProperties
  highlighted?: boolean
  itemRef?: Ref<HTMLLIElement>
  onLocate(annotation: Annotation): void
  onEditFormula?(target: AnnotationFormulaTarget): void
}

function FormulaComment({ annotation, end, onEditFormula }: Pick<Props, 'annotation' | 'onEditFormula'> & { end: number }): JSX.Element {
  const [expanded, setExpanded] = useState(false)
  const { id, comment } = annotation
  const clipped = end < comment.length
  return (
    <div className="mt-0.5 px-2 pb-1 text-xs" onKeyDown={keepNativeButtonSpace}>
      <NoteFormulaPreview
        source={expanded ? comment : comment.slice(0, end)}
        onEdit={onEditFormula && (inner => onEditFormula({ annotationId: id, source: comment, inner }))}
      />
      {clipped && !expanded && '…'}
      {clipped && (
        <button type="button" aria-expanded={expanded} className="fragment-expand mt-1 text-sm" style={{ color: 'var(--accent)' }}
          onClick={() => setExpanded(!expanded)}>
          {expanded ? '收起批注' : '展开批注'}
        </button>
      )}
    </div>
  )
}

export function FragmentEntry({ annotation: a, color, style, highlighted, itemRef, onLocate, onEditFormula }: Props): JSX.Element {
  const end = previewEnd(a.comment)
  // [RW3 UI04] 引文开合独立于批注开合，重挂即回默认收起。长引文按原始长度判定，
  // 收起只显示原始前 60 码元单行化摘要；短引文直接输出原文。摘要与全文都在
  // aria-controls 指向的同一 span 内切换，逐字保留空白换行、长词可折，不按公式排版。
  const [quoteOpen, setQuoteOpen] = useState(false)
  const quoteId = useId()
  const quoteLong = a.quoteText.length > EXCERPT_MAX
  const quoteRaw = quoteOpen || !quoteLong
  // 在公式拦截冒泡之前只领取回查操作。拖选文字和独立的展开按钮不属于回查。
  function locate(event: MouseEvent<HTMLLIElement>): void {
    if (!event.ctrlKey || event.button !== 0 || (event.target as Element).closest('.fragment-expand')) return
    event.stopPropagation()
    const selection = window.getSelection()
    if (selection && !selection.isCollapsed && selection.getRangeAt(0).intersectsNode(event.currentTarget)) return
    onLocate(a)
  }
  return (
    <li ref={itemRef} data-fragment-id={a.id} data-highlight={highlighted} style={style}
      className="min-w-0 rounded border" onClickCapture={locate}>
      <button
        type="button"
        className="block w-full rounded px-2 py-1 text-left text-xs"
        title={a.comment !== '' ? a.comment : a.quoteText}
        aria-keyshortcuts="Enter"
        onKeyDown={event => {
          if (event.key !== 'Enter' && event.key !== ' ') return
          event.preventDefault()
          event.stopPropagation()
          if (event.key === 'Enter' && !event.repeat) onLocate(a)
        }}
      >
        <span className="flex items-center gap-1">
          <span aria-hidden className="inline-block h-2 w-2 shrink-0 rounded-sm" style={{ background: color }} />
          <span className="text-xs" style={{ color: 'var(--text-dim)' }}>{`p.${a.page + 1} · ${KIND_LABEL[a.kind]}`}</span>
        </span>
        <span id={quoteId} className={`mt-0.5 block break-words${quoteRaw ? ' whitespace-pre-wrap' : ''}`} style={{ color: 'var(--text)' }}>
          {quoteRaw ? a.quoteText : excerptHead(a.quoteText)}
        </span>
        {a.comment !== '' && end === null && (
          <span className="mt-0.5 block truncate text-xs" style={{ color: 'var(--ink)' }}>{excerpt(a.comment)}</span>
        )}
      </button>
      {/* 与条目定位按钮平级的独立控件（V08j）：aria-controls 关联原文 span；
          Ctrl＋左键不回查，Space/Enter 走原生激活。 */}
      {quoteLong && (
        <button type="button" aria-expanded={quoteOpen} aria-controls={quoteId} className="fragment-expand mx-2 mt-1 text-sm" style={{ color: 'var(--accent)' }}
          onKeyDown={keepNativeButtonSpace} onClick={() => setQuoteOpen(!quoteOpen)}>
          {quoteOpen ? '收起引文' : '展开引文'}
        </button>
      )}
      {end !== null && <FormulaComment annotation={a} end={end} onEditFormula={onEditFormula} />}
    </li>
  )
}

import { useLayoutEffect, useRef, type MouseEvent } from 'react'
import { splitFormula, type Part, type Span } from './note-formula'
import type * as FormulaRenderer from './note-formula-render'
import './note-formula.css'

type Formula = Exclude<Part, { kind: 'text' }>

// Vite 只让首次动态导入等候关联样式。并发的各式必须共同等到这次加载完成或失败。
let renderer: Promise<typeof FormulaRenderer> | undefined
function loadRenderer() {
  return renderer ??= import('./note-formula-render')
}

type PreviewProps = {
  source: string
  /** 由原编辑器决定是否接收。缺省时只展示，不创建可聚焦的编辑入口。 */
  onEdit?: (inner: Span) => void
  /** 悬浮笔记按下即换成输入框，不能等已卸载的公式按钮收到 click。 */
  editOnPress?: boolean
}

// FontFaceSet.ready 在加载失败时也会兑现。只回退使用了失败字体的这一式。
async function fontsReady(node: HTMLElement): Promise<boolean> {
  if (!document.fonts) return true
  // 先让隐藏的候选式参与布局，浏览器才会把它实际用到的本地字体列入等待范围。
  node.getBoundingClientRect()
  await document.fonts.ready
  const failed = Array.from(document.fonts).filter(face => face.status === 'error' && face.family.startsWith('KaTeX_'))
  if (!failed.length) return true
  for (const glyph of node.querySelectorAll('.katex-html span')) {
    if (!glyph.firstChild || glyph.firstChild.nodeType !== Node.TEXT_NODE) continue
    const { fontFamily } = getComputedStyle(glyph)
    if (failed.some(face => fontFamily.includes(face.family))) return false
  }
  return true
}

/** 每式独占一个不含 React 子节点的容器。正文和选区一律从原串取，不读排版结果。 */
function FormulaBody({ raw, block }: { raw: string; block: boolean }): JSX.Element {
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const host = ref.current!
    host.textContent = raw
    let active = true
    let candidate: HTMLElement | null = null
    async function typeset(): Promise<void> {
      const { renderFormula } = await loadRenderer()
      if (!active) return
      candidate = renderFormula(raw.slice(2, -2), block)
      if (!candidate) return
      candidate.className = 'note-formula-measure'
      candidate.setAttribute('aria-hidden', 'true')
      host.append(candidate)
      if (await fontsReady(candidate) && active) {
        candidate.removeAttribute('aria-hidden')
        candidate.className = 'note-formula-math'
        host.replaceChildren(candidate)
      } else {
        candidate.remove()
      }
    }
    // 模块、样式或字体不可用时保留已显示的原文，仍可立即进入编辑。
    void typeset().catch(() => candidate?.remove())
    return () => {
      active = false
      candidate?.remove()
    }
  }, [raw, block])
  return <span ref={ref} />
}

function FormulaPart({ source, part, onEdit, editOnPress }: PreviewProps & { part: Formula }): JSX.Element {
  const block = part.kind === 'block'
  const raw = source.slice(part.start, part.end)
  const body = <FormulaBody raw={raw} block={block} />
  function edit(event: MouseEvent<HTMLButtonElement>): void {
    if (event.detail && (editOnPress || !window.getSelection()?.isCollapsed)) return
    onEdit?.(part.inner)
  }
  return (
    <span
      className={`note-formula-scroll${block ? ' note-formula-block' : ''}`}
      onPointerDown={event => event.stopPropagation()}
      onMouseDown={event => event.stopPropagation()}
      onClick={event => event.stopPropagation()}
      onDoubleClick={event => event.stopPropagation()}
      onWheel={event => {
        const box = event.currentTarget
        if (box.scrollWidth > box.clientWidth) event.stopPropagation()
      }}
    >
      {onEdit ? (
        <button
          type="button" className="note-formula-edit" aria-label={`编辑公式：${raw}`}
          onPointerDown={event => {
            if (!editOnPress || event.button !== 0) return
            event.preventDefault()
            onEdit(part.inner)
          }}
          onClick={edit}
        >
          {body}
        </button>
      ) : body}
    </span>
  )
}

/** [F-FOLDERFLOW-01 RW6.2] 只接收一条笔记正文，不扫描所在面板和片段引文。 */
export function NoteFormulaPreview(props: PreviewProps): JSX.Element {
  return (
    <span className="note-formula-preview">
      {splitFormula(props.source).map(part => part.kind === 'text' ? part.display : (
        <FormulaPart key={part.start} part={part} {...props} />
      ))}
    </span>
  )
}

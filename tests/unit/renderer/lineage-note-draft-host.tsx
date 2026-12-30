import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { LineageFloatingNotes } from '../../../src/renderer/features/lineage/LineageFloatingNotes'
import { useActiveGraphProjection } from '../../../src/renderer/features/lineage/use-active-graph-projection'
import { useLineageGraphName } from '../../../src/renderer/features/lineage/use-lineage-graph-name'

let root: Root | null = null
let host: HTMLDivElement | null = null
let contentEl: HTMLDivElement | null = null

function seedContentEl(): void {
  contentEl = document.createElement('div')
  contentEl.className = 'tl-content'
  host!.appendChild(contentEl)
  contentEl.getBoundingClientRect = () =>
    ({ left: 40, top: 20, right: 1040, bottom: 820, width: 1000, height: 800, x: 40, y: 20 }) as DOMRect
  Object.defineProperty(contentEl, 'offsetWidth', { value: 1000, configurable: true })
  Object.defineProperty(contentEl, 'offsetHeight', { value: 800, configurable: true })
}

/** 只挂图页的生产投影与清单读取。S2 需单独注册提交句柄，不挂笔记编辑器。 */
function GraphTitle(): JSX.Element {
  useActiveGraphProjection()
  const name = useLineageGraphName()
  return <>{name}</>
}

function mountGraphWithNotes(): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  seedContentEl()
  root = createRoot(host)
  act(() => {
    root?.render(
      <>
        <GraphTitle />
        <LineageFloatingNotes contentRef={{ current: contentEl }} />
      </>
    )
  })
}

function mountGraphTitle(): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root?.render(<GraphTitle />)
  })
}

/** 直挂组件面（R6①——不订阅图页清单） */
function mountNotes(): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  seedContentEl()
  root = createRoot(host)
  act(() => {
    root?.render(<LineageFloatingNotes contentRef={{ current: contentEl }} />)
  })
}

const noteElOf = (id: string): HTMLElement | null => document.querySelector(`.tl-note[data-note-id="${id}"]`)
const pdown = (el: Element, clientX: number, clientY: number): void => {
  el.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX, clientY }))
}
const typeInto = (ta: HTMLTextAreaElement, value: string): void => {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
  setter.call(ta, value)
  ta.dispatchEvent(new Event('input', { bubbles: true }))
}
/** 进编辑态并输入草稿（pdown 笔记本体 → textarea 打字） */
const editDraft = (id: string, text: string): void => {
  act(() => {
    pdown(noteElOf(id)!, 150, 150)
  })
  act(() => {
    typeInto(noteElOf(id)!.querySelector('textarea')! as HTMLTextAreaElement, text)
  })
}
async function unmountNotes(): Promise<void> {
  await act(async () => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
  contentEl = null
}

export { host, mountGraphWithNotes, mountGraphTitle, mountNotes, editDraft, noteElOf, unmountNotes }

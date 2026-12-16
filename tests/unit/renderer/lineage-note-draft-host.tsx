import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { LineageFloatingNotes } from '../../../src/renderer/features/lineage/LineageFloatingNotes'
import { NavGraphPicker } from '../../../src/renderer/features/lineage/nav-graph-picker'
import { PickerHost } from './lineage-picker-host'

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

/** picker+笔记层共挂（folders 含 FOLDER/主图 → 无误触重核/回退——种子不被冲） */
function mountPickerWithNotes(): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  seedContentEl()
  root = createRoot(host)
  act(() => {
    root?.render(
      // [T6.1 局部夹具] 真实宿主（生产投影 hook+picker 提交选夹链）
      <PickerHost>
        <NavGraphPicker />
        <LineageFloatingNotes contentRef={{ current: contentEl }} />
      </PickerHost>
    )
  })
}

/** picker 单挂（S2——无笔记层=手动句柄不被桥覆盖） */
function mountPicker(): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root?.render(<PickerHost />) // [T6.1 局部夹具] 真实宿主
  })
}

/** 直挂组件面（R6①——无 picker 域） */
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
const openPickerMenu = (): void => {
  act(() => {
    host!.querySelector('[data-testid="lineage-nav-graph"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
}
const pickFolder = (id: string): void => {
  act(() => {
    host!
      .querySelector(`[data-testid="lineage-nav-graph-menu"] [data-folder-id="${id}"]`)!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }))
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

export { host, mountPickerWithNotes, mountPicker, mountNotes, editDraft, noteElOf, openPickerMenu, pickFolder, unmountNotes }

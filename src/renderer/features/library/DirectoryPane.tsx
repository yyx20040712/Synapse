import { useEffect, useLayoutEffect, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { useCommandTip } from '../../shared/ui/command-tooltip'
import './directory-pane.css'

export interface DirectoryFolders {
  children: ReactNode
  onCreateFolder?: () => void
  folderBusy: boolean
  currentCount?: number
}

export type RenderDirectory = (folders: DirectoryFolders) => ReactNode

const panelIcon = (
  <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
    <rect x="2.5" y="3.5" width="15" height="13" rx="2" />
    <path d="M8 4v12" />
  </svg>
)

/** 窄窗只改变目录占用的空间。原行、输入框、目录失效订阅和手动栏宽都留在原处。 */
export function DirectoryPane(props: {
  children: ReactNode
  activeId?: string
  onDragOver(event: DragEvent<HTMLElement>): void
  onDrop(event: DragEvent<HTMLElement>): void
}): JSX.Element {
  const [mode, setMode] = useState<'pinned' | 'closed' | 'peek'>('pinned')
  const panel = useRef<HTMLElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const openTip = useCommandTip()
  const closeTip = useCommandTip()
  const { attach } = openTip.bind(['展开目录'])
  useLayoutEffect(() => attach(opener.current), [attach])
  const previousId = useRef(props.activeId)
  const returnFocus = useRef(false)

  function collapse(): void {
    returnFocus.current = true
    setMode('closed')
  }

  useLayoutEffect(() => {
    if (mode === 'peek') panel.current?.focus()
    if (mode === 'closed' && returnFocus.current) opener.current?.focus()
    returnFocus.current = false
  }, [mode])

  useEffect(() => {
    if (mode === 'peek' && previousId.current !== props.activeId) setMode('closed')
    previousId.current = props.activeId
  }, [mode, props.activeId])

  useEffect(() => {
    if (mode !== 'peek') return
    function outside(event: PointerEvent): void {
      if (event.target instanceof Node && !panel.current?.contains(event.target)) setMode('closed')
    }
    document.addEventListener('pointerdown', outside, true)
    return () => document.removeEventListener('pointerdown', outside, true)
  }, [mode])

  return (
    <>
      {mode === 'closed' ? openTip.node : closeTip.node}
      <button ref={opener} type="button" className="directory-toggle directory-open" data-display={mode} aria-label="展开目录"
        onClick={() => setMode('peek')}>{panelIcon}</button>
      <nav
        className="lib-fnav lib-directory" data-display={mode} aria-label="文件夹导航" ref={panel} tabIndex={-1}
        onDragOver={props.onDragOver} onDrop={props.onDrop}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || mode !== 'peek' || event.defaultPrevented || event.nativeEvent.isComposing) return
          if (event.target instanceof Element && event.target.closest('input, [role="menu"], [role="dialog"]')) return
          event.preventDefault()
          collapse()
        }}
      >
        <button type="button" className="directory-toggle directory-close" aria-label="收起目录"
          ref={closeTip.bind(['收起目录']).ref} onClick={collapse}>{panelIcon}</button>
        {props.children}
      </nav>
    </>
  )
}

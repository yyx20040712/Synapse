/**
 * [UI01] WorkspaceTreeMenu —— 课题目录的菜单外壳（课题行右键菜单与标题行「新建」
 * 下拉共用；FolderMenu 同型：应用容器内渲染、fixed 锚点、遮罩、Esc 回焦）。
 *
 * ── 行为层 ──
 * - 不 portal：菜单留在应用容器内，按 role=menu 可从容器取到。
 * - fixed 定位：nav 的纵向滚动与窄窗临时目录都不裁剪菜单。
 * - 锚点是屏幕域坐标。界面缩放（.app-content-row）下 fixed 长度会再乘缩放，
 *   所以落点先在屏幕域夹入视口，再按面板实测比例折回本地像素。align=right
 *   让面板右缘贴锚点（顶部下拉贴分体钮右缘），left 让面板左上角贴锚点。
 * - 越出视口时贴边收回：文档不滚动，越界部分不可达。
 * - 打开即聚焦首个可用菜单项。Esc 关闭并把焦点交还触发元素（组词中不处理，
 *   并标记事件已处理，临时目录不再同时收起）；Tab 先回焦触发元素再关闭，
 *   焦点随浏览器自然移动；上下方向键在可用菜单项间循环。
 * - 遮罩吃掉菜单外的点击并关闭菜单，不改动被点元素。
 *
 * ── 接口层 ──
 * - export function WorkspaceTreeMenu(props: { label; anchor; align; trigger;
 *     onClose; children }): JSX.Element
 * - export function WorkspaceTreeMenuItem(props: { disabled?; hint?; onPick;
 *     children }): JSX.Element（role=menuitem；hint 为右缘按键提示，不进入名称）
 *
 * ── 架构层 ──
 * - 零 store、零业务判断；皮肤=workspace.css .ws-tree-menu 族
 */
import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { MENU_ITEM_STYLE } from '../../shared/ui-constants'

export function WorkspaceTreeMenu(props: {
  /** role=menu 的可访问名称（课题行菜单含对象名） */
  label: string
  /** 屏幕域坐标（px） */
  anchor: { x: number; y: number }
  align: 'left' | 'right'
  /** 关闭后焦点交还的元素 */
  trigger: HTMLElement | null
  onClose(): void
  children: ReactNode
}): JSX.Element {
  const menu = useRef<HTMLDivElement>(null)
  // 最新回调镜像（监听只随挂载建卸）
  const onClose = useRef(props.onClose)
  onClose.current = props.onClose

  // 落点：量测后夹入视口再折回本地像素；layout effect 在绘制前完成，不闪现
  useLayoutEffect(() => {
    const node = menu.current
    if (node === null) return
    const rect = node.getBoundingClientRect()
    const zoom = node.offsetWidth > 0 ? rect.width / node.offsetWidth : 1
    const left = props.align === 'right' ? props.anchor.x - rect.width : props.anchor.x
    node.style.left = `${Math.max(0, Math.min(left, window.innerWidth - rect.width)) / zoom}px`
    node.style.top = `${Math.max(0, Math.min(props.anchor.y, window.innerHeight - rect.height)) / zoom}px`
  }, [props.align, props.anchor])

  // 打开即聚焦首个可用菜单项（只在挂载时执行——重渲染不把焦点拉回首项）
  useLayoutEffect(() => {
    menu.current?.querySelector<HTMLButtonElement>('button:enabled')?.focus({ preventScroll: true })
  }, [])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.isComposing) return
      if (e.key === 'Escape') {
        e.preventDefault()
        props.trigger?.focus({ preventScroll: true })
        onClose.current()
      } else if (e.key === 'Tab') {
        props.trigger?.focus({ preventScroll: true })
        onClose.current()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [props.trigger])

  return (
    <>
      {/* 透明遮罩：点击任意处关闭（菜单本体不冒泡） */}
      <div className="fixed inset-0 z-(--z-pop-veil)" onClick={props.onClose} />
      <div
        ref={menu}
        role="menu"
        aria-label={props.label}
        className="ws-tree-menu fixed z-(--z-pop) min-w-36 rounded border py-1 shadow-lg"
        style={{ left: props.anchor.x, top: props.anchor.y }}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
          e.preventDefault()
          const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled')]
          if (items.length === 0) return
          const index = items.indexOf(document.activeElement as HTMLButtonElement)
          const next =
            index < 0
              ? e.key === 'ArrowUp'
                ? items.length - 1
                : 0
              : (index + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
          items[next]?.focus({ preventScroll: true })
        }}
      >
        {props.children}
      </div>
    </>
  )
}

export function WorkspaceTreeMenuItem(props: {
  disabled?: boolean
  /** 右缘按键提示（不进入可访问名称） */
  hint?: string
  onPick(): void
  children: ReactNode
}): JSX.Element {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={props.disabled === true}
      className={MENU_ITEM_STYLE}
      onClick={props.onPick}
    >
      <span className="ws-tree-menu-row">
        <span>{props.children}</span>
        {props.hint !== undefined && <span className="ws-tree-menu-key" aria-hidden="true">{props.hint}</span>}
      </span>
    </button>
  )
}

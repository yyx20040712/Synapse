/**
 * [F-UIRES-01 批 A] FolderMenu —— 文件夹行右键菜单（FolderNav 子组件，三件版：
 * 重命名[行内编辑单源]/删除文件夹…[空夹直删子标注]/在脉络图中打开[P-8]——
 * mockup S2 .menu 逐值；TagLifecycleMenu 先例形态（该件已随 TagFilter 退役）：fixed 锚点+遮罩+
 * Esc 关闭）。动作只上抛——行内编辑/删除流/跳转宿主在 FolderNav。
 * [lib-C1] 主图行（MAIN_GRAPH_ID）删除项隐藏：服务端恒 CONFLICT——完整高危
 * 预告流后必被拒=预告失真，删除入口不进场；重命名（S3 图名 1:1 联动）与
 * 「在脉络图中打开」保留。
 */
import { useEffect, useLayoutEffect, useRef } from 'react'
import { MAIN_GRAPH_ID } from '@shared/models/lineage'
import { MENU_ITEM_STYLE } from '../../shared/ui-constants'
import type { Folder } from '@shared/models/folder'

/** 菜单项内容行（主标+右缘子标注两栏——block 按钮内 flex 行） */
function ItemRow(props: { label: string; sub?: string }): JSX.Element {
  return (
    <span className="lib-menu-row">
      <span>{props.label}</span>
      {props.sub !== undefined && <span className="lib-menu-sub">{props.sub}</span>}
    </span>
  )
}

export function FolderMenu(props: {
  folder: Folder
  anchor: { x: number; y: number }
  /** 导入 busy（§2.1 禁用清单——重命名/删除/导航面全锁） */
  busy: boolean
  onClose(): void
  onRename(folder: Folder): void
  onDelete(folder: Folder): void
  /** [P-8] 在脉络图中打开（setQuery folderScope+open-lineage 广播） */
  onOpenLineage(folder: Folder): void
}): JSX.Element {
  const { folder, anchor, busy } = props

  const menu = useRef<HTMLDivElement>(null)
  const origin = useRef(document.activeElement)
  useLayoutEffect(() => {
    const node = menu.current
    if (!node) return
    // 键盘锚点和右键坐标都在屏幕域。末行向上贴边，界面缩放后仍能点到进图命令。
    const rect = node.getBoundingClientRect()
    const zoom = node.offsetWidth ? rect.width / node.offsetWidth : 1
    node.style.left = `${Math.max(0, Math.min(anchor.x, window.innerWidth - rect.width)) / zoom}px`
    node.style.top = `${Math.max(0, Math.min(anchor.y, window.innerHeight - rect.height)) / zoom}px`
    node.querySelector<HTMLButtonElement>('button:enabled')?.focus({ preventScroll: true })
  }, [anchor])

  // Esc 关闭：挂 document，unmount 成对移除（TagLifecycleMenu 先例形态）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        props.onClose()
        if (origin.current instanceof HTMLElement) origin.current.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [props.onClose])
  return (
    <>
      {/* 透明遮罩：点击任意处关闭（菜单本体 stopPropagation） */}
      <div className="fixed inset-0 z-(--z-pop-veil)" onClick={props.onClose} />
      <div
        ref={menu}
        role="menu"
        aria-label={`文件夹菜单：${folder.name}`}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
          event.preventDefault()
          const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled')]
          const index = items.indexOf(event.target as HTMLButtonElement)
          items[(index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus()
        }}
        data-testid="folder-menu"
        className="fixed z-(--z-pop) w-44 rounded border py-1 shadow-lg"
        style={{
          background: 'var(--panel)',
          borderColor: 'var(--border)'
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* 操作对象行：字号与字色驻 library-explorer.css .lib-menu-head（UI01 第 3 项——
            不在类名里写 arbitrary 字号） */}
        <div className="lib-menu-head">
          {`● ${folder.name}`}
        </div>
        <button
          type="button"
          role="menuitem"
          disabled={busy}
          className={MENU_ITEM_STYLE}
          style={{ color: 'var(--text)' }}
          onClick={() => props.onRename(folder)}
        >
          <ItemRow label="重命名" sub="F2" />
        </button>
        {folder.id !== MAIN_GRAPH_ID && (
          <button
            type="button"
            role="menuitem"
            disabled={busy}
            className={MENU_ITEM_STYLE}
            style={{ color: 'var(--danger)' }}
            onClick={() => props.onDelete(folder)}
          >
            <ItemRow label="删除文件夹…" sub="空夹直删" />
          </button>
        )}
        <div className="lib-menu-sep" />
        <button
          type="button"
          role="menuitem"
          disabled={busy}
          className={MENU_ITEM_STYLE}
          style={{ color: 'var(--text)' }}
          onClick={() => props.onOpenLineage(folder)}
        >
          在脉络图中打开
        </button>
      </div>
    </>
  )
}

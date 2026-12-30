/**
 * [UI01] WorkspaceTreeTopics —— 课题行列表（WorkspaceDirectory 的纯受控拆件：
 * 全部动作经 props 上交，零 store 订阅）。
 *
 * ── 行为层 ──
 * - 每课题一个 li[data-workspace-id]，内含原生按钮 .ws-tree-topic：层叠书页
 *   图标+实名+「N 篇」。当前课题的篇数取调用方给的实时值，缺省回落清单值；
 *   图标按清单顺序配色；只有已核实的当前课题有展开状态和位置标记。
 * - 当前课题是折叠开关：aria-expanded 随展开态；子树（children=文件夹行）始终
 *   挂载，收起时加 hidden——收起或展开不切换工作范围。没有子树的当前课题
 *   按下不翻转折叠标记（无可收可展的面）。
 * - 其他课题不挂子树。单击、Enter 或空格只上抛选择意图（原门与切换在编排），
 *   成功后整页重载，新课题按当前态展开。
 * - 右键、Shift+F10 或 ContextMenu 键打开该行菜单，F2 就地改名，都不先切换。
 *   两者只在 renameable 时开放：恢复态只允许回选（enabled），即使该行可点
 *   也不收改名与菜单键、不出编辑行。
 * - 行内改名复用 WorkspaceRenameRow（聚焦、留稿、组词守卫与错误面不变）。
 *
 * ── 接口层 ──
 * - export function WorkspaceTreeTopics(props): JSX.Element（纯受控）
 *
 * ── 架构层 ──
 * - 皮肤=workspace.css .ws-tree-topic 族
 */
import type { ReactNode } from 'react'
import type { WorkspaceItem } from '@shared/ipc/schemas'
import { ICON_CHEVRON_DOWN, ICON_CHEVRON_RIGHT } from '../../shared/icons'
import { WorkspaceRenameRow } from './WorkspaceRenameRow'
import { WS_DOT_PALETTE } from './workspace-colors'

/** 课题图标：层叠书页（后页错位+前页折角；描边走 .ws-tree-topic svg 皮肤） */
const TOPIC_PAGES = (
  <svg aria-hidden="true" viewBox="0 0 24 24">
    <path d="M9 5V4.5A1.5 1.5 0 0 1 10.5 3H16l4 4v8.5a1.5 1.5 0 0 1-1.5 1.5H17" />
    <path d="M6.5 7H12l4 4v8.5A1.5 1.5 0 0 1 14.5 21h-8A1.5 1.5 0 0 1 5 19.5v-11A1.5 1.5 0 0 1 6.5 7z" />
    <path d="M12 7v4h4" />
  </svg>
)

export function WorkspaceTreeTopics(props: {
  items: readonly WorkspaceItem[]
  currentId: string
  currentCount?: number
  /** 行是否可操作（false=恢复态只读：原生 disabled） */
  enabled(id: string): boolean
  /** 是否允许改名与行菜单（恢复态为 false，此时行只用于回选） */
  renameable: boolean
  /** 当前课题是否挂文件夹子树 */
  hasFolders: boolean
  /** 当前课题是否收起 */
  collapsed: boolean
  editingId: string | null
  draft: string
  children: ReactNode
  onDraftChange(draft: string): void
  onToggleCurrent(): void
  onPick(id: string): void
  onOpenRename(item: WorkspaceItem): void
  onSubmitRename(id: string, value: string): void
  onCancelRename(): void
  /** at=屏幕域坐标 */
  onOpenMenu(item: WorkspaceItem, trigger: HTMLButtonElement, at: { x: number; y: number }): void
}): JSX.Element {
  return (
    <ul className="ws-tree-topics" aria-label="课题列表">
      {props.items.map((item, index) => {
        const current = item.id === props.currentId
        const branch = current && props.hasFolders
        const expanded = branch && !props.collapsed
        const count = current && props.currentCount !== undefined ? props.currentCount : item.paperCount
        return (
          <li key={item.id} data-workspace-id={item.id} className="ws-tree-item">
            {props.renameable && props.editingId === item.id ? (
              <div className="ws-tree-edit">
                <WorkspaceRenameRow
                  draft={props.draft}
                  onDraftChange={props.onDraftChange}
                  onSubmit={(value) => props.onSubmitRename(item.id, value)}
                  onCancel={props.onCancelRename}
                />
              </div>
            ) : (
              <button
                type="button"
                className={`ws-tree-topic${branch ? ' on' : ''}`}
                aria-current={branch ? 'location' : undefined}
                title={item.name}
                disabled={!props.enabled(item.id)}
                aria-expanded={branch ? !props.collapsed : undefined}
                onClick={() => (branch ? props.onToggleCurrent() : current ? undefined : props.onPick(item.id))}
                // [F-UIRES-02 R4] 双击不延迟先导单击；切库已在途时由文献库统一拒绝新输入。
                onDoubleClick={() => { if (props.renameable) props.onOpenRename(item) }}
                onContextMenu={(e) => {
                  e.preventDefault()
                  if (props.renameable) props.onOpenMenu(item, e.currentTarget, { x: e.clientX, y: e.clientY })
                }}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || !props.renameable) return
                  if (e.key === 'F2') {
                    e.preventDefault()
                    props.onOpenRename(item)
                  } else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
                    e.preventDefault()
                    const rect = e.currentTarget.getBoundingClientRect()
                    props.onOpenMenu(item, e.currentTarget, { x: rect.left + 4, y: rect.bottom })
                  }
                }}
              >
                <span className="ws-tree-arrow" aria-hidden="true">
                  {branch ? (expanded ? ICON_CHEVRON_DOWN : ICON_CHEVRON_RIGHT) : current ? undefined : ICON_CHEVRON_RIGHT}
                </span>
                <span className="ws-tree-icon" aria-hidden="true"
                  style={{ color: props.renameable ? WS_DOT_PALETTE[index % WS_DOT_PALETTE.length] : undefined }}
                >{TOPIC_PAGES}</span>
                <span className="ws-tree-name">{item.name}</span>
                <span className="ws-tree-count">{count} 篇</span>
              </button>
            )}
            {branch && (
              <div className="ws-tree-folders" hidden={props.collapsed}>
                {props.children}
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
}

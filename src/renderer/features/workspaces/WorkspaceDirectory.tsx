/**
 * [UI01] WorkspaceDirectory —— 文献库左侧课题目录（「课题 → 文件夹」树形目录的
 * 课题段）。外层 nav.lib-fnav、窄窗收展、文件夹行与切换在途的公共输入保护由
 * 调用方（目录面板／文件夹导航／App）负责；本件只输出标题行及其下的课题列表、
 * 行内编辑与故障回选入口。
 *
 * ── 行为层 ──
 * - 切换、创建即切、改名与失败留稿由 useWorkspaceActions 编排。
 * - 只展开当前课题；收起或展开不切换。其他课题单击或键盘选择只走原门，成功
 *   后整页重载才展开。顶部新建文件夹落在当前课题的子树里：课题收起时先展开
 *   再开启夹编辑，输入不会藏在收起的子树内。
 * - 引导态（INV-87 三条件）：标题行只出「新建课题」，下方说明如何开始；默认
 *   课题仍显示实名，可经 F2 或行菜单改名。引导说明只在非恢复态显示。
 * - recoveryId：undefined=正常；null=当前文件夹核实失败，只读不可切，不能
 *   新建或改名（原因与重试由 App 的故障面给出，此处不重复）；string=原课题
 *   装配失败，保留「刷新课题清单」，刷新后只能回选该课题，且它须已不是清单
 *   的当前项。两种恢复态都不开放改名与行菜单：可点的行只用于回选。
 * - 清单刷新失败：错误行+重试，已有列表与输入不卸载。
 * - 恢复态不卸载已开的编辑会话，只是不显示；恢复后草稿原样回到行内。
 *
 * ── 接口层 ──
 * - export interface WorkspaceDirectoryProps / export function WorkspaceDirectory
 * - children=当前课题的文件夹行；onCreateFolder 与 folderBusy=新建文件夹入口及
 *   其在途；currentCount=当前课题实时篇数。
 * - App 拉取首屏清单，重挂目录不重拉；故障时显示清单记录，不当作正文归属。
 *
 * ── 架构层 ──
 * - 只 import 本域与 shared/ui；皮肤住 workspace.css（.ws-tree 族）
 *
 * ── 文化层 ──
 * - 测试：tests/unit/renderer/workspace-directory.test.tsx
 *   +tests/e2e/workspace-directory.spec.ts
 */
import { Children, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { WorkspaceItem } from '@shared/ipc/schemas'
import { RetryButton } from '../../shared/ui/RetryButton'
import { ICON_PENCIL } from '../../shared/icons'
import { WorkspaceCreateRow } from './WorkspaceCreateRow'
import { WorkspaceDirectoryHead } from './WorkspaceDirectoryHead'
import { WorkspaceTreeMenu, WorkspaceTreeMenuItem } from './WorkspaceTreeMenu'
import { WorkspaceTreeTopics } from './WorkspaceTreeTopics'
import { useWorkspaceActions, type WorkspaceActionProps } from './useWorkspaceActions'
import { isGuideState, selectCurrentName, useWorkspaceStore, WS_GUIDE_LABEL } from './workspace.store'
import './workspace.css'

export interface WorkspaceDirectoryProps extends WorkspaceActionProps {
  /** 当前课题的文件夹行（调用方注入） */
  children?: ReactNode
  /** 在当前课题内新建文件夹（缺省=没有该入口） */
  onCreateFolder?: () => void
  /** 新建文件夹在途 */
  folderBusy?: boolean
  /** 当前课题实时篇数（缺省回落清单值） */
  currentCount?: number
  /** undefined=正常；null=核夹失败只读；string=原课题装配失败，只允许回选该课题 */
  recoveryId?: string | null
}

/** 行菜单：所点课题、触发元素与屏幕域锚点 */
interface TopicMenu {
  item: WorkspaceItem
  trigger: HTMLButtonElement
  at: { x: number; y: number }
}

export function WorkspaceDirectory(props: WorkspaceDirectoryProps): JSX.Element {
  const items = useWorkspaceStore((s) => s.items)
  const currentId = useWorkspaceStore((s) => s.currentId)
  const error = useWorkspaceStore((s) => s.error)
  const load = useWorkspaceStore((s) => s.load)
  const actions = useWorkspaceActions(props)
  const [collapsed, setCollapsed] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [menu, setMenu] = useState<TopicMenu | null>(null)
  const createRow = useRef<HTMLDivElement>(null)

  const recovery = props.recoveryId
  const readonly = recovery !== undefined
  const recorded = readonly ? selectCurrentName({ items, currentId }) : ''
  const hasFolders = Children.toArray(props.children).length > 0

  // 新建课题行按需出现：出现时焦点落进名称输入（WorkspaceCreateRow 原为常驻行，
  // 自身不抢焦点）
  useLayoutEffect(() => {
    if (createOpen) createRow.current?.querySelector('input')?.focus()
  }, [createOpen])

  /** 行是否可操作：正常态全部可操作；恢复态只读，真实装配失败只放行清单里已
   *  不是当前项的原课题 */
  function enabled(id: string): boolean {
    if (recovery === undefined) return true
    return typeof recovery === 'string' && recovery === id && recovery !== currentId
  }

  function openCreate(): void {
    setMenu(null)
    setCreateOpen(true)
  }

  /** 夹名输入渲染在当前课题的子树内：收起时先展开，再由调用方开启夹编辑。
   *  两次更新同在一次提交内生效，输入挂载并聚焦时子树已可见。 */
  function createFolder(): void {
    setCollapsed(false)
    props.onCreateFolder?.()
  }

  return (
    <div className="ws-tree">
      <WorkspaceDirectoryHead
        locked={readonly}
        busy={actions.busy}
        canNewFolder={props.onCreateFolder !== undefined}
        folderBusy={props.folderBusy === true}
        onCreateTopic={openCreate}
        onCreateFolder={createFolder}
      />
      {!readonly && isGuideState({ items, currentId }) && (
        <p className="ws-tree-guide">
          <strong>{WS_GUIDE_LABEL}</strong>
          选择或新建课题，或右键重命名默认课题（F2）。
        </p>
      )}
      {recorded && <p className="ws-tree-note ws-tree-record">清单记录：{recorded}（未核实）</p>}
      {typeof recovery === 'string' && (
        <div className="ws-tree-note">
          <span>请刷新课题清单后回选原课题。</span>
          <button
            type="button"
            className="ws-retry"
            aria-label="刷新课题清单"
            disabled={actions.busy}
            onClick={() => void load()}
          >
            刷新课题清单
          </button>
        </div>
      )}
      {error !== null && (
        <div className="ws-tree-note" role="alert">
          <span>课题列表加载失败：{error}</span>
          <RetryButton className="ws-retry" onClick={() => void load()} />
        </div>
      )}
      {createOpen && !readonly && (
        <div className="ws-tree-edit" ref={createRow}>
          <WorkspaceCreateRow
            name={actions.newName}
            onNameChange={actions.setNewName}
            onSubmit={() => void actions.submitCreate()}
            onClear={() => {
              actions.setNewName('')
              setCreateOpen(false)
            }}
          />
        </div>
      )}
      <div className="ws-tree-scroll">
        {items.length > 0 && (
          <WorkspaceTreeTopics
            items={items}
            currentId={currentId}
            currentCount={props.currentCount}
            enabled={enabled}
            renameable={!readonly}
            hasFolders={hasFolders}
            collapsed={hasFolders && collapsed}
            editingId={actions.editingId}
            draft={actions.draft}
            onDraftChange={actions.setDraft}
            onToggleCurrent={() => setCollapsed((value) => !value)}
            onPick={(id) => void actions.runSwitch({ id })}
            onOpenRename={actions.openRename}
            onSubmitRename={(id, value) => void actions.submitRename(id, value)}
            onCancelRename={actions.cancelRename}
            onOpenMenu={(item, trigger, at) => setMenu({ item, trigger, at })}
          >
            {props.children}
          </WorkspaceTreeTopics>
        )}
      </div>
      {menu !== null && !readonly && (
        <WorkspaceTreeMenu
          label={`课题菜单：${menu.item.name}`}
          align="left"
          anchor={menu.at}
          trigger={menu.trigger}
          onClose={() => setMenu(null)}
        >
          <WorkspaceTreeMenuItem
            hint="F2"
            onPick={() => {
              setMenu(null)
              actions.openRename(menu.item)
            }}
          >
            {ICON_PENCIL}重命名
          </WorkspaceTreeMenuItem>
        </WorkspaceTreeMenu>
      )}
    </div>
  )
}

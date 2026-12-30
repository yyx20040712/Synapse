/**
 * [UI01] WorkspaceDirectoryHead —— 课题目录标题行（.lib-fnav-head）：标题「课题目录」
 * 与分体「新建」。
 *
 * ── 行为层 ──
 * - 正常态：主按钮在当前课题内新建文件夹（可见文案「新建」+sr-only「文件夹」，
 *   textContent 与 aria-label 同为「新建文件夹」，悬浮说明用途）；旁箭头钮
 *   aria-label「新建」，展开菜单：新建课题／新建文件夹。
 * - 没有新建文件夹入口时（引导态）只出一个「新建课题」按钮。
 * - 恢复态（locked）不提供任何新建入口；切换在途两个钮同禁。
 * - 标题单行不换行：最窄 160px 的目录里标题与两个钮排在收起钮让出的宽度内。
 *
 * ── 接口层 ──
 * - export function WorkspaceDirectoryHead(props: { locked; busy; canNewFolder;
 *     folderBusy; onCreateTopic; onCreateFolder }): JSX.Element
 * - 右侧留白不在此声明：窄窗收起钮由目录面板经 .lib-fnav-head 右 padding 预留。
 *
 * ── 架构层 ──
 * - 零 store；皮肤=workspace.css .ws-tree-head 族
 */
import { useState } from 'react'
import { ICON_CHEVRON_DOWN } from '../../shared/icons'
import { useCommandTip } from '../../shared/ui/command-tooltip'
import { WorkspaceTreeMenu, WorkspaceTreeMenuItem } from './WorkspaceTreeMenu'

/** 「新建」下拉与锚点：屏幕域坐标，右缘贴箭头钮右缘 */
interface NewMenu {
  x: number
  y: number
  trigger: HTMLButtonElement
}

export function WorkspaceDirectoryHead(props: {
  /** 恢复态：不提供新建入口 */
  locked: boolean
  /** 切换在途 */
  busy: boolean
  /** 调用方是否提供新建文件夹入口 */
  canNewFolder: boolean
  /** 新建文件夹在途（导入或夹名输入未结束） */
  folderBusy: boolean
  onCreateTopic(): void
  onCreateFolder(): void
}): JSX.Element {
  const [menu, setMenu] = useState<NewMenu | null>(null)
  const folderTip = useCommandTip()
  const menuTip = useCommandTip()
  return (
    <div className="lib-fnav-head ws-tree-head">
      <span className="ws-tree-title">课题目录</span>
      {!props.locked &&
        (props.canNewFolder ? (
          <span className="ws-tree-new">
            {menu === null && (folderTip.node ?? menuTip.node)}
            <button
              type="button"
              className="ws-tree-new-main"
              aria-label="新建文件夹"
              ref={folderTip.bind(['在当前课题内新建文件夹']).ref}
              disabled={props.busy || props.folderBusy}
              onClick={props.onCreateFolder}
            >
              新建<span className="sr-only">文件夹</span>
            </button>
            <button
              type="button"
              className="ws-tree-new-more"
              aria-label="新建"
              ref={menuTip.bind(['新建课题或文件夹']).ref}
              aria-haspopup="menu"
              aria-expanded={menu !== null}
              disabled={props.busy}
              onClick={(e) => {
                if (menu !== null) {
                  setMenu(null)
                  return
                }
                const rect = e.currentTarget.getBoundingClientRect()
                setMenu({ x: rect.right, y: rect.bottom + 2, trigger: e.currentTarget })
              }}
            >
              {ICON_CHEVRON_DOWN}
            </button>
          </span>
        ) : (
          <button
            type="button"
            className="ws-tree-new-main ws-tree-new-solo"
            disabled={props.busy}
            onClick={props.onCreateTopic}
          >
            新建课题
          </button>
        ))}
      {menu !== null && (
        <WorkspaceTreeMenu label="新建" align="right" anchor={menu} trigger={menu.trigger} onClose={() => setMenu(null)}>
          <WorkspaceTreeMenuItem
            onPick={() => {
              setMenu(null)
              props.onCreateTopic()
            }}
          >
            新建课题
          </WorkspaceTreeMenuItem>
          <WorkspaceTreeMenuItem
            disabled={props.folderBusy}
            onPick={() => {
              setMenu(null)
              props.onCreateFolder()
            }}
          >
            新建文件夹
          </WorkspaceTreeMenuItem>
        </WorkspaceTreeMenu>
      )}
    </div>
  )
}

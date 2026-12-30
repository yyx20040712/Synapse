import { WorkspaceDirectory } from '../../../src/renderer/features/workspaces/WorkspaceDirectory'
import type { WorkspaceActionProps } from '../../../src/renderer/features/workspaces/useWorkspaceActions'

/** 隔离课题操作时只给当前行注入夹子树，打开与库页相同的新建菜单。
 * 真实夹行与切换门的装配由 workspaces-page-switch-gate 的 ViewHost 用例核对。 */
export function DirectoryWithFolder(props: WorkspaceActionProps): JSX.Element {
  return (
    <WorkspaceDirectory {...props} onCreateFolder={() => undefined}>
      <div className="lib-fn-row" data-folder-id="__main__">主图</div>
    </WorkspaceDirectory>
  )
}

/** 编辑器会替换原行，每次操作前按清单顺序重新取得按钮。 */
export function topicRow(index: number): HTMLButtonElement {
  const row = document.querySelectorAll<HTMLButtonElement>('.ws-tree-topic')[index]
  if (!row) throw new Error(`课题行 ${index} 不在场`)
  return row
}

/**
 * [UI01] LibraryPage / FolderNav 直接挂载用的目录注入与库页挂载件（仅测试面 import）。
 *
 * ViewHost 恒注入课题目录，两件的 renderDirectory 必传，FolderNav 不再自带
 * 独立栏。只关心文件夹行与文献表格的用例用本件的最小注入；新建文件夹、
 * 导入忙态、折叠与回选等目录操作经真实 WorkspaceDirectory 与真实「新建」
 * 菜单（workspace-directory-fixture、active-folder-world、folder-nav-world）。
 * 本件不另造旧独立栏的标题行或「新建文件夹」按钮。
 * 本件求值即加载 LibraryPage：测试文件按 api-client-mock 的顺序契约先注册
 * api 桩，再 import 本件。
 */
import { LibraryPage } from '../../../src/renderer/features/library/LibraryPage'
import type { RenderDirectory } from '../../../src/renderer/features/library/DirectoryPane'

/** 最小注入：只渲染 FolderNav 给出的文件夹行，不消费新建入口与其在途。 */
export const folderRowsOnly: RenderDirectory = (folders) => <>{folders.children}</>

/** 只带文件夹行的库页：文献表格、拖拽与拖宽用例的直接挂载口（目录=folderRowsOnly）。 */
export function LibraryPageWithFolderRows(): JSX.Element {
  return <LibraryPage renderDirectory={folderRowsOnly} />
}

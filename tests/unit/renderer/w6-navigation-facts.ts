/** W6 真 App 负例只指定工作事实；来源和目标仍由该测试世界核实。 */
import { api, CATALOG, currentCtx } from './active-folder-world'
import { makeFolderWorkBridge, type FolderWorkFacts } from './local-entry-fixture'

export function installAppWorldFolderWorkFacts(facts: FolderWorkFacts): void {
  api.workspaces.folderWork.mockImplementation(makeFolderWorkBridge(
    currentCtx, facts, (target, paperId) => !paperId && CATALOG.some((f) => f.id === target)
  ))
}

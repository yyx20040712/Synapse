import { useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { makeFolderContext } from './folder-scope-fixture'

/** 直接挂载快捷键或工具栏的宿主不经过 App。由各宿主指定已有课题、代和实夹。 */
export function installCommandFolder(workspaceId: string, generation: string, folderId: string): void {
  const library = useLibraryStore.getState()
  const prev = library.ctx
  const folderEpoch = prev?.workspaceId === workspaceId && prev.generation === generation
    ? prev.folderEpoch + Number(prev.folderId !== folderId)
    : 0
  library.installActiveContext(makeFolderContext({ workspaceId, generation, folderId, folderEpoch }))
}

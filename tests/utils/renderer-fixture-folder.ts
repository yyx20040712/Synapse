import type { Repos } from '../../src/main/db/repos'
import { createLibraryStoreInitialState, useLibraryStore } from '../../src/renderer/features/library/library.store'
import type { FolderContext } from '../../src/shared/history/folder-context'
import { MAIN_GRAPH_ID } from '../../src/shared/models/lineage'
import { fixtureFolderPorts, fixtureSource } from './history-folder-fixture'

/**
 * [T6.3] 由每个历史夹具显式安装自己的课题、代和夹。只在种子篇确实归主图时
 * 使用默认夹。走真实的 installActiveContext，不改 start/ack，也不从请求反推归属。
 */
export function installFixtureFolder(
  workspaceId: string, generation: string, folderId: string = MAIN_GRAPH_ID, folderEpoch = 0
): FolderContext {
  const ctx = fixtureSource(workspaceId, generation, folderId, folderEpoch)
  useLibraryStore.getState().installActiveContext(ctx)
  return ctx
}

export function currentFixtureFolder(): FolderContext {
  const ctx = useLibraryStore.getState().ctx
  if (ctx === null) throw new Error('历史夹具尚未安装活动夹')
  return ctx
}

/** 主端在每次判定时核已安装的四项，并从本例仓储实读当前归属。 */
export function rendererFixtureFolderPorts(repos: Repos) {
  return fixtureFolderPorts(repos, currentFixtureFolder)
}

export function resetFixtureFolder(): void {
  useLibraryStore.setState(createLibraryStoreInitialState())
}

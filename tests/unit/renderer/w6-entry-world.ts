/** W6 单挂入口测试：显式给来源、历史事实和唯一异夹；判定与提示走应用原件。 */
import { vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { createLibraryStoreInitialState, useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { useWorkspaceStore } from '../../../src/renderer/features/workspaces/workspace.store'
import { peekTopicHistorySession } from '../../../src/renderer/shared/history/topic-history-client'
import { makeFolderWorkBridge, CLEAN_FOLDER_WORK, type FolderWorkFacts } from './local-entry-fixture'
import type { FolderContextSelectRequest } from '../../../src/shared/history/folder-context'

export const SOURCE = 'f-1'
export const OTHER = 'f-2'
export const WITH_HISTORY = { ...CLEAN_FOLDER_WORK, hasHistory: true }

export function setupEntryWorld(facts: FolderWorkFacts, folderId = SOURCE, other = OTHER) {
  const session = peekTopicHistorySession()
  const ctx = {
    workspaceId: session?.workspaceId ?? 'default', generation: session?.generation ?? 'entry-world',
    folderId, folderEpoch: 0
  }
  useWorkspaceStore.setState({ currentId: ctx.workspaceId })
  useLibraryStore.setState(createLibraryStoreInitialState())
  useLibraryStore.getState().installActiveContext(ctx)
  const owns = (id: string, paperId?: string) => !paperId && id === other
  const folderWork = vi.fn(makeFolderWorkBridge(ctx, facts, owns))
  const folderContext = vi.fn(async (req: FolderContextSelectRequest) => {
    if (req.kind !== 'select' || !owns(req.targetFolderId, req.paperId) ||
        req.expected.workspaceId !== ctx.workspaceId || req.expected.generation !== ctx.generation ||
        req.expected.folderId !== ctx.folderId || req.expected.folderEpoch !== ctx.folderEpoch) {
      return { ok: false, error: { code: 'NOT_FOUND', message: '所属文件夹已变化' } }
    }
    return { ok: true, data: { ...ctx, folderId: other, folderEpoch: 1 } }
  })
  const list = vi.fn(async () => ({ ok: true, data: { items: [], total: 0 } }))
  makeApiStub({ workspaces: { folderWork, folderContext }, library: { list } })
  return { ctx, folderWork, folderContext, list }
}

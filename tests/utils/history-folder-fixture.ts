import type { Repos } from '../../src/main/db/repos'
import type { FolderHistoryReads } from '../../src/main/services/history/folder-history-scope'
import { folderContextSchema, type FolderContext } from '../../src/shared/history/folder-context'

/** 由用例单独指定已安装的课题、会话和夹，不从待测请求推断权限。 */
export function fixtureSource(workspaceId: string, generation: string, folderId: string, folderEpoch = 0): FolderContext {
  return Object.freeze(folderContextSchema.parse({ workspaceId, generation, folderId, folderEpoch }))
}

export function fixtureScopePorts(folderHistoryReads: FolderHistoryReads, current: () => FolderContext) {
  return {
    folderHistoryReads,
    requireCurrent(source: FolderContext): void {
      const expected = current()
      if (source.workspaceId !== expected.workspaceId || source.generation !== expected.generation ||
          source.folderId !== expected.folderId || source.folderEpoch !== expected.folderEpoch ||
          folderHistoryReads.findFolder(expected.folderId) === null) {
        throw new Error('历史请求与夹具安装的活动夹不符')
      }
    }
  }
}

/** 每次核实都读本例当前库，不能把造数时的归属缓存到执行阶段。 */
export function fixtureFolderPorts(repos: Repos, current: () => FolderContext) {
  return fixtureScopePorts({
    folderIdOfPaper: id => repos.papers.folderIdOf(id),
    findFolder: id => repos.folders.findById(id),
    findAnnotation: id => repos.annotations.findById(id),
    findNoteByPaper: id => repos.notes.findByPaper(id)
  }, current)
}

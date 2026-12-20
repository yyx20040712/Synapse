import type { FolderWork } from '@shared/history/folder-context'

/** [F-FOLDERFLOW-01] 导航不使用结构写的凭证。未完成的命令也不能视为已确认的修改。 */
export type FolderVerdict = 'blocked' | 'same' | 'settle' | 'inspect' | 'confirm' | 'enter'

export function folderVerdict(input: {
  blocked: boolean
  sameFolder: boolean
  pending: boolean
  modified: boolean
  work?: FolderWork
}): FolderVerdict {
  if (input.blocked) return 'blocked'
  if (input.sameFolder) return 'same'
  if (input.pending || input.work?.hasInFlight) return 'settle'
  if (!input.work) return 'inspect'
  if (input.modified || input.work.hasHistory || input.work.hasRecoverableRemount) return 'confirm'
  return 'enter'
}

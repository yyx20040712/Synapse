import type { FolderWork } from '@shared/history/folder-context'

/** [F-FOLDERFLOW-01] 仅判离夹。导航不使用结构写凭证，未完成的命令也不是已确认的修改。 */
export type FolderVerdict = 'blocked' | 'settle' | 'inspect' | 'confirm' | 'enter'

export function folderVerdict(input: {
  blocked: boolean
  pending: boolean
  modified: boolean
  work?: FolderWork
}): FolderVerdict {
  if (input.blocked) return 'blocked'
  if (input.pending || input.work?.hasInFlight) return 'settle'
  if (!input.work) return 'inspect'
  if (input.modified || hasFolderHistory(input.work)) return 'confirm'
  return 'enter'
}

/**
 * [RW4/D8 B1] 三入口（结构写门、定稿资格查询、本件结论）共用的历史事实：有有效历史
 * 或有可恢复的重做资格。收到事实后的动作（confirm／work／拒绝移动）由各入口自定，
 * 不共享结论；空结果、核实失败与免查询凭证不归本谓词。
 */
export function hasFolderHistory(work: FolderWork): boolean {
  return work.hasHistory || work.hasRecoverableRemount
}

/**
 * reader 历史后端与当前课题注入（F-UNDOHIST-02 第二批）。
 * 领域模块不得读 URL 或环境。workspace.store 首次核实装配后注入课题，刷新清单和选夹不改签。
 */
import type { UndoRollout } from '@shared/undo-rollout'

// W12 §2：off 不再是可初始化档——过渡期缺省与测试复位都落唯一交付档 lineage。
let backend: UndoRollout = 'lineage'
let workspaceId = ''
let authorityEpoch = 0

export function configureReaderHistoryBackend(rollout: UndoRollout): void {
  backend = rollout
}

export function currentReaderHistoryBackend(): UndoRollout {
  return backend
}

export function setReaderHistoryWorkspaceId(id: string): void {
  workspaceId = id
}

export function currentReaderHistoryWorkspaceId(): string {
  return workspaceId
}

export function bumpReaderAuthorityEpoch(): number {
  authorityEpoch += 1
  return authorityEpoch
}

export function currentReaderAuthorityEpoch(): number {
  return authorityEpoch
}

/** 仅测试进程复位；生产装配只注入，不回退。 */
export function resetReaderHistoryBackendForTests(): void {
  backend = 'lineage'
  workspaceId = ''
  authorityEpoch = 0
}

/**
 * reader 文本普通写的回显候选上下文。范围单源是共享栈 orderedUnits；
 * 只保留 afterText 等于本次物理写内容的连续 unit，future/new 分支不粗取。
 */
import { currentReaderAuthorityEpoch, currentReaderHistoryBackend } from '../../../shared/history/reader-history-backend'
import type { TextHistoryCommandContext } from '../../../shared/history/text-history-command-context'
import {
  readerTextHistoryRegistry,
  readerTextHistoryScope,
  type SharedTextUnitChanges
} from './reader-text-shared-history'
import type { TextTargetKey } from './reader-text-legacy-stack'

export function ordinaryTextHistoryContext(
  target: TextTargetKey,
  value: string,
  contentGeneration: number,
  deferredCommits: readonly { unitId?: string; after: string; operationUnitId?: string }[] = []
): TextHistoryCommandContext | undefined {
  if (currentReaderHistoryBackend() === 'off') return undefined
  let scope
  try {
    scope = readerTextHistoryScope(target)
  } catch {
    return undefined
  }
  const deferredPending = deferredCommits
    .filter((commit) => commit.unitId !== undefined && commit.after === value)
    .map((commit) => ({ unitId: commit.unitId!, afterText: commit.after }))
  if (deferredPending.length > 0) {
    return {
      direction: 'undo',
      authorityEpochAtStart: currentReaderAuthorityEpoch(),
      workspaceId: scope.workspaceId,
      expectedRow: null,
      contentGeneration,
      historyScope: scope,
      selectedUnitId: deferredPending[0]!.unitId,
      operationUnitId: deferredCommits.find((commit) => commit.unitId === deferredPending[0]!.unitId)?.operationUnitId,
      unitIds: deferredPending
    }
  }
  const ordered = readerTextHistoryRegistry.lookup<SharedTextUnitChanges>(scope)?.orderedUnits() ?? []
  const firstIndex = ordered.findIndex((unit) => unit.changes.afterText === value)
  const pending = firstIndex === -1 ? [] : ordered.slice(firstIndex)
    .filter((unit) => unit.changes.afterText === value)
    .map((unit) => ({ unitId: unit.unitId, afterText: unit.changes.afterText }))
  if (pending.length === 0) return undefined
  return {
    direction: 'undo',
    authorityEpochAtStart: currentReaderAuthorityEpoch(),
    workspaceId: scope.workspaceId,
    expectedRow: null,
    contentGeneration,
    historyScope: scope,
    selectedUnitId: pending[0]!.unitId,
    operationUnitId: ordered.find((unit) => unit.unitId === pending[0]!.unitId)?.changes.operationUnitId,
    unitIds: pending
  }
}

/** 命令起步统一补齐控制器内容代序；宿主 expected 与 epoch 不可被排队过程改写。 */
export function captureTextHistoryCommandContext(
  direction: 'undo' | 'redo',
  capture: (direction: 'undo' | 'redo') => TextHistoryCommandContext | undefined,
  contentGeneration: number
): TextHistoryCommandContext | undefined {
  if (currentReaderHistoryBackend() === 'off') return undefined
  const hostContext = capture(direction)
  if (hostContext === undefined) return undefined
  return { ...hostContext, direction, contentGeneration }
}

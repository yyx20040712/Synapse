/**
 * reader-text-history —— 文本历史 facade（W12-E2 02b：唯一路由）。
 *
 * 全部写/读/订退/代际直用 shared/history registry 实现（off 分流删除）；scope 按
 * workspace、paper、target kind 和身份隔离，命令与栈结算经 reader-text-run。
 * reader-text-legacy-stack 保留复用类型（TextTargetKey 等）与大小计算再导出，
 * 模块本体不删（E3 清理档位面）。
 */
import type {
  TextRedoEntry,
  TextTargetEvent,
  TextTargetKey,
  TextUndoEntry
} from './reader-text-legacy-stack'
import {
  canRedoSharedText,
  canUndoSharedText,
  clearAllSharedTextHistory,
  clearTabSharedTextHistory,
  clearTabSharedTextRedo,
  peekSharedTextRedo,
  peekSharedTextUndo,
  pushSharedTextCommit,
  pushSharedTextCommits,
  readerTextHistoryRegistry,
  readerTextHistoryScope,
  settleSharedTextRedo,
  settleSharedTextUndo,
  subscribeSharedTextTarget,
  textSharedGeneration,
  bumpSharedTextGeneration,
  type SharedTextUnitChanges
} from './reader-text-shared-history'

/** 批注 comment 与总评 contentMd 共用 target 身份（契约保持不变） */
export type { TextTargetKey, TextUndoEntry, TextRedoEntry, TextTargetEvent } from './reader-text-legacy-stack'
// W12-E2 02b：textTargetSize 观察面随写路迁移——shared registry 条目数（legacy
// 同名口随写路退役恒 0；legacy-stack 本体保留类型与深度常量再导出，E3 清理档位面）
export { TEXT_HISTORY_DEPTH_MAX, textTargetId } from './reader-text-legacy-stack'
export { sharedTextTargetSize as textTargetSize } from './reader-text-shared-history'
export type { SharedTextUnitChanges }
export { readerTextHistoryRegistry, readerTextHistoryScope }

export function pushTextCommit(key: TextTargetKey, before: string, after?: string): void {
  return pushSharedTextCommit(key, before, after)
}

export function peekTextUndo(key: TextTargetKey): TextUndoEntry | null {
  return peekSharedTextUndo(key)
}

export function settleTextUndo(key: TextTargetKey, entry: TextUndoEntry, current: string, pending: string[]): void {
  const normalized = pending.map((before) => ({ before, after: before }))
  return settleSharedTextUndo(key, entry, current, normalized)
}

export function peekTextRedo(key: TextTargetKey): TextRedoEntry | null {
  return peekSharedTextRedo(key)
}

export function settleTextRedo(key: TextTargetKey, entry: TextRedoEntry, current: string, pending: string[]): void {
  const normalized = pending.map((before) => ({ before, after: before }))
  return settleSharedTextRedo(key, entry, current, normalized)
}

export function pushTextCommits(key: TextTargetKey, commits: readonly (string | { before: string; after?: string })[]): void {
  const normalized = commits.map((commit) => typeof commit === 'string' ? { before: commit } : commit)
  return pushSharedTextCommits(key, normalized)
}

export function canUndoText(key: TextTargetKey): boolean {
  return canUndoSharedText(key)
}

export function canRedoText(key: TextTargetKey): boolean {
  return canRedoSharedText(key)
}

export function clearTabTextRedo(paperId: string): void {
  return clearTabSharedTextRedo(paperId)
}

export function clearTabTextHistory(paperId: string): void {
  return clearTabSharedTextHistory(paperId)
}

export function clearAllTextHistory(): void {
  return clearAllSharedTextHistory()
}

export function bumpTextGeneration(key: TextTargetKey, value?: string): void {
  return bumpSharedTextGeneration(key, value)
}

export function textGeneration(key: TextTargetKey): number {
  return textSharedGeneration(key)
}

export function subscribeTextTarget(key: TextTargetKey, listener: (event: TextTargetEvent) => void): () => void {
  return subscribeSharedTextTarget(key, listener)
}

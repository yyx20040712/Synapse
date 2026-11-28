/**
 * reader-text-history —— 文本历史 facade。
 *
 * - off 档：reader-text-legacy-stack 是重启回滚实现，past/future 仍在领域模块。
 * - reader 档：唯一可写 past/future 驻 shared/history registry；scope 按
 *   workspace、paper、target kind 和身份隔离，命令与栈结算经 reader-text-run。
 *
 * 领域不得读 URL 或环境；档位与课题由 reader-history-backend 启动注入。
 */
import { currentReaderHistoryBackend } from '../../../shared/history/reader-history-backend'
import {
  canRedoText as canRedoLegacyText,
  canUndoText as canUndoLegacyText,
  bumpTextGeneration as bumpLegacyTextGeneration,
  clearAllTextHistory as clearAllLegacyTextHistory,
  clearTabTextHistory as clearTabLegacyTextHistory,
  clearTabTextRedo as clearTabLegacyTextRedo,
  peekTextRedo as peekLegacyTextRedo,
  peekTextUndo as peekLegacyTextUndo,
  pushTextCommit as pushLegacyTextCommit,
  pushTextCommits as pushLegacyTextCommits,
  settleTextRedo as settleLegacyTextRedo,
  settleTextUndo as settleLegacyTextUndo,
  subscribeTextTarget as subscribeLegacyTextTarget,
  textGeneration as textLegacyGeneration,
  type TextRedoEntry,
  type TextTargetEvent,
  type TextTargetKey,
  type TextUndoEntry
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
export { TEXT_HISTORY_DEPTH_MAX, textTargetId, textTargetSize } from './reader-text-legacy-stack'
export type { SharedTextUnitChanges }
export { readerTextHistoryRegistry, readerTextHistoryScope }

function shared(): boolean {
  return currentReaderHistoryBackend() !== 'off'
}

export function pushTextCommit(key: TextTargetKey, before: string, after?: string): void {
  return shared() ? pushSharedTextCommit(key, before, after) : pushLegacyTextCommit(key, before)
}

export function peekTextUndo(key: TextTargetKey): TextUndoEntry | null {
  return shared() ? peekSharedTextUndo(key) : peekLegacyTextUndo(key)
}

export function settleTextUndo(key: TextTargetKey, entry: TextUndoEntry, current: string, pending: string[]): void {
  const normalized = pending.map((before) => ({ before, after: before }))
  return shared() ? settleSharedTextUndo(key, entry, current, normalized) : settleLegacyTextUndo(key, entry, current, pending)
}

export function peekTextRedo(key: TextTargetKey): TextRedoEntry | null {
  return shared() ? peekSharedTextRedo(key) : peekLegacyTextRedo(key)
}

export function settleTextRedo(key: TextTargetKey, entry: TextRedoEntry, current: string, pending: string[]): void {
  const normalized = pending.map((before) => ({ before, after: before }))
  return shared() ? settleSharedTextRedo(key, entry, current, normalized) : settleLegacyTextRedo(key, entry, current, pending)
}

export function pushTextCommits(key: TextTargetKey, commits: readonly (string | { before: string; after?: string })[]): void {
  const normalized = commits.map((commit) => typeof commit === 'string' ? { before: commit } : commit)
  return shared() ? pushSharedTextCommits(key, normalized) : pushLegacyTextCommits(key, normalized.map((commit) => commit.before))
}

export function canUndoText(key: TextTargetKey): boolean {
  return shared() ? canUndoSharedText(key) : canUndoLegacyText(key)
}

export function canRedoText(key: TextTargetKey): boolean {
  return shared() ? canRedoSharedText(key) : canRedoLegacyText(key)
}

export function clearTabTextRedo(paperId: string): void {
  return shared() ? clearTabSharedTextRedo(paperId) : clearTabLegacyTextRedo(paperId)
}

export function clearTabTextHistory(paperId: string): void {
  return shared() ? clearTabSharedTextHistory(paperId) : clearTabLegacyTextHistory(paperId)
}

export function clearAllTextHistory(): void {
  return shared() ? clearAllSharedTextHistory() : clearAllLegacyTextHistory()
}

export function bumpTextGeneration(key: TextTargetKey, value?: string): void {
  return shared() ? bumpSharedTextGeneration(key, value) : bumpLegacyTextGeneration(key, value)
}

export function textGeneration(key: TextTargetKey): number {
  return shared() ? textSharedGeneration(key) : textLegacyGeneration(key)
}

export function subscribeTextTarget(key: TextTargetKey, listener: (event: TextTargetEvent) => void): () => void {
  return shared() ? subscribeSharedTextTarget(key, listener) : subscribeLegacyTextTarget(key, listener)
}

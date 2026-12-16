/**
 * reader 文本层 shared registry 适配。reader 档的值域历史只在此文件写
 * shared/history registry；off 档不进入本件。scope 按 workspace、paper、
 * target 身份隔离；换关闭生命周期或操作层失效时 dispose 后换代。
 */
import { createHistoryRegistry } from '../../../shared/history/history-registry'
import type { HistoryRegistry } from '../../../shared/history/history-registry'
import type { HistoryScope, HistoryUnit } from '../../../shared/history/history-types'
import {
  pendingHistoryRow,
  presentHistoryRow,
  type HistoryPhysicalRowState
} from '../../../shared/history/history-write-echo-ledger'
import { textHistoryEchoLedger } from '../../../shared/history/text-history-echo'
import {
  currentReaderHistoryBackend,
  currentReaderHistoryWorkspaceId
} from '../../../shared/history/reader-history-backend'
import { HISTORY_DEPTH_MAX } from '@shared/constants'
import { textTargetId, type TextTargetEvent, type TextTargetKey } from './reader-text-legacy-stack'
import {
  registerSharedCommentEditOperationUnitRebinder,
  reserveSharedCommentEditOperationUnit
} from './reader-op-history-registry'

export interface SharedTextUnitChanges {
  /** undo 目标 before 值或 redo 目标 after 值，与旧 TextStack 条目语义一致 */
  value: string
  beforeText: string
  afterText: string
  operationUnitId?: string
}

/** 延后闭合时预先分配的物理 unit 身份；普通回显与后续入栈共用同一键。 */
export interface AllocatedSharedTextUnit {
  unitId: string
  operationUnitId?: string
}

const readerTextEchoLedger = textHistoryEchoLedger

export const readerTextHistoryRegistry: HistoryRegistry = createHistoryRegistry()

interface TextSession {
  scope: HistoryScope
  generation: number
  listeners: Set<(event: TextTargetEvent) => void>
}

const sessions = new Map<string, TextSession>()
const generations = new Map<string, Map<string, number>>()
const unitSeq = new Map<string, number>()

function targetKey(id: string): TextTargetKey {
  if (id.startsWith('anno:')) {
    const withoutKind = id.slice('anno:'.length)
    const separator = withoutKind.indexOf(':')
    if (separator <= 0 || separator === withoutKind.length - 1) throw new Error('非法文本 target 键')
    return { paperId: withoutKind.slice(0, separator), kind: 'annotation-comment', annotationId: withoutKind.slice(separator + 1) }
  }
  if (!id.startsWith('note:')) throw new Error('非法文本 target 键')
  const paperId = id.slice('note:'.length)
  if (paperId === '') throw new Error('非法文本 target 键')
  return { paperId, kind: 'paper-note' }
}

function nextGeneration(workspaceId: string, id: string): number {
  const byPaper = generations.get(workspaceId) ?? new Map<string, number>()
  const generation = (byPaper.get(id) ?? 0) + 1
  byPaper.set(id, generation)
  generations.set(workspaceId, byPaper)
  return generation
}

export function readerTextHistoryScope(key: TextTargetKey): HistoryScope {
  const id = textTargetId(key)
  const session = sessions.get(id)
  if (session === undefined) throw new Error(`reader 文本历史 scope 未打开：${id}`)
  return session.scope
}

function sessionOf(key: TextTargetKey): TextSession | undefined {
  const id = textTargetId(key)
  const session = sessions.get(id)
  if (session === undefined) return undefined
  return readerTextHistoryRegistry.lookup<SharedTextUnitChanges>(session.scope) === undefined ? undefined : session
}

function ensureScope(key: TextTargetKey): HistoryScope {
  const id = textTargetId(key)
  const workspaceId = currentReaderHistoryWorkspaceId()
  if (workspaceId === '' || currentReaderHistoryBackend() === 'off') {
    throw new Error('reader 文本历史 scope 需要 workspace 与 reader 档')
  }
  const existing = sessionOf(key)
  if (existing !== undefined) return existing.scope
  const generation = nextGeneration(workspaceId, id)
  const scope: HistoryScope = {
    workspaceId,
    domain: 'reader-text',
    scopeId: [key.paperId, key.kind, key.kind === 'annotation-comment' ? key.annotationId : ''] as [string, string, string],
    sessionGeneration: generation
  }
  const stack = readerTextHistoryRegistry.open<SharedTextUnitChanges>(scope, { redoOrder: 'head' })
  sessions.set(id, { scope, generation, listeners: sessions.get(id)?.listeners ?? new Set() })
  return stack.scope
}

function notify(key: TextTargetKey, event: TextTargetEvent): void {
  const session = sessions.get(textTargetId(key))
  for (const listener of [...(session?.listeners ?? [])]) listener(event)
}

function unitOf(
  key: TextTargetKey,
  beforeText: string,
  afterText?: string,
  operationUnitId?: string,
  explicitUnitId?: string
): HistoryUnit<SharedTextUnitChanges> {
  const id = textTargetId(key)
  const current = unitSeq.get(id) ?? 0
  let next = current + 1
  let unitId = `text:${next}`
  if (explicitUnitId !== undefined) {
    next = Number.parseInt(explicitUnitId.slice('text:'.length), 10)
    unitId = explicitUnitId
    if (!Number.isSafeInteger(next) || next <= 0 || `text:${next}` !== explicitUnitId) {
      throw new Error('非法共享文本 unit 身份')
    }
    unitSeq.set(id, Math.max(current, next))
  } else {
    unitSeq.set(id, next)
  }
  return {
    unitId,
    scope: readerTextHistoryScope(key),
    command: 'text-value',
    changes: { value: beforeText, beforeText, afterText: afterText ?? beforeText, operationUnitId }
  }
}

export function allocateSharedTextUnit(key: TextTargetKey): AllocatedSharedTextUnit {
  ensureScope(key)
  const id = textTargetId(key)
  const next = (unitSeq.get(id) ?? 0) + 1
  unitSeq.set(id, next)
  return {
    unitId: `text:${next}`,
    operationUnitId: key.kind === 'annotation-comment'
      ? reserveSharedCommentEditOperationUnit(key.paperId, key.annotationId)
      : undefined
  }
}

function initializeEchoUnit(
  scope: HistoryScope,
  ordered: readonly HistoryUnit<SharedTextUnitChanges>[],
  unit: HistoryUnit<SharedTextUnitChanges>
): void {
  const index = ordered.findIndex((item) => item === unit)
  const predecessorRows = index > 0 ? readerTextEchoLedger.get(scope, ordered[index - 1]!.unitId) : undefined
  const beforeRow: HistoryPhysicalRowState<unknown> =
    predecessorRows?.afterRow.kind === 'present' ? presentHistoryRow(predecessorRows.afterRow.row) : pendingHistoryRow()
  readerTextEchoLedger.initialize(scope, unit.unitId, beforeRow, pendingHistoryRow())
}

export function pushSharedTextCommit(
  key: TextTargetKey,
  before: string,
  after?: string,
  allocated?: AllocatedSharedTextUnit
): void {
  const scope = ensureScope(key)
  const stack = readerTextHistoryRegistry.lookup<SharedTextUnitChanges>(scope)
  if (stack === undefined) return
  const allocatedUnit = allocated ?? allocateSharedTextUnit(key)
  const unit = stack.push(unitOf(key, before, after, allocatedUnit.operationUnitId, allocatedUnit.unitId))
  initializeEchoUnit(scope, stack.orderedUnits(), unit)
  notify(key, { generation: textSharedGeneration(key) })
}

/** 操作层消费预留 ID 后，把同一预留身份的文本 unit 改绑到实际入栈 open.id。 */
function rebindSharedTextOperationUnits(
  paperId: string,
  annotationId: string,
  reservedId: string,
  operationUnitId: string
): void {
  for (const session of sessions.values()) {
    if (
      session.scope.domain !== 'reader-text' ||
      session.scope.scopeId[0] !== paperId ||
      session.scope.scopeId[1] !== 'annotation-comment' ||
      session.scope.scopeId[2] !== annotationId
    ) continue
    const stack = readerTextHistoryRegistry.lookup<SharedTextUnitChanges>(session.scope)
    if (stack === undefined) continue
    stack.rewriteBoth((unit) => {
      const changes = unit.changes
      if (changes.operationUnitId !== reservedId || changes.operationUnitId === operationUnitId) return unit
      return { ...unit, changes: { ...changes, operationUnitId } }
    })
  }
}

registerSharedCommentEditOperationUnitRebinder(rebindSharedTextOperationUnits)

export function peekSharedTextUndo(key: TextTargetKey): { id: string; before: string } | null {
  const session = sessionOf(key)
  const unit = session === undefined ? null : readerTextHistoryRegistry.lookup<SharedTextUnitChanges>(session.scope)?.peek('undo') ?? null
  return unit === null ? null : { id: unit.unitId, before: unit.changes.value }
}

export function peekSharedTextRedo(key: TextTargetKey): { id: string; after: string } | null {
  const session = sessionOf(key)
  const unit = session === undefined ? null : readerTextHistoryRegistry.lookup<SharedTextUnitChanges>(session.scope)?.peek('redo') ?? null
  return unit === null ? null : { id: unit.unitId, after: unit.changes.afterText }
}

export function settleSharedTextUndo(
  key: TextTargetKey,
  entry: { id: string },
  current: string,
  pending: readonly { before: string; after: string; unitId?: string; operationUnitId?: string }[]
): void {
  settleShared(key, 'undo', entry, current, pending)
}

export function settleSharedTextRedo(
  key: TextTargetKey,
  entry: { id: string },
  current: string,
  pending: readonly { before: string; after: string; unitId?: string; operationUnitId?: string }[]
): void {
  settleShared(key, 'redo', entry, current, pending)
}

function settleShared(
  key: TextTargetKey,
  direction: 'undo' | 'redo',
  entry: { id: string },
  current: string,
  pending: readonly { before: string; after: string; unitId?: string; operationUnitId?: string }[]
): void {
  const session = sessionOf(key)
  if (session === undefined) return
  const stack = readerTextHistoryRegistry.lookup<SharedTextUnitChanges>(session.scope)
  if (stack === undefined) return
  // W12-E2 02b 观察面迁移修正：legacy settle 按条目身份在源栈内定位（在途窗内闭合
  // 的新单元入栈后，被撤条目不在顶）；shared 侧顶匹配检查会使该场景零动作——
  // 改按 unitId 解析，方向不符/缺席由 settle 的 skipMissing 承接（零动作）。
  const selected = stack.orderedUnits().find((unit) => unit.unitId === entry.id) ?? null
  if (selected === null) return
  const opposite = unitOf(key, current, selected.changes.afterText)
  // W12-E2 02b 观察面迁移修正：legacy pushPending 的首单元重基语义在 shared settle
  // 缺席（§5.3「双向重基」保留项）——undo 后物理库值=被撤单元 before、redo 后=被撤
  // 单元 after；在途窗内闭合的首个新单元 before 改指该落库值，其余按捕获值。
  const pendingBaseline = direction === 'undo' ? selected.changes.value : selected.changes.afterText
  const pendingUnits = pending.map((commit, index) =>
    unitOf(
      key,
      index === 0 ? pendingBaseline : commit.before,
      commit.after,
      commit.operationUnitId,
      commit.unitId
    )
  )
  const settled = stack.settle(
    { ...session.scope, direction, unitId: selected.unitId, unit: selected },
    opposite,
    pendingUnits,
    'skipMissing'
  )
  if (settled) notify(key, { generation: session.generation })
}

export function pushSharedTextCommits(
  key: TextTargetKey,
  commits: readonly { before: string; after?: string; operationUnitId?: string; unitId?: string }[]
): void {
  const session = sessionOf(key)
  if (session === undefined || commits.length === 0) return
  const stack = readerTextHistoryRegistry.lookup<SharedTextUnitChanges>(session.scope)
  if (stack === undefined) return
  const units = commits.map((commit) => stack.push(unitOf(key, commit.before, commit.after, commit.operationUnitId, commit.unitId)))
  const ordered = stack.orderedUnits()
  for (const unit of units) initializeEchoUnit(session.scope, ordered, unit)
  notify(key, { generation: session.generation })
}

export function canUndoSharedText(key: TextTargetKey): boolean {
  const session = sessionOf(key)
  return session !== undefined && (readerTextHistoryRegistry.lookup<SharedTextUnitChanges>(session.scope)?.depth('undo') ?? 0) > 0
}

export function canRedoSharedText(key: TextTargetKey): boolean {
  const session = sessionOf(key)
  return session !== undefined && (readerTextHistoryRegistry.lookup<SharedTextUnitChanges>(session.scope)?.depth('redo') ?? 0) > 0
}

function eachPaperEntry(paperId: string): Array<[string, TextSession]> {
  return [...sessions.entries()].filter(([_id, session]) =>
    session.scope.domain === 'reader-text' &&
    session.scope.scopeId[0] === paperId &&
    (session.scope.scopeId[1] === 'paper-note' || session.scope.scopeId[1] === 'annotation-comment')
  )
}

export function clearTabSharedTextRedo(paperId: string): void {
  for (const [id, session] of eachPaperEntry(paperId)) {
    const key = targetKey(id)
    const stack = readerTextHistoryRegistry.lookup<SharedTextUnitChanges>(session.scope)
    if (stack !== undefined) {
      stack.clearRedo()
      notify(key, { generation: session.generation })
    }
  }
}

export function clearTabSharedTextHistory(paperId: string): void {
  for (const [id, session] of eachPaperEntry(paperId)) {
    const byPaper = generations.get(session.scope.workspaceId) ?? new Map<string, number>()
    byPaper.set(id, Math.max(byPaper.get(id) ?? 0, session.generation))
    generations.set(session.scope.workspaceId, byPaper)
    readerTextHistoryRegistry.dispose(session.scope)
    readerTextEchoLedger.disposeScope(session.scope)
    sessions.delete(id)
    notify(targetKey(id), { generation: session.generation })
  }
}

export function clearAllSharedTextHistory(): void {
  for (const [id, session] of [...sessions.entries()]) {
    if (session.scope.domain !== 'reader-text') continue
    readerTextHistoryRegistry.dispose(session.scope)
    readerTextEchoLedger.disposeScope(session.scope)
    sessions.delete(id)
    notify(targetKey(id), { generation: session.generation })
  }
}

export function bumpSharedTextGeneration(key: TextTargetKey, value?: string): void {
  const id = textTargetId(key)
  const session = sessions.get(id)
  if (session === undefined) return
  const generation = nextGeneration(session.scope.workspaceId, id)
  readerTextHistoryRegistry.dispose(session.scope)
  readerTextEchoLedger.disposeScope(session.scope)
  sessions.delete(id)
  const byPaper = generations.get(session.scope.workspaceId)
  if (byPaper !== undefined) byPaper.set(id, generation)
  sessions.set(id, { scope: { ...session.scope, sessionGeneration: generation }, generation, listeners: session.listeners })
  notify(key, { generation, value })
}

export function textSharedGeneration(key: TextTargetKey): number {
  return sessions.get(textTargetId(key))?.generation ?? 0
}

/** 注册表条目数（测试锚——关 tab 清理/条目不泄漏断言；W12-E2 02b 观察点迁移：
 *  legacy reader-text-legacy-stack 同名口随写路退役恒 0，facade 的 textTargetSize
 *  再导出改指本口——同生命周期语义，clearTab/clearAll 即出表）。 */
export function sharedTextTargetSize(): number {
  return sessions.size
}

export function subscribeSharedTextTarget(key: TextTargetKey, listener: (event: TextTargetEvent) => void): () => void {
  const id = textTargetId(key)
  const session = sessions.get(id) ?? {
    scope: {
      workspaceId: currentReaderHistoryWorkspaceId(),
      domain: 'reader-text' as const,
      scopeId: [key.paperId, key.kind, key.kind === 'annotation-comment' ? key.annotationId : ''] as [string, string, string],
      sessionGeneration: 0
    },
    generation: 0,
    listeners: new Set<(event: TextTargetEvent) => void>()
  }
  sessions.set(id, session)
  session.listeners.add(listener)
  return () => {
    const current = sessions.get(id) ?? session
    current.listeners.delete(listener)
    if (current.listeners.size > 0) return
    const stack = readerTextHistoryRegistry.lookup<SharedTextUnitChanges>(current.scope)
    if (stack !== undefined && (stack.depth('undo') > 0 || stack.depth('redo') > 0)) return
    readerTextHistoryRegistry.dispose(current.scope)
    readerTextEchoLedger.disposeScope(current.scope)
    sessions.delete(id)
  }
}

export function resetReaderTextSharedHistoryForTests(): void {
  for (const workspaceId of new Set([...generations.keys()])) {
    readerTextHistoryRegistry.reset(workspaceId)
  }
  for (const session of sessions.values()) {
    readerTextHistoryRegistry.reset(session.scope.workspaceId)
  }
  sessions.clear()
  generations.clear()
  unitSeq.clear()
}

export const SHARED_TEXT_DEPTH_MAX = HISTORY_DEPTH_MAX

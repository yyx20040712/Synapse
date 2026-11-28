/**
 * reader 操作层共享 registry 适配（F-UNDOHIST-02 第二批）。
 * 旧私有栈仅作 off 回滚；reader 档的过去/未来只驻 shared/history registry。
 */
import { createHistoryRegistry } from '../../../shared/history/history-registry'
import type { HistoryStack } from '../../../shared/history/history-stack-contract'
import type { HistoryRegistry } from '../../../shared/history/history-registry'
import type { Annotation } from '@shared/models/annotation'
import type { HistoryUnit } from '../../../shared/history/history-types'
import {
  currentReaderHistoryBackend,
  currentReaderHistoryWorkspaceId
} from '../../../shared/history/reader-history-backend'
import { notifyReaderCommandState } from './reader-command-state'
import type { ReaderOperationEntry } from './annotation-undo'

type OpStack = HistoryStack<ReaderOperationEntry>

const registry: HistoryRegistry = createHistoryRegistry()
export const readerOpHistoryRegistry = registry
const sessions = new Map<string, { scope: OpStack['scope']; generation: number }>()
const commentSessions = new Map<string, ReaderOperationEntry>()
/** 物理落库前的活动编辑会话；同一会话逻辑单元共用一个未来操作项身份。 */
const activeCommentEditSessions = new Map<string, { annotationId: string; operationUnitId: string }>()
/** 文本 unit 创建时预留的操作 unit 身份；普通写成功时按队列消费。 */
const reservedOperationUnitIds = new Map<string, string[]>()
type SharedTextOperationUnitRebinder = (
  paperId: string,
  annotationId: string,
  reservedId: string,
  operationUnitId: string
) => void
const sharedTextOperationUnitRebinders = new Set<SharedTextOperationUnitRebinder>()
let sharedOpSeq = 0
/** registry 前保留已用 generation；本表是同键重开换代的上游计数。 */
const generations = new Map<string, Map<string, number>>()
const unitObjects = new WeakMap<ReaderOperationEntry, HistoryUnit<ReaderOperationEntry>>()

function opScope(paperId: string): OpStack['scope'] {
  const session = sessions.get(paperId)
  if (session === undefined) throw new Error(`reader 操作历史 scope 未打开：${paperId}`)
  return session.scope
}

function ensureScope(paperId: string): OpStack {
  const workspaceId = currentReaderHistoryWorkspaceId()
  if (workspaceId === '' || currentReaderHistoryBackend() === 'off') {
    throw new Error('reader 历史 scope 需要 workspace 与 reader 档')
  }
  const existing = sessions.get(paperId)
  if (existing !== undefined) {
    const active = registry.lookup<ReaderOperationEntry>(existing.scope)
    if (active !== undefined) return active
  }
  const generation = (generations.get(workspaceId)?.get(paperId) ?? 0) + 1
  const scope = {
    workspaceId,
    domain: 'reader-op' as const,
    scopeId: [paperId] as [string],
    sessionGeneration: generation
  }
  const stack = registry.open<ReaderOperationEntry>(scope, { redoOrder: 'head' })
  sessions.set(paperId, { scope, generation })
  const byWorkspace = generations.get(workspaceId) ?? new Map<string, number>()
  byWorkspace.set(paperId, generation)
  generations.set(workspaceId, byWorkspace)
  return stack
}

function unitOf(paperId: string, entry: ReaderOperationEntry): HistoryUnit<ReaderOperationEntry> {
  return {
    unitId: entry.id,
    scope: opScope(paperId),
    command: entry.kind,
    changes: entry
  }
}

export function openReaderOpHistory(paperId: string): void {
  if (currentReaderHistoryBackend() === 'off' || currentReaderHistoryWorkspaceId() === '') return
  ensureScope(paperId)
}

export function lookupReaderOpHistory(paperId: string): OpStack | undefined {
  const workspaceId = currentReaderHistoryWorkspaceId()
  const session = sessions.get(paperId)
  if (workspaceId === '' || session === undefined) return undefined
  return registry.lookup<ReaderOperationEntry>(session.scope)
}

export function clearReaderOpHistory(paperId: string): void {
  const session = sessions.get(paperId)
  if (session !== undefined) registry.dispose(session.scope)
  sessions.delete(paperId)
  commentSessions.delete(paperId)
  activeCommentEditSessions.delete(paperId)
  for (const key of [...reservedOperationUnitIds.keys()]) reservedOperationUnitIds.delete(key)
  notifyReaderCommandState(paperId)
}

export function clearAllReaderOpHistory(): void {
  for (const paperId of [...sessions.keys()]) clearReaderOpHistory(paperId)
}

export function pushSharedOp(paperId: string, entry: ReaderOperationEntry): ReaderOperationEntry {
  const stack = ensureScope(paperId)
  const unit = stack.push(unitOf(paperId, entry))
  unitObjects.set(entry, unit)
  return entry
}

function sharedEntry(stack: OpStack | undefined, direction: 'undo' | 'redo'): ReaderOperationEntry | null {
  return stack?.peek(direction)?.changes ?? null
}

export function peekSharedUndo(paperId: string): ReaderOperationEntry | null {
  return sharedEntry(lookupReaderOpHistory(paperId), 'undo')
}

export function peekSharedRedo(paperId: string): ReaderOperationEntry | null {
  return sharedEntry(lookupReaderOpHistory(paperId), 'redo')
}

function settleShared(paperId: string, direction: 'undo' | 'redo', entry: ReaderOperationEntry): void {
  const stack = lookupReaderOpHistory(paperId)
  if (stack === undefined) throw new Error('历史句柄已失活')
  const unit = unitObjects.get(entry)
  if (unit === undefined || unit.unitId !== entry.id) throw new Error('历史句柄已失活')
  const settled = stack.settle(
    { ...opScope(paperId), direction, unitId: entry.id, unit },
    unit,
    [],
    'keepApplied'
  )
  if (!settled) throw new Error('历史句柄已失活')
}

export function settleSharedUndo(paperId: string, entry: ReaderOperationEntry): void {
  settleShared(paperId, 'undo', entry)
}

export function settleSharedRedo(paperId: string, entry: ReaderOperationEntry): void {
  settleShared(paperId, 'redo', entry)
}

/** shared text registry 装载后注册改绑出口；消费预留 ID 时调用。 */
export function registerSharedCommentEditOperationUnitRebinder(
  rebinder: SharedTextOperationUnitRebinder
): void {
  sharedTextOperationUnitRebinders.add(rebinder)
}

function takeReservedOperationUnit(annotationId: string): string | undefined {
  const reserved = reservedOperationUnitIds.get(annotationId)
  const reservedId = reserved?.shift()
  if (reserved !== undefined && reserved.length === 0) reservedOperationUnitIds.delete(annotationId)
  return reservedId
}

function rebindReservedOperationUnit(
  paperId: string,
  annotationId: string,
  reservedId: string,
  operationUnitId: string
): void {
  for (const rebind of sharedTextOperationUnitRebinders) {
    rebind(paperId, annotationId, reservedId, operationUnitId)
  }
}

export function depthShared(paperId: string, direction: 'undo' | 'redo'): number {
  return lookupReaderOpHistory(paperId)?.depth(direction) ?? 0
}

export function clearSharedRedo(paperId: string): void {
  lookupReaderOpHistory(paperId)?.clearRedo()
  notifyReaderCommandState(paperId)
}

export function remapSharedAnnotationIds(paperId: string, oldId: string, newId: string): void {
  const stack = lookupReaderOpHistory(paperId)
  if (stack === undefined) return
  const remapEntry = (entry: ReaderOperationEntry): ReaderOperationEntry => {
    if (entry.kind === 'comment-edit') {
      if (entry.before.id !== oldId) return entry
      return {
        ...entry,
        before: { ...entry.before, id: newId },
        after: { ...entry.after, id: newId }
      }
    }
    if (entry.annotation.id !== oldId) return entry
    return { ...entry, annotation: { ...entry.annotation, id: newId } }
  }
  stack.rewriteBoth((unit) => {
    const changes = remapEntry(unit.changes)
    const mapped = { ...unit, changes }
    unitObjects.set(changes, mapped)
    return mapped
  })
  const openSession = commentSessions.get(paperId)
  if (openSession !== undefined) {
    const mappedSession = remapEntry(openSession)
    if (mappedSession !== openSession) commentSessions.set(paperId, mappedSession)
  }
}

export function recordSharedCommentEdit(
  paperId: string,
  before: Annotation,
  after: Annotation,
  capturedOperationUnitId?: string
): ReaderOperationEntry {
  const open = commentSessions.get(paperId)
  const stack = lookupReaderOpHistory(paperId)
  if (
    open !== undefined &&
    open.kind === 'comment-edit' &&
    open.before.id === before.id &&
    stack !== undefined
  ) {
    const reservedId = takeReservedOperationUnit(open.before.id)
    if (reservedId !== undefined) {
      rebindReservedOperationUnit(paperId, open.before.id, reservedId, open.id)
    }
    const replacement: ReaderOperationEntry = { ...open, after }
    const selected = stack.peek('undo')
    if (selected === null || selected.unitId !== open.id) return replacement
    const replacementUnit: HistoryUnit<ReaderOperationEntry> = { ...selected, changes: replacement }
    stack.updateLatestPast({ unitId: open.id }, () => replacementUnit)
    commentSessions.set(paperId, replacement)
    unitObjects.set(replacement, replacementUnit)
    return replacement
  }
  const reservedId = takeReservedOperationUnit(before.id)
  const active = activeCommentEditSessions.get(paperId)
  const stableReservedId = active?.annotationId === before.id ? active.operationUnitId : undefined
  const capturedReservedId = capturedOperationUnitId
  if (stableReservedId !== undefined) activeCommentEditSessions.delete(paperId)
  if (capturedReservedId !== undefined && active?.operationUnitId === capturedReservedId) activeCommentEditSessions.delete(paperId)
  const entry: ReaderOperationEntry = {
    id: capturedReservedId ?? stableReservedId ?? reservedId ?? `shared-op-${++sharedOpSeq}`,
    kind: 'comment-edit',
    before,
    after
  }
  pushSharedOp(paperId, entry)
  commentSessions.set(paperId, entry)
  if (reservedId !== undefined) {
    rebindReservedOperationUnit(paperId, before.id, reservedId, entry.id)
  }
  if (stableReservedId !== undefined) {
    rebindReservedOperationUnit(paperId, before.id, stableReservedId, entry.id)
  }
  if (capturedReservedId !== undefined) {
    rebindReservedOperationUnit(paperId, before.id, capturedReservedId, entry.id)
  }
  return entry
}

export function reserveSharedCommentEditOperationUnit(paperId: string, annotationId: string): string {
  const open = commentSessions.get(paperId)
  if (open?.kind === 'comment-edit' && open.before.id === annotationId) return open.id
  const active = activeCommentEditSessions.get(paperId)
  if (active?.annotationId === annotationId) return active.operationUnitId
  const id = `shared-op-${++sharedOpSeq}`
  activeCommentEditSessions.set(paperId, { annotationId, operationUnitId: id })
  return id
}

export function touchSharedCommentEditAfter(
  paperId: string,
  annotationId: string,
  after: Annotation,
  operationUnitId?: string
): void {
  const stack = lookupReaderOpHistory(paperId)
  if (stack === undefined) return
  if (operationUnitId !== undefined) {
    const selected = stack
      .orderedUnits()
      .find((unit) => unit.changes.kind === 'comment-edit' && unit.changes.id === operationUnitId)
    if (selected === undefined || selected.changes.kind !== 'comment-edit') return
    const changes: ReaderOperationEntry = { ...selected.changes, after }
    const replacementUnit: HistoryUnit<ReaderOperationEntry> = { ...selected, changes }
    stack.rewriteBoth((unit) => unit.unitId === selected.unitId ? replacementUnit : unit)
    unitObjects.set(changes, replacementUnit)
    return
  }
  const open = commentSessions.get(paperId)
  if (
    open === undefined ||
    open.kind !== 'comment-edit' ||
    open.before.id !== annotationId
  ) return
  const selected = stack.peek('undo')
  if (selected === null || selected.unitId !== open.id) return
  const changes: ReaderOperationEntry = { ...open, after }
  const replacementUnit: HistoryUnit<ReaderOperationEntry> = { ...selected, changes }
  stack.updateLatestPast({ unitId: open.id }, () => replacementUnit)
  commentSessions.set(paperId, changes)
  unitObjects.set(changes, replacementUnit)
}

export function endSharedCommentEditSession(paperId: string): void {
  commentSessions.delete(paperId)
  activeCommentEditSessions.delete(paperId)
}

/** 用真实回显重锚服务器拥有字段；各历史项业务 before/after 不互相覆盖。 */
export function reanchorSharedAnnotationEcho(
  paperId: string,
  oldId: string,
  echo: Annotation
): void {
  const stack = lookupReaderOpHistory(paperId)
  if (stack === undefined) return
  const server = (a: Annotation): Annotation => ({
    ...a,
    id: echo.id,
    createdAt: echo.createdAt,
    updatedAt: echo.updatedAt
  })
  stack.rewriteBoth((unit) => {
    const entry = unit.changes
    const mapEntry = (changes: ReaderOperationEntry): HistoryUnit<ReaderOperationEntry> => {
      const mapped = { ...unit, changes }
      unitObjects.set(changes, mapped)
      return mapped
    }
    if (entry.kind === 'comment-edit') {
      if (entry.before.id !== oldId) return unit
      const changes: ReaderOperationEntry = {
        ...entry,
        before: server(entry.before),
        after: server(entry.after)
      }
      return mapEntry(changes)
    }
    if (entry.annotation.id !== oldId) return unit
    const changes: ReaderOperationEntry = { ...entry, annotation: server(entry.annotation) }
    return mapEntry(changes)
  })
}

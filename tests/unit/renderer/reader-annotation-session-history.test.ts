// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeAnnotation } from '../../utils/factories'

const mocks = vi.hoisted(() => ({ updateAnnotation: vi.fn() }))
makeApiStub({ reader: { updateAnnotation: mocks.updateAnnotation } })

import {
  configureReaderHistoryBackend,
  resetReaderHistoryBackendForTests,
  setReaderHistoryWorkspaceId
} from '../../../src/renderer/shared/history/reader-history-backend'
import { TextController } from '../../../src/renderer/features/reader/state/reader-text-controller'
import { resetReaderTextSharedHistoryForTests } from '../../../src/renderer/features/reader/state/reader-text-shared-history'
import {
  clearAllTextHistory,
  readerTextHistoryRegistry,
  readerTextHistoryScope,
  pushTextCommit,
  type SharedTextUnitChanges
} from '../../../src/renderer/features/reader/state/reader-text-history'
import { recordTextOrdinaryEcho, recordTextReverseEcho } from '../../../src/renderer/shared/history/text-history-echo'
import {
  clearReaderOpHistory,
  endCommentEditSession,
  lookupReaderOpHistory,
  peekUndo,
  recordCommentEdit,
  redoDepth,
  stackDepth,
  touchCommentEditAfter
} from '../../../src/renderer/features/reader/state/annotation-undo'
import { undoTabOperations } from '../../../src/renderer/features/reader/state/reader-history-commands'
import { ordinaryTextHistoryContext } from '../../../src/renderer/features/reader/state/reader-text-ordinary-context'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'

const P = 'p-session-history'
const A = { ...makeAnnotation('a'), id: 'anno-session', paperId: P }
const TARGET = { paperId: P, kind: 'annotation-comment', annotationId: A.id } as const

function row(comment: string): typeof A {
  return { ...A, comment, updatedAt: `${comment}-time` }
}

beforeEach(() => {
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('ws-session-history')
  resetTabLanes()
  clearReaderOpHistory(P)
  clearAllTextHistory()
  mocks.updateAnnotation.mockReset()
  mocks.updateAnnotation.mockImplementation(async ({ annotation }) => ({
    ok: true as const,
    data: { ...annotation }
  }))
})

afterEach(() => {
  clearReaderOpHistory(P)
  clearAllTextHistory()
  resetReaderTextSharedHistoryForTests()
  resetReaderHistoryBackendForTests()
  resetTabLanes()
})

describe('reader 批注同会话两层历史', () => {
  it('A→B→C 未普通落库即撤销：预写 C 建会话，文本撤销后操作撤销回 A', async () => {
    let db = 'a'
    let before = row('a')
    let scope: ReturnType<typeof readerTextHistoryScope> | null = null
    let ctl: TextController | null = null
    const writes: Array<{ value: string; expected?: unknown }> = []
    try {
      ctl = new TextController(TARGET, 'a', {
        persist: async () => false,
        persistRaw: async (value, context) => {
          writes.push({ value, expected: context?.expectedRow })
          db = value
          const saved = row(value)
          if (scope === null) scope = readerTextHistoryScope(TARGET)
          recordTextOrdinaryEcho(scope, context?.unitIds ?? [], saved, value)
          recordCommentEdit(P, before, saved)
          before = saved
          return { ok: true, row: saved }
        },
        historyWriteRaw: async (value, context) => {
          writes.push({ value, expected: context?.expectedRow })
          db = value
          const saved = row(value)
          if (scope === null) scope = readerTextHistoryScope(TARGET)
          if (context?.selectedUnitId !== undefined) {
            recordTextReverseEcho(scope, context.selectedUnitId, context.direction, saved)
          }
          touchCommentEditAfter(P, A.id, saved, context?.operationUnitId)
          return { ok: true, row: saved }
        },
        onChange: () => undefined
      })
      ctl.attach()
      ctl.edit('b')
      ctl.edit('b ')
      ctl.edit('c')
      expect(await ctl.undo()).toBe(true)
      expect(db).toBe('b ')
      expect(ctl.view().comment).toBe('b ')

      const operation = peekUndo(P)!
      expect(operation.kind === 'comment-edit' ? operation.before.comment : undefined).toBe('a')
      expect(operation.kind === 'comment-edit' ? operation.after.comment : undefined).toBe('b ')
      const opUndo = await undoTabOperations(P)
      expect(opUndo.done).toBe(true)
      if (opUndo.done && opUndo.apply.type === 'upsert') db = opUndo.apply.annotation.comment
      expect(db).toBe('a')
      expect(ctl.view().comment).toBe('a')
      expect(writes.map((write) => write.value)).toEqual(['c', 'b '])
      expect(writes[1]?.expected).toMatchObject({ comment: 'c' })
      const operationIpc = mocks.updateAnnotation.mock.calls.at(-1)?.[0] as {
        annotation?: { comment?: string }
        expected?: { row?: { comment?: string } }
      }
      expect(operationIpc.annotation?.comment).toBe('a')
      expect(operationIpc.expected?.row?.comment).toBe('b ')
    } finally {
      ctl?.dispose()
    }
  })

  it('A→B→C 两次真实落库，连续文本 undo 后操作 undo 恢复 A', async () => {
    let db = 'a'
    let ordinaryWrites = 0
    let reverseWrites = 0
    let before = row('a')
    const writes: string[] = []
    let scope: ReturnType<typeof readerTextHistoryScope> | null = null
    let ctl: TextController | null = null
    try {
      ctl = new TextController(TARGET, 'a', {
        persist: async (value, context) => {
          writes.push(value)
          ordinaryWrites += 1
          db = value
          const after = row(value)
          if (scope === null) scope = readerTextHistoryScope(TARGET)
          recordTextOrdinaryEcho(scope, context?.unitIds ?? [], db, value)
          recordCommentEdit(P, before, after)
          before = after
          return true
        },
        persistRaw: async () => ({ ok: true, row: row(db) }),
        historyWriteRaw: async (value, context) => {
          writes.push(value)
          reverseWrites += 1
          db = value
          if (scope === null) scope = readerTextHistoryScope(TARGET)
          if (context?.selectedUnitId !== undefined) {
            recordTextReverseEcho(scope, context.selectedUnitId, context.direction, db)
          }
          touchCommentEditAfter(P, A.id, row(value), context?.operationUnitId)
          return { ok: true, row: row(value) }
        },
        onChange: () => undefined
      })
      ctl.attach()
      ctl.edit('b')
      await ctl.flush()
      ctl.edit('c')
      await ctl.flush()
      expect(db).toBe('c')
      expect(ordinaryWrites).toBe(2)

      const textStack = readerTextHistoryRegistry.lookup<SharedTextUnitChanges>(readerTextHistoryScope(TARGET))!
      const operationIds = textStack.orderedUnits().map((unit) => unit.changes.operationUnitId)
      expect(operationIds).toHaveLength(2)
      expect(operationIds[0]).toBe(operationIds[1])
      expect(stackDepth(P)).toBe(1)

      expect(await ctl.undo()).toBe(true)
      expect(db).toBe('b')
      expect(ctl.view().comment).toBe('b')
      expect(await ctl.undo()).toBe(true)
      expect(db).toBe('a')
      expect(ctl.view().comment).toBe('a')
      expect(reverseWrites).toBe(2)
      const operationAfterTextUndo = peekUndo(P)!
      expect(operationAfterTextUndo.kind === 'comment-edit' ? operationAfterTextUndo.after.comment : undefined).toBe('a')

      const operationUndo = await undoTabOperations(P)
      expect(operationUndo.done).toBe(true)
      if (operationUndo.done && operationUndo.apply.type === 'upsert') {
        db = operationUndo.apply.annotation.comment
      }
      expect(db).toBe('a')
      expect(ctl.view().comment).toBe('a')
      expect(stackDepth(P)).toBe(0)
      expect(redoDepth(P)).toBe(1)
      expect(textStack.depth('undo')).toBe(0)
      expect(textStack.depth('redo')).toBe(0)
      expect(writes).toEqual(['b', 'c', 'b', 'a'])
    } finally {
      ctl?.dispose()
    }
  })

  it('S1/O1 与 S2/O2 分离：连续文本 undo 重锚各自操作项', async () => {
    let db = 'a'
    let before = row('a')
    let scope: ReturnType<typeof readerTextHistoryScope> | null = null
    let ctl: TextController | null = null
    try {
      ctl = new TextController(TARGET, 'a', {
        persist: async (value, context) => {
          db = value
          const after = row(value)
          if (scope === null) scope = readerTextHistoryScope(TARGET)
          recordTextOrdinaryEcho(scope, context?.unitIds ?? [], db, value)
          recordCommentEdit(P, before, after)
          before = after
          return true
        },
        persistRaw: async () => ({ ok: true, row: row(db) }),
        historyWriteRaw: async (value, context) => {
          db = value
          if (scope === null) scope = readerTextHistoryScope(TARGET)
          if (context?.selectedUnitId !== undefined) {
            recordTextReverseEcho(scope, context.selectedUnitId, context.direction, db)
          }
          touchCommentEditAfter(P, A.id, row(value), context?.operationUnitId)
          return { ok: true, row: row(value) }
        },
        onChange: () => undefined
      })
      ctl.attach()
      ctl.edit('b')
      await ctl.flush()
      const o1 = peekUndo(P)!
      endCommentEditSession(P)
      ctl.edit('c')
      await ctl.flush()
      const o2 = peekUndo(P)!
      expect(o1.id).not.toBe(o2.id)
      expect(stackDepth(P)).toBe(2)

      expect(await ctl.undo()).toBe(true)
      const firstTextUndoTop = peekUndo(P)!
      expect(firstTextUndoTop.id).toBe(o2.id)
      expect(firstTextUndoTop.kind === 'comment-edit' ? firstTextUndoTop.after.comment : undefined).toBe('b')
      expect(await ctl.undo()).toBe(true)
      const secondTop = lookupReaderOpHistory(P)!.orderedUnits()
        .find((unit) => unit.changes.kind === 'comment-edit' && unit.changes.id === o1.id)
      expect(secondTop?.changes.kind === 'comment-edit' ? secondTop.changes.after.comment : undefined).toBe('a')
      expect(db).toBe('a')

      mocks.updateAnnotation.mockImplementation(async ({ annotation, expected }) => {
        const expectedComment = (expected as { row?: { comment?: string } } | undefined)?.row?.comment
        if (expectedComment !== db) {
          return {
            ok: false as const,
            error: { code: 'HISTORY_STALE', reason: 'HISTORY_STALE', message: '端态不符' }
          }
        }
        db = annotation.comment
        return { ok: true as const, data: annotation }
      })
      const outcome = await undoTabOperations(P)
      expect(outcome).toMatchObject({ done: false, reason: 'api-failed' })
      expect(db).toBe('a')
      expect(stackDepth(P)).toBe(2)
      expect(redoDepth(P)).toBe(0)
    } finally {
      ctl?.dispose()
    }
  })
})

describe('reader 会话关闭后排队写', () => {
  it('物理回显沿用逻辑提交捕获的 operationUnitId 和 pending 范围', () => {
    pushTextCommit(TARGET, 'a', 'b ')
    pushTextCommit(TARGET, 'b ', 'c')
    const scope = readerTextHistoryScope(TARGET)
    const units = readerTextHistoryRegistry.lookup<SharedTextUnitChanges>(scope)!.orderedUnits()
    expect(units[0]!.changes.operationUnitId).toBe(units[1]!.changes.operationUnitId)
    endCommentEditSession(P)

    const context = ordinaryTextHistoryContext(TARGET, 'c', 2)
    expect(context?.operationUnitId).toBe(units[0]!.changes.operationUnitId)
    expect(context?.unitIds?.map((unit) => unit.unitId)).toEqual([units[1]!.unitId])
    expect(context?.unitIds?.map((unit) => unit.afterText)).toEqual(['c'])

    const queued = recordCommentEdit(
      P,
      { ...A, comment: 'b ' },
      { ...A, comment: 'c', updatedAt: 'c-time' },
      context?.operationUnitId
    )
    expect(queued.id).toBe(units[0]!.changes.operationUnitId)
    expect(readerTextHistoryRegistry.lookup<SharedTextUnitChanges>(scope)!
      .orderedUnits()
      .map((unit) => unit.changes.operationUnitId)).toEqual([queued.id, queued.id])
  })
})

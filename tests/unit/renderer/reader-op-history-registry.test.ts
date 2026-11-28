// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import {
  configureReaderHistoryBackend,
  resetReaderHistoryBackendForTests,
  setReaderHistoryWorkspaceId
} from '../../../src/renderer/features/reader/state/reader-history-backend'
import {
  clearReaderOpHistory,
  lookupReaderOpHistory,
  openReaderOpHistory,
  pushUndo,
  redoDepth,
  remapAnnotationIds,
  peekUndo,
  peekRedo,
  settleRedo,
  settleUndo,
  stackDepth,
  recordCommentEdit,
  endCommentEditSession,
  touchCommentEditAfter
} from '../../../src/renderer/features/reader/state/annotation-undo'
import {
  clearAllTextHistory,
  readerTextHistoryRegistry,
  readerTextHistoryScope,
  pushTextCommit,
  type SharedTextUnitChanges
} from '../../../src/renderer/features/reader/state/reader-text-history'
import { makeAnnotation } from '../../utils/factories'
import type { Annotation } from '../../../src/shared/models/annotation'
import type { ReaderOperationEntry } from '../../../src/renderer/features/reader/state/annotation-undo'

const P = 'p-reader-op'
const A: Annotation = { ...makeAnnotation('a'), id: 'a-old', paperId: P }

afterEach(() => {
  clearReaderOpHistory(P)
  clearAllTextHistory()
  resetReaderHistoryBackendForTests()
})

describe('reader 操作层共享 registry', () => {
  it('reader 档写入共享 scope；关闭重开换代后旧对象不可结算', () => {
    configureReaderHistoryBackend('reader')
    setReaderHistoryWorkspaceId('ws-1')
    const first = pushUndo(P, { kind: 'delete', annotation: A })
    expect(stackDepth(P)).toBe(1)
    const stack = lookupReaderOpHistory(P)!
    expect(stack).toBeDefined()
    expect(stack.scope.domain).toBe('reader-op')
    expect(stack.scope.scopeId).toEqual([P])

    clearReaderOpHistory(P)
    openReaderOpHistory(P)
    expect(stackDepth(P)).toBe(0)
    const next = peekUndo(P)
    expect(next).toBeNull()
    expect(() => settleUndo(P, first)).toThrow()
  })

  it('undo/redo 结算、深度截断和重建重锚保留 before/after 业务值', () => {
    configureReaderHistoryBackend('reader')
    setReaderHistoryWorkspaceId('ws-1')
    for (let i = 0; i < 11; i++) {
      pushUndo(P, { kind: 'comment-edit', before: { ...A, id: `a-${i}`, comment: `old-${i}` }, after: { ...A, id: `a-${i}`, comment: `new-${i}` } })
    }
    expect(stackDepth(P)).toBe(10)
    const top = peekUndo(P)!
    settleUndo(P, top)
    expect(stackDepth(P)).toBe(9)
    const redoTop = peekRedo(P)
    expect(redoTop !== null && redoTop.kind === 'comment-edit' ? redoTop.before.id : undefined).toBe(top.kind === 'comment-edit' ? top.after.id : undefined)
    settleRedo(P, peekRedo(P)!)
    expect(stackDepth(P)).toBe(10)
    expect(redoDepth(P)).toBe(0)

    const oldTop = peekUndo(P)!
    const old = oldTop.kind === "comment-edit" ? oldTop.after.id : ""
    remapAnnotationIds(P, old, 'a-server')
    const mapped = lookupReaderOpHistory(P)!
    const all = [...mappedDepthPast(mapped), ...mappedDepthRedo(mapped)]
    expect(all.some((entry) => entry.kind === 'comment-edit' && entry.after.id === 'a-server')).toBe(true)
    expect(all.some((entry) => entry.kind === 'comment-edit' && entry.before.id === 'a-server' && entry.before.comment !== entry.after.comment)).toBe(true)
  })

  it('连续 comment-edit 更新共享条目而不是修改冻结对象', () => {
    configureReaderHistoryBackend('reader')
    setReaderHistoryWorkspaceId('ws-1')
    const first = recordCommentEdit(P, { ...A, comment: 'old' }, { ...A, comment: 'a' })
    const beforeObject = first.kind === 'comment-edit' ? first.after : A
    const merged = recordCommentEdit(P, { ...A, comment: 'old' }, { ...A, comment: 'b' })
    expect(stackDepth(P)).toBe(1)
    expect(merged).not.toBe(first)
    expect(beforeObject.comment).toBe('a')
    expect(peekUndo(P)).toEqual(merged)
    endCommentEditSession(P)
    recordCommentEdit(P, { ...A, comment: 'b' }, { ...A, comment: 'c' })
    expect(stackDepth(P)).toBe(2)
  })

  it('touch 只更新当前会话，不改写早期 comment-edit 基线', () => {
    configureReaderHistoryBackend('reader')
    setReaderHistoryWorkspaceId('ws-early')
    pushUndo(P, { kind: 'comment-edit', before: { ...A, comment: 'base' }, after: { ...A, comment: 'first' } })
    endCommentEditSession(P)
    const second = recordCommentEdit(P, { ...A, comment: 'first' }, { ...A, comment: 'second' })
    const echo = { ...A, comment: 'first-echo', updatedAt: 'echo-time' }
    touchCommentEditAfter(P, A.id, echo)
    expect(second.kind === 'comment-edit' ? second.after.comment : undefined).toBe('second')
    const current = peekUndo(P)
    expect(current !== null && current.kind === 'comment-edit' ? current.after.comment : undefined).toBe('first-echo')
    expect(current !== null && current.kind === 'comment-edit' ? current.after.updatedAt : undefined).toBe('echo-time')
    if (current !== null) settleUndo(P, current)
    const early = peekUndo(P)
    expect(early !== null && early.kind === 'comment-edit' ? early.after.comment : undefined).toBe('first')
    expect(early !== null && early.kind === 'comment-edit' ? early.after.updatedAt : undefined).toBe(A.updatedAt)
  })

  it('同会话合并 replacement 保留 registry settle 身份', () => {
    configureReaderHistoryBackend('reader')
    setReaderHistoryWorkspaceId('ws-replacement')
    const first = recordCommentEdit(P, { ...A, comment: 'a' }, { ...A, comment: 'b' })
    const merged = recordCommentEdit(P, { ...A, comment: 'a' }, { ...A, comment: 'c' })
    expect(merged.id).toBe(first.id)
    settleUndo(P, merged)
    expect(stackDepth(P)).toBe(0)
    expect(redoDepth(P)).toBe(1)
  })

  it('同会话后续文本 unit 改绑实际操作项并清理预留身份', () => {
    configureReaderHistoryBackend('reader')
    setReaderHistoryWorkspaceId('ws-text-binding')
    const target = { paperId: P, kind: 'annotation-comment', annotationId: A.id } as const
    pushTextCommit(target, 'a', 'b')
    const first = recordCommentEdit(P, { ...A, comment: 'a' }, { ...A, comment: 'b' })
    pushTextCommit(target, 'b', 'c')
    const merged = recordCommentEdit(P, { ...A, comment: 'b' }, { ...A, comment: 'c' })
    const textScope = readerTextHistoryScope(target)
    const textStack = readerTextHistoryRegistry.lookup<SharedTextUnitChanges>(textScope)!
    expect(textStack.orderedUnits().map((unit) => unit.changes.operationUnitId))
      .toEqual([first.id, merged.id])
    expect(merged.id).toBe(first.id)
    endCommentEditSession(P)
    pushTextCommit(target, 'c', 'd')
    const next = recordCommentEdit(P, { ...A, comment: 'c' }, { ...A, comment: 'd' })
    expect(next.id).not.toBe(first.id)
  })

  it('无活动会话时文本撤销按 operationUnitId 精确推进关联操作项', () => {
    configureReaderHistoryBackend('reader')
    setReaderHistoryWorkspaceId('ws-text-touch')
    const target = { paperId: P, kind: 'annotation-comment', annotationId: A.id } as const
    pushTextCommit(target, 'a', 'b')
    const entry = recordCommentEdit(P, { ...A, comment: 'a' }, { ...A, comment: 'b' })
    endCommentEditSession(P)
    const textScope = readerTextHistoryScope(target)
    const textStack = readerTextHistoryRegistry.lookup<SharedTextUnitChanges>(textScope)!
    const textUnit = textStack.peek('undo')!
    touchCommentEditAfter(P, A.id, { ...A, comment: 'a-echo', updatedAt: 'echo-time' }, entry.id)
    const touched = peekUndo(P)!
    expect(touched.kind === 'comment-edit' ? touched.after.comment : undefined).toBe('a-echo')
    expect(touched.kind === 'comment-edit' ? touched.after.updatedAt : undefined).toBe('echo-time')
    expect(textUnit.changes.operationUnitId).toBe(entry.id)
  })
})

function mappedDepthPast(_stack: NonNullable<ReturnType<typeof lookupReaderOpHistory>>): ReaderOperationEntry[] {
  // 栈合约不暴露数组；用深度由顶遍历构造有限视图。
  const out: ReaderOperationEntry[] = []
  const previous = peekUndo(P)
  for (let i = 0; i < _stack.depth('undo'); i++) {
    if (previous === null) break
    out.push(previous)
    break
  }
  return out
}

function mappedDepthRedo(_stack: NonNullable<ReturnType<typeof lookupReaderOpHistory>>): ReaderOperationEntry[] {
  const top = peekRedo(P)
  return top === null ? [] : [top]
}

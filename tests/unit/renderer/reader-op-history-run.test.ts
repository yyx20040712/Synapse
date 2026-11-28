// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { api } from '../../../src/renderer/api/client'

const mocks = vi.hoisted(() => ({
  updateAnnotation: vi.fn(),
  saveAnnotation: vi.fn(),
  deleteAnnotation: vi.fn()
}))
makeApiStub({
  reader: {
    updateAnnotation: mocks.updateAnnotation,
    saveAnnotation: mocks.saveAnnotation,
    deleteAnnotation: mocks.deleteAnnotation
  }
})

import {
  configureReaderHistoryBackend,
  resetReaderHistoryBackendForTests,
  setReaderHistoryWorkspaceId
} from '../../../src/renderer/shared/history/reader-history-backend'
import { clearReaderOpHistory, openReaderOpHistory, peekRedo, peekUndo, pushUndo, redoDepth, stackDepth } from '../../../src/renderer/features/reader/state/annotation-undo'
import { opHistoryInFlight, redoTabOperations, undoTabOperations } from '../../../src/renderer/features/reader/state/reader-history-commands'
import { makeAnnotation } from '../../utils/factories'
import type { Annotation } from '../../../src/shared/models/annotation'
import { clearAllTextHistory, subscribeTextTarget, textGeneration } from '../../../src/renderer/features/reader/state/reader-text-history'

const P = 'p-op-run'
const A: Annotation = { ...makeAnnotation('a'), id: 'a-run', paperId: P }

afterEach(() => {
  clearReaderOpHistory(P)
  clearAllTextHistory()
  resetReaderHistoryBackendForTests()
  mocks.updateAnnotation.mockReset()
})

describe('reader 操作层共享 run', () => {
  it('undo 条件写携带 expected；成功重锚共享栈反向项', async () => {
    configureReaderHistoryBackend('reader')
    setReaderHistoryWorkspaceId('ws-run')
    openReaderOpHistory(P)
    const entry = pushUndo(P, {
      kind: 'comment-edit',
      before: { ...A, comment: 'old' },
      after: { ...A, comment: 'new', updatedAt: 'new-time' }
    })
    const update = mocks.updateAnnotation.mockResolvedValue({
      ok: true,
      data: { ...A, comment: 'old', updatedAt: 'server-time' }
    })
    await expect(undoTabOperations(P)).resolves.toEqual({
      done: true,
      apply: { type: 'upsert', annotation: { ...A, comment: 'old', updatedAt: 'server-time' } }
    })
    expect(update).toHaveBeenCalledWith({
      annotation: { ...A, comment: 'old' },
      expected: {
        workspaceId: 'ws-run',
        paperId: P,
        annotationId: A.id,
        row: { ...A, comment: 'new', updatedAt: 'new-time' }
      }
    })
    expect(stackDepth(P)).toBe(0)
    const opposite = peekRedo(P)
    expect(opposite?.id).toBe(entry.id)
    expect(opposite !== null && opposite.kind === 'comment-edit' ? opposite.after.updatedAt : undefined).toBe('server-time')
  })

  it('重建得新 id 后重锚服务器字段，再次删除携带新端态', async () => {
    configureReaderHistoryBackend('reader')
    setReaderHistoryWorkspaceId('ws-run')
    openReaderOpHistory(P)
    pushUndo(P, { kind: 'delete', annotation: { ...A, comment: 'deleted', createdAt: 'old-time', updatedAt: 'old-time' } })
    const recreated = { ...A, comment: 'deleted', createdAt: 'new-time', updatedAt: 'new-time' }
    const save = vi.spyOn(api.reader, 'saveAnnotation').mockResolvedValue({ ok: true, data: recreated })
    await expect(undoTabOperations(P)).resolves.toMatchObject({
      done: true,
      apply: { type: 'upsert', annotation: recreated }
    })
    expect(save).toHaveBeenCalledTimes(1)
    const redo = peekRedo(P)
    expect(redo !== null && redo.kind === 'delete' ? redo.annotation : null).toEqual(recreated)
    expect(redoDepth(P)).toBe(1)

    const deleteReq = vi.spyOn(api.reader, 'deleteAnnotation').mockResolvedValue({ ok: true, data: { ok: true } })
    await expect(redoTabOperations(P)).resolves.toMatchObject({
      done: true,
      apply: { type: 'remove', id: recreated.id }
    })
    expect(deleteReq).toHaveBeenCalledWith({
      annotationId: recreated.id,
      expected: {
        workspaceId: 'ws-run',
        paperId: P,
        annotationId: recreated.id,
        row: recreated
      }
    })
    expect(redoDepth(P)).toBe(0)
  })

  it('reader 命令派发即登记 op busy，回执后清理', async () => {
    configureReaderHistoryBackend('reader')
    setReaderHistoryWorkspaceId('ws-run')
    openReaderOpHistory(P)
    pushUndo(P, { kind: 'comment-edit', before: { ...A, comment: 'old' }, after: { ...A, comment: 'new' } })
    let release!: (value: unknown) => void
    mocks.updateAnnotation.mockImplementationOnce(() => new Promise((resolve) => { release = resolve }))
    const command = undoTabOperations(P)
    for (let i = 0; i < 12; i += 1) await Promise.resolve()
    expect(mocks.updateAnnotation).toHaveBeenCalledTimes(1)
    expect(opHistoryInFlight(P)).toBe(true)
    release({ ok: true, data: { ...A, comment: 'old' } })
    await expect(command).resolves.toMatchObject({ done: true })
    expect(opHistoryInFlight(P)).toBe(false)
  })

  it('reader 操作命令成功后使该标注文本代际失效', async () => {
    configureReaderHistoryBackend('reader')
    setReaderHistoryWorkspaceId('ws-run-generation')
    openReaderOpHistory(P)
    const target = { paperId: P, kind: 'annotation-comment', annotationId: A.id } as const
    const events: unknown[] = []
    const unsubscribe = subscribeTextTarget(target, (event) => events.push(event))
    pushUndo(P, { kind: 'comment-edit', before: { ...A, comment: 'old' }, after: { ...A, comment: 'new' } })
    mocks.updateAnnotation.mockResolvedValue({ ok: true, data: { ...A, comment: 'old' } })
    await expect(undoTabOperations(P)).resolves.toMatchObject({ done: true })
    expect(textGeneration(target)).toBe(1)
    expect(events).toHaveLength(1)
    unsubscribe()
  })

  it('两次独立编辑后文本回显只重锚当前项，连续操作撤销携带各自端态', async () => {
    configureReaderHistoryBackend('reader')
    setReaderHistoryWorkspaceId('ws-run-consecutive')
    openReaderOpHistory(P)
    pushUndo(P, { kind: 'comment-edit', before: { ...A, comment: 'base' }, after: { ...A, comment: 'first' } })
    const second = pushUndo(P, { kind: 'comment-edit', before: { ...A, comment: 'first' }, after: { ...A, comment: 'second' } })
    const firstEcho = { ...A, comment: 'first-echo', updatedAt: 'first-echo-time' }
    mocks.updateAnnotation
      .mockResolvedValueOnce({ ok: true, data: firstEcho })
      .mockResolvedValueOnce({ ok: true, data: { ...A, comment: 'base', updatedAt: 'base-time' } })
    const touch = vi.spyOn(api.reader, 'updateAnnotation')
    await expect(undoTabOperations(P)).resolves.toMatchObject({ done: true })
    const topAfterFirst = peekUndo(P)
    expect(topAfterFirst !== null && topAfterFirst.kind === 'comment-edit' ? topAfterFirst.after.updatedAt : undefined).toBe('first-echo-time')
    expect(second.kind === 'comment-edit' ? second.after.updatedAt : undefined).toBe(A.updatedAt)
    expect(touch).toHaveBeenLastCalledWith(expect.objectContaining({
      annotation: expect.objectContaining({ comment: 'first' }),
      expected: expect.objectContaining({ row: expect.objectContaining({ comment: 'second' }) })
    }))
    await expect(undoTabOperations(P)).resolves.toMatchObject({
      done: true,
      apply: { type: 'upsert', annotation: expect.objectContaining({ comment: 'base', updatedAt: 'base-time' }) }
    })
    expect(mocks.updateAnnotation).toHaveBeenLastCalledWith(expect.objectContaining({
      annotation: expect.objectContaining({ comment: 'base' }),
      expected: expect.objectContaining({ row: expect.objectContaining({ comment: 'first', updatedAt: 'first-echo-time' }) })
    }))
    expect(stackDepth(P)).toBe(0)
  })
})

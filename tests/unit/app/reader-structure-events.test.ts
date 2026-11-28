// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub, stubApiEvents } from '../../utils/api-client-mock'

const mocks = vi.hoisted(() => ({
  listAnnotations: vi.fn(),
  get: vi.fn()
}))
makeApiStub({ reader: { listAnnotations: mocks.listAnnotations }, notes: { get: mocks.get } })

const events = vi.hoisted(() => {
  const folders = new Set<() => void>()
  const lineage = new Set<() => void>()
  return {
    emitFolders: () => { for (const cb of [...folders]) cb() },
    emitLineage: () => { for (const cb of [...lineage]) cb() },
    listenerCounts: () => ({ folders: folders.size, lineage: lineage.size }),
    folders: vi.fn((cb: () => void) => {
      folders.add(cb)
      return () => {
        events.foldersOff()
        folders.delete(cb)
      }
    }),
    foldersOff: vi.fn(),
    lineage: vi.fn((cb: () => void) => {
      lineage.add(cb)
      return () => {
        events.lineageOff()
        lineage.delete(cb)
      }
    }),
    lineageOff: vi.fn()
  }
})
stubApiEvents({ onFoldersChanged: events.folders, onLineageChanged: events.lineage })

import {
  currentReaderHistoryBackend,
  currentReaderAuthorityEpoch,
  currentReaderHistoryWorkspaceId,
  configureReaderHistoryBackend,
  resetReaderHistoryBackendForTests,
  setReaderHistoryWorkspaceId
} from '../../../src/renderer/shared/history/reader-history-backend'
import { bindStructureEvents } from '../../../src/renderer/app/structure-events'
import { resetReaderStructureReconcileForTests } from '../../../src/renderer/features/reader/state/reader-structure-reconcile'
import { resetNotesAuthoritativeLoadForTests } from '../../../src/renderer/features/notes/notes-authoritative-load'
import {
  annotationWriteGen,
  registerDraftFlush,
  saveAnnotationDraft,
  takeAnnotationDraft,
  unregisterDraftFlush
} from '../../../src/renderer/features/reader/interact/annotation-draft-registry'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { makeAnnotation, makeTab } from '../../utils/factories'

beforeEach(() => {
  events.folders.mockClear()
  events.lineage.mockClear()
  mocks.listAnnotations.mockReset()
  mocks.get.mockReset()
  resetReaderStructureReconcileForTests()
  resetNotesAuthoritativeLoadForTests()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  useNotesStore.setState({ noteByPaper: {} })
  useNotesStore.getState().resetEditStateForTests()
})

afterEach(() => {
  resetReaderHistoryBackendForTests()
})

describe('App reader 结构事件桥', () => {
  function firstCallback(spy: ReturnType<typeof vi.fn>): () => void {
    const cb = spy.mock.calls[0]?.[0] ?? (() => undefined)
    return cb
  }
  it('两类真实事件驱动 per-paper 权威重读；解绑后不再调用', async () => {
    configureReaderHistoryBackend('reader')
    setReaderHistoryWorkspaceId('ws-events')
    useReaderStore.setState({
      tabs: { 'p-events': makeTab('p-events', { annotations: [] }) },
      order: ['p-events'],
      activeId: 'p-events'
    })
    mocks.listAnnotations.mockResolvedValue({ ok: true, data: [] })
    mocks.get.mockResolvedValue({ ok: true, data: null })
    expect(currentReaderHistoryBackend()).toBe('reader')
    expect(currentReaderHistoryWorkspaceId()).toBe('ws-events')
    const dispose = bindStructureEvents()
    expect(events.folders).toHaveBeenCalledTimes(1)
    expect(events.lineage).toHaveBeenCalledTimes(1)
    firstCallback(events.folders)()
    await vi.waitFor(() => {
      expect(mocks.listAnnotations).toHaveBeenCalledWith({ paperId: 'p-events' })
      expect(mocks.get).toHaveBeenCalledWith({ paperId: 'p-events' })
    })
    for (let i = 0; i < 10; i += 1) await Promise.resolve()
    dispose()
    expect(events.foldersOff).toHaveBeenCalledTimes(1)
    expect(events.lineageOff).toHaveBeenCalledTimes(1)
    const afterFolders = mocks.listAnnotations.mock.calls.length
    firstCallback(events.folders)()
    await vi.waitFor(() => expect(mocks.listAnnotations).toHaveBeenCalledTimes(afterFolders))
    const afterLineage = mocks.listAnnotations.mock.calls.length
    firstCallback(events.lineage)()
    await vi.waitFor(() => expect(mocks.listAnnotations).toHaveBeenCalledTimes(afterLineage))
  })

  it('off 档保持 lineage 事件原路径，reader reconcile 零调用', () => {
    configureReaderHistoryBackend('off')
    const dispose = bindStructureEvents()
    firstCallback(events.folders)()
    expect(mocks.listAnnotations).not.toHaveBeenCalled()
    dispose()
  })

  it('reader 事件失效沿冻结本地未决草稿并推进写代际', async () => {
    configureReaderHistoryBackend('reader')
    setReaderHistoryWorkspaceId('ws-freeze')
    useReaderStore.setState({
      tabs: { 'p-freeze': makeTab('p-freeze') },
      order: ['p-freeze'],
      activeId: 'p-freeze'
    })
    mocks.listAnnotations.mockResolvedValue({ ok: true, data: [] })
    mocks.get.mockResolvedValue({ ok: true, data: null })
    const genBefore = annotationWriteGen('anno-freeze')
    saveAnnotationDraft('anno-freeze', '本地未决', false)
    registerDraftFlush('anno-freeze', () => Promise.resolve('dirty'), undefined, () => '本地未决')
    const dispose = bindStructureEvents()
    firstCallback(events.folders)()
    await vi.waitFor(() => {
      expect(mocks.listAnnotations).toHaveBeenCalledWith({ paperId: 'p-freeze' })
    })
    expect(takeAnnotationDraft('anno-freeze')).toEqual({ comment: '本地未决', failed: true })
    expect(annotationWriteGen('anno-freeze')).toBe(genBefore + 1)
    dispose()
    unregisterDraftFlush('anno-freeze')
  })

  it('在途读取期间连续事件推进代际并尾随重读', async () => {
    configureReaderHistoryBackend('reader')
    setReaderHistoryWorkspaceId('ws-continuous')
    useReaderStore.setState({
      tabs: { 'p-continuous': makeTab('p-continuous', { annotations: [] }) },
      order: ['p-continuous'],
      activeId: 'p-continuous'
    })
    let releaseFirst!: () => void
    mocks.listAnnotations
      .mockImplementationOnce(() => new Promise((resolve) => {
        releaseFirst = () => resolve({ ok: true as const, data: [{ ...makeAnnotation('a-first'), id: 'a-first', paperId: 'p-continuous', comment: 'first import' }] })
      }))
      .mockResolvedValue({ ok: true, data: [{ ...makeAnnotation('a-second'), id: 'a-second', paperId: 'p-continuous', comment: 'second import' }] })
    mocks.get.mockResolvedValue({ ok: true, data: null })
    const dispose = bindStructureEvents()
    const first = firstCallback(events.folders)
    first()
    await vi.waitFor(() => expect(mocks.listAnnotations).toHaveBeenCalledTimes(1))
    const readsAtSecondEvent = mocks.listAnnotations.mock.calls.length
    const epochAtSecondEvent = currentReaderAuthorityEpoch()
    first()
    expect(currentReaderAuthorityEpoch()).toBe(epochAtSecondEvent + 1)
    releaseFirst()
    await vi.waitFor(() => {
      expect(mocks.listAnnotations).toHaveBeenCalledTimes(readsAtSecondEvent + 1)
      expect(useReaderStore.getState().tabs['p-continuous']?.annotations).toEqual([
        expect.objectContaining({ id: 'a-second', comment: 'second import' })
      ])
    })
    dispose()
  })

  it('真实双事件集合解绑后清空，广播零读且不推进代际', async () => {
    configureReaderHistoryBackend('reader')
    setReaderHistoryWorkspaceId('ws-real-unsubscribe')
    useReaderStore.setState({
      tabs: { 'p-unsubscribe': makeTab('p-unsubscribe', { annotations: [] }) },
      order: ['p-unsubscribe'],
      activeId: 'p-unsubscribe'
    })
    mocks.listAnnotations.mockResolvedValue({ ok: true, data: [] })
    mocks.get.mockResolvedValue({ ok: true, data: null })
    const dispose = bindStructureEvents()
    expect(events.listenerCounts()).toEqual({ folders: 1, lineage: 1 })
    events.emitFolders()
    events.emitLineage()
    await vi.waitFor(() => expect(mocks.listAnnotations).toHaveBeenCalledWith({ paperId: 'p-unsubscribe' }))
    for (let index = 0; index < 20; index += 1) await Promise.resolve()

    const readsAtDispose = mocks.listAnnotations.mock.calls.length
    const epochAtDispose = currentReaderAuthorityEpoch()
    dispose()
    expect(events.listenerCounts()).toEqual({ folders: 0, lineage: 0 })
    events.emitFolders()
    events.emitLineage()
    expect(currentReaderAuthorityEpoch()).toBe(epochAtDispose)
    for (let index = 0; index < 20; index += 1) await Promise.resolve()
    expect(mocks.listAnnotations).toHaveBeenCalledTimes(readsAtDispose)
  })
})

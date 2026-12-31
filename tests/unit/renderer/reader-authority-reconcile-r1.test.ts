// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub, stubApiEvents } from '../../utils/api-client-mock'

const mocks = vi.hoisted(() => ({
  listAnnotations: vi.fn(),
  get: vi.fn(),
  save: vi.fn(),
  folders: vi.fn(() => () => undefined),
  lineage: vi.fn(() => () => undefined)
}))
makeApiStub({
  reader: { listAnnotations: mocks.listAnnotations },
  notes: { get: mocks.get, save: mocks.save }
})
stubApiEvents({ onFoldersChanged: mocks.folders, onLineageChanged: mocks.lineage })

import { configureReaderHistoryBackend, currentReaderAuthorityEpoch, resetReaderHistoryBackendForTests, setReaderHistoryWorkspaceId } from '../../../src/renderer/shared/history/reader-history-backend'
import { bindStructureEvents } from '../../../src/renderer/app/structure-events'
import { resetReaderStructureReconcileForTests } from '../../../src/renderer/features/reader/state/reader-structure-reconcile'
import { resetNotesAuthoritativeLoadForTests } from '../../../src/renderer/features/notes/notes-authoritative-load'
import { noteAuthority, noteAuthorityReading, noteAuthorityWriteBlocked, recordNoteAuthorityEcho, resetNoteAuthorityForTests } from '../../../src/renderer/features/notes/notes-authority'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { makeTab } from '../../utils/factories'
import { seedPaper } from '../../utils/lineage-history-db'
import {
  setupW4IsolationFixture,
  teardownW4IsolationFixture,
  db,
  repos,
  type W4SubmitGate
} from '../../utils/w4-isolation-fixture'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'
import type { Annotation } from '../../../src/shared/models/annotation'
import type { Note } from '@shared/models/note'

const NOTE_A: Note = { id: 'n-a', paperId: 'p-a', contentMd: 'A 导入', createdAt: 't-a', updatedAt: 't-a' }
const NOTE_B: Note = { id: 'n-b', paperId: 'p-b', contentMd: 'B 导入', createdAt: 't-b', updatedAt: 't-b' }

function noteFor(id: string, contentMd: string): Note {
  return { id, paperId: id === NOTE_A.id ? 'p-a' : 'p-b', contentMd, createdAt: 't', updatedAt: `${contentMd}-u` }
}

function annotationFor(id: string, paperId: string, comment: string): Annotation {
  return {
    id, paperId, page: 0, kind: 'highlight', color: 'yellow', quoteText: 'q',
    prefixText: '', suffixText: '', startOffset: 0, endOffset: 1,
    rects: [{ page: 0, x: 0, y: 0, w: 1, h: 1 }], comment, createdAt: 't', updatedAt: 't'
  }
}

// [W12-E2 02b] 真桥世界旋钮（仅 topic 写观察格安装；到达≠结算两等待）
let authoritySubmitIds: number[] = []
let authorityForwards: Array<Record<string, unknown>> = []
let authorityHoldGate: W4SubmitGate | null = null
let authorityGateArmed = false
let authorityWorldUp = false
function armAuthorityGate(): void { authorityGateArmed = true }
function releaseAuthorityGate(): void { authorityHoldGate?.release(); authorityHoldGate = null; authorityGateArmed = false }
function setupAuthorityTopicWorld(): Note {
  setupW4IsolationFixture({
    workspaceRef: { current: 'default' },
    submitCalls: () => authoritySubmitIds,
    submitCommands: () => [],
    submitGate: () => {
      if (authorityHoldGate !== null) return authorityHoldGate
      if (authorityGateArmed && authoritySubmitIds.length > 0) {
        authorityHoldGate = { requestId: authoritySubmitIds[authoritySubmitIds.length - 1] ?? 0, release: () => undefined, armed: false }
      }
      return authorityHoldGate
    },
    failRequestIds: () => new Set<number>()
  })
  authorityWorldUp = true
  seedPaper(db, 'p-a')
  const realRow = repos.notes.upsert({ paperId: 'p-a', contentMd: 'A 权威' })
  if (realRow === null) throw new Error('权威行预置失败')
  useReaderStore.setState({
    tabs: { 'p-a': makeTab('p-a', { instanceId: 'tab-auth' }), 'p-b': makeTab('p-b') },
    order: ['p-a', 'p-b'],
    activeId: 'p-a'
  })
  const bridge = window.apiHistoryIsolation!
  const realSubmit = bridge.submit.bind(bridge)
  bridge.submit = async (req) => {
    const unit = (req.request as { unit?: { command?: string; forward?: Record<string, unknown> } }).unit
    if (unit?.command === 'paper-note-save' && unit.forward !== undefined) authorityForwards.push(unit.forward)
    return realSubmit(req)
  }
  return realRow
}

function deferred<T>(): { promise: Promise<T>; resolve(value: T): void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => { resolve = r })
  return { promise, resolve }
}

async function turns(n = 20): Promise<void> {
  for (let i = 0; i < n; i++) await Promise.resolve()
}

function callback(spy: ReturnType<typeof vi.fn>): () => void {
  return spy.mock.calls[0]?.[0] ?? (() => undefined)
}

function authorityListCalls(paperId: string): number {
  return mocks.listAnnotations.mock.calls.filter(([request]) => (request as { paperId: string }).paperId === paperId).length
}

beforeEach(() => {
  vi.useFakeTimers()
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('ws-authority')
  for (const m of [mocks.listAnnotations, mocks.get, mocks.save]) m.mockReset()
  authoritySubmitIds = []; authorityForwards = []; authorityHoldGate = null; authorityGateArmed = false
  resetReaderStructureReconcileForTests()
  resetNotesAuthoritativeLoadForTests()
  resetNoteAuthorityForTests()
  useReaderStore.setState({
    tabs: { 'p-a': makeTab('p-a'), 'p-b': makeTab('p-b') },
    order: ['p-a', 'p-b'],
    activeId: 'p-a'
  })
  useNotesStore.setState({ noteByPaper: {} })
  useNotesStore.getState().resetEditStateForTests()
})

afterEach(() => {
  resetReaderHistoryBackendForTests()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  if (authorityWorldUp) {
    authorityWorldUp = false
    teardownW4IsolationFixture()
  }
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe('reader 权威和解 R1 矩阵', () => {
  it('普通总评 load 请求身份按 paper 隔离，交错响应都采用', async () => {
    const a = deferred<{ ok: true; data: Note }>()
    const b = deferred<{ ok: true; data: Note }>()
    mocks.get.mockImplementation((req: { paperId: string }) => req.paperId === 'p-a' ? a.promise : b.promise)
    const loadingA = useNotesStore.getState().load('p-a')
    const loadingB = useNotesStore.getState().load('p-b')
    b.resolve({ ok: true as const, data: NOTE_B })
    await loadingB
    expect(useNotesStore.getState().noteByPaper['p-b']?.contentMd).toBe('B 导入')
    a.resolve({ ok: true as const, data: NOTE_A })
    await loadingA
    expect(useNotesStore.getState().noteByPaper['p-a']?.contentMd).toBe('A 导入')
  })

  it('结构事件后的旧普通读失败不上抛也不改显示', async () => {
    let resolveStale!: (value: { ok: false; error: { code: string; message: string } }) => void
    const staleFailure = new Promise<{ ok: false; error: { code: string; message: string } }>((resolve) => { resolveStale = resolve })
    let firstRead = true
    mocks.listAnnotations.mockResolvedValue({ ok: true as const, data: [] })
    mocks.get.mockImplementation((request: { paperId: string }) => {
      if (request.paperId === 'p-a' && firstRead) {
        firstRead = false
        return staleFailure
      }
      return Promise.resolve({ ok: true as const, data: noteFor(NOTE_A.id, 'A 权威') })
    })
    const staleLoad = useNotesStore.getState().load('p-a')
    await turns()
    expect(mocks.get.mock.calls.filter(([request]) => (request as { paperId: string }).paperId === 'p-a')).toHaveLength(1)

    const dispose = bindStructureEvents()
    callback(mocks.folders)()
    await turns()
    await vi.waitFor(() => {
      expect(useNotesStore.getState().noteByPaper['p-a']?.contentMd).toBe('A 权威')
    })

    resolveStale({ ok: false as const, error: { code: 'E_NOTES', message: '旧失败' } })
    await expect(staleLoad).resolves.toBeUndefined()
    expect(useNotesStore.getState().noteByPaper['p-a']?.contentMd).toBe('A 权威')
    dispose()
  })

  it('真实结构事件双广播：两篇合并读、交错响应互不覆盖、无跨篇淘汰', async () => {
    const listA = deferred<{ ok: true; data: Annotation[] }>()
    const listB = deferred<{ ok: true; data: Annotation[] }>()
    mocks.listAnnotations.mockImplementation((req: { paperId: string }) => req.paperId === 'p-a' ? listA.promise : listB.promise)
    mocks.get.mockImplementation((req: { paperId: string }) => Promise.resolve({ ok: true as const, data: req.paperId === 'p-a' ? noteFor(NOTE_A.id, 'A 第二广播') : noteFor(NOTE_B.id, 'B 第二广播') }))
    const dispose = bindStructureEvents()
    const fire = callback(mocks.folders)
    fire()
    await turns()
    fire()
    await turns()
    expect(mocks.listAnnotations.mock.calls.filter(([r]) => (r as { paperId: string }).paperId === 'p-a')).toHaveLength(1)
    expect(mocks.listAnnotations.mock.calls.filter(([r]) => (r as { paperId: string }).paperId === 'p-b')).toHaveLength(1)
    listB.resolve({ ok: true as const, data: [annotationFor('anno-b', 'p-b', 'B 权威')] })
    await turns()
    listA.resolve({ ok: true as const, data: [annotationFor('anno-a', 'p-a', 'A 权威')] })
    await turns()
    const tabs = useReaderStore.getState().tabs
    expect(tabs['p-a']?.annotations[0]?.comment).toBe('A 权威')
    expect(tabs['p-b']?.annotations[0]?.comment).toBe('B 权威')
    await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS)
    expect(mocks.save).not.toHaveBeenCalled()
    dispose()
  })

  it('读期间总评新输入保留并保持冲突；自动口零写，显式保存用最新权威 expected', async () => {
    const note = deferred<{ ok: true; data: Note | null }>()
    const realRow = setupAuthorityTopicWorld()
    mocks.get.mockImplementation((req: { paperId: string }) => req.paperId === 'p-a' ? note.promise : Promise.resolve({ ok: true as const, data: NOTE_B }))
    mocks.listAnnotations.mockResolvedValue({ ok: true as const, data: [] })
    const dispose = bindStructureEvents()
    callback(mocks.folders)()
    await turns()
    useNotesStore.getState().edit('p-a', { contentMd: '本地新输入' })
    note.resolve({ ok: true as const, data: realRow })
    await turns()
    const draft = useNotesStore.getState().noteByPaper['p-a']!
    expect(draft.contentMd).toBe('本地新输入')
    expect(draft.pending).toBe(true)
    expect(draft.saveFailed).toBe(true)
    await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS)
    expect(mocks.save).not.toHaveBeenCalled()
    // [W12-E2 02b] 显式保存唯一路由=topic 正向：提交恰一 paper-note-save，
    // expectedRow=最新权威行（真实库行——执行体核账）；旧普通写零降级
    await useNotesStore.getState().saveNow('p-a')
    expect(authoritySubmitIds).toHaveLength(1)
    expect(authorityForwards[0]).toMatchObject({ contentMd: '本地新输入', expectedRow: { id: realRow.id, contentMd: 'A 权威' } })
    expect(mocks.save).not.toHaveBeenCalled()
    dispose()
  })

  it('权威读尚未完成时 idle 到期零写', async () => {
    const authorityNote = deferred<{ ok: true; data: Note | null }>()
    mocks.listAnnotations.mockResolvedValue({ ok: true as const, data: [] })
    mocks.get.mockImplementation((request: { paperId: string }) => (
      request.paperId === 'p-a' ? authorityNote.promise : Promise.resolve({ ok: true as const, data: NOTE_B })
    ))
    const dispose = bindStructureEvents()
    callback(mocks.folders)()
    await turns()
    useNotesStore.getState().edit('p-a', { contentMd: '读期间输入' })
    useNotesStore.getState().saveSoon('p-a')
    await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS + 100)
    expect(mocks.save).not.toHaveBeenCalled()
    expect(noteAuthorityReading('p-a')).toBe(true)

    authorityNote.resolve({ ok: true as const, data: noteFor(NOTE_A.id, 'A 权威') })
    await turns()
    expect(noteAuthorityReading('p-a')).toBe(false)
    expect(useNotesStore.getState().noteByPaper['p-a']).toMatchObject({
      pending: true,
      saveFailed: true,
      structureConflict: true,
      contentMd: '读期间输入'
    })
    await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS + 100)
    expect(mocks.save).not.toHaveBeenCalled()
    dispose()
  })

  it('在途 persistNow 落定后遇到结构代际变化零续写', async () => {
    const realRow = setupAuthorityTopicWorld()
    mocks.listAnnotations.mockResolvedValue({ ok: true as const, data: [] })
    mocks.get.mockImplementation((req: { paperId: string }) => Promise.resolve({ ok: true as const, data: req.paperId === 'p-a' ? realRow : NOTE_B }))
    const dispose = bindStructureEvents()
    callback(mocks.folders)()
    await turns()
    useNotesStore.getState().edit('p-a', { contentMd: '在途本地值' })
    // [W12-E2 02b] 在途=夹具门扣（到达≠结算）：门扣住提交、事件推进权威代际后
    // 释放——回执按过期代际处理（onFailed），零续写
    armAuthorityGate()
    const persisting = useNotesStore.getState().persistNow('p-a')
    await turns()
    expect(authoritySubmitIds).toHaveLength(1)

    callback(mocks.folders)()
    await turns()
    releaseAuthorityGate()
    await turns()
    await expect(persisting).resolves.toBe(false)
    expect(authoritySubmitIds).toHaveLength(1)
    expect(mocks.save).not.toHaveBeenCalled()
    expect(useNotesStore.getState().noteByPaper['p-a']).toMatchObject({
      pending: true,
      saveFailed: true,
      structureConflict: true,
      contentMd: '在途本地值'
    })
    dispose()
  })

  it('较老权威读取跨第二次事件被丢弃并尾随采用最新读', async () => {
    const firstList = deferred<{ ok: true; data: Annotation[] }>()
    const secondList = deferred<{ ok: true; data: Annotation[] }>()
    let firstAuthorityRead = true
    mocks.listAnnotations.mockImplementation((request: { paperId: string }) => {
      if (request.paperId !== 'p-a') return Promise.resolve({ ok: true as const, data: [] })
      if (firstAuthorityRead) {
        firstAuthorityRead = false
        return firstList.promise
      }
      return secondList.promise
    })
    mocks.get.mockResolvedValue({ ok: true as const, data: noteFor(NOTE_A.id, 'A 第二权威') })
    const dispose = bindStructureEvents()
    const fire = callback(mocks.folders)
    fire()
    await turns()
    expect(authorityListCalls('p-a')).toBe(1)

    const epochAtSecondEvent = currentReaderAuthorityEpoch()
    fire()
    expect(currentReaderAuthorityEpoch()).toBe(epochAtSecondEvent + 1)
    firstList.resolve({ ok: true as const, data: [annotationFor('anno-first', 'p-a', 'A 第一权威')] })
    await vi.waitFor(() => expect(authorityListCalls('p-a')).toBe(2))

    await vi.waitFor(() => {
      expect(authorityListCalls('p-a')).toBe(2)
      expect(noteAuthorityReading('p-a')).toBe(true)
    })
    secondList.resolve({ ok: true as const, data: [annotationFor('anno-second', 'p-a', 'A 第二权威')] })
    await turns()
    await vi.waitFor(() => {
      expect(useReaderStore.getState().tabs['p-a']?.annotations).toEqual([
        expect.objectContaining({ id: 'anno-second', comment: 'A 第二权威' })
      ])
      expect(useNotesStore.getState().noteByPaper['p-a']?.contentMd).toBe('A 第二权威')
    })
    dispose()
  })

  it('旧终态只释放旧代际冻结，新代际标记保留到最新读完成', async () => {
    const firstList = deferred<{ ok: true; data: Annotation[] }>()
    const secondList = deferred<{ ok: true; data: Annotation[] }>()
    let firstAuthorityRead = true
    mocks.listAnnotations.mockImplementation((request: { paperId: string }) => {
      if (request.paperId !== 'p-a') return Promise.resolve({ ok: true as const, data: [] })
      if (firstAuthorityRead) {
        firstAuthorityRead = false
        return firstList.promise
      }
      return secondList.promise
    })
    mocks.get.mockResolvedValue({ ok: true as const, data: null })
    const dispose = bindStructureEvents()
    const fire = callback(mocks.folders)
    fire()
    await turns()
    expect(noteAuthorityReading('p-a')).toBe(true)

    fire()
    firstList.resolve({ ok: true as const, data: [] })
    await vi.waitFor(() => expect(authorityListCalls('p-a')).toBe(2))
    expect(noteAuthorityReading('p-a')).toBe(true)
    secondList.resolve({ ok: true as const, data: [] })
    await turns()
    expect(noteAuthorityReading('p-a')).toBe(false)
    dispose()
  })

  it('annotations 读返回前关闭 tab 释放冻结，同篇重开可普通读', async () => {
    const firstList = deferred<{ ok: true; data: Annotation[] }>()
    mocks.listAnnotations.mockImplementation((request: { paperId: string }) => (
      request.paperId === 'p-a' ? firstList.promise : Promise.resolve({ ok: true as const, data: [] })
    ))
    mocks.get.mockResolvedValue({ ok: true as const, data: null })
    const dispose = bindStructureEvents()
    callback(mocks.folders)()
    await turns()
    expect(noteAuthorityReading('p-a')).toBe(true)

    const { tabs, order, activeId } = useReaderStore.getState()
    useReaderStore.setState({
      tabs: Object.fromEntries(Object.entries(tabs).filter(([id]) => id !== 'p-a')),
      order: order.filter((id) => id !== 'p-a'),
      activeId: activeId === 'p-a' ? null : activeId
    })
    firstList.resolve({ ok: true as const, data: [] })
    await turns()
    expect(noteAuthorityReading('p-a')).toBe(false)

    useReaderStore.setState({
      tabs: { 'p-a': makeTab('p-a', { annotations: [] }) },
      order: ['p-a'],
      activeId: 'p-a'
    })
    await useNotesStore.getState().load('p-a')
    expect(useNotesStore.getState().noteByPaper['p-a']?.contentMd).toBe('')
    dispose()
  })

  it('权威读期间发起的普通读不能在权威失败后解除写限制', async () => {
    const annotations = deferred<{ ok: true; data: Annotation[] }>()
    const authority = deferred<{ ok: false; error: { code: string; message: string } }>()
    const ordinary = deferred<{ ok: true; data: Note }>()
    const state = useNotesStore.getState()
    mocks.get.mockResolvedValue({ ok: true as const, data: NOTE_A })
    await state.load('p-a')
    state.edit('p-a', { contentMd: '保留的草稿' })
    mocks.listAnnotations.mockImplementation((req: { paperId: string }) => (
      req.paperId === 'p-a' ? annotations.promise : Promise.resolve({ ok: true as const, data: [] })
    ))
    let deliverAuthority = false
    mocks.get.mockImplementation((req: { paperId: string }) => {
      if (req.paperId !== 'p-a') return Promise.resolve({ ok: true as const, data: NOTE_B })
      return deliverAuthority ? authority.promise : ordinary.promise
    })
    mocks.save.mockResolvedValue({ ok: true as const, data: noteFor(NOTE_A.id, '保留的草稿') })

    const dispose = bindStructureEvents()
    callback(mocks.folders)()
    await vi.waitFor(() => expect(noteAuthorityReading('p-a')).toBe(true))
    await turns()
    const stale = state.load('p-a')
    deliverAuthority = true
    annotations.resolve({ ok: true, data: [] })
    await turns()
    authority.resolve({ ok: false, error: { code: 'DB_ERROR', message: '权威读取失败' } })
    await vi.waitFor(() => expect(useNotesStore.getState().noteByPaper['p-a']).toMatchObject({ pending: true, saveFailed: true, structureConflict: true }))
    ordinary.resolve({ ok: true, data: NOTE_A })
    await stale
    await state.saveNow('p-a')

    expect(mocks.save).not.toHaveBeenCalled()
    expect(useNotesStore.getState().noteByPaper['p-a']).toMatchObject({ contentMd: '保留的草稿', pending: true, structureConflict: true })
    dispose()
  })

  it('权威读取失败后，普通读取确认缺行只清写基线', async () => {
    const state = useNotesStore.getState()
    recordNoteAuthorityEcho(NOTE_A)
    state.edit('p-a', { contentMd: '保留的草稿' })
    mocks.listAnnotations.mockResolvedValue({ ok: true as const, data: [] })
    mocks.get.mockImplementation((req: { paperId: string }) => req.paperId === 'p-a'
      ? Promise.resolve({ ok: false, error: { code: 'DB_ERROR', message: '权威读取失败' } })
      : Promise.resolve({ ok: true as const, data: NOTE_B }))
    const dispose = bindStructureEvents()
    callback(mocks.folders)()
    await vi.waitFor(() => expect(noteAuthorityWriteBlocked('p-a') && !noteAuthorityReading('p-a')).toBe(true))

    mocks.get.mockResolvedValue({ ok: true as const, data: null })
    await state.load('p-a')
    expect(noteAuthorityWriteBlocked('p-a')).toBe(false)
    expect(state.historyCommandContext('p-a', 'undo')?.expectedRow).toEqual(NOTE_A)
    expect(noteAuthority('p-a')).toBeNull()
    expect(useNotesStore.getState().noteByPaper['p-a']?.contentMd).toBe('保留的草稿')
    dispose()
  })
})

// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'

const mocks = vi.hoisted(() => ({ save: vi.fn() }))
makeApiStub({ notes: { save: mocks.save } })

import { resetTabLanes, enqueueTabTask } from '../../../src/renderer/shared/tab-write-lane'
import { createNotesPersistence } from '../../../src/renderer/features/notes/notes.persistence'
import {
  configureReaderHistoryBackend,
  resetReaderHistoryBackendForTests,
  setReaderHistoryWorkspaceId
} from '../../../src/renderer/shared/history/reader-history-backend'
import { recordNoteAuthority } from '../../../src/renderer/features/notes/notes-authority'
import { currentReaderAuthorityEpoch } from '../../../src/renderer/shared/history/reader-history-backend'
import { bumpReaderAuthorityEpoch } from '../../../src/renderer/shared/history/reader-history-backend'
import type { Note } from '../../../src/shared/models/note'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { makeTab } from '../../utils/factories'
import {
  setupW4IsolationFixture,
  teardownW4IsolationFixture,
  db,
  repos
} from '../../utils/w4-isolation-fixture'
import { seedPaper } from '../../utils/lineage-history-db'

const P = 'p-queued'
// [W12-E2 02b] 真桥世界提交到达表（topic 正向观察）
let submitIds: number[] = []
const base = (contentMd: string): Note => ({
  id: 'n-base',
  paperId: P,
  contentMd,
  createdAt: 't',
  updatedAt: 't'
})

beforeEach(() => {
  vi.clearAllMocks()
  resetTabLanes()
  resetReaderHistoryBackendForTests()
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('ws-queued')
  submitIds = []
  mocks.save.mockReset()
  mocks.save.mockResolvedValue({
    ok: true,
    data: { id: 'n-base', paperId: P, contentMd: 'reverse value', createdAt: 't', updatedAt: 't2' }
  })
})

afterEach(() => {
  resetTabLanes()
  resetReaderHistoryBackendForTests()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  vi.unstubAllGlobals()
})

describe('notes 命令 expected 排队时捕获', () => {
  it('普通保存执行时使用入队前基线，不取导入后新权威', async () => {
    // [W12-E2 02b] 普通写唯一路由=topic 正向：expected 在派发段冻结——观察点=
    // 提交单元 forward.expectedRow（入队前真实权威行，非导入后新权威）；执行刻
    // 真实端态漂移→严格条件写核指纹失败（onFailed 恰一）；api.notes.save 作旧
    // 普通写零调用哨兵。局部逆写（writeValueRaw）各格仍走 strict notes.save。
    setupW4IsolationFixture({
      workspaceRef: { current: 'default' },
      submitCalls: () => submitIds,
      submitCommands: () => [],
      submitGate: () => null,
      failRequestIds: () => new Set<number>()
    })
    seedPaper(db, P)
    useReaderStore.setState({
      tabs: { [P]: makeTab(P, { instanceId: 'tab-queued' }) },
      order: [P],
      activeId: P
    })
    const realOriginal = repos.notes.upsert({ paperId: P, contentMd: 'original' })
    if (realOriginal === null) throw new Error('权威行预置失败')
    recordNoteAuthority(realOriginal)
    const forwards: Array<Record<string, unknown>> = []
    const bridge = window.apiHistoryIsolation!
    const realSubmit = bridge.submit.bind(bridge)
    bridge.submit = async (req) => {
      const unit = (req.request as { unit?: { command?: string; forward?: Record<string, unknown> } }).unit
      if (unit?.command === 'paper-note-save' && unit.forward !== undefined) forwards.push(unit.forward)
      return realSubmit(req)
    }
    let release!: () => void
    void enqueueTabTask(P, () => new Promise<void>((resolve) => { release = resolve }))
    const onSettled = vi.fn()
    const onFailed = vi.fn()
    const persistence = createNotesPersistence({
      readPayload: () => ({ contentMd: 'queued draft' }),
      captureCtx: () => ({ seqAtDispatch: 1 }),
      onDispatch: () => undefined,
      onSettled,
      onFailed,
      onSettledContent: () => undefined
    })
    const command = persistence.dispatch(P)
    await Promise.resolve()
    recordNoteAuthority(base('imported note'))
    repos.notes.upsert({ paperId: P, contentMd: 'drifted' })
    release()
    await expect(command).resolves.toEqual({ ok: false, content: 'queued draft', row: null, echoUnits: [] })
    expect(submitIds).toHaveLength(1)
    expect(forwards[0]).toMatchObject({ contentMd: 'queued draft', expectedRow: { id: realOriginal.id, contentMd: 'original' } })
    expect(mocks.save).not.toHaveBeenCalled()
    expect(onFailed).toHaveBeenCalledTimes(1)
    expect(onSettled).not.toHaveBeenCalled()
    teardownW4IsolationFixture()
  })

  it('反向写在调用点捕获基线，后续权威更新不改写本次命令', async () => {
    recordNoteAuthority(base('original'))
    const onSettledContent = vi.fn()
    const persistence = createNotesPersistence({
      readPayload: () => ({ contentMd: 'queued draft' }),
      captureCtx: () => ({ seqAtDispatch: 1 }),
      onDispatch: () => undefined,
      onSettled: () => undefined,
      onFailed: () => undefined,
      onSettledContent
    })
    const command = persistence.writeValueRaw(P, 'reverse value')
    recordNoteAuthority(base('imported note'))
    await expect(command).resolves.toEqual({
      ok: true,
      content: 'reverse value',
      row: { id: 'n-base', paperId: P, contentMd: 'reverse value', createdAt: 't', updatedAt: 't2' },
      echoUnits: []
    })
    expect(mocks.save).toHaveBeenCalledWith({
      paperId: P,
      contentMd: 'reverse value',
      expected: { workspaceId: 'ws-queued', paperId: P, row: base('original') }
    })
    expect(onSettledContent).toHaveBeenCalledTimes(1)
  })

  it('命令内预写成功不回改命令上下文；物理回显交给 scope+unitId 台账', async () => {
    recordNoteAuthority(base('before'))
    const echo = { id: 'n-base', paperId: P, contentMd: 'prewrite echo', createdAt: 't', updatedAt: 'prewrite-time' }
    mocks.save.mockResolvedValueOnce({ ok: true, data: echo })
    const onSettledContent = vi.fn()
    const persistence = createNotesPersistence({
      readPayload: () => ({ contentMd: 'prewrite draft' }),
      captureCtx: () => ({ seqAtDispatch: 1 }),
      onDispatch: () => undefined,
      onSettled: () => undefined,
      onFailed: () => undefined,
      onSettledContent
    })
    const commandContext = {
      direction: 'undo' as const,
      authorityEpochAtStart: 0,
      workspaceId: 'ws-queued',
      expectedRow: base('before'),
      contentGeneration: 1
    }
    await expect(persistence.writeValueRaw(P, 'prewrite draft', commandContext)).resolves.toEqual({
      ok: true,
      content: 'prewrite draft',
      row: echo,
      echoUnits: []
    })
    expect(mocks.save).toHaveBeenCalledWith({
      paperId: P,
      contentMd: 'prewrite draft',
      expected: { workspaceId: 'ws-queued', paperId: P, row: base('before') }
    })
    expect(commandContext.expectedRow).toEqual(base('before'))
    expect(onSettledContent).toHaveBeenCalledTimes(1)
  })

  it('回执前权威代际推进时，反向写成功不清理待复验冲突', async () => {
    recordNoteAuthority(base('original'))
    const onSettledContent = vi.fn()
    const onFailed = vi.fn()
    mocks.save.mockResolvedValueOnce({
      ok: true,
      data: { id: 'n-base', paperId: P, contentMd: 'original', createdAt: 't', updatedAt: 'reverse-time' }
    })
    const persistence = createNotesPersistence({
      readPayload: () => ({ contentMd: 'imported note' }),
      captureCtx: () => ({ seqAtDispatch: 0 }),
      onDispatch: () => undefined,
      onSettled: () => undefined,
      onFailed,
      onSettledContent
    })
    const command = persistence.writeValueRaw(P, 'original')
    recordNoteAuthority(base('imported note'))
    bumpReaderAuthorityEpoch()
    await Promise.resolve()
    await expect(command).resolves.toEqual({ ok: false, content: 'original', row: null, echoUnits: [] })
    expect(currentReaderAuthorityEpoch()).toBeGreaterThan(0)
    expect(onFailed).toHaveBeenCalledWith(P, expect.objectContaining({ authorityEpochAtDispatch: 0 }))
    expect(onSettledContent).not.toHaveBeenCalled()
  })

  it('回执前权威代际推进时，排队普通保存成功也不清理权威接管', async () => {
    recordNoteAuthority(base('original'))
    const onSettled = vi.fn()
    const onFailed = vi.fn()
    mocks.save.mockResolvedValueOnce({
      ok: true,
      data: { id: 'n-base', paperId: P, contentMd: 'queued draft', createdAt: 't', updatedAt: 't2' }
    })
    const persistence = createNotesPersistence({
      readPayload: () => ({ contentMd: 'queued draft' }),
      captureCtx: () => ({ seqAtDispatch: 1 }),
      onDispatch: () => undefined,
      onSettled,
      onFailed,
      onSettledContent: () => undefined
    })
    const command = persistence.dispatch(P)
    recordNoteAuthority(base('imported note'))
    bumpReaderAuthorityEpoch()
    await Promise.resolve()
    await expect(command).resolves.toEqual({ ok: false, content: 'queued draft', row: null, echoUnits: [] })
    expect(onFailed).toHaveBeenCalledWith(P, expect.objectContaining({ authorityEpochAtDispatch: 0 }))
    expect(onSettled).not.toHaveBeenCalled()
  })
})

// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'

vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
const api = makeApiStub({ lineage: { graph: vi.fn(), patchNode: vi.fn() } })

import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import {
  configureReaderHistoryBackend,
  setReaderHistoryWorkspaceId
} from '../../../src/renderer/shared/history/reader-history-backend'
import { resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { lineagePageMounted, lineagePageUnmounted } from '../../../src/renderer/features/lineage/lineage-page-presence'
import { makeLineageDb, seedPaper } from '../../utils/lineage-history-db'
import { createLineageTopicAdapter } from '../../../src/main/services/history/lineage-topic-adapter'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import {
  topicHistoryResponseSchema,
  topicHistorySnapshotSchema
} from '../../../src/shared/history/topic-isolation-surface'
import type { TopicHistoryRequest } from '../../../src/shared/history/topic-contract'

type SubmitCall = { requestId: number }

beforeEach(() => { lineagePageMounted() })
afterEach(() => { lineagePageUnmounted() })

function installApi(input: {
  generation: string
  coordinator: ReturnType<typeof createTopicHistoryCoordinator>
  dropRequestIds?: number[]
  submitCalls: SubmitCall[]
}): void {
  const dropped = new Set(input.dropRequestIds ?? [])
  window.apiHistoryIsolation = {
    start: async () => ({
      ok: true,
      data: {
        workspaceId: 'default',
        snapshot: topicHistorySnapshotSchema.parse(input.coordinator.getSnapshot(input.generation))
      }
    }),
    submit: async req => {
      input.submitCalls.push({ requestId: req.request.requestId })
      await input.coordinator.submit(req.generation, req.request)
      if (dropped.delete(req.request.requestId)) {
        throw new Error('回执丢失')
      }
      const data = topicHistoryResponseSchema.parse(await input.coordinator.submit(req.generation, req.request))
      return { ok: true, data }
    },
    snapshot: async req => ({
      ok: true,
      data: topicHistorySnapshotSchema.parse(input.coordinator.getSnapshot(req.generation))
    }),
    acknowledge: async req => ({
      ok: true,
      data: { ok: input.coordinator.acknowledgeThrough(req.generation, req.requestId) }
    }),
  cancel: async () => ({ ok: true as const, data: { generation: 'g', requestId: 1, status: 'cancelled' as const, currentGeneration: 'g', currentVersion: 0 } }),
  }
}

function resetGraph(nodeFolderId: string, x: number | null, y: number | null): void {
  useLineageStore.setState({
    nodes: [{
      id: 'n', paperId: 'p', title: '图卡文本', year: 2026, month: 1, slot: 0,
      folderId: nodeFolderId, x, y, createdAt: '', updatedAt: ''
    }],
    folderId: nodeFolderId,
    status: 'ready',
    queue: [],
    undoStack: [],
    redoStack: [],
    saveStatus: 'clean',
    lastWriteError: null,
    lastWriteErrorSource: null,
    flushing: false,
    inflight: null,
    unfinalized: false,
    editRevision: 0
  })
}

function fixture(folderId = '__main__') {
  const { db, repos } = makeLineageDb()
  seedPaper(db, 'p', folderId)
  repos.lineage.upsertNode({
    id: 'n', paperId: 'p', title: '图卡文本', year: 2026, month: 1, slot: 0,
    folderId, x: null, y: null
  })
  const coordinator = createTopicHistoryCoordinator({
    domainAdapters: new Map([[
      'lineage',
      createLineageTopicAdapter({ repos, currentWorkspaceId: () => 'default' })
    ]]),
    withTransaction: <T,>(fn: () => T): T => repos.withTransaction(fn)
  })
  const generation = coordinator.newSession('default').sessionGeneration
  return { db, repos, coordinator, generation, folderId }
}

async function beginIsolation(_generation: string): Promise<void> {
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('default')
  resetTopicHistoryClientForTests()
  expect(await window.apiHistoryIsolation!.start()).toMatchObject({ ok: true })
  expect(window.apiHistoryIsolation).toBeDefined()
}

it('正向位移回执丢失后，同一意图复用原请求并补齐投影确认', async () => {
  const f = fixture()
  try {
    const submitCalls: SubmitCall[] = []
    installApi({ generation: f.generation, coordinator: f.coordinator, dropRequestIds: [1], submitCalls })
    await beginIsolation(f.generation)
    resetGraph(f.folderId, null, null)
    useLineageStore.getState().moveNode('n', 10, 20)
    await useLineageStore.getState().save()

    // 同图还有结果未知的正向请求；不同隔离意图必须等待，不得另选栈顶。
    expect(await useLineageStore.getState().isolationHistory('undo')).toBe(false)
    expect(submitCalls.map((call) => call.requestId)).toEqual([1])

    useLineageStore.getState().moveNode('n', 10, 20)
    await useLineageStore.getState().save()

    expect(submitCalls.map((call) => call.requestId)).toEqual([1, 1])
    expect(f.repos.lineage.listGraph().nodes[0]).toMatchObject({ x: 10, y: 20 })
    expect(useLineageStore.getState().nodes[0]).toMatchObject({ x: 10, y: 20 })
    expect(f.coordinator.getSnapshot(f.generation)).toMatchObject({ version: 1 })
    expect(f.coordinator.getSnapshot(f.generation).past).toHaveLength(1)
    expect(useLineageStore.getState().saveStatus).toBe('clean')

    // 同端点再次调用走 no_change；已结算回执不得第二次推进 editRevision。
    useLineageStore.getState().moveNode('n', 10, 20)
    await useLineageStore.getState().save()
    expect(submitCalls.map((call) => call.requestId)).toEqual([1, 1, 2])
    expect(f.coordinator.getSnapshot(f.generation)).toMatchObject({ version: 1 })
    expect(useLineageStore.getState().editRevision).toBe(1)
  } finally {
    f.db.close()
    delete window.apiHistoryIsolation
    configureReaderHistoryBackend('off')
    resetTopicHistoryClientForTests()
  }
})

it('逆向回执丢失后，同一方向复用原请求，不撤下一条历史', async () => {
  const f = fixture()
  try {
    const submitCalls: SubmitCall[] = []
    installApi({ generation: f.generation, coordinator: f.coordinator, dropRequestIds: [2], submitCalls })
    await beginIsolation(f.generation)
    resetGraph(f.folderId, null, null)
    useLineageStore.getState().moveNode('n', 10, 20)
    await useLineageStore.getState().save()
    expect(useLineageStore.getState().nodes[0]).toMatchObject({ x: 10, y: 20 })

    expect(await useLineageStore.getState().isolationHistory('undo')).toBe(false)
    await useLineageStore.getState().save()
    expect(f.repos.lineage.listGraph().nodes[0]).toMatchObject({ x: null, y: null })

    expect(await useLineageStore.getState().isolationHistory('undo')).toBe(true)
    expect(submitCalls.map((call) => call.requestId)).toEqual([1, 2, 2])
    expect(f.repos.lineage.listGraph().nodes[0]).toMatchObject({ x: null, y: null })
    expect(useLineageStore.getState().nodes[0]).toMatchObject({ x: null, y: null })
    expect(f.coordinator.getSnapshot(f.generation)).toMatchObject({ version: 2 })
    expect(f.coordinator.getSnapshot(f.generation).future).toHaveLength(1)
    expect(useLineageStore.getState().unfinalized).toBe(true)
    expect(useLineageStore.getState().editRevision).toBe(2)
    expect(useLineageStore.getState().saveStatus).toBe('clean')
  } finally {
    f.db.close()
    delete window.apiHistoryIsolation
    configureReaderHistoryBackend('off')
    resetTopicHistoryClientForTests()
  }
})

it('已提交撤销切图后，迟到回显入原会话且后续位移可通过前置', async () => {
  const f = fixture()
  try {
    const submitCalls: SubmitCall[] = []
    let releaseUndo: (() => void) | null = null
    const original = window.apiHistoryIsolation
    installApi({ generation: f.generation, coordinator: f.coordinator, submitCalls })
    await beginIsolation(f.generation)
    resetGraph(f.folderId, null, null)
    useLineageStore.getState().moveNode('n', 10, 20)
    await useLineageStore.getState().save()

    const submit = window.apiHistoryIsolation!.submit
    window.apiHistoryIsolation!.submit = async (req: { generation: string; request: TopicHistoryRequest }) => {
      if (!('direction' in req.request) || req.request.direction !== 'undo') {
        return await submit(req as Parameters<typeof submit>[0])
      }
      submitCalls.push({ requestId: req.request.requestId })
      const committed = topicHistoryResponseSchema.parse(
        await f.coordinator.submit(req.generation, req.request)
      )
      await new Promise<void>((resolve) => { releaseUndo = resolve })
      return { ok: true, data: committed }
    }

    const undo = useLineageStore.getState().isolationHistory('undo')
    await vi.waitFor(() => expect(releaseUndo).not.toBeNull())
    // 图仍存活且代际未换；真实业务已在事务内提交。
    useLineageStore.getState().setFolder('graph-b')
    useLineageStore.setState({ status: 'ready', nodes: [], folderId: 'graph-b' })
    releaseUndo!()
    expect(await undo).toBe(true)
    lineageRegistry.activate('__main__')
    await vi.waitFor(() => expect(useLineageStore.getState().flushing).toBe(false))

    useLineageStore.getState().moveNode('n', 30, 40)
    await useLineageStore.getState().save()

    expect(f.repos.lineage.listGraph().nodes[0]).toMatchObject({ x: 30, y: 40 })
    expect(useLineageStore.getState().nodes[0]).toMatchObject({ x: 30, y: 40 })
    expect(f.coordinator.getSnapshot(f.generation)).toMatchObject({ version: 3 })
    expect(useLineageStore.getState().unfinalized).toBe(true)
    expect(useLineageStore.getState().editRevision).toBe(3)
    expect(submitCalls.map((call) => call.requestId)).toEqual([1, 2, 3])
    void original
  } finally {
    f.db.close()
    delete window.apiHistoryIsolation
    configureReaderHistoryBackend('off')
    resetTopicHistoryClientForTests()
  }
})

it('逆向选顶快照异常走方向错误反馈且零派发', async () => {
  const f = fixture()
  try {
    const submitCalls: SubmitCall[] = []
    installApi({ generation: f.generation, coordinator: f.coordinator, submitCalls })
    await beginIsolation(f.generation)
    resetGraph(f.folderId, null, null)
    window.apiHistoryIsolation!.snapshot = async () => {
      throw new Error('权威快照读取失败')
    }
    await expect(useLineageStore.getState().isolationHistory('undo')).resolves.toBe(false)
    expect(submitCalls).toEqual([])
    expect(useLineageStore.getState().lastWriteError).toBe('权威快照读取失败')
    expect(useLineageStore.getState().lastWriteErrorSource).toBe('history-undo')
    expect(useLineageStore.getState().saveStatus).toBe('error')
  } finally {
    f.db.close()
    delete window.apiHistoryIsolation
    configureReaderHistoryBackend('off')
    resetTopicHistoryClientForTests()
  }
})


it('正向回执丢失后真实 load 同代刷新，同目标复用完整冻结请求并只结算一次', async () => {
  const f = fixture()
  try {
    const submitCalls: SubmitCall[] = []
    const confirmations: number[] = []
    const writes = vi.spyOn(f.repos.lineage, 'upsertNode')
    installApi({ generation: f.generation, coordinator: f.coordinator, dropRequestIds: [1], submitCalls })
    const acknowledge = window.apiHistoryIsolation!.acknowledge
    window.apiHistoryIsolation!.acknowledge = async req => {
      confirmations.push(req.requestId)
      return await acknowledge(req)
    }
    await beginIsolation(f.generation)
    resetGraph(f.folderId, null, null)
    const generation = useLineageStore.getState().sessionGeneration
    useLineageStore.getState().moveNode('n', 10, 20)
    await useLineageStore.getState().save()
    expect(useLineageStore.getState().editRevision).toBe(0)
    expect(confirmations).toEqual([])
    api.lineage.graph.mockImplementation(async () => ({ ok: true, data: f.repos.lineage.listGraph() }))
    await useLineageStore.getState().load()
    expect(useLineageStore.getState().sessionGeneration).toBe(generation)
    expect(useLineageStore.getState().nodes[0]).toMatchObject({ x: 10, y: 20 })
    useLineageStore.getState().moveNode('n', 10, 20)
    await useLineageStore.getState().save()
    expect(submitCalls.map(call => call.requestId)).toEqual([1, 1])
    expect(confirmations).toEqual([1])
    expect(writes).toHaveBeenCalledTimes(1)
    expect(f.coordinator.getSnapshot(f.generation)).toMatchObject({ version: 1 })
    const past = f.coordinator.getSnapshot(f.generation).past
    expect(past).toHaveLength(1)
    expect(past[0]?.forward).toMatchObject({ before: { x: null, y: null }, after: { x: 10, y: 20 } })
    expect(f.repos.lineage.listGraph().nodes[0]).toMatchObject({ x: 10, y: 20 })
    expect(useLineageStore.getState()).toMatchObject({ unfinalized: true, editRevision: 1, undoStack: [] })
  } finally {
    f.db.close()
    delete window.apiHistoryIsolation
    configureReaderHistoryBackend('off')
    resetTopicHistoryClientForTests()
  }
})

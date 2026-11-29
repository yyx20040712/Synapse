// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
makeApiStub({ lineage: { graph: vi.fn(), patchNode: vi.fn() } })
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { configureReaderHistoryBackend, setReaderHistoryWorkspaceId } from '../../../src/renderer/shared/history/reader-history-backend'
import { makeLineageDb, seedPaper } from '../../utils/lineage-history-db'
import { createLineageTopicAdapter } from '../../../src/main/services/history/lineage-topic-adapter'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import { topicHistorySnapshotSchema, topicHistoryResponseSchema } from '../../../src/shared/history/topic-isolation-surface'
import { resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { lineagePageMounted, lineagePageUnmounted } from '../../../src/renderer/features/lineage/lineage-page-presence'

beforeEach(() => { lineagePageMounted() })
afterEach(() => { lineagePageUnmounted() })

it('真实 moveNode 入图链，投影后改不改写冻结坐标，且仅有 W1 单元', async () => {
  const { db, repos } = makeLineageDb()
  try {
    seedPaper(db, 'p')
    const node = repos.lineage.upsertNode({ id: 'n', paperId: 'p', title: '图卡文本', year: 2026, month: 1, slot: 0, x: null, y: null })
    const coordinator = createTopicHistoryCoordinator({ domainAdapters: new Map([['lineage', createLineageTopicAdapter({ repos, currentWorkspaceId: () => 'default' })]]), withTransaction: <T>(fn: () => T): T => repos.withTransaction(fn) })
    const generation = coordinator.newSession('default').sessionGeneration
    window.apiHistoryIsolation = {
      start: async () => ({ ok: true, data: { workspaceId: 'default', snapshot: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(generation)) } }),
      submit: async req => ({ ok: true, data: topicHistoryResponseSchema.parse(await coordinator.submit(req.generation, req.request)) }),
      snapshot: async req => ({ ok: true, data: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(req.generation)) }),
      acknowledge: async req => ({ ok: true, data: { ok: coordinator.acknowledgeThrough(req.generation, req.requestId) } }),
      cancel: async () => ({ ok: true as const, data: { generation: 'g', requestId: 1, status: 'cancelled' as const, currentGeneration: 'g', currentVersion: 0 } })
    }
    configureReaderHistoryBackend('reader')
    resetTopicHistoryClientForTests()
    // 真实启动时 registry 仍是空课题初值；W3 必须用 workspace store 已发布的当前课题。
    setReaderHistoryWorkspaceId('default')
    useLineageStore.setState({ nodes: [node], folderId: node.folderId, status: 'ready', queue: [], undoStack: [], redoStack: [], saveStatus: 'clean', flushing: false, inflight: null })
    useLineageStore.getState().moveNode('n', 10, 20)
    useLineageStore.setState({ nodes: [{ ...node, x: 999, y: 999 }] })
    await useLineageStore.getState().save()
    expect(repos.lineage.listGraph().nodes[0]).toMatchObject({ x: 10, y: 20, title: '图卡文本' })
    expect(coordinator.getSnapshot(generation).past).toHaveLength(1)
    expect(useLineageStore.getState().undoStack).toHaveLength(0)
    expect(await useLineageStore.getState().isolationHistory('undo')).toBe(true)
    expect(repos.lineage.listGraph().nodes[0]).toMatchObject({ x: null, y: null })
  } finally { db.close(); delete window.apiHistoryIsolation; configureReaderHistoryBackend('off'); resetTopicHistoryClientForTests() }
})

it('drain 成功后真实位移 IPC 前恢复 saving，收尾恢复 clean', async () => {
  const { db, repos } = makeLineageDb()
  try {
    seedPaper(db, 'p')
    const node = repos.lineage.upsertNode({ id: 'n', paperId: 'p', title: '在途相位', year: 2026, month: 1, slot: 0, x: null, y: null })
    const coordinator = createTopicHistoryCoordinator({ domainAdapters: new Map([['lineage', createLineageTopicAdapter({ repos, currentWorkspaceId: () => 'default' })]]), withTransaction: <T>(fn: () => T): T => repos.withTransaction(fn) })
    const generation = coordinator.newSession('default').sessionGeneration
    let releaseSubmit: (() => void) | null = null
    let phaseAtSubmit = ''
    let flushingAtSubmit = false
    window.apiHistoryIsolation = {
      start: async () => ({ ok: true, data: { workspaceId: 'default', snapshot: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(generation)) } }),
      submit: async req => {
        const data = topicHistoryResponseSchema.parse(await coordinator.submit(req.generation, req.request))
        const result = { ok: true as const, data }
        phaseAtSubmit = useLineageStore.getState().saveStatus
        flushingAtSubmit = useLineageStore.getState().flushing
        return await new Promise<typeof result>((resolve) => { releaseSubmit = () => resolve(result) })
      },
      snapshot: async req => ({ ok: true, data: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(req.generation)) }),
      acknowledge: async req => ({ ok: true, data: { ok: coordinator.acknowledgeThrough(req.generation, req.requestId) } }),
      cancel: async () => ({ ok: true as const, data: { generation: 'g', requestId: 1, status: 'cancelled' as const, currentGeneration: 'g', currentVersion: 0 } })
    }
    configureReaderHistoryBackend('reader')
    resetTopicHistoryClientForTests()
    setReaderHistoryWorkspaceId('default')
    useLineageStore.setState({ nodes: [node], folderId: node.folderId, queue: [], undoStack: [], redoStack: [], saveStatus: 'clean', flushing: false, inflight: null })
    useLineageStore.getState().moveNode('n', 10, 20)
    await vi.waitFor(() => expect(releaseSubmit).not.toBeNull())
    expect(phaseAtSubmit).toBe('saving')
    expect(flushingAtSubmit).toBe(true)
    releaseSubmit!()
    await useLineageStore.getState().save()
    expect(useLineageStore.getState().saveStatus).toBe('clean')
    expect(repos.lineage.listGraph().nodes[0]).toMatchObject({ x: 10, y: 20 })
  } finally { db.close(); delete window.apiHistoryIsolation; configureReaderHistoryBackend('off'); resetTopicHistoryClientForTests() }
})

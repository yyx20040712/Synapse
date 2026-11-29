// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
vi.mock('../../../src/renderer/features/lineage/lineage-note-draft', () => ({
  bindLineageStoreApi: vi.fn(),
  fireLineageNoteCommit: vi.fn(),
  fireLineageNoteIdleCommit: vi.fn(),
  hasNoteDraftIdleHandle: () => false,
  noteDraftPending: () => false,
  setNoteDraftChangeSink: vi.fn()
}))
import { makeApiStub } from '../../utils/api-client-mock'
let releasePatch: (() => void) | null = null
makeApiStub({
  lineage: {
    graph: vi.fn(),
    patchNode: vi.fn(() => new Promise((resolve) => {
      releasePatch = () => resolve({ ok: true, data: { id: 'n', paperId: 'p', title: '原图卡', year: 2026, month: 1, slot: 0, folderId: 'graph-a', x: 8, y: 9, createdAt: '', updatedAt: '' } })
    }))
  }
})
import { createSessionLane, type SessionLane } from '../../../src/renderer/features/lineage/lineage-session-lane'
import { freshSession } from '../../../src/renderer/features/lineage/lineage-session-fresh'
import { configureReaderHistoryBackend, resetReaderHistoryBackendForTests, setReaderHistoryWorkspaceId } from '../../../src/renderer/shared/history/reader-history-backend'
import { resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { topicHistoryResponseSchema, topicHistorySnapshotSchema } from '../../../src/shared/history/topic-isolation-surface'
import type { TopicHistoryUnit } from '../../../src/shared/history/topic-contract'
import type { SessionEntry } from '../../../src/renderer/features/lineage/lineage-session-registry'

const generation = 'reverse-guard:1'
const submittedRequests: unknown[] = []
const pageVisible = true
let unit!: TopicHistoryUnit

function installApi(): void {
  unit = {
    unitId: 'move',
    domain: 'lineage' as const,
    scopeId: ['graph-a'],
    command: 'node-move',
    forward: {
      kind: 'node-move', workspaceId: 'default', folderId: 'graph-a', nodeId: 'n',
      before: { x: 1, y: 2 }, after: { x: 3, y: 4 }
    },
    inverse: {
      undo: {
        kind: 'node-move', workspaceId: 'default', folderId: 'graph-a', nodeId: 'n',
        before: { x: 3, y: 4 }, after: { x: 1, y: 2 }
      },
      redo: {
        kind: 'node-move', workspaceId: 'default', folderId: 'graph-a', nodeId: 'n',
        before: { x: 1, y: 2 }, after: { x: 3, y: 4 }
      }
    }
  }
  const snapshot = topicHistorySnapshotSchema.parse({
    status: 'active', generation, version: 1, past: [unit], future: [],
    currentGeneration: generation, currentVersion: 1
  })
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true, data: { workspaceId: 'default', snapshot } }),
    submit: async req => {
      submittedRequests.push(req)
      return {
        ok: true,
        data: topicHistoryResponseSchema.parse({
          generation, requestId: req.request.requestId, status: 'committed', committedVersion: 2,
          settledUnit: unit, currentGeneration: generation, currentVersion: 2
        })
      }
    },
    snapshot: async () => ({ ok: true, data: snapshot }),
    acknowledge: async () => ({ ok: true, data: { ok: true } }),
    cancel: async () => ({ ok: true as const, data: { generation: 'g', requestId: 1, status: 'cancelled' as const, currentGeneration: 'g', currentVersion: 0 } })
  }
}

beforeEach(() => {
  submittedRequests.length = 0
  resetReaderHistoryBackendForTests()
  resetTopicHistoryClientForTests()
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('default')
  installApi()
})

afterEach(() => {
  resetTopicHistoryClientForTests()
  resetReaderHistoryBackendForTests()
  delete window.apiHistoryIsolation
})

it('逆写在图链等候期间切离原图后，真实提交前拒绝且零逆写', async () => {
  const data = freshSession('default', 'graph-a', 7)
  data.status = 'ready'
  data.nodes = [{
    id: 'n', paperId: 'p', title: '原图卡', year: 2026, month: 1, slot: 0,
    folderId: 'graph-a', x: 1, y: 2, createdAt: '', updatedAt: ''
  }]
  const entry = { key: 'graph-a', data, lane: null as unknown as SessionLane } as SessionEntry
  let active = true
  const lane = createSessionLane({
    entry,
    write(patch) {
      const next = typeof patch === 'function' ? patch(entry.data) : patch
      Object.assign(entry.data, next)
    },
    isActive: () => active,
    pageVisible: () => pageVisible,
    dragPending: () => false,
    reconcile: async () => 'dropped',
    clearFocus: () => undefined,
    alive: () => true
  })
  releasePatch = null
  lane.enqueue({ kind: 'patch-node', id: 'n', patch: { x: 8, y: 9 } })
  const command = lane.isolationHistory('undo')
  await vi.waitFor(() => expect(releasePatch).not.toBeNull())
  active = false
  expect(releasePatch).not.toBeNull()
  releasePatch!()
  await expect(command).resolves.toBe(false)
  expect(submittedRequests).toEqual([])

  // 准入失败前没有 submit，不得保留旧冻结顶。恢复后重新选顶，应提交新版本的新顶。
  active = true
  entry.data.queue = []
  entry.data.inflight = null
  entry.data.flushing = false
  entry.data.saveStatus = 'clean'
  entry.data.lastWriteError = null
  entry.data.lastWriteErrorSource = null
  const nextUnit = structuredClone(unit!)
  nextUnit.unitId = 'move-next'
  const forward = nextUnit.forward as { before: { x: number; y: number }; after: { x: number; y: number } }
  forward.before = { x: 9, y: 10 }
  forward.after = { x: 11, y: 12 }
  nextUnit.inverse.undo = forward
  nextUnit.inverse.redo = {
    kind: 'node-move', workspaceId: 'default', folderId: 'graph-a', nodeId: 'n',
    before: { x: 11, y: 12 }, after: { x: 9, y: 10 }
  }
  const nextSnapshot = topicHistorySnapshotSchema.parse({
    status: 'active', generation, version: 2, past: [nextUnit], future: [],
    currentGeneration: generation, currentVersion: 2
  })
  window.apiHistoryIsolation!.snapshot = async () => ({ ok: true, data: nextSnapshot })
  const retry = lane.isolationHistory('undo')
  await expect(retry).resolves.toBe(true)
  expect(submittedRequests).toHaveLength(1)
  expect(submittedRequests[0]).toMatchObject({
    request: {
      requestId: 1,
      expectedUnitId: 'move-next',
      expectedHistoryVersion: 2
    }
  })
})

it('逆写 drain 成功后真实 IPC 前恢复 saving，收尾恢复 clean', async () => {
  const data = freshSession('default', 'graph-a', 8)
  data.status = 'ready'
  data.nodes = [{
    id: 'n', paperId: 'p', title: '逆写相位', year: 2026, month: 1, slot: 0,
    folderId: 'graph-a', x: 3, y: 4, createdAt: '', updatedAt: ''
  }]
  const entry = { key: 'graph-a', data, lane: null as unknown as SessionLane } as SessionEntry
  const lane = createSessionLane({
    entry,
    write(patch) {
      const next = typeof patch === 'function' ? patch(entry.data) : patch
      Object.assign(entry.data, next)
    },
    isActive: () => true,
    pageVisible: () => pageVisible,
    dragPending: () => false,
    reconcile: async () => 'dropped',
    clearFocus: () => undefined,
    alive: () => true
  })
  let releaseReverse: (() => void) | null = null
  let phaseAtSubmit = ''
  let flushingAtSubmit = false
  window.apiHistoryIsolation!.submit = async req => {
    phaseAtSubmit = entry.data.saveStatus
    flushingAtSubmit = entry.data.flushing
    const result = {
      ok: true as const,
      data: {
        generation, requestId: req.request.requestId, status: 'committed' as const, committedVersion: 2,
        settledUnit: topicHistorySnapshotSchema.parse({
          status: 'active', generation, version: 2, past: [], future: [],
          currentGeneration: generation, currentVersion: 2
        }).past[0],
        currentGeneration: generation, currentVersion: 2
      }
    }
    return await new Promise<typeof result>((resolve) => { releaseReverse = () => resolve(result) })
  }
  const command = lane.isolationHistory('undo')
  await vi.waitFor(() => expect(releaseReverse).not.toBeNull())
  expect(phaseAtSubmit).toBe('saving')
  expect(flushingAtSubmit).toBe(true)
  releaseReverse!()
  await expect(command).resolves.toBe(true)
  expect(entry.data.saveStatus).toBe('clean')
})

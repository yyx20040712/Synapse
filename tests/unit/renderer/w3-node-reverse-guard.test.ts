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
import { prepareTopicHistoryUnitReverse, resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { readTopicReverseTop } from '../../../src/renderer/shared/history/topic-reverse-top'
// [T6.3-B 旧合约接线] mock 桥不设主端核；renderer 半按固定图夹显式安装已核来源。
import { resetFixtureFolder, installFixtureFolder } from '../../utils/renderer-fixture-folder'
import { topicHistoryResponseSchema, topicHistorySnapshotSchema } from '../../../src/shared/history/topic-isolation-surface'
import type { TopicHistoryUnit } from '../../../src/shared/history/topic-contract'
import type { SessionEntry } from '../../../src/renderer/features/lineage/lineage-session-registry'

const generation = 'reverse-guard:1'
const submittedRequests: unknown[] = []
const pageVisible = true
let unit!: TopicHistoryUnit

/** [批二 T4] runGlobalHistory 图分支三段的真实入口同径封装（手动 lane 版）：未决
 *  核账门→读顶→prepare 冻结身份→lane.isolationHistoryFromTop。 */
async function undoFromTop(lane: SessionLane, data: { folderId: string; sessionGeneration: number; invalidationEpoch: number }): Promise<boolean> {
  const reconciled = await lane.isolationReconcileUnresolved('undo')
  if (reconciled !== null) return reconciled
  const identity = { folderId: data.folderId, sessionGeneration: data.sessionGeneration, invalidationEpoch: data.invalidationEpoch }
  const top = await readTopicReverseTop('undo')
  if (!top.done) return false
  const prepared = await prepareTopicHistoryUnitReverse({ workspaceId: 'default', domain: 'lineage', scopeId: data.folderId, direction: 'undo', originInstance: String(data.sessionGeneration), top: top.top })
  if (!prepared.done) return false
  return lane.isolationHistoryFromTop(prepared.prepared, identity)
}

function installApi(): void {
  // [批二 C15] 载荷样本换保留成员 edge-label（真实成员信封形状：pending 逆side）
  unit = {
    unitId: 'label',
    domain: 'lineage' as const,
    scopeId: ['graph-a'],
    command: 'edge-label',
    forward: {
      kind: 'edge-label', workspaceId: 'default', folderId: 'graph-a', edgeId: 'e-a',
      expected: { id: 'e-a', fromNode: 'n', toNode: 'n2', label: '原边名', dashed: false, color: '#1e3a8a', via: null, fromAnchor: null, toAnchor: null },
      label: '改新名'
    },
    inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
  }
  const snapshot = topicHistorySnapshotSchema.parse({
    status: 'active', generation, version: 1, past: [unit], future: [],
    currentGeneration: generation, currentVersion: 1
  })
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true, data: { workspaceId: 'default', acknowledgedRequestId: 0, snapshot } }),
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
  installFixtureFolder('default', generation, 'graph-a')
})

afterEach(() => {
  resetTopicHistoryClientForTests()
  resetReaderHistoryBackendForTests()
  resetFixtureFolder()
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
  const command = undoFromTop(lane, entry.data)
  await vi.waitFor(() => expect(releasePatch).not.toBeNull())
  active = false
  expect(releasePatch).not.toBeNull()
  releasePatch!()
  await expect(command).resolves.toBe(false)
  expect(submittedRequests).toEqual([])

  // 准入失败前没有 submit，不得保留旧冻结顶。恢复后重新读顶构造，应提交新版本的新顶。
  active = true
  entry.data.queue = []
  entry.data.inflight = null
  entry.data.flushing = false
  entry.data.saveStatus = 'clean'
  entry.data.lastWriteError = null
  entry.data.lastWriteErrorSource = null
  const nextUnit = structuredClone(unit!)
  nextUnit.unitId = 'label-next'
  const forward = nextUnit.forward as { kind: 'edge-label'; expected: { label: string }; label: string }
  forward.expected = { ...forward.expected, label: '旁路改写名' }
  forward.label = '改第二名'
  const nextSnapshot = topicHistorySnapshotSchema.parse({
    status: 'active', generation, version: 2, past: [nextUnit], future: [],
    currentGeneration: generation, currentVersion: 2
  })
  window.apiHistoryIsolation!.snapshot = async () => ({ ok: true, data: nextSnapshot })
  const retry = undoFromTop(lane, entry.data)
  await expect(retry).resolves.toBe(true)
  expect(submittedRequests).toHaveLength(1)
  expect(submittedRequests[0]).toMatchObject({
    request: {
      requestId: 1,
      expectedUnitId: 'label-next',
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
  const command = undoFromTop(lane, entry.data)
  await vi.waitFor(() => expect(releaseReverse).not.toBeNull())
  expect(phaseAtSubmit).toBe('saving')
  expect(flushingAtSubmit).toBe(true)
  releaseReverse!()
  await expect(command).resolves.toBe(true)
  expect(entry.data.saveStatus).toBe('clean')
})

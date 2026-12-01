// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import { configureReaderHistoryBackend, resetReaderHistoryBackendForTests } from '../../../src/renderer/shared/history/reader-history-backend'
import {
  prepareTopicHistoryUnitReverse,
  prepareTopicNodeMove,
  resetTopicHistoryClientForTests,
  submitPreparedTopicHistoryUnitReverse,
  submitPreparedTopicNodeMove,
  type FrozenTopicNodeMove
} from '../../../src/renderer/shared/history/topic-history-client'
import type {
  TopicHistoryIsolationApi,
  TopicHistorySnapshotResponse,
  TopicHistoryStartResponse,
  TopicHistorySubmitResponse,
  TopicHistoryCancelResponse
} from '../../../src/shared/history/topic-isolation-surface'
import type { LineageNodeMove } from '../../../src/shared/history/lineage-topic-contract'
import type { TopicHistoryIpcUnit } from '../../../src/shared/history/topic-isolation-surface'

const generation = 'w3-gen:1'
const lineageChange: LineageNodeMove = {
  kind: 'node-move',
  workspaceId: 'default',
  folderId: 'graph-b',
  nodeId: 'node-b',
  before: { x: null, y: null },
  after: { x: 12, y: 24 }
}
const submittedRequests: unknown[] = []

function lineageUnit(unitId: string, _version: number): TopicHistoryIpcUnit {
  return {
    unitId,
    domain: 'lineage',
    scopeId: [lineageChange.folderId],
    command: 'node-move',
    forward: { ...lineageChange, before: { x: 12, y: 24 }, after: { x: null, y: null } },
    inverse: { undo: lineageChange, redo: lineageChange }
  }
}

function snapshot(version: number): TopicHistorySnapshotResponse {
  return {
    status: 'active',
    generation,
    version,
    past: [lineageUnit('old', version)],
    future: [],
    currentGeneration: generation,
    currentVersion: version
  }
}

function response(requestId: number, status: 'committed' | 'rejected', version: number): TopicHistorySubmitResponse {
  return {
    generation,
    requestId,
    status,
    ...(status === 'rejected' ? { reason: 'history-version-conflict' } : {
      committedVersion: version,
      settledUnit: {
        unitId: 'old',
        domain: 'lineage',
        scopeId: [lineageChange.folderId],
        command: 'node-move',
        forward: { ...lineageChange, after: { x: 7, y: 9 } },
        inverse: { undo: lineageChange, redo: lineageChange }
      }
    }),
    currentGeneration: generation,
    currentVersion: version
  }
}

function installApi(input: Partial<TopicHistoryIsolationApi> = {}): void {
  const api: TopicHistoryIsolationApi = {
    async start(): Promise<{ ok: true; data: TopicHistoryStartResponse }> {
      return { ok: true, data: { workspaceId: 'default', snapshot: snapshot(1) } }
    },
    async submit(request): Promise<{ ok: true; data: TopicHistorySubmitResponse }> {
      submittedRequests.push(request)
      return { ok: true, data: response(request.request.requestId, 'committed', request.request.requestId) }
    },
    async snapshot(): Promise<{ ok: true; data: TopicHistorySnapshotResponse }> {
      return { ok: true, data: snapshot(1) }
    },
    async cancel(): Promise<{ ok: true; data: TopicHistoryCancelResponse }> {
      return { ok: true, data: { generation: 'g', requestId: 1, status: 'cancelled', currentGeneration: 'g', currentVersion: 0 } }
    },
    async acknowledge(): Promise<{ ok: true; data: { ok: boolean } }> {
      return { ok: true, data: { ok: true } }
    },
    ...input
  }
  window.apiHistoryIsolation = api
}

beforeEach(() => {
  submittedRequests.length = 0
  resetReaderHistoryBackendForTests()
  resetTopicHistoryClientForTests()
  configureReaderHistoryBackend('reader')
  installApi()
})

afterEach(() => {
  resetTopicHistoryClientForTests()
  resetReaderHistoryBackendForTests()
  delete window.apiHistoryIsolation
})

it('节点位移在图链前只冻结业务载荷，不预占请求号', async () => {
  const prepared = await prepareTopicNodeMove(lineageChange, 'graph-1')
  expect(prepared.done).toBe(true)
  if (!prepared.done) return
  const frozen = prepared.prepared as FrozenTopicNodeMove
  expect(frozen.change).toEqual(lineageChange)
  expect('request' in frozen).toBe(false)
  expect('requestId' in frozen).toBe(false)
  await expect(submitPreparedTopicNodeMove(frozen)).resolves.toMatchObject({ done: true })
  expect(submittedRequests[0]).toMatchObject({ generation, request: { requestId: 1 } })
})

it('已提交位移不因快照或确认传输失败丢失业务回执', async () => {
  const prepared = await prepareTopicNodeMove(lineageChange, 'graph-1')
  if (!prepared.done) return
  let snapshotCalls = 0
  let acknowledgeCalls = 0
  window.apiHistoryIsolation!.snapshot = async () => {
    snapshotCalls += 1
    throw new Error('snapshot lost')
  }
  window.apiHistoryIsolation!.acknowledge = async () => {
    acknowledgeCalls += 1
    throw new Error('ack lost')
  }
  window.apiHistoryIsolation!.submit = async (request) => {
    submittedRequests.push(request)
    // start 投影=1；committed currentVersion=2 才会真正触发响应后的权威快照刷新。
    return { ok: true, data: response(request.request.requestId, 'committed', 2) }
  }
  const outcome = await submitPreparedTopicNodeMove(prepared.prepared as FrozenTopicNodeMove)
  expect(outcome).toMatchObject({ done: true, response: { status: 'committed', committedVersion: 2 } })
  expect(snapshotCalls).toBe(1)
  expect(acknowledgeCalls).toBe(1)
})

it('逆向在入图链前冻结身份和版本，请求号提交时才分配', async () => {
  const prepared = await prepareTopicHistoryUnitReverse({
    workspaceId: 'default', domain: 'lineage', scopeId: lineageChange.folderId, direction: 'undo', originInstance: 'graph-1'
  })
  expect(prepared.done).toBe(true)
  if (!prepared.done) return
  expect(prepared.prepared).toMatchObject({
    direction: 'undo', expectedUnitId: 'old', expectedHistoryVersion: 1
  })
  expect('request' in prepared.prepared).toBe(false)
  window.apiHistoryIsolation!.snapshot = async () => { throw new Error('snapshot lost') }
  window.apiHistoryIsolation!.submit = async (request) => {
    submittedRequests.push(request)
    return { ok: true, data: response(request.request.requestId, 'rejected', 2) }
  }
  const outcome = await submitPreparedTopicHistoryUnitReverse(prepared.prepared)
  expect(outcome).toMatchObject({ done: false, reason: 'rejected' })
  expect(submittedRequests[0]).toMatchObject({
    request: { direction: 'undo', expectedUnitId: 'old', expectedHistoryVersion: 1, requestId: 1 }
  })
})

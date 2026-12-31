// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import { configureReaderHistoryBackend, resetReaderHistoryBackendForTests } from '../../../src/renderer/shared/history/reader-history-backend'
import {
  prepareTopicHistoryUnitReverse,
  resetTopicHistoryClientForTests,
  submitPreparedTopicHistoryUnitReverse
} from '../../../src/renderer/shared/history/topic-history-client'
import type {
  TopicHistoryIsolationApi,
  TopicHistorySnapshotResponse,
  TopicHistoryStartResponse,
  TopicHistorySubmitResponse,
  TopicHistoryCancelResponse
} from '../../../src/shared/history/topic-isolation-surface'
import type { TopicHistoryIpcUnit } from '../../../src/shared/history/topic-isolation-surface'
// [T6.3-B 旧合约接线] mock 桥不设主端核；renderer 半按固定图夹显式安装已核来源。
import { resetFixtureFolder, installFixtureFolder } from '../../utils/renderer-fixture-folder'

const generation = 'w3-gen:1'
const FOLDER_B = 'graph-b'
/** [批四 C14] node-move builder 两专例与 lineageChange 样本已随 W3 node-move
 *  专链退役删除；本件只留逆向冻结身份/版本/迟占号语义例（载荷=保留成员
 *  edge-label，批二已换）。 */
const edgeLabelUnitForward = {
  kind: 'edge-label', workspaceId: 'default', folderId: FOLDER_B, edgeId: 'edge-b',
  expected: { id: 'edge-b', fromNode: 'node-a', toNode: 'node-b', label: '原边名', dashed: false, color: '#1e3a8a', via: null, fromAnchor: null, toAnchor: null },
  label: '改新名'
}
const submittedRequests: unknown[] = []

function lineageUnit(unitId: string, _version: number): TopicHistoryIpcUnit {
  return {
    unitId,
    domain: 'lineage',
    scopeId: [FOLDER_B],
    command: 'edge-label',
    forward: edgeLabelUnitForward,
    inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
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
      settledUnit: lineageUnit('old', version)
    }),
    currentGeneration: generation,
    currentVersion: version
  }
}

function installApi(input: Partial<TopicHistoryIsolationApi> = {}): void {
  const api: TopicHistoryIsolationApi = {
    async start(): Promise<{ ok: true; data: TopicHistoryStartResponse }> {
      return { ok: true, data: { workspaceId: 'default', acknowledgedRequestId: 0, snapshot: snapshot(1) } }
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
  installFixtureFolder('default', generation, FOLDER_B)
})

afterEach(() => {
  resetTopicHistoryClientForTests()
  resetReaderHistoryBackendForTests()
  resetFixtureFolder()
  delete window.apiHistoryIsolation
})

it('逆向在入图链前冻结身份和版本，请求号提交时才分配', async () => {
  const prepared = await prepareTopicHistoryUnitReverse({
    workspaceId: 'default', domain: 'lineage', scopeId: FOLDER_B, direction: 'undo', originInstance: 'graph-1'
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

it('已提交逆向不因快照或确认传输失败丢失业务回执', async () => {
  const prepared = await prepareTopicHistoryUnitReverse({
    workspaceId: 'default', domain: 'lineage', scopeId: FOLDER_B, direction: 'undo', originInstance: 'graph-1'
  })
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
  const outcome = await submitPreparedTopicHistoryUnitReverse(prepared.prepared)
  expect(outcome).toMatchObject({ done: true, response: { status: 'committed', committedVersion: 2 } })
  expect(snapshotCalls).toBe(1)
  expect(acknowledgeCalls).toBe(1)
})

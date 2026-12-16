// @vitest-environment jsdom
import { installCommandFolder } from './folder-command-fixture'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'

vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
vi.mock('../../../src/renderer/features/lineage/LineagePageBody', () => ({ LineagePageBody: () => null }))
makeApiStub({
  lineage: { graph: vi.fn(), patchNode: vi.fn() },
  folders: { list: vi.fn(async () => ({ ok: true, data: [] })) }
})

import { LineagePage } from '../../../src/renderer/features/lineage/LineagePage'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { lineageGlobalHistoryPort } from '../../../src/renderer/features/lineage/lineage-global-history-port'
import {
  configureReaderHistoryBackend,
  resetReaderHistoryBackendForTests,
  setReaderHistoryWorkspaceId
} from '../../../src/renderer/shared/history/reader-history-backend'
import { prepareTopicHistoryUnitReverse, resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { readTopicReverseTop } from '../../../src/renderer/shared/history/topic-reverse-top'
import {
  topicHistoryResponseSchema,
  topicHistorySnapshotSchema
} from '../../../src/shared/history/topic-isolation-surface'

const generation = 'page-admission:1'
const submitted: number[] = []

function installApi(): void {
  // [批二 C16] 载荷样本换保留成员 edge-label（mock 桥件只需 schema 合法——真实
  // 成员信封形状：forward=冻结业务形状+新名，inverse=pending 由 main 结算面重建）
  const unit = {
    unitId: 'label', domain: 'lineage' as const, scopeId: ['__main__'], command: 'edge-label',
    forward: {
      kind: 'edge-label', workspaceId: 'default', folderId: '__main__', edgeId: 'e-a',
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
      submitted.push(req.request.requestId)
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
    cancel: async () => ({ ok: true as const, data: { generation: 'g', requestId: 1, status: 'cancelled' as const, currentGeneration: 'g', currentVersion: 0 } }),
  }
}

function resetGraph(): void {
  useLineageStore.setState({
    nodes: [{
      id: 'n', paperId: 'p', title: '图卡', year: 2026, month: 1, slot: 0,
      folderId: '__main__', x: 3, y: 4, createdAt: '', updatedAt: ''
    }],
    folderId: '__main__', status: 'ready', queue: [], undoStack: [], redoStack: [],
    saveStatus: 'clean', lastWriteError: null, lastWriteErrorSource: null,
    flushing: false, inflight: null, unfinalized: false, editRevision: 0
  })
}

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
let root: Root | null = null
let host: HTMLDivElement | null = null

async function mountPage(): Promise<void> {
  installCommandFolder('default', generation, '__main__')
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => { root?.render(<LineagePage />) })
}

async function unmountPage(): Promise<void> {
  await act(async () => { root?.unmount() })
  host?.remove()
  root = null
  host = null
}

beforeEach(() => {
  submitted.length = 0
  resetReaderHistoryBackendForTests()
  resetTopicHistoryClientForTests()
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('default')
  installApi()
  resetGraph()
})

afterEach(async () => {
  if (root !== null) await unmountPage()
  resetTopicHistoryClientForTests()
  resetReaderHistoryBackendForTests()
  delete window.apiHistoryIsolation
})

/** [批二 T5] runGlobalHistory 图分支三段的真实入口同径封装：未决核账门→读顶→
 *  prepare 冻结身份→store.isolationHistoryFromTop。 */
async function undoFromTop(): Promise<boolean> {
  const reconciled = await lineageGlobalHistoryPort.reconcileUnresolved('undo')
  if (reconciled !== null) return reconciled
  const s = useLineageStore.getState()
  const identity = { folderId: s.folderId, sessionGeneration: s.sessionGeneration, invalidationEpoch: s.invalidationEpoch }
  const top = await readTopicReverseTop('undo')
  if (!top.done) return false
  const prepared = await prepareTopicHistoryUnitReverse({ workspaceId: 'default', domain: 'lineage', scopeId: identity.folderId, direction: 'undo', originInstance: String(identity.sessionGeneration), top: top.top })
  if (!prepared.done) return false
  return useLineageStore.getState().isolationHistoryFromTop(prepared.prepared, identity)
}

it('离开脉络页后隔离逆向零派发，回到页面后恢复准入', async () => {
  await mountPage()
  await unmountPage()
  await expect(undoFromTop()).resolves.toBe(false)
  expect(submitted).toEqual([])

  await mountPage()
  await expect(undoFromTop()).resolves.toBe(true)
  expect(submitted).toEqual([1])
})

// @vitest-environment jsdom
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
import {
  configureReaderHistoryBackend,
  resetReaderHistoryBackendForTests,
  setReaderHistoryWorkspaceId
} from '../../../src/renderer/shared/history/reader-history-backend'
import { resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import {
  topicHistoryResponseSchema,
  topicHistorySnapshotSchema
} from '../../../src/shared/history/topic-isolation-surface'

const generation = 'page-admission:1'
const submitted: number[] = []

function installApi(): void {
  const unit = {
    unitId: 'move', domain: 'lineage' as const, scopeId: ['__main__'], command: 'node-move',
    forward: {
      kind: 'node-move', workspaceId: 'default', folderId: '__main__', nodeId: 'n',
      before: { x: 1, y: 2 }, after: { x: 3, y: 4 }
    },
    inverse: {
      undo: {
        kind: 'node-move', workspaceId: 'default', folderId: '__main__', nodeId: 'n',
        before: { x: 3, y: 4 }, after: { x: 1, y: 2 }
      },
      redo: {
        kind: 'node-move', workspaceId: 'default', folderId: '__main__', nodeId: 'n',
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

it('离开脉络页后隔离逆向零派发，回到页面后恢复准入', async () => {
  await mountPage()
  await unmountPage()
  await expect(useLineageStore.getState().isolationHistory('undo')).resolves.toBe(false)
  expect(submitted).toEqual([])

  await mountPage()
  await expect(useLineageStore.getState().isolationHistory('undo')).resolves.toBe(true)
  expect(submitted).toEqual([1])
})

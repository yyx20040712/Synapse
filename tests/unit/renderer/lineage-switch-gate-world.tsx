/**
 * [W12-E2 01 批中性拆件] lineage-switch-gate 世界件——原单件的共享夹具迁驻
 * （桥桩/图桩/finalize 助手/挂载与 picker 交互助手/前后钩子体）。断言与行为
 * 零改动：原件七个 describe 全部留驻，仅经本世界取夹具（host 为 export let
 * 活绑定读面；写面只在 mount/unmount）。 HISTORY_ISOLATION_BUILD 的模块桩由
 * 各测试文件自持（vi.mock 文件本地作用域——vitest 提升到测试文件全部 import
 * 之前，本世界内组件加载同获该桩）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { expect, vi } from 'vitest'
import { makeApiStub, stubApiEvents, toastStoreSpy } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'

export const stubApi = makeApiStub({
  lineage: { graph: vi.fn(), patchNode: vi.fn(), upsertEdge: vi.fn(), removeEdge: vi.fn() },
  folders: { list: vi.fn() },
  notes: { get: vi.fn() },
  reader: { listAnnotations: vi.fn() },
  ai_sensor: { listByPaper: vi.fn() },
  library: { detail: vi.fn(() => Promise.reject(new Error('library.detail: 侧栏接缝面未桩接'))) }
})
stubApiEvents({
  onFoldersChanged: vi.fn(() => () => undefined)
})

import { NavGraphPicker } from '../../../src/renderer/features/lineage/nav-graph-picker'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import {
  configureReaderHistoryBackend,
  setReaderHistoryWorkspaceId
} from '../../../src/renderer/shared/history/reader-history-backend'
import { resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { resetTopicFinalizeIntentsForTests } from '../../../src/renderer/shared/history/topic-finalize-intent-registry'
import { resetTopicFinalizeCoordinatorForTests, runTopicGlobalFinalize } from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { closeFinalizeIoWorlds, installCommentWriteGate, setupFinalizeIoWorld, startRealCommentWrite } from '../../utils/w11-t-finalize-io'
import { resetCommentIsolationForTests } from '../../../src/renderer/features/reader/interact/annotation-comment-isolation'
import { topicHistorySnapshotSchema } from '../../../src/shared/history/topic-isolation-surface'
import type { LineageNode } from '../../../src/shared/models/lineage'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const generation = 'w6-lineage-gate:1'
let bridgeVersion = 0

function installBridge(): void {
  bridgeVersion = 0
  const snapshotOf = (version: number) =>
    topicHistorySnapshotSchema.parse({
      status: 'active', generation, version, past: [], future: [],
      currentGeneration: generation, currentVersion: version
    })
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true as const, data: { workspaceId: 'default', acknowledgedRequestId: 0, snapshot: snapshotOf(bridgeVersion) } }),
    submit: async () => {
      bridgeVersion += 1
      return { ok: true as const, data: { generation, requestId: 1, status: 'committed', committedVersion: bridgeVersion, currentGeneration: generation, currentVersion: bridgeVersion } }
    },
    snapshot: async () => ({ ok: true as const, data: snapshotOf(bridgeVersion) }),
    acknowledge: async () => ({ ok: true as const, data: { ok: true } }),
    cancel: async () => ({ ok: true as const, data: { generation, requestId: 1, status: 'cancelled' as const, currentGeneration: generation, currentVersion: 0 } })
  } as unknown as NonNullable<typeof window.apiHistoryIsolation>
}

export function node(id: string, patch: Partial<LineageNode> = {}): LineageNode {
  return {
    id,
    paperId: `paper-${id}`,
    title: `节点${id}`,
    year: 2021,
    x: null,
    y: null,
    month: 9,
    slot: 0,
    folderId: '__main__',
    createdAt: 't',
    updatedAt: 't',
    ...patch
  }
}

/** 三节点链（主图内容——投影仍显示的文本锚=「扩散模型起点」） */
export function chainGraph() {
  return {
    ok: true as const,
    data: {
      nodes: [node('A', { title: '扩散模型起点' }), node('B', { paperId: null, title: '主题分组' })],
      edges: []
    }
  }
}

export async function finalizeSuccessfully(): Promise<void> {
  useReaderStore.setState((s) => ({
    tabs: { ...s.tabs, 'p-lineage-gate': makeTab('p-lineage-gate', { instanceId: 'i1', editRevision: 0, unfinalized: true } as never) },
    order: [...s.order, 'p-lineage-gate'],
    activeId: 'p-lineage-gate'
  }))
  const outcome = await runTopicGlobalFinalize()
  expect(outcome.outcome).toBe('success')
}

export async function finalizeFailed(): Promise<void> {
  // [W11-T 回炉 B1] 真实 coordinator＋SQLite 世界：目标行真库触发器拒一次——真实
  // 写事务中止→协调器真实终态失败回执（失败凭据→dirty/收口凭据）
  const world = setupFinalizeIoWorld()
  const target = world.seedCommentTarget('p-lineage-gate', { instanceId: 'i1', editRevision: 0 })
  const gate = installCommentWriteGate({ rejectOnceFor: { paperId: 'p-lineage-gate', annotationId: target.id } })
  const write = startRealCommentWrite('p-lineage-gate', 'W6b 失败批注正文')
  const result = (await write) as { ok: boolean }
  expect(result.ok, '前提：真实写一次被拒（真实终态失败）').toBe(false)
  expect(gate.requests()).toHaveLength(1)
  // 真实协调器终态（合成回执替代=delegateRaw 缺席即红）
  expect(gate.delegateRaw()?.data).toMatchObject({ status: 'failed' })
  const outcome = await runTopicGlobalFinalize()
  expect(outcome.outcome).toBe('failed')
}

let root: Root | null = null
export let host: HTMLDivElement | null = null

export async function mount(element: JSX.Element): Promise<void> {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => {
    root?.render(element)
  })
}

export async function unmount(): Promise<void> {
  await act(async () => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
}

export const flush = async (turns = 8): Promise<void> => {
  for (let i = 0; i < turns; i += 1) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

export const graphCalls = (): Array<{ folderId: string }> =>
  stubApi.lineage.graph.mock.calls.map((c) => c[0] as { folderId: string })

/** picker 独立挂载（nav-graph-picker 既有测试同型） */
export async function renderPicker(): Promise<void> {
  await mount(<NavGraphPicker />)
  await flush(4)
}

function pickerButton(): HTMLButtonElement {
  const el = host?.querySelector('[data-testid="lineage-nav-graph"]')
  if (el === null || el === undefined) throw new Error('picker 按钮未渲染')
  return el as HTMLButtonElement
}

export async function openMenu(): Promise<void> {
  await act(async () => {
    pickerButton().dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  await flush(2)
}

export async function pickFolder(id: string): Promise<void> {
  const el = host?.querySelector(`[data-testid="lineage-nav-graph-menu"] [data-folder-id="${id}"]`)
  if (el === null || el === undefined) throw new Error(`picker 选项未渲染：${id}`)
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  await flush(4)
}

export function scopeTo(folderId: string | undefined): void {
  useLibraryStore.setState({
    query: { sort: 'added_desc', offset: 0, limit: 50, ...(folderId !== undefined ? { folderScope: { kind: 'folder' as const, folderId } } : {}) }
  })
}

/** 原 lineage-switch-gate.test.ts beforeEach 体（逐行保留）。 */
export function setupWorld(): void {
  vi.clearAllMocks()
  stubApi.folders.list.mockReset()
  stubApi.lineage.graph.mockReset()
  stubApi.notes.get.mockReset()
  stubApi.reader.listAnnotations.mockReset()
  stubApi.ai_sensor.listByPaper.mockReset()
  stubApi.folders.list.mockImplementation(async () => ({
    ok: true as const,
    data: [
      { id: '__main__', name: '主图', position: 0, paperCount: 0 },
      { id: 'f-x', name: '测试图乙', position: 1, paperCount: 0 },
      { id: 'f-y', name: '测试图丙', position: 2, paperCount: 0 }
    ]
  }))
  stubApi.lineage.graph.mockResolvedValue({ ok: true, data: { nodes: [], edges: [], paperMetrics: {}, lineTypes: [], pubNos: {} } })
  stubApi.lineage.removeEdge.mockResolvedValue({ ok: true, data: { ok: true } })
  stubApi.notes.get.mockResolvedValue({ ok: true, data: null })
  stubApi.reader.listAnnotations.mockResolvedValue({ ok: true, data: [] })
  stubApi.ai_sensor.listByPaper.mockResolvedValue({ ok: true, data: [] })
  resetTabLanes()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  resetLineageSessionsForTests()
  // [W11-T] 真实失败回执的失败凭据按篇键持久（R3 语义）——用例间清真实写链状态
  resetCommentIsolationForTests()
  resetTopicHistoryClientForTests()
  resetTopicFinalizeIntentsForTests()
  resetTopicFinalizeCoordinatorForTests()
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('default')
  installBridge()
  // 裁决 13：blocked 判定前提=课题有可定稿对象——seed 一个 reader tab
  useReaderStore.setState((s) => ({
    tabs: { ...s.tabs, 'p-lin-base': makeTab('p-lin-base', { instanceId: 'i1', editRevision: 0 } as never) },
    order: [...s.order, 'p-lin-base'],
    activeId: 'p-lin-base'
  }))
  useLineageStore.setState({
    nodes: [],
    edges: [],
    floatingNotes: [],
    status: 'loading',
    error: null,
    folderId: '__main__',
    saveStatus: 'clean',
    lastWriteError: null,
    needsReload: false,
    queue: [],
    flushing: false,
    inflight: null,
    undoStack: [],
    redoStack: []
  })
  useLineageViewStore.setState({ mode: 'browse', focusSet: [], navCollapsed: false, navWidth: 208, navScrollTarget: null, activeFrameKey: null })
  useLibraryStore.setState({ query: { sort: 'added_desc', offset: 0, limit: 50 } })
  toastStoreSpy.mockClear()
}

/** 原 afterEach 体（逐行保留）。 */
export async function teardownWorld(): Promise<void> {
  if (root !== null) await unmount()
  closeFinalizeIoWorlds()
  resetLineageSessionsForTests()
  resetTopicHistoryClientForTests()
  resetTopicFinalizeIntentsForTests()
  resetTopicFinalizeCoordinatorForTests()
  configureReaderHistoryBackend('off')
  delete window.apiHistoryIsolation
}

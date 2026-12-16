// @vitest-environment jsdom
/**
 * [回炉 W-B2·R-W2 / 设计稿 §2.5 #30/#32/#33、§8.1、§8.3「离场 flush-first」「返回不双取」]
 * LineagePage 挂载效应的目标 folder 同步策略（flush-first 语义迁移）：
 * - 目标=当前 ∧ ready ∧ needsReload=0 → 零 graph IPC，不论图是否为空（只有悬浮笔记的图也是
 *   ready 会话——「ready 空图挂载重取」例外退役）；
 * - 目标≠当前 → setFolder(target)：离场会话 flush-first（不以 IO 状态阻切——「非 clean 时跳过
 *   目标 folder 同步」的 saving 禁切残留退役），目标会话取数裁决交 registry。
 * 既有同图跳过的互斥守卫见 lineage-b2-remount-refetch.test.tsx。always-active。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LineageEdge, LineageNode } from '../../../src/shared/models/lineage'
import { makeApiStub, stubApiEvents } from '../../utils/api-client-mock'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'

const stubApi = makeApiStub({
  lineage: { graph: vi.fn(), patchNode: vi.fn(), upsertEdge: vi.fn(), removeEdge: vi.fn() },
  folders: { list: vi.fn() }
})
stubApiEvents({
  onFoldersChanged: vi.fn(() => () => undefined)
})

import { LineagePage } from '../../../src/renderer/features/lineage/LineagePage'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH } from '../../../src/renderer/app/topic-finalize/switch-gate'
import {
  isCurrentFinalized,
  resetTopicFinalizeCoordinatorForTests,
  runTopicGlobalFinalize
} from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { configureReaderHistoryBackend, resetReaderHistoryBackendForTests } from '../../../src/renderer/shared/history/reader-history-backend'
import { toastStoreSpy } from '../../utils/api-client-mock'

/** [W12-E3 批01b·D1=A 门族] 真桥（committed 随版本推进——lineage-switch-gate-world 同型）
 *  与凭证建立：目标图先物化（捕获集内——01a §7.2 边界）→真桥→定稿终态成功且
 *  isCurrentFinalized() 真。门后 dirty/saving 样本=夹具注入不改修订（F6 先例——
 *  非真实用户路径，真实编辑推进修订会使凭证失配被拦）。 */
function installGateBridge(): void {
  const generation = 'mount-flush-gate:1'
  let version = 0
  const snapOf = (v: number) =>
    ({ status: 'active', generation, version: v, past: [], future: [], currentGeneration: generation, currentVersion: v })
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true as const, data: { workspaceId: 'default', acknowledgedRequestId: 0, snapshot: snapOf(version) } }),
    submit: async () => {
      version += 1
      return { ok: true as const, data: { generation, requestId: 1, status: 'committed', committedVersion: version, currentGeneration: generation, currentVersion: version } }
    },
    snapshot: async () => ({ ok: true as const, data: snapOf(version) }),
    acknowledge: async () => ({ ok: true as const, data: { ok: true } }),
    cancel: async () => ({ ok: true as const, data: { generation, requestId: 1, status: 'cancelled' as const, currentGeneration: generation, currentVersion: 0 } })
  } as unknown as NonNullable<typeof window.apiHistoryIsolation>
}
async function establishCredential(): Promise<void> {
  lineageRegistry.ensure('f-x')
  installGateBridge()
  configureReaderHistoryBackend('reader')
  resetTopicHistoryClientForTests()
  const outcome = await runTopicGlobalFinalize()
  expect(outcome.outcome, '前提：真实定稿终态成功').toBe('success')
  expect(isCurrentFinalized(), '分层验证：封口回显后凭证谓词为真').toBe(true)
}

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

function node(id: string, patch: Partial<Pick<LineageNode, 'year' | 'month' | 'slot' | 'x' | 'y' | 'paperId' | 'title' | 'folderId'>> = {}): LineageNode {
  return {
    id,
    paperId: patch.paperId !== undefined ? patch.paperId : `paper-${id}`,
    title: patch.title ?? `节点${id}`,
    year: patch.year ?? 2021,
    x: patch.x ?? null,
    y: patch.y ?? null,
    month: patch.month ?? 9,
    slot: patch.slot ?? 0,
    folderId: patch.folderId ?? '__main__',
    createdAt: 't',
    updatedAt: 't'
  }
}

function edge(from: string, to: string): LineageEdge {
  return { id: `e-${from}-${to}`, fromNode: from, toNode: to, label: '', dashed: false, color: '#1e1e1e', createdAt: 't', updatedAt: 't' }
}

/** 三节点链：A→B→C——真实文本断言锚=「扩散模型起点」 */
function chain(): { nodes: LineageNode[]; edges: LineageEdge[] } {
  return {
    nodes: [
      node('A', { title: '扩散模型起点' }),
      node('B', { paperId: null, title: '主题分组' }),
      node('C', { title: '最新进展' })
    ],
    edges: [edge('A', 'B'), edge('B', 'C')]
  }
}

let root: Root | null = null
let host: HTMLDivElement | null = null

function mount(): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root?.render(<LineagePage />)
  })
}
function unmount(): void {
  act(() => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
}
const flush = async (turns = 8): Promise<void> => {
  for (let i = 0; i < turns; i += 1) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}
const graphCalls = (): Array<{ folderId: string }> => stubApi.lineage.graph.mock.calls.map((c) => c[0] as { folderId: string })
const state = () => useLineageStore.getState()

beforeEach(() => {
  vi.clearAllMocks()
  stubApi.lineage.graph.mockReset()
  stubApi.lineage.patchNode.mockReset()
  stubApi.folders.list.mockResolvedValue({
    ok: true,
    data: [
      { id: '__main__', name: '主图', position: 0, paperCount: 0 },
      { id: 'f-x', name: '测试图乙', position: 1, paperCount: 0 }
    ]
  })
  stubApi.lineage.patchNode.mockImplementation(async (req: Partial<LineageNode>) => ({ ok: true, data: { ...node(String(req.id)), ...req, updatedAt: 'server' } }))
  // 模块级 store 跨用例存留：显式复位（lineage-timeline-page.test.tsx 配方同族）
  resetLineageSessionsForTests()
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
  resetTopicFinalizeCoordinatorForTests()
  resetTopicHistoryClientForTests()
  resetLineageSessionsForTests()
})

afterEach(() => {
  if (root !== null) unmount()
  delete window.apiHistoryIsolation
  resetLineageSessionsForTests()
  resetTopicHistoryClientForTests()
  resetTopicFinalizeCoordinatorForTests()
  resetReaderHistoryBackendForTests()
})

describe('目标=当前 ∧ ready ∧ needsReload=0：零 graph IPC（不论图是否为空）', () => {
  it('ready 空图（无节点无边无笔记）同图返回：零 graph IPC，画布照常渲染（[B5 §3.5] 空态文案已删——任务书 §11 漏列件，最小翻转）', async () => {
    stubApi.lineage.graph.mockResolvedValue({ ok: true, data: { nodes: [], edges: [] } })
    mount()
    await flush()
    expect(stubApi.lineage.graph).toHaveBeenCalledTimes(1) // 前提自证：首次挂载取数一次
    expect(state().status).toBe('ready')
    unmount()
    stubApi.lineage.graph.mockClear()
    mount()
    await flush()
    expect(graphCalls(), 'ready 空图=既有会话，返回不双取（§8.3）').toEqual([])
    expect(host?.querySelector('.tl-content'), '空图画布在场（「暂无脉络图」随 B5 §3.5 删除）').not.toBeNull()
    expect(host?.textContent).not.toContain('暂无脉络图')
  })

  it('只有悬浮笔记的 ready 图同图返回：零 graph IPC，笔记真实文本仍渲染', async () => {
    stubApi.lineage.graph.mockResolvedValue({
      ok: true,
      data: { nodes: [], edges: [], floatingNotes: [{ id: 'fn-only', folderId: '__main__', x: 100, y: 100, content: '空图幸存笔记', createdAt: 't0', updatedAt: 't0' }] }
    })
    mount()
    await flush()
    expect(stubApi.lineage.graph).toHaveBeenCalledTimes(1)
    expect(host?.textContent).toContain('空图幸存笔记')
    unmount()
    stubApi.lineage.graph.mockClear()
    mount()
    await flush()
    expect(graphCalls(), '只有笔记的图也是 ready 会话——不双取').toEqual([])
    expect(host?.textContent).toContain('空图幸存笔记')
  })

  it('会话有未落定写（Q=1）且 ready ∧ needsReload=0：同图返回同样零 graph IPC，暂存写原样保留', async () => {
    stubApi.lineage.graph.mockResolvedValue({ ok: true, data: chain() })
    mount()
    await flush()
    unmount()
    act(() => {
      state().moveNode('C', 5, 5)
    })
    expect(state().queue).toHaveLength(1) // 前提：IO 非 clean（dirty 会话）
    stubApi.lineage.graph.mockClear()
    mount()
    await flush()
    expect(graphCalls()).toEqual([])
    expect(state().queue).toHaveLength(1) // 暂存写不丢、不被挂载同步触发落库
    expect(stubApi.lineage.patchNode).not.toHaveBeenCalled()
    expect(host?.textContent).toContain('扩散模型起点')
    await act(async () => {
      await state().save() // 用例自清：暂存写落库，不向后续用例泄漏待写
    })
  })
})

describe('目标≠当前：setFolder(target)——离场 flush-first，不以 IO 状态阻切', () => {
  function scopeToTestFolder(): void {
    useLibraryStore.setState({ query: { sort: 'added_desc', offset: 0, limit: 50, folderScope: { kind: 'folder', folderId: 'f-x' } } })
  }

  it('离场会话 dirty（Q=1）：无凭证挂载被拦（保原图与暂存、零目标读）；真凭证重挂即同步目标图——离场写 flush-first 发出、活动会话=目标', async () => {
    stubApi.lineage.graph.mockResolvedValue({ ok: true, data: chain() })
    mount()
    await flush()
    unmount()
    act(() => {
      state().moveNode('C', 5, 5)
    })
    expect(state().saveStatus).toBe('dirty')
    // ── 无凭证负格：首次异图挂载先拒、原图/入口还在 ──
    scopeToTestFolder()
    const callsAtBlock = stubApi.lineage.graph.mock.calls.length
    mount()
    await flush()
    expect(state().folderId, '门拦：setFolder 零调用').toBe('__main__')
    expect(graphCalls().slice(callsAtBlock), '零目标图读（目标图不取数）').toEqual([])
    expect(state().queue, '暂存写保留').toHaveLength(1)
    expect(host?.textContent, '原图投影仍在').toContain('扩散模型起点')
    expect(toastStoreSpy).toHaveBeenCalledTimes(1)
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH, 'info')
    unmount()
    // ── 真凭证正格：重挂激活 ──
    await establishCredential()
    stubApi.lineage.graph.mockClear()
    stubApi.lineage.patchNode.mockClear() // 只计本次挂载触发的落库（定稿收口已清 Q）
    act(() => {
      lineageRegistry.update('__main__', { queue: [{ kind: 'patch-node', id: 'C', patch: { x: 5, y: 5 } }], saveStatus: 'dirty' }) // F6 夹具注入（不改修订——非用户路径）
    })
    mount()
    await flush()
    expect(state().folderId, '凭证放行——目标 folder 照常同步（§8.1 步骤 3/4）').toBe('f-x')
    expect(graphCalls().at(-1)).toEqual({ folderId: 'f-x' })
    expect(stubApi.lineage.patchNode).toHaveBeenCalledTimes(1) // 离场会话 flush-first（§8.3）
    expect(stubApi.lineage.patchNode.mock.calls[0]![0]).toMatchObject({ id: 'C' })
    expect(lineageRegistry.entry('__main__')?.data.queue).toEqual([])
    expect(host?.textContent).toContain('扩散模型起点')
  })

  it('离场会话 saving（写 IPC 在途）：无凭证挂载先拦；真凭证重挂即切到目标图（flush-first 挂起，不等回执）', async () => {
    stubApi.lineage.graph.mockResolvedValue({ ok: true, data: chain() })
    mount()
    await flush()
    unmount()
    let release!: (v: { ok: true; data: LineageNode }) => void
    stubApi.lineage.patchNode.mockImplementation(() => new Promise((r) => { release = r }))
    act(() => {
      state().moveNode('C', 5, 5)
      void state().save()
    })
    await flush(2)
    expect(state().saveStatus).toBe('saving') // 前提：写 IPC 在途
    // ── 无凭证负格 ──
    scopeToTestFolder()
    const callsAtBlock = stubApi.lineage.graph.mock.calls.length
    mount()
    await flush()
    expect(state().folderId, '门拦：留原图').toBe('__main__')
    expect(graphCalls().slice(callsAtBlock)).toEqual([])
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH, 'info')
    unmount()
    release({ ok: true, data: { ...node('C'), x: 5, y: 5, updatedAt: 'server' } }) // 用例自清：在途回执放行（不向定稿收口泄漏挂起）
    await flush()
    // ── 真凭证正格：独立扣放在途样本，门后先切、离场回执后到不串 ──
    await establishCredential()
    stubApi.lineage.graph.mockClear()
    stubApi.lineage.patchNode.mockImplementation(() => new Promise((r) => { release = r })) // 重新扣放在途
    act(() => {
      lineageRegistry.update('__main__', { queue: [{ kind: 'patch-node', id: 'C', patch: { x: 5, y: 5 } }], saveStatus: 'dirty' }) // F6 夹具注入（不改修订——非用户路径）
      void state().save()
    })
    await flush(2)
    expect(state().saveStatus).toBe('saving') // 前提：门后在途写扣住（F6 注入队列走真实写链）
    scopeToTestFolder()
    mount()
    await flush()
    expect(state().folderId, '凭证放行——saving 不阻切（§2.5 #32「不由 saving 阻切」）').toBe('f-x')
    expect(graphCalls().at(-1)).toEqual({ folderId: 'f-x' })
    release({ ok: true, data: { ...node('C'), x: 5, y: 5, updatedAt: 'server' } })
    await flush()
    expect(lineageRegistry.entry('__main__')?.data.saveStatus).toBe('clean') // 离场回执后到只写挂起会话
  })
})

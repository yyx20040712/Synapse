// @vitest-environment jsdom
/**
 * [回炉 W-B2c / 设计稿 §2.5 #10a/#34/#39、§8.3「返回不双取」；io-phase-inventory §12]
 * [Task 4 T4] 恢复待令会话（restoredAwaitingCommand）随磁盘恢复域退役：本文件改锁普通
 * 就绪会话在脉络页挂载／返回时的取数裁决与真实文本渲染——正常重挂零 keyed 读（ready
 * 同图且无 needsReload）、含待写（Q=1）挂载同样零读且待写原样保留、needsReload 置位
 * 时挂载单飞和解恰一次、显式同图重选（setFolder 同值）和解恰一次（#34 显式返回路径）。
 * - 回归点：W-B2·R-W2 删除「非 clean 会话挂载不同步目标图」的早退后，挂载效应对同图
 *   ready 会话走 syncActiveSession 零 graph IPC 分支；needsReload 置位才交 setFolder 裁决。
 * - 对照（非 ready / needsReload 的普通会话挂载仍和解）=既有 lineage-b2-remount-refetch.test.tsx
 *   「needsReload=true 同图挂载仍重取」，本文件不重复。
 * mock 面申报：makeApiStub（api/client 展开型）+apiEvents.onFoldersChanged（use-lineage-graph-name
 * 订阅面）。always-active。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FloatingNote, LineageNode } from '../../../src/shared/models/lineage'
import type { WriteAction } from '@shared/models/lineage-edit'
import { makeApiStub, stubApiEvents } from '../../utils/api-client-mock'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
// [T6.1 局部夹具] 已核夹造数单点（folder-scope-fixture——不另设默认值）
import { makeFolderContext } from './folder-scope-fixture'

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

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const NAMES = ['一', '二', '三', '四', '五', '六']
/** 库态笔记正文与会话驻留笔记正文（同一条笔记 fn——本地图与库态在此分叉） */
const DB_TEXT = '库态正文——权威重取才覆盖'
const COPY_TEXT = '本地图正文——会话驻留文本'

function node(id: string, patch: { x?: number | null; y?: number | null } = {}): LineageNode {
  return {
    id,
    paperId: `paper-${id}`,
    title: `节点${id}`,
    year: 2021,
    x: patch.x ?? null,
    y: patch.y ?? null,
    month: 9,
    slot: 0,
    folderId: '__main__',
    createdAt: 't',
    updatedAt: 't'
  }
}

function note(id: string, content: string): FloatingNote {
  return { id, folderId: '__main__', x: 100, y: 100, content, createdAt: 't0', updatedAt: 't0' }
}

/** 库态回包（graph 单读形） */
function dbGraph(): { ok: true; data: Record<string, unknown> } {
  return {
    ok: true,
    data: {
      nodes: [node('A')],
      edges: [],
      paperMetrics: {},
      pubNos: {},
      tagNames: {},
      lineTypeNames: NAMES,
      floatingNotes: [note('fn', DB_TEXT)]
    }
  }
}

/** 普通就绪会话的本地图四面＋可选待写队列与待和解位 */
function seedReady(queue: WriteAction[] = [], needsReload = false): void {
  useLineageStore.setState({
    nodes: [node('A', { x: 100, y: 100 })],
    edges: [],
    lineTypeNames: NAMES,
    floatingNotes: [note('fn', COPY_TEXT)],
    status: 'ready',
    error: null,
    saveStatus: queue.length > 0 ? 'dirty' : 'clean',
    needsReload,
    queue,
    flushing: false,
    inflight: null
  })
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
/** keyed 读的调用实参序列（期望形如 [{ folderId: '__main__' }]） */
const graphCalls = (): unknown[] => stubApi.lineage.graph.mock.calls.map((c) => c[0])
const state = () => useLineageStore.getState()

beforeEach(() => {
  vi.clearAllMocks()
  stubApi.lineage.graph.mockReset()
  stubApi.lineage.graph.mockResolvedValue(dbGraph())
  stubApi.lineage.patchNode.mockReset()
  stubApi.lineage.patchNode.mockImplementation(async (req: Partial<LineageNode> & { id: string }) => ({
    ok: true,
    data: { ...node(String(req.id)), ...req, updatedAt: 'server' }
  }))
  stubApi.folders.list.mockResolvedValue({
    ok: true,
    data: [{ id: '__main__', name: '主图', position: 0, paperCount: 0 }]
  })
  // 模块级 store 跨用例存留：显式复位（lineage-page-mount-flush-first.test.tsx 配方同族）
  resetLineageSessionsForTests()
  useLineageStore.setState({
    nodes: [node('A')],
    edges: [],
    floatingNotes: [],
    status: 'ready',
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
  useLineageViewStore.setState({ focusSet: [], navCollapsed: false, navWidth: 208, navScrollTarget: null, activeFrameKey: null })
  useLibraryStore.setState({ query: { sort: 'added_desc', offset: 0, limit: 50 } })
  // [T6.1 局部夹具] 已核主图夹安装（生产换装单点；显式 makeFolderContext，
  // C.folderId='__main__' 与本件植入会话/节点/笔记实际归属完全一致）——
  // LineagePage 首帧渲染门按已核 C 判读；挂载零 keyed 读、needsReload 单飞
  // 和解等原有观察点全部照旧断言（本件无未核拒绝负例，无被遮蔽保护面）
  useLibraryStore.getState().installActiveContext(
    makeFolderContext({ workspaceId: 'ws-restore', generation: 'gen-restore', folderId: '__main__', folderEpoch: 0 })
  )
})

afterEach(() => {
  if (root !== null) unmount()
  resetLineageSessionsForTests()
})

describe('普通就绪会话：脉络页挂载／页面返回零 keyed 读（正常重挂）', () => {
  it('(i) 就绪同图挂载：零 keyed 读、本地图四面保留、笔记真实文本渲染', async () => {
    act(() => {
      seedReady()
    })
    expect(state().needsReload).toBe(false)
    expect(state().queue).toHaveLength(0) // 前提自证：Q=0
    mount()
    await flush()
    expect(graphCalls(), 'ready 同图且无 needsReload：零 graph IPC（不覆盖会话驻留图）').toEqual([])
    expect(state().floatingNotes.map((n) => n.content)).toEqual([COPY_TEXT])
    expect(state().nodes[0]?.x).toBe(100)
    expect(state().needsReload).toBe(false)
    expect(host?.textContent, '渲染的是会话驻留图的真实文本').toContain(COPY_TEXT)
    expect(host?.textContent).not.toContain(DB_TEXT)
  })

  it('(i) 页面返回（卸载再挂载）：同样零 keyed 读，本地图仍渲染', async () => {
    act(() => {
      seedReady()
    })
    mount()
    await flush()
    unmount()
    mount()
    await flush()
    expect(graphCalls(), '页面返回同图 ready：零 graph IPC').toEqual([])
    expect(state().floatingNotes.map((n) => n.content)).toEqual([COPY_TEXT])
    expect(state().needsReload).toBe(false)
    expect(host?.textContent).toContain(COPY_TEXT)
  })

  it('含待写（Q=1）：挂载零 keyed 读，待写原样保留（不被挂载触发落库）', async () => {
    act(() => {
      seedReady([{ kind: 'patch-node', id: 'A', patch: { x: 3, y: 3 } }])
    })
    mount()
    await flush()
    expect(graphCalls()).toEqual([])
    expect(state().queue).toHaveLength(1)
    expect(stubApi.lineage.patchNode).not.toHaveBeenCalled()
    expect(state().floatingNotes.map((n) => n.content)).toEqual([COPY_TEXT])
    await act(async () => {
      await state().save() // 用例自清：待写落库，不向后续用例泄漏
    })
  })

  it('needsReload 置位：挂载触发单飞和解恰一次→位清、图=库态；落定后同图再进入不再取数', async () => {
    act(() => {
      seedReady([], true)
    })
    expect(state().needsReload, '前提：失效位在场').toBe(true)
    stubApi.lineage.graph.mockClear()
    mount()
    await flush()
    expect(graphCalls(), '#34 返回 needsReload 会话：挂载单飞和解恰一次').toEqual([
      { folderId: '__main__' }
    ])
    expect(state().needsReload).toBe(false)
    expect(state().floatingNotes.map((n) => n.content)).toEqual([DB_TEXT])
    expect(host?.textContent).toContain(DB_TEXT)
    act(() => {
      useLineageStore.getState().setFolder('__main__')
    })
    await flush()
    expect(graphCalls(), '已和解会话再进入/同值重选不再取数').toEqual([{ folderId: '__main__' }])
  })
})

describe('边界：显式同图重选保持现状（#34 显式返回路径）', () => {
  it('待和解会话上显式重选同一图（setFolder 同值）：和解恰一次、图=库态', async () => {
    act(() => {
      seedReady([], true)
    })
    expect(graphCalls()).toEqual([])
    act(() => {
      state().setFolder('__main__') // 显式调用同值 setFolder，不经过目录重选
    })
    await flush()
    expect(graphCalls()).toEqual([{ folderId: '__main__' }])
    expect(state().needsReload).toBe(false)
    expect(state().floatingNotes.map((n) => n.content)).toEqual([DB_TEXT])
  })
})

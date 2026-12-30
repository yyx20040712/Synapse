// @vitest-environment jsdom
/** [F-LGRAPH-01②U1] 目录准入、图会话离场与页面键盘接线分别验证。 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub, stubApiEvents } from '../../utils/api-client-mock'

const stubApi = makeApiStub({
  lineage: { graph: vi.fn(), upsertNode: vi.fn(), removeNode: vi.fn(), upsertEdge: vi.fn(), removeEdge: vi.fn(), upsertLineTypes: vi.fn(), patchNode: vi.fn(), historyUnit: vi.fn(), upsertFloatingNote: vi.fn(), removeFloatingNote: vi.fn() },
  folders: { list: vi.fn() },
  library: { list: vi.fn() }
})

import type { LineageEdge, LineageNode } from '../../../src/shared/models/lineage'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore, type LineageTool } from '../../../src/renderer/features/lineage/lineage-view.store'
import { echoHistoryUnit } from '../../utils/lineage-history-stub'
import { toastStoreSpy } from '../../utils/api-client-mock'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
import { bindGraphFolderBridge, verifyGraphFolder } from './lineage-folder-bridge'
import { requestFolderNavigation } from '../../../src/renderer/app/folder-navigation'
import { TOPIC_SWITCH_FINALIZE_REQUIRED } from '../../../src/renderer/app/topic-finalize/switch-gate'
import { resetTopicFinalizeCoordinatorForTests } from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { resetReaderHistoryBackendForTests } from '../../../src/renderer/shared/history/reader-history-backend'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

stubApiEvents({ onFoldersChanged: () => () => undefined })

function edge(id: string, from: string, to: string): LineageEdge {
  return { id, fromNode: from, toNode: to, label: '', dashed: false, color: '#1e3a8a', createdAt: 't', updatedAt: 't' }
}

function node(id: string): LineageNode {
  return {
    id, paperId: `paper-${id}`, title: `节点${id}`, year: 2022,
    x: null, y: null, month: 9, slot: null, folderId: '__main__', createdAt: 't', updatedAt: 't'
  }
}

const settle = async (turns = 6): Promise<void> => {
  for (let i = 0; i < turns; i++) {
    await act(async () => { await Promise.resolve() })
  }
}

let root: Root | null = null
let host: HTMLDivElement | null = null

function mount(element: JSX.Element): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => { root?.render(element) })
}

beforeEach(async () => {
  resetLineageSessionsForTests()
  resetTopicHistoryClientForTests()
  resetTopicFinalizeCoordinatorForTests()
  for (const fn of Object.values(stubApi.lineage)) fn.mockReset()
  stubApi.folders.list.mockReset()
  stubApi.library.list.mockReset()
  stubApi.lineage.graph.mockResolvedValue({
    ok: true,
    data: { nodes: [], edges: [], lineTypeNames: ['待命名', '待命名', '待命名', '待命名', '待命名', '待命名'] }
  })
  stubApi.lineage.upsertEdge.mockImplementation(async (req: { id?: string; from: string; to: string }) => ({ ok: true, data: edge(req.id ?? `e-${req.from}-${req.to}`, req.from, req.to) }))
  // 定稿收口径（settleParticipants drain——U03 门族格的真实写链落库观察点）
  stubApi.lineage.upsertFloatingNote.mockImplementation(async (req: { id?: string; folderId: string; x: number; y: number; content: string }) => ({
    ok: true,
    data: { id: req.id ?? 'x', folderId: req.folderId, x: req.x, y: req.y, content: req.content, createdAt: 'srv-c', updatedAt: 'srv-u' }
  }))
  stubApi.folders.list.mockResolvedValue({
    ok: true,
    data: [{ id: '__main__', name: '主图' }, { id: 'f-x', name: '图乙' }]
  })
  useLineageStore.setState({
    nodes: [node('A')], edges: [], lineTypeNames: ['待命名', '待命名', '待命名', '待命名', '待命名', '待命名'],
    status: 'ready', error: null, saveStatus: 'clean', lastWriteError: null,
    queue: [], flushing: false, undoStack: [], redoStack: [], folderId: '__main__'
  })
  // [T6.1] 已核来源与实际节点同夹，严格桥不默认放行异夹。
  bindGraphFolderBridge({ generation: 'session-ui-gate:1', folders: ['__main__', 'f-x'], folderId: '__main__' })
  await verifyGraphFolder('__main__')
  useLineageViewStore.setState({ focusSet: [], tool: 'select', paletteFor: null, navCollapsed: false, navWidth: 208 })
})

afterEach(() => {
  act(() => { root?.unmount() })
  root = null
  host?.remove()
  host = null
  delete window.apiHistoryIsolation
  resetLineageSessionsForTests()
  resetTopicHistoryClientForTests()
  resetTopicFinalizeCoordinatorForTests()
  resetReaderHistoryBackendForTests()
})

describe('[B4 L2] 目录进图与离场写入', () => {
  const state = () => useLineageStore.getState()
  beforeEach(() => {
    stubApi.lineage.patchNode.mockImplementation(async (req: Partial<LineageNode>) =>
      ({ ok: true, data: { ...node(String(req.id)), ...req, updatedAt: 'server' } }))
  })

  it('目录拒绝原图两笔待写，不代交稿或弃稿；会话单独离场时两笔各交一次，返回保留历史与未定稿标记', async () => {
    state().moveNode('A', 11, 11)
    state().addFloatingNote(30, 40, '门族草稿')
    expect(state().queue).toHaveLength(2)
    expect(state().undoStack).toHaveLength(2)
    expect(await requestFolderNavigation({ kind: 'lineage', targetFolderId: 'f-x' })).toBe('blocked')
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED, 'info')
    expect(state().folderId).toBe('__main__')
    expect(state().queue).toHaveLength(2)
    expect(state().undoStack).toHaveLength(2)
    expect(stubApi.lineage.patchNode).not.toHaveBeenCalled()
    expect(stubApi.lineage.upsertFloatingNote).not.toHaveBeenCalled()
    expect(stubApi.lineage.graph).not.toHaveBeenCalled()

    // 下段只测 store 的 flush-first 与每图历史，不是通过导航继续刚才的请求。
    state().setFolder('f-x')
    expect(state().folderId).toBe('f-x')
    await settle()
    expect(stubApi.lineage.graph).toHaveBeenLastCalledWith({ folderId: 'f-x' })
    expect(state().queue).toHaveLength(0)
    expect(state().saveStatus).toBe('clean')
    expect(state().undoStack).toHaveLength(0)
    expect(stubApi.lineage.patchNode).toHaveBeenCalledTimes(1)
    expect(stubApi.lineage.upsertFloatingNote).toHaveBeenCalledTimes(1)
    state().setFolder('__main__')
    await settle()
    expect(state().undoStack).toHaveLength(2)
    expect(state().unfinalized).toBe(true)
    expect(state().nodes[0]).toMatchObject({ id: 'A', x: 11, y: 11 })
    expect(state().floatingNotes[0]?.content).toBe('门族草稿')
    expect(state().queue).toHaveLength(0)
    expect(stubApi.lineage.graph).toHaveBeenCalledTimes(1)
  })

  it('显式 setFolder 同图只交一次待写，不重读或清历史', async () => {
    state().moveNode('A', 12, 12)
    const undoBefore = state().undoStack.length
    state().setFolder('__main__')
    await settle()
    expect(state().folderId).toBe('__main__')
    expect(stubApi.lineage.graph).not.toHaveBeenCalled()
    expect(state().undoStack).toHaveLength(undoBefore)
    expect(stubApi.lineage.patchNode).toHaveBeenCalledTimes(1)
  })
})

describe('F-LGRAPH-01②U1 键盘接线（LineagePage 挂载——W12-E2 02d 唯一键面）', () => {
  // [W12-E2 02d] Z/Y 本域监听退役：三键唯一拥有者=App keymap topic-history-global
  // ——本页挂载零注册零拦截（无第二拥有者）；Ctrl+S=课题定稿单飞（缺传输=不可用
  // 零写，零旧 fire/save 旁路）。原 B8 本域 z/y 与旧 Ctrl+S 语义随表行 5 删除。
  // 切图两分支（flush-first 挂起）属 L2 registry 面——本件不迁。
  async function mountPage(): Promise<void> {
    const { LineagePage } = await import('../../../src/renderer/features/lineage/LineagePage')
    mount(<LineagePage />)
    await settle()
  }

  const key = async (k: string, opts: KeyboardEventInit = {}): Promise<KeyboardEvent> => {
    const ev = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...opts })
    await act(async () => {
      document.dispatchEvent(ev)
    })
    await settle()
    return ev
  }
  /** 键盘面数据：节点 A+两次移动（甲 21、乙 22）+history-unit/patch-node 回显桩 */
  const seedKeys = (): void => {
    stubApi.lineage.patchNode.mockImplementation(async (req: Partial<LineageNode>) =>
      ({ ok: true, data: { ...node(String(req.id)), ...req, updatedAt: 'server' } })
    )
    stubApi.lineage.historyUnit.mockImplementation(echoHistoryUnit)
    useLineageStore.setState({ nodes: [node('A')], status: 'ready', saveStatus: 'clean', queue: [], flushing: false, inflight: null, undoStack: [], redoStack: [] })
    useLineageStore.getState().moveNode('A', 21, 21)
    useLineageStore.getState().moveNode('A', 22, 22)
    expect(useLineageStore.getState().nodes[0]?.x).toBe(22)
  }

  it('[02d] 本页零注册 Z/Y：Ctrl+Z/Y 零派发零拦截（B8 store 历史不动——App keymap 唯一拥有者）', async () => {
    await mountPage()
    seedKeys()
    const ev1 = await key('z', { ctrlKey: true })
    expect(ev1.defaultPrevented).toBe(false) // 零拦截（无第二拥有者）
    expect(useLineageStore.getState().nodes[0]?.x).toBe(22) // B8 历史未动
    const ev2 = await key('y', { ctrlKey: true })
    expect(ev2.defaultPrevented).toBe(false)
    expect(useLineageStore.getState().nodes[0]?.x).toBe(22)
    // 输入焦点内同理（textarea 原生文本撤销——本页零接管）；[UI02] 已选线型同样不接管
    useLineageViewStore.setState({ tool: 'draw-dashed' })
    const ta = document.createElement('textarea')
    document.body.appendChild(ta)
    try {
      ta.focus()
      await act(async () => {
        ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }))
      })
      await settle()
      expect(useLineageStore.getState().nodes[0]?.x).toBe(22) // 图历史未动
    } finally {
      ta.remove()
    }
  })

  it('[02d] 各线型与聚焦态下 Z/Y 同样零派发零拦截（键面无视图态分域——[UI02] 原三模式对照等强迁移）', async () => {
    await mountPage()
    seedKeys()
    // 原 browse/focus 两格改为现存视图态：三种线型，后两种带聚焦标记；不建兼容模式
    const VIEW_STATES: Array<{ tool: LineageTool; focusSet: string[] }> = [
      { tool: 'select', focusSet: [] },
      { tool: 'draw-solid', focusSet: ['A'] },
      { tool: 'draw-dashed', focusSet: ['A'] }
    ]
    for (const { tool, focusSet } of VIEW_STATES) {
      useLineageViewStore.setState({ tool, focusSet })
      const z = await key('z', { ctrlKey: true })
      expect([z.defaultPrevented, useLineageStore.getState().nodes[0]?.x], `${tool}：Ctrl+Z 零拦截、B8 历史未动`).toEqual([false, 22])
      const y = await key('y', { ctrlKey: true })
      expect([y.defaultPrevented, useLineageStore.getState().nodes[0]?.x], `${tool}：Ctrl+Y 零拦截、B8 历史未动`).toEqual([false, 22])
    }
  })

  it('[02d] Ctrl+Shift+Z 零本域派发（ln-W3b-2 面=App keymap 承载——本页零注册）', async () => {
    await mountPage()
    seedKeys()
    const ev = await key('Z', { ctrlKey: true, shiftKey: true })
    expect(ev.defaultPrevented).toBe(false)
    expect(useLineageStore.getState().nodes[0]?.x).toBe(22) // B8 历史未动
  })

  it('[02d] Ctrl+S=课题定稿单飞：缺传输不可用零写；悬浮笔记编辑焦点内同样接管（零旧主保存旁路）', async () => {
    await mountPage()
    seedKeys()
    expect(useLineageStore.getState().redoStack).toHaveLength(0)
    expect(useLineageStore.getState().unfinalized).toBe(true)
    await key('s', { ctrlKey: true })
    // 缺传输：定稿单飞折叠 unavailable——零旧 saveActiveFolder 落库、零清账
    expect(stubApi.lineage.patchNode).not.toHaveBeenCalled()
    expect(useLineageStore.getState().saveStatus).toBe('dirty')
    expect(useLineageStore.getState().unfinalized).toBe(true) // U 不清（旧主保存旁路退役）
    expect(useLineageStore.getState().redoStack).toHaveLength(0)
    expect(useLineageStore.getState().undoStack).toHaveLength(2) // B8 历史原样
  })
})

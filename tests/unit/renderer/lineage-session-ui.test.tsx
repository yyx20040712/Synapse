// @vitest-environment jsdom
/**
 * [F-LGRAPH-01②U1] 编辑会话 UI 接线锁定合约面——dirty 切图两分支（NavGraphPicker
 * 确认对话框）/LineagePage 挂载 scope 同步跳过（dirty 保留暂存图）/Ctrl+Z/Y
 * 键盘撤销重做（mockup §2.2/§2.6+A7）。
 * always-active 裸 describe（K3）。
 * [T6.2 迁移（进入链 D1+folderWork 终查）] 真实待写负格走真门按现值拦，断言逐字
 * 保留；「真凭证后」后半段=手注门后状态：真门负例完成后仅在该段点击前经
 * f6-graph-entry-fixture 单笔准入（两入口各恰一次、真实 select/CAS 与写入、真实
 * 激活后立刻还原、finally 后备）；[02d] 自然干净正例走真门并显式装严格 clean
 * folderWork 事实桥。
 */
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
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { echoHistoryUnit } from '../../utils/lineage-history-stub'
import { toastStoreSpy } from '../../utils/api-client-mock'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
// [T6.1 局部夹具] 直接 picker 真实宿主+本地多夹严格 CAS 桥：生产投影 hook 宿主
// 单装、已核 C 只经真实 resolve 回执安装（lineage-picker-host 头注）
import {
  PickerHost,
  bindFolderWorkBridge,
  bindPickerHostBridge,
  resyncContextToBoundGeneration,
  verifyPickerHostFolder,
  waitForActiveGraph
} from './lineage-picker-host'
// [T6.2 迁移] F6 后段单笔准入 helper（手注门后状态专用——前门负例照旧走真判据）
import { grantF6EntryOnce } from './f6-graph-entry-fixture'
import { TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH } from '../../../src/renderer/app/topic-finalize/switch-gate'
import {
  isCurrentFinalized,
  resetTopicFinalizeCoordinatorForTests,
  runTopicGlobalFinalize
} from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { configureReaderHistoryBackend, resetReaderHistoryBackendForTests } from '../../../src/renderer/shared/history/reader-history-backend'

/** [W12-E3 批01b·D1=A 门族] 真桥＋凭证建立（目标图先物化——01a §7.2 捕获集边界；
 *  分层验证：runTopicGlobalFinalize 终态成功且 isCurrentFinalized() 真锁进本格）。
 *  门后 dirty 样本=夹具注入不改修订（F6 先例——非真实用户路径：真实编辑推进修订
 *  会使凭证失配被拦）；队列动作走真实写链（B8 stub 落库观察点不变）。 */
import { installGateBridge } from './folder-gate-bridge'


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

const q = (sel: string): Element | null => host?.querySelector(sel) ?? null
const req = (sel: string): Element => {
  const el = q(sel)
  if (el === null) throw new Error(`元素未渲染：${sel}`)
  return el
}
const click = (el: Element): void => {
  act(() => { ;(el as HTMLElement).click() })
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
  // [T6.1 局部夹具] 已核主图夹只经真实首核回执安装（桥在册=本件两夹全集；
  // C.folderId='__main__' 与本件活动会话/节点实际归属完全一致）——picker 切图
  // 点击走真实选夹链：无凭证负格=真实 W6b 拦截；同值重选=同值豁免+先提交后复用
  bindPickerHostBridge({ generation: 'session-ui-gate:1', folders: ['__main__', 'f-x'], folderId: '__main__' })
  await verifyPickerHostFolder('__main__')
  useLineageViewStore.setState({ mode: 'browse', focusSet: [], navCollapsed: false, navWidth: 208 })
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

describe('F-LGRAPH-01②U1 NavGraphPicker 切图（[B4 L2] dirty 弃改确认框退役——§2.5 #32 flush-first 挂起）', () => {
  const pick = (folderId: string): void => {
    click(req('[data-testid="lineage-nav-graph"]')) // 开下拉
    click(req(`[data-folder-id="${folderId}"]`)) // 选行
  }

  it('[02d] 空课题豁免：clean 切图=直切（无确认弹层；第零级豁免不要求凭证与桥）', async () => {
    // [T6.2 迁移] 自然干净正例走真门：显式装严格 clean folderWork 事实桥
    // （D1 净→终查干净事实=直入；目标实存与交换仍由 select 终核）
    bindFolderWorkBridge()
    useLineageStore.setState({ nodes: [] }) // 课题面全空=第零级豁免前提（内容承载图需先定稿——W6 门语义）
    mount(<PickerHost />) // [T6.1 局部夹具] 真实宿主（生产投影 hook+picker 提交选夹链）
    await settle()
    pick('f-x')
    await settle()
    expect(useLineageStore.getState().folderId).toBe('f-x') // 等回执后生产投影激活（选夹链终态沿）
    expect(q('[role="dialog"]')).toBeNull()
  })

  it('[B4 L2 断言翻转·D1=A 门族] dirty 切图=flush-first：无凭证先拦（保暂存/零落库/零 dialog）；真凭证后不弹弃改框——activeFolder 即切+原会话暂存落库；每图历史/U 驻留（返回恢复）', async () => {
    stubApi.lineage.patchNode.mockImplementation(async (req: Partial<LineageNode>) => ({ ok: true, data: { ...node(String(req.id)), ...req, updatedAt: 'server' } }))
    mount(<PickerHost />) // [T6.1 局部夹具] 真实宿主（生产投影 hook+picker 提交选夹链）
    await settle()
    // 真实待写（B8 队列径：移动编辑＋悬浮笔记——画线旧 B8 前提已随课题链唯一路由退役）
    useLineageStore.getState().moveNode('A', 11, 11)
    useLineageStore.getState().addFloatingNote(30, 40, '门族草稿')
    expect(useLineageStore.getState().queue).toHaveLength(2)
    // ── 无凭证负格 ──
    pick('f-x')
    await settle()
    expect(q('[role="dialog"]')).toBeNull()
    expect(useLineageStore.getState().folderId, '门拦：留守原图').toBe('__main__')
    expect(useLineageStore.getState().queue, '暂存写原样保留').toHaveLength(2)
    expect(stubApi.lineage.patchNode, '拦截面零落库').not.toHaveBeenCalled()
    expect(stubApi.lineage.graph, '零目标图读').not.toHaveBeenCalled()
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH, 'info')
    // ── 真凭证正格：重新操作 ──
    const { lineageRegistry } = await import('../../../src/renderer/features/lineage/lineage-session-registry')
    lineageRegistry.ensure('f-x')
    installGateBridge('default', 'session-ui-gate:1')
    configureReaderHistoryBackend('reader')
    resetTopicHistoryClientForTests()
    const outcome = await runTopicGlobalFinalize()
    expect(outcome.outcome, '前提：真实定稿终态成功').toBe('success')
    expect(isCurrentFinalized(), '分层验证：封口回显后凭证谓词为真').toBe(true)
    await act(async () => { await resyncContextToBoundGeneration() }) // [T6.1 局部夹具] 定稿重绑历史代后已核 C 经真实重核同步
    stubApi.lineage.patchNode.mockClear()
    stubApi.lineage.upsertFloatingNote.mockClear()
    stubApi.lineage.graph.mockClear()
    toastStoreSpy.mockClear()
    // F6 夹具注入（不改修订——非用户路径）：门后待写暂存恢复，U 驻留同面
    act(() => {
      useLineageStore.setState({
        queue: [
          { kind: 'patch-node', id: 'A', patch: { x: 11, y: 11 } },
          { kind: 'upsert-floating-note', input: { id: 'note-gate', folderId: '__main__', x: 30, y: 40, content: '门族草稿' }, isNew: true }
        ],
        saveStatus: 'dirty',
        unfinalized: true
      })
    })
    // [T6.2 F6 后段] 真门负例已完成（上方负格）、F6 夹具注入之后、点击之前：单笔
    // 准入（两入口各恰一次；真实 select/CAS、切换、flush-first 落库与原断言完整；
    // 真实激活后立刻还原）
    const f6 = grantF6EntryOnce()
    try {
      pick('f-x')
      expect(q('[role="dialog"]')).toBeNull() // 「放弃修改」确认框退役（§6.1 删除面）
      await act(async () => { await waitForActiveGraph('f-x') }) // [T6.1 局部夹具] 等回执后立刻激活（不等 A 写——生产投影沿）
      f6.assertUsedExactlyOnce()
      f6.restore() // 真实激活后立刻还原（不漏到后续段）
      await settle()
      // flush-first：原会话（__main__）暂存全部落库
      expect(stubApi.lineage.patchNode).toHaveBeenCalledTimes(1)
      expect(stubApi.lineage.upsertFloatingNote).toHaveBeenCalledTimes(1)
      expect(useLineageStore.getState().folderId).toBe('f-x')
      expect(stubApi.lineage.graph).toHaveBeenLastCalledWith({ folderId: 'f-x' })
      expect(useLineageStore.getState().queue).toHaveLength(0) // 新会话自身队列空
      expect(useLineageStore.getState().saveStatus).toBe('clean')
      // 返回 __main__：历史/U 驻留恢复（未被弃置——切图不清账）
      useLineageStore.getState().setFolder('__main__')
      await settle()
      expect(useLineageStore.getState().undoStack).toHaveLength(2)
      expect(useLineageStore.getState().unfinalized).toBe(true)
      expect(useLineageStore.getState().nodes[0]).toMatchObject({ id: 'A', x: 11, y: 11 })
    } finally {
      f6.restore()
    }
  })

  it('[B4 L2] dirty 同图重选=既有会话不双取（A2「同值重选=切图」原语义退役——§8.3）', async () => {
    stubApi.lineage.patchNode.mockImplementation(async (req: Partial<LineageNode>) => ({ ok: true, data: { ...node(String(req.id)), ...req, updatedAt: 'server' } }))
    mount(<PickerHost />) // [T6.1 局部夹具] 真实宿主（同值重选=reselect 先提交后复用）
    await settle()
    useLineageStore.getState().moveNode('A', 12, 12)
    const undoBefore = useLineageStore.getState().undoStack.length
    const calls = stubApi.lineage.graph.mock.calls.length
    pick('__main__') // 同值重选
    await settle()
    expect(q('[role="dialog"]')).toBeNull()
    expect(useLineageStore.getState().folderId).toBe('__main__')
    expect(stubApi.lineage.graph.mock.calls.length).toBe(calls) // 零 graph IPC
    expect(useLineageStore.getState().undoStack).toHaveLength(undoBefore) // 暂存驻留
    expect(stubApi.lineage.patchNode).toHaveBeenCalledTimes(1) // flush-first 落库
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
    useLineageViewStore.getState().setMode('edit')
    seedKeys()
    const ev1 = await key('z', { ctrlKey: true })
    expect(ev1.defaultPrevented).toBe(false) // 零拦截（无第二拥有者）
    expect(useLineageStore.getState().nodes[0]?.x).toBe(22) // B8 历史未动
    const ev2 = await key('y', { ctrlKey: true })
    expect(ev2.defaultPrevented).toBe(false)
    expect(useLineageStore.getState().nodes[0]?.x).toBe(22)
    // 输入焦点内同理（textarea 原生文本撤销——本页零接管）
    useLineageViewStore.getState().setMode('browse')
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

  it('[02d] browse/focus 模式 Z/Y 同样零派发零拦截（三模式统一——键面无 mode 分域）', async () => {
    await mountPage()
    seedKeys()
    useLineageViewStore.getState().setMode('browse')
    await key('z', { ctrlKey: true })
    expect(useLineageStore.getState().nodes[0]?.x).toBe(22) // B8 历史未动
    useLineageViewStore.getState().setMode('focus')
    await key('z', { ctrlKey: true })
    expect(useLineageStore.getState().nodes[0]?.x).toBe(22)
    await key('y', { ctrlKey: true })
    expect(useLineageStore.getState().nodes[0]?.x).toBe(22)
  })

  it('[02d] Ctrl+Shift+Z 零本域派发（ln-W3b-2 面=App keymap 承载——本页零注册）', async () => {
    await mountPage()
    useLineageViewStore.getState().setMode('edit')
    seedKeys()
    const ev = await key('Z', { ctrlKey: true, shiftKey: true })
    expect(ev.defaultPrevented).toBe(false)
    expect(useLineageStore.getState().nodes[0]?.x).toBe(22) // B8 历史未动
  })

  it('[02d] Ctrl+S=课题定稿单飞：缺传输不可用零写；悬浮笔记编辑焦点内同样接管（零旧主保存旁路）', async () => {
    await mountPage()
    seedKeys()
    useLineageViewStore.getState().setMode('browse')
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

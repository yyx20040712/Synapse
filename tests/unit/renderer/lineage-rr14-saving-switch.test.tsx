// @vitest-environment jsdom
/**
 * [F-LGRAPH-01② RR 补批·RR14 → B4 L2 断言翻转] saving×切图互锁退役（设计稿
 * docs/design/2026-11-22_b4-save-undo-core-design.md §2.5 #32/§8.1、§12.2）：
 * per-folder 会话写链独立——A 的在飞写只回写 A，saving 不再阻切图；dirty 切图=
 * flush-first 挂起（不弹弃改框）。跨格：①saving 中入口可选+点击可达+即切
 * ②A 的迟到收尾只写挂起会话 ③flush 收尾后正常挂起切换 ④dirty 切图=落库原会话。
 * always-active 裸 describe（K3）。
 * [T6.2 迁移（进入链 D1+folderWork 终查）] 负格=真实待写（手注在飞态/真实队列）
 * 走真门按现值拦，断言逐字保留；「真凭证后」后半段=手注门后状态：真门负例完成
 * 后仅在该段点击前经 f6-graph-entry-fixture 单笔准入（两入口各恰一次、真实
 * select/CAS 与写入、真实激活后立刻还原、finally 后备）；②自然收口已净正例走
 * 真门并显式装严格 clean folderWork 事实桥。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub, stubApiEvents } from '../../utils/api-client-mock'

type Folder = { id: string; name: string; position: number; paperCount: number }
const folder = (id: string, name: string): Folder => ({ id, name, position: 0, paperCount: 0 })

const stubApi = makeApiStub({
  folders: { list: vi.fn() },
  lineage: { graph: vi.fn(), removeEdge: vi.fn() }
})

stubApiEvents({
  onFoldersChanged: () => () => undefined
})

import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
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
import { toastStoreSpy } from '../../utils/api-client-mock'
import type { LineageNode } from '../../../src/shared/models/lineage'

/** 节点夹具（门格内容承载——第零级空课题豁免不适用于本族负格） */
const gateNode = (id: string): LineageNode =>
  ({ id, paperId: null, title: `节点${id}`, year: 2021, x: 1, y: 1, month: null, slot: null, folderId: '__main__', createdAt: 't', updatedAt: 't' })

/** [D1=A] 真桥（committed 随版本推进——lineage-switch-gate-world installBridge 同型） */
import { installGateBridge } from './folder-gate-bridge'


/** [D1=A] 凭证建立：目标图先物化（捕获集内）→真桥→runTopicGlobalFinalize 成功
 *  且 isCurrentFinalized() 真（分层验证——同代封口回显谓词锁进测试） */
async function establishCredential(): Promise<void> {
  lineageRegistry.ensure('f-1')
  installGateBridge('default', 'rr14-gate:1')
  configureReaderHistoryBackend('reader')
  resetTopicHistoryClientForTests()
  const outcome = await runTopicGlobalFinalize()
  expect(outcome.outcome, '前提：真实定稿终态成功').toBe('success')
  expect(isCurrentFinalized(), '分层验证：封口回显后凭证谓词为真').toBe(true)
}

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | null = null
let host: HTMLDivElement | null = null

const settle = async (turns = 6): Promise<void> => {
  for (let i = 0; i < turns; i += 1) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

async function renderPicker(): Promise<void> {
  await act(async () => {
    root?.render(<PickerHost />) // [T6.1 局部夹具] 真实宿主（生产投影 hook+picker 提交选夹链）
  })
  await settle()
}

const q = (sel: string): Element | null => host?.querySelector(sel) ?? null
const req = (sel: string): Element => {
  const el = q(sel)
  if (el === null) throw new Error(`元素未渲染：${sel}`)
  return el
}

const openMenu = (): void => {
  act(() => {
    req('[data-testid="lineage-nav-graph"]').dispatchEvent(
      new MouseEvent('click', { bubbles: true })
    )
  })
}

const pickFolder = (id: string): void => {
  act(() => {
    req(`[data-testid="lineage-nav-graph-menu"] [data-folder-id="${id}"]`).dispatchEvent(
      new MouseEvent('click', { bubbles: true })
    )
  })
}

beforeEach(async () => {
  vi.clearAllMocks()
  toastStoreSpy.mockClear()
  resetTopicFinalizeCoordinatorForTests()
  resetTopicHistoryClientForTests()
  resetLineageSessionsForTests()
  stubApi.folders.list.mockReset()
  stubApi.lineage.graph.mockReset()
  stubApi.lineage.removeEdge.mockReset()
  stubApi.folders.list.mockResolvedValue({
    ok: true,
    data: [folder('__main__', '主图'), folder('f-1', '调研计划')]
  })
  stubApi.lineage.graph.mockResolvedValue({
    ok: true,
    data: { nodes: [], edges: [], lineTypeNames: ['待命名', '待命名', '待命名', '待命名', '待命名', '待命名'] }
  })
  stubApi.lineage.removeEdge.mockResolvedValue({ ok: true, data: { ok: true } })
  useLineageStore.setState({
    nodes: [],
    edges: [],
    status: 'ready',
    error: null,
    saveStatus: 'clean',
    lastWriteError: null,
    queue: [],
    flushing: false,
    undoStack: [],
    redoStack: [],
    folderId: '__main__'
  })
  // [T6.1 局部夹具] 已核主图夹只经真实首核回执安装（桥在册=本件两夹全集；
  // C.folderId='__main__' 与本件活动会话/门格节点实际归属完全一致）——picker
  // 切图点击走真实选夹链：无凭证负格=真实 W6b 拦截（toast/留守/零目标读照旧）
  bindPickerHostBridge({ generation: 'rr14-gate:1', folders: ['__main__', 'f-1'], folderId: '__main__' })
  await verifyPickerHostFolder('__main__')
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  host?.remove()
  root = null
  host = null
  delete window.apiHistoryIsolation
  resetLineageSessionsForTests()
  resetTopicHistoryClientForTests()
  resetTopicFinalizeCoordinatorForTests()
  resetReaderHistoryBackendForTests()
})

describe('[B4 L2] saving×切图：RR14 窗口禁切退役——切换不等 flush（§2.5 #32/§8.1；W6 门族 [D1=A] 分层）', () => {
  it('①saving 中入口可选+点击可达：无凭证被拦（保原图与在飞态、零目标读）；真凭证后 activeFolder 即切 B、新会话 IO 不受 A 在飞写污染', async () => {
    // ── 无凭证负格 ──
    act(() => {
      useLineageStore.setState({ nodes: [gateNode('g1')], saveStatus: 'saving', flushing: true, inflight: { kind: 'write' } }) // A 在飞写（夹具面）
    })
    await renderPicker()
    await settle()
    const btn = req('[data-testid="lineage-nav-graph"]') as HTMLButtonElement
    expect(btn.disabled).toBe(false) // 入口可选（门拦在点击——import busy 仍是唯一禁用源）
    act(() => {
      btn.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(q('[data-testid="lineage-nav-graph-menu"]')).not.toBeNull()
    pickFolder('f-1')
    await settle()
    expect(useLineageStore.getState().folderId, '门拦：setFolder 零调用').toBe('__main__')
    expect(useLineageStore.getState().saveStatus, 'A 在飞态原样').toBe('saving')
    expect(useLineageStore.getState().inflight).not.toBeNull()
    expect(stubApi.lineage.graph, '零目标图读').not.toHaveBeenCalled()
    expect(toastStoreSpy).toHaveBeenCalledTimes(1)
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH, 'info')
    // ── 真凭证正格：重新操作 ──
    await act(async () => { await establishCredential() })
    await act(async () => { await resyncContextToBoundGeneration() }) // [T6.1 局部夹具] 定稿重绑历史代后已核 C 经真实重核同步
    expect(toastStoreSpy.mock.calls, '定稿链零门 toast').toHaveLength(1)
    // [T6.2 F6 后段] 真门负例已完成（上方负格）、手注在飞态仍在、点击之前：单笔
    // 准入（两入口各恰一次；真实 select/CAS、切换与原断言完整；真实激活后立刻还原）
    const f6 = grantF6EntryOnce()
    try {
      act(() => {
        btn.dispatchEvent(new MouseEvent('click', { bubbles: true })) // 重新开菜单（拦截面菜单已收起）
      })
      pickFolder('f-1')
      await act(async () => { await waitForActiveGraph('f-1') }) // [T6.1 局部夹具] 等回执后立刻激活（不等 A 的 flush 回执——生产投影沿）
      f6.assertUsedExactlyOnce()
      f6.restore() // 真实激活后立刻还原（不漏到后续段）
      expect(useLineageStore.getState().folderId, '凭证放行：即切（不等 A 的 flush 回执）').toBe('f-1')
      await settle()
      expect(useLineageStore.getState().saveStatus).toBe('clean') // B 自身 IO 基线（A 的在飞写不外溢）
    } finally {
      f6.restore()
    }
  })

  it('①b A 的在飞写收尾只回写挂起会话：无凭证先拦；真凭证切 B 后迟到的 clean 化不改 B 投影', async () => {
    act(() => {
      useLineageStore.setState({ nodes: [gateNode('g1')], saveStatus: 'saving', flushing: true, inflight: { kind: 'write' } })
    })
    await renderPicker()
    await settle()
    openMenu()
    pickFolder('f-1')
    await settle()
    expect(useLineageStore.getState().folderId, '无凭证门拦').toBe('__main__')
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH, 'info')
    await act(async () => { await establishCredential() })
    await act(async () => { await resyncContextToBoundGeneration() }) // [T6.1 局部夹具] 定稿重绑历史代后已核 C 经真实重核同步
    act(() => {
      useLineageStore.setState({ saveStatus: 'saving', flushing: true, inflight: { kind: 'write' } }) // F6 夹具注入（不改修订——非用户路径）
    })
    // [T6.2 F6 后段] 真门负例已完成（上方负格）、F6 夹具注入之后、点击之前：单笔
    // 准入（两入口各恰一次；真实 select/CAS、切换与原断言完整；真实激活后立刻还原）
    const f6 = grantF6EntryOnce()
    try {
      openMenu()
      pickFolder('f-1')
      await act(async () => { await waitForActiveGraph('f-1') }) // [T6.1 局部夹具] 等回执后立刻激活（不等 A 的 flush 回执——生产投影沿）
      f6.assertUsedExactlyOnce()
      f6.restore() // 真实激活后立刻还原（不漏到后续段）
      expect(useLineageStore.getState().folderId).toBe('f-1')
      act(() => {
        lineageRegistry.update('__main__', { saveStatus: 'clean', flushing: false, inflight: null }) // A 的 flush 收尾（挂起会话）
      })
      await settle()
      expect(useLineageStore.getState().folderId).toBe('f-1')
      expect(useLineageStore.getState().saveStatus).toBe('clean') // B 投影未被 A 的收尾改写
    } finally {
      f6.restore()
    }
  })

  it('②flush 收尾后切图=正常挂起切换（互锁窗口退役的对称面）', async () => {
    // [T6.2 迁移] 自然收口已净正例走真门：显式装严格 clean folderWork 事实桥
    // （D1 净→终查干净事实=直入；目标实存与交换仍由 select 终核）
    bindFolderWorkBridge()
    await renderPicker()
    act(() => {
      useLineageStore.setState({ saveStatus: 'clean', flushing: false, inflight: null }) // flush 成功收尾
    })
    await settle()
    expect((req('[data-testid="lineage-nav-graph"]') as HTMLButtonElement).disabled).toBe(false)
    openMenu()
    pickFolder('f-1')
    await settle()
    expect(useLineageStore.getState().folderId).toBe('f-1')
    expect(stubApi.lineage.graph).toHaveBeenLastCalledWith({ folderId: 'f-1' })
  })

  it('③[断言翻转] dirty 切图=flush-first：无凭证先拦（暂存保留、零落库）；真凭证后不弹框+原会话暂存落库+切换即达', async () => {
    act(() => {
      useLineageStore.setState({ saveStatus: 'dirty', queue: [{ kind: 'remove-edge', id: 'e-x' }] }) // A 待写（真实队列项）
    })
    await renderPicker()
    openMenu()
    expect(q('[data-testid="lineage-nav-graph-menu"]')).not.toBeNull() // dirty=入口可选
    pickFolder('f-1')
    await settle()
    expect(useLineageStore.getState().folderId, '无凭证门拦：留守原图').toBe('__main__')
    expect(useLineageStore.getState().queue, '暂存写原样保留').toHaveLength(1)
    expect(stubApi.lineage.removeEdge, '拦截面零落库').not.toHaveBeenCalled()
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH, 'info')
    await act(async () => { await establishCredential() })
    await act(async () => { await resyncContextToBoundGeneration() }) // [T6.1 局部夹具] 定稿重绑历史代后已核 C 经真实重核同步
    // [T6.2 F6 后段] 真门负例已完成（上方负格）、暂存写仍在、点击之前：单笔准入
    // （两入口各恰一次；真实 select/CAS、切换、flush-first 落库与原断言完整；
    // 真实激活后立刻还原）
    const f6 = grantF6EntryOnce()
    try {
      openMenu()
      pickFolder('f-1')
      expect(q('[role="dialog"]')).toBeNull() // 「未保存的修改」确认框退役（§6.1 删除面）
      await act(async () => { await waitForActiveGraph('f-1') }) // [T6.1 局部夹具] 等回执后立刻激活（生产投影沿）
      f6.assertUsedExactlyOnce()
      f6.restore() // 真实激活后立刻还原（不漏到后续段）
      expect(useLineageStore.getState().folderId).toBe('f-1')
      await settle()
      expect(stubApi.lineage.removeEdge).toHaveBeenCalledTimes(1) // flush-first：A 的暂存落库（非弃置）
    } finally {
      f6.restore()
    }
  })
})

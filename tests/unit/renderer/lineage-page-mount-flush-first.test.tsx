// @vitest-environment jsdom
/**
 * [回炉 W-B2·R-W2 / 设计稿 §2.5 #30/#32/#33、§8.1、§8.3「离场 flush-first」「返回不双取」]
 * LineagePage 挂载效应的目标 folder 同步策略（flush-first 语义迁移）：
 * - 目标=当前 ∧ ready ∧ needsReload=0 → 零 graph IPC，不论图是否为空（只有悬浮笔记的图也是
 *   ready 会话——「ready 空图挂载重取」例外退役）；
 * - 目标≠当前 → setFolder(target)：离场会话 flush-first（不以 IO 状态阻切——「非 clean 时跳过
 *   目标 folder 同步」的 saving 禁切残留退役），目标会话取数裁决交 registry。
 * 既有同图跳过的互斥守卫见 lineage-b2-remount-refetch.test.tsx。always-active。
 *
 * [T6.1-B 迁移（graph-delta §B.1–B.4）] 挂载依据=已核 C（library.store ctx——选夹链
 * publishTerminal 发布的唯一已核范围），页面不再读 query.folderScope、不设挂载期 W6b
 * 门：跨夹准入=选夹链在 select 提交前判（「无凭证挂载被拦」的挂载门随显示同步退役，
 * 拒绝观察点迁至真实入口点击后、提交前——负格经裸 NavGraphPicker 真实入口提交切夹
 * 被拒）；「目标≠当前」场景改按真实链构造：真实定稿凭证→真实入口切夹（C=f-x）→
 * 重挂按 C 单点同步。本件零手改 query 切图夹具（旧 scopeToTestFolder 退役）；已核 C
 * 一律经 verifyCurrentFolder 走真实首核入口（局部桥=显式实夹+严格 expected CAS——
 * 禁全局默认核成）；凭证经 establishCredential 真桥真实定稿建立（读者 tab 未定稿在
 * 场——verdict 必须走凭证判，不靠空课题豁免放行）。
 * [T6.2 迁移（进入链 D1+folderWork 终查）] 两正格后半段=旧凭证后 F6 夹具注入的
 * 手注待写：真门负例（注入后点击按现值拦）完成后，仅在该段点击前经
 * f6-graph-entry-fixture 单笔准入（checkDeparture/hasPendingNavigationWork 各恰
 * 一次，真实 select/CAS、离场 flush-first 写入与原断言完整，真实激活后立刻还原，
 * finally 后备）。同图返回/短路正格不经准入，走真实链。
 */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { LineageEdge, LineageNode } from '../../../src/shared/models/lineage'

import {
  F_X, FOLDER_GEN, MAIN, WS_ID, establishCredential, flush, graphCalls, host,
  mount, openPickerMenu, pickGraph, resetLineageWorld, selectCalls, stubApi,
  teardownLineageWorld, unmount, verifyCurrentFolder, waitFor
} from './lineage-folder-scope-world'
import { grantF6EntryOnce } from './f6-graph-entry-fixture'
import { toastStoreSpy } from '../../utils/api-client-mock'

import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { NavGraphPicker } from '../../../src/renderer/features/lineage/nav-graph-picker'
import { LineagePage } from '../../../src/renderer/features/lineage/LineagePage'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH } from '../../../src/renderer/app/topic-finalize/switch-gate'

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

const state = () => useLineageStore.getState()

beforeEach(() => {
  // 世界装配（store/registry/历史后端/桩复位）；本件写回执=节点级 echo（落库形状）
  resetLineageWorld()
  stubApi.lineage.graph.mockReset()
  stubApi.lineage.patchNode.mockReset()
  stubApi.lineage.patchNode.mockImplementation(async (req: Partial<LineageNode>) => ({ ok: true, data: { ...node(String(req.id)), ...req, updatedAt: 'server' } }))
})

afterEach(async () => {
  await teardownLineageWorld()
})

describe('目标=当前 ∧ ready ∧ needsReload=0：零 graph IPC（不论图是否为空）', () => {
  it('ready 空图（无节点无边无笔记）同图返回：零 graph IPC，画布照常渲染（[B5 §3.5] 空态文案已删——任务书 §11 漏列件，最小翻转）', async () => {
    stubApi.lineage.graph.mockResolvedValue({ ok: true, data: { nodes: [], edges: [] } })
    await verifyCurrentFolder(MAIN) // 已核 C 经真实首核入口安装（非默认核成）
    await mount(<LineagePage />)
    await flush()
    expect(stubApi.lineage.graph).toHaveBeenCalledTimes(1) // 前提自证：首次挂载按 C 取数一次
    expect(state().status).toBe('ready')
    await unmount()
    stubApi.lineage.graph.mockClear()
    await mount(<LineagePage />)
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
    await verifyCurrentFolder(MAIN)
    await mount(<LineagePage />)
    await flush()
    expect(stubApi.lineage.graph).toHaveBeenCalledTimes(1)
    expect(host?.textContent).toContain('空图幸存笔记')
    await unmount()
    stubApi.lineage.graph.mockClear()
    await mount(<LineagePage />)
    await flush()
    expect(graphCalls(), '只有笔记的图也是 ready 会话——不双取').toEqual([])
    expect(host?.textContent).toContain('空图幸存笔记')
  })

  it('会话有未落定写（Q=1）且 ready ∧ needsReload=0：同图返回同样零 graph IPC，暂存写原样保留', async () => {
    stubApi.lineage.graph.mockResolvedValue({ ok: true, data: chain() })
    await verifyCurrentFolder(MAIN)
    await mount(<LineagePage />)
    await flush()
    await unmount()
    act(() => {
      state().moveNode('C', 5, 5)
    })
    expect(state().queue).toHaveLength(1) // 前提：IO 非 clean（dirty 会话）
    stubApi.lineage.graph.mockClear()
    await mount(<LineagePage />)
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

describe('目标≠当前：真实入口切夹后重挂按已核 C 单点同步——离场 flush-first，不以 IO 状态阻切', () => {
  it('离场会话 dirty（Q=1）：无凭证真实入口切夹在 select 提交前被拒（保原图与暂存、零目标读）；真凭证切夹后重挂即同步目标图——离场写 flush-first 发出、活动会话=目标', async () => {
    stubApi.lineage.graph.mockResolvedValue({ ok: true, data: chain() })
    await verifyCurrentFolder(MAIN)
    await mount(<LineagePage />)
    await flush()
    await unmount()
    act(() => {
      state().moveNode('C', 5, 5)
    })
    expect(state().saveStatus).toBe('dirty')
    // ── 无凭证负格：准入落点=点击前——裸 picker 真实入口提交切夹，select 提交前
    //    被拒（原「无凭证挂载被拦」的挂载门随显示同步退役；拒绝面迁至选夹链）──
    await mount(<NavGraphPicker />)
    await flush()
    const callsAtBlock = stubApi.lineage.graph.mock.calls.length
    await openPickerMenu()
    await pickGraph(F_X)
    expect(state().folderId, '门拦：零 setFolder——投影留原图').toBe('__main__')
    expect(selectCalls(), '拒绝在 select 提交前（准入落点=点击后、提交前）').toHaveLength(0)
    expect(graphCalls().slice(callsAtBlock), '零目标图读（目标图不取数）').toEqual([])
    expect(state().queue, '暂存写保留').toHaveLength(1)
    expect(toastStoreSpy).toHaveBeenCalledTimes(1)
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH, 'info')
    await unmount()
    // ── 已核 C 未变，按实夹重挂：原图投影仍在（正文不出现在错夹）、零新增读 ──
    await mount(<LineagePage />)
    await flush()
    expect(graphCalls().slice(callsAtBlock), '同图 ready 短路零 graph IPC').toEqual([])
    expect(state().queue, '暂存写保留').toHaveLength(1)
    expect(host?.textContent, '原图投影仍在').toContain('扩散模型起点')
    await unmount()
    // ── 真凭证正格：真实定稿（收口清 Q）→真实入口切夹（C=f-x）→重挂按 C 同步 ──
    await establishCredential(F_X)
    stubApi.lineage.patchNode.mockClear() // 只计本次挂载触发的落库（定稿收口已清 Q）
    act(() => {
      lineageRegistry.update('__main__', { queue: [{ kind: 'patch-node', id: 'C', patch: { x: 5, y: 5 } }], saveStatus: 'dirty' }) // F6 夹具注入（不改修订——非用户路径）
    })
    await mount(<NavGraphPicker />)
    await flush()
    // [T6.2 真门负例] F6 夹具注入的手注待写：真实入口点击按现值拦（D1 settle
    // ——旧确认不许可继续写）
    await openPickerMenu()
    await pickGraph(F_X)
    expect(state().folderId, '真门负例：手注待写在 select 提交前被拒').toBe('__main__')
    expect(selectCalls(), '真门负例：零 select 提交').toHaveLength(0)
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH, 'info')
    // [T6.2 F6 后段] 真门负例断言完成、手注之后、点击之前：单笔准入（两入口各
    // 恰一次；真实 select/CAS、切换、写入与原断言完整；真实激活后立刻还原）
    const f6 = grantF6EntryOnce()
    try {
      await openPickerMenu()
      await pickGraph(F_X)
      expect(await waitFor(() => useLibraryStore.getState().ctx?.folderId === F_X), '真实入口切夹换装已核 C').toBe(true)
      f6.assertUsedExactlyOnce()
      f6.restore() // 真实激活后立刻还原（不漏到后续段）
      expect(selectCalls()).toEqual([
        { kind: 'select', expected: { workspaceId: WS_ID, generation: FOLDER_GEN, folderId: MAIN, folderEpoch: 0 }, targetFolderId: F_X }
      ])
      await unmount()
      await mount(<LineagePage />)
      await flush()
      expect(state().folderId, '凭证放行——目标 folder 照常同步（§8.1 步骤 3/4）').toBe(F_X)
      expect(graphCalls().at(-1)).toEqual({ folderId: F_X })
      expect(stubApi.lineage.patchNode).toHaveBeenCalledTimes(1) // 离场会话 flush-first（§8.3）
      expect(stubApi.lineage.patchNode.mock.calls[0]![0]).toMatchObject({ id: 'C' })
      expect(lineageRegistry.entry('__main__')?.data.queue).toEqual([])
      expect(host?.textContent).toContain('扩散模型起点')
    } finally {
      f6.restore()
    }
  })

  it('离场会话 saving（写 IPC 在途）：无凭证真实入口切夹先拒；真凭证切夹后重挂即切到目标图（flush-first 挂起，不等回执）', async () => {
    stubApi.lineage.graph.mockResolvedValue({ ok: true, data: chain() })
    await verifyCurrentFolder(MAIN)
    await mount(<LineagePage />)
    await flush()
    await unmount()
    let release!: (v: { ok: true; data: LineageNode }) => void
    stubApi.lineage.patchNode.mockImplementation(() => new Promise((r) => { release = r }))
    act(() => {
      state().moveNode('C', 5, 5)
      void state().save()
    })
    await flush(2)
    expect(state().saveStatus).toBe('saving') // 前提：写 IPC 在途
    // ── 无凭证负格：真实入口切夹在 select 提交前被拒 ──
    await mount(<NavGraphPicker />)
    await flush()
    const callsAtBlock = stubApi.lineage.graph.mock.calls.length
    await openPickerMenu()
    await pickGraph(F_X)
    expect(state().folderId, '门拦：留原图').toBe('__main__')
    expect(selectCalls()).toHaveLength(0)
    expect(graphCalls().slice(callsAtBlock)).toEqual([])
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH, 'info')
    await unmount()
    // ── 已核 C 未变，按实夹重挂：原图投影仍在、在途写保留（正文不出现在错夹）──
    await mount(<LineagePage />)
    await flush()
    expect(graphCalls().slice(callsAtBlock)).toEqual([])
    expect(state().saveStatus).toBe('saving')
    expect(host?.textContent, '原图投影仍在').toContain('扩散模型起点')
    await unmount()
    release({ ok: true, data: { ...node('C'), x: 5, y: 5, updatedAt: 'server' } }) // 用例自清：在途回执放行（不向定稿收口泄漏挂起）
    await flush()
    // ── 真凭证正格：独立扣放在途样本，门后先切、离场回执后到不串 ──
    await establishCredential(F_X)
    stubApi.lineage.graph.mockClear()
    stubApi.lineage.patchNode.mockImplementation(() => new Promise((r) => { release = r })) // 重新扣放在途
    act(() => {
      lineageRegistry.update('__main__', { queue: [{ kind: 'patch-node', id: 'C', patch: { x: 5, y: 5 } }], saveStatus: 'dirty' }) // F6 夹具注入（不改修订——非用户路径）
      void state().save()
    })
    await flush(2)
    expect(state().saveStatus).toBe('saving') // 前提：门后在途写扣住（F6 注入队列走真实写链）
    await mount(<NavGraphPicker />)
    await flush()
    // [T6.2 真门负例] F6 夹具注入的在途写：真实入口点击按现值拦
    await openPickerMenu()
    await pickGraph(F_X)
    expect(state().folderId, '真门负例：在途写在 select 提交前被拒').toBe('__main__')
    expect(selectCalls(), '真门负例：零 select 提交').toHaveLength(0)
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH, 'info')
    // [T6.2 F6 后段] 真门负例断言完成、手注之后、点击之前：单笔准入（两入口各
    // 恰一次；真实 select/CAS、切换、写入与原断言完整；真实激活后立刻还原）
    const f6 = grantF6EntryOnce()
    try {
      await openPickerMenu()
      await pickGraph(F_X)
      expect(await waitFor(() => useLibraryStore.getState().ctx?.folderId === F_X), '真实入口切夹换装已核 C').toBe(true)
      f6.assertUsedExactlyOnce()
      f6.restore() // 真实激活后立刻还原（不漏到后续段）
      await unmount()
      await mount(<LineagePage />)
      await flush()
      expect(state().folderId, '凭证放行——saving 不阻切（§2.5 #32「不由 saving 阻切」）').toBe(F_X)
      expect(graphCalls().at(-1)).toEqual({ folderId: F_X })
      release({ ok: true, data: { ...node('C'), x: 5, y: 5, updatedAt: 'server' } })
      await flush()
      expect(lineageRegistry.entry('__main__')?.data.saveStatus).toBe('clean') // 离场回执后到只写挂起会话
    } finally {
      f6.restore()
    }
  })
})

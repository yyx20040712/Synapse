// @vitest-environment jsdom
/** [B4 L2 §8.1/§8.3][T6.2] 同图重挂复用驻留数据。目录请求拒绝时不替用户写入；
 *  另测已核范围与旧投影不同的挂载接缝，观察已接收的写，不借导航放行制造旧投影。 */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LineageEdge, LineageNode } from '../../../src/shared/models/lineage'

import {
  F_X, MAIN, flush, graphCalls, host, mount, resetLineageWorld, selectCalls,
  stubApi, teardownLineageWorld, unmount, verifyCurrentFolder
} from './lineage-folder-scope-world'
import { deferred } from '../../utils/reader-note-raw-gates'
import { toastStoreSpy } from '../../utils/api-client-mock'
import { requestFolderNavigation } from '../../../src/renderer/app/folder-navigation'
import { TOPIC_SWITCH_FINALIZE_REQUIRED } from '../../../src/renderer/app/topic-finalize/switch-gate'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { LineagePage } from '../../../src/renderer/features/lineage/LineagePage'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'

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
  // jsdom 不做布局。补齐画布、月框与三张同列卡片的矩形，让两条边按真实几何规则走线。
  const measure = HTMLElement.prototype.getBoundingClientRect
  const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const row = ['A', 'B', 'C'].indexOf(this.dataset.nodeId ?? '')
    if (row >= 0) return new DOMRect(100, 100 + row * 180, 128, 72)
    if (this.classList.contains('month-frame')) return new DOMRect(66, 40, 500, 540)
    if (this.classList.contains('tl-content')) return new DOMRect(0, 0, 600, 640)
    return measure.call(this)
  })
  stubApi.lineage.graph.mockReset()
  stubApi.lineage.patchNode.mockReset()
  stubApi.lineage.patchNode.mockImplementation(async (req: Partial<LineageNode>) => ({ ok: true, data: { ...node(String(req.id)), ...req, updatedAt: 'server' } }))
  return () => { rect.mockRestore() }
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

async function openSource(): Promise<void> {
  stubApi.lineage.graph.mockResolvedValue({ ok: true, data: chain() })
  await verifyCurrentFolder(MAIN)
  await mount(<LineagePage />)
  await flush()
  // 让原图的首帧走线在卸载前完成，不依赖宿主能否在一帧内切页。
  await act(async () => { await new Promise<number>(requestAnimationFrame) })
  expect(host?.querySelectorAll('path.tl-edge').length).toBe(2)
  expect(host?.textContent).toContain('扩散模型起点')
  await unmount()
  stubApi.lineage.graph.mockClear()
  state().moveNode('C', 5, 5)
}

// [R14] 只测目录公共请求的边界。真实离图会主动交稿，不把这个待写前提当作离图行为。
it.each(['dirty', 'saving'] as const)('原图为 %s 时目录进图被拒，不补写、不预读；回原图保留在途状态', async (phase) => {
  await openSource()
  const hold = deferred()
  if (phase === 'saving') {
    stubApi.lineage.patchNode.mockImplementationOnce(async () => {
      await hold.promise
      return { ok: true, data: node('C', { x: 5, y: 5 }) }
    })
    void state().save()
    await flush()
  }
  try {
    expect(state().saveStatus).toBe(phase)
    expect(await requestFolderNavigation({ kind: 'lineage', targetFolderId: F_X })).toBe('blocked')
    expect(selectCalls()).toEqual([])
    expect(state().folderId).toBe(MAIN)
    expect(toastStoreSpy).toHaveBeenCalledTimes(1)
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED, 'info')
    await mount(<LineagePage />)
    expect(graphCalls()).toEqual([])
    expect(host?.textContent).toContain('扩散模型起点')
    expect(state().saveStatus).toBe(phase)
    expect(state().inflight !== null).toBe(phase === 'saving')
    expect(state().queue).toHaveLength(1)
    expect(stubApi.lineage.patchNode).toHaveBeenCalledTimes(phase === 'saving' ? 1 : 0)
  } finally {
    hold.release()
    await act(async () => { await state().save() })
  }
  expect(stubApi.lineage.patchNode).toHaveBeenCalledTimes(1)
  expect(selectCalls()).toEqual([])
})

// [INV-188] 门后投影对照：只装配已核乙夹，不伪造一次带稿跨夹成功的用户操作。
it.each(['dirty', 'saving'] as const)('挂载已核乙图时甲图为 %s：不等回执，甲稿只交一次，迟到回执只写甲', async (phase) => {
  await openSource()
  const source = lineageRegistry.entry(MAIN)!
  const hold = deferred()
  stubApi.lineage.patchNode.mockImplementationOnce(async () => {
    await hold.promise
    return { ok: true, data: { ...node('C', { x: 5, y: 5 }), updatedAt: 'server' } }
  })
  if (phase === 'saving') {
    void state().save()
    await flush()
  }
  const checkTarget = (): void => {
    expect(state().folderId).toBe(F_X)
    expect(state().saveStatus).toBe('clean')
    expect(state().queue).toHaveLength(0)
    expect(state().inflight === null).toBe(true)
    expect(state().nodes.map((n) => [n.id, n.folderId])).toEqual([['X', F_X]])
    expect(host?.textContent).toContain('乙图的独立文献')
    expect(host?.textContent).not.toContain('扩散模型起点')
  }
  try {
    expect(source.data.saveStatus).toBe(phase)
    await verifyCurrentFolder(F_X)
    stubApi.lineage.graph.mockResolvedValue({ ok: true, data: {
      nodes: [node('X', { folderId: F_X, title: '乙图的独立文献' })], edges: []
    } })
    await mount(<LineagePage />)
    await flush()
    expect(stubApi.lineage.patchNode).toHaveBeenCalledTimes(1)
    expect(stubApi.lineage.patchNode.mock.calls[0]![0]).toMatchObject({ id: 'C', x: 5, y: 5 })
    expect(source.data.saveStatus).toBe('saving')
    expect(source.data.inflight !== null).toBe(true)
    checkTarget()
  } finally {
    hold.release()
    await flush()
  }
  expect(lineageRegistry.entry(MAIN) === source).toBe(true)
  expect(source.data.saveStatus).toBe('clean')
  expect(source.data.inflight === null).toBe(true)
  expect(source.data.queue).toHaveLength(0)
  expect(source.data.nodes.find((n) => n.id === 'C')).toMatchObject({ x: 5, y: 5 })
  expect(stubApi.lineage.patchNode).toHaveBeenCalledTimes(1)
  expect(graphCalls()).toEqual([{ folderId: F_X }])
  checkTarget()
})

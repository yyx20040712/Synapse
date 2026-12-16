// @vitest-environment jsdom
/**
 * [F-UNDOHIST-02 W6b] 脉络图定稿门隔离档组件合约（复审条件 C2/N2——既有
 * lineage-nav-graph-picker/lineage-page-mount-flush-first 文件零改；隔离档新
 * 用例一律新建独立文件，文件级 vi.mock(isolation-build)=true＋桥桩＋backend=reader）。
 *
 * 锁面（计划 §3 验收）：picker 选异图被拦（store folderId 不变、registry 零
 * activate、零 graph IPC、toast=W6b 文案）；挂载效应 target≠current 未定稿被
 * 拦（独立用例——已决②恢复异图同按门拦）；failed 终态仍拦；flight 在途 busy
 * 文案；同目标豁免（picker 同图/同图挂载短路零 toast）；定稿后放行（setFolder
 * 原语义+离场 flushFirst 夹具——F6，registry 注入不递增 editRevision，非真实
 * 用户编辑路径）；内部收口零拦（reconcile fallbackToMain）；
 * LineagePage「去文献库」挂载夹具被拦（W6a 第四点——N6/C2，沿 mount-flush-first
 * 模式）。open-lineage/open-library 总线消费零门=组合结构面（挂点全集 grep 复核）。
 * [W12-E2 01 批中性拆件] 共享夹具（桥桩/图桩/finalize/挂载与 picker 助手/钩子体）
 * 迁驻 lineage-switch-gate-world；本件七个 describe 断言逐字未改。
 * [Task 4 T4] 恢复待令会话×库异图与恢复载入两格（原 L209/L231 的恢复特例）随磁盘
 * 恢复域退役删除；其余格与断言未动。
 */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import { toastStoreSpy } from '../../utils/api-client-mock'

import { LineagePage } from '../../../src/renderer/features/lineage/LineagePage'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { setupFinalizeIoWorld, installCommentWriteGate, startRealCommentWrite, waitForCommentWriteHeld } from '../../utils/w11-t-finalize-io'
import { runTopicGlobalFinalize } from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import {
  TOPIC_SWITCH_FINALIZE_BUSY,
  TOPIC_SWITCH_FINALIZE_REQUIRED,
  TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH
} from '../../../src/renderer/app/topic-finalize/switch-gate'
import { OPEN_LIBRARY_EVENT } from '../../../src/renderer/shared/open-library-bus'
import {
  chainGraph,
  finalizeFailed,
  finalizeSuccessfully,
  flush,
  graphCalls,
  host,
  mount,
  node,
  openMenu,
  pickFolder,
  renderPicker,
  scopeTo,
  setupWorld,
  stubApi,
  teardownWorld,
  unmount
} from './lineage-switch-gate-world'

beforeEach(() => {
  setupWorld()
})

afterEach(async () => {
  await teardownWorld()
})

describe('W6b picker 选异图被拦（验收 #1——无凭证）', () => {
  it('store folderId 不变、registry 零 activate、零 graph IPC、toast=W6b 文案恰一次、菜单收起', async () => {
    useLineageStore.setState({ folderId: '__main__', status: 'ready' })
    await renderPicker()
    const activateSpy = vi.spyOn(lineageRegistry, 'activate')
    await openMenu()
    await pickFolder('f-x')
    expect(useLineageStore.getState().folderId, 'setFolder 零调用').toBe('__main__')
    expect(activateSpy).not.toHaveBeenCalled()
    expect(graphCalls(), '零 graph IPC').toEqual([])
    expect(toastStoreSpy).toHaveBeenCalledTimes(1)
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH, 'info')
    expect(host?.querySelector('[data-testid="lineage-nav-graph-menu"]'), '菜单关闭=交互反馈保留').toBeNull()
    activateSpy.mockRestore()
  })
})

describe('W6b 挂载效应 target≠current 未定稿被拦（验收 #2——F4/已决②）', () => {
  it('无凭证挂载（scope 目标≠当前会话图）：toast=W6b+setFolder 零调用+当前图投影仍显示', async () => {
    stubApi.lineage.graph.mockResolvedValue(chainGraph())
    await mount(<LineagePage />)
    await flush()
    expect(useLineageStore.getState().folderId).toBe('__main__')
    await unmount()
    scopeTo('f-x')
    stubApi.lineage.graph.mockClear()
    await mount(<LineagePage />)
    await flush()
    expect(useLineageStore.getState().folderId, 'setFolder 零调用——folderId 不变').toBe('__main__')
    expect(graphCalls(), '零 graph IPC（目标图不取数）').toEqual([])
    expect(host?.textContent, '当前图投影仍显示（非目标图空壳）').toContain('扩散模型起点')
    expect(toastStoreSpy).toHaveBeenCalledTimes(1)
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH, 'info')
  })
})

describe('W6b failed 终态与 flight 在途（验收 #3/#4）', () => {
  it('定稿 failed 后 picker 异图仍拦（凭证不建档）', async () => {
    await finalizeFailed()
    useLineageStore.setState({ folderId: '__main__', status: 'ready' })
    await renderPicker()
    await openMenu()
    await pickFolder('f-x')
    expect(useLineageStore.getState().folderId).toBe('__main__')
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH, 'info')
  })

  it('定稿 failed 后挂载异图仍拦', async () => {
    stubApi.lineage.graph.mockResolvedValue(chainGraph())
    await mount(<LineagePage />)
    await flush()
    await unmount()
    await finalizeFailed()
    scopeTo('f-x')
    await mount(<LineagePage />)
    await flush()
    expect(useLineageStore.getState().folderId).toBe('__main__')
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH, 'info')
  })

  it('flight 在途（真实写 IO 扣交付——[W11-T]）：picker 异图→busy 文案（busy 优先于 blocked）', async () => {
    // [W11-T 回炉 B1] 真实 coordinator＋SQLite 世界：写目标=真实库行种子，
    // 门扣在委托之前（release 后真实提交）
    const world = setupFinalizeIoWorld()
    world.seedCommentTarget('p-flight', { instanceId: 'i1', editRevision: 0, unfinalized: true })
    const gate = installCommentWriteGate({ holdReply: true })
    startRealCommentWrite('p-flight', 'W6b 在途批注正文')
    await waitForCommentWriteHeld(gate)
    const flight = runTopicGlobalFinalize()
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    useLineageStore.setState({ folderId: '__main__', status: 'ready' })
    await renderPicker()
    await openMenu()
    await pickFolder('f-x')
    expect(useLineageStore.getState().folderId).toBe('__main__')
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_BUSY, 'info')
    gate.release()
    expect((await flight).outcome).toBe('success')
  })
})

describe('W6b 同目标豁免（验收 #5——F3 隔离档零 toast）', () => {
  it('picker 选当前图（同值重选）：零 toast 零门、同值语义（folderId 不变+零新 graph IPC）', async () => {
    useLineageStore.setState({ folderId: 'f-x', status: 'ready' })
    await renderPicker()
    await openMenu()
    await pickFolder('f-x')
    expect(useLineageStore.getState().folderId).toBe('f-x')
    expect(graphCalls(), '同值重选=既有会话不双取（§8.3）').toEqual([])
    expect(toastStoreSpy).not.toHaveBeenCalled()
    expect(host?.querySelector('[data-testid="lineage-nav-graph-menu"]')).toBeNull()
  })

  it('同图挂载短路（无凭证）：零门零 toast 零 graph IPC（既有 §8.3 短路保持在前）', async () => {
    stubApi.lineage.graph.mockResolvedValue(chainGraph())
    await mount(<LineagePage />)
    await flush()
    await unmount()
    stubApi.lineage.graph.mockClear()
    await mount(<LineagePage />)
    await flush()
    expect(graphCalls(), 'ready+needsReload=0 同图重挂零 IPC').toEqual([])
    expect(toastStoreSpy).not.toHaveBeenCalled()
  })
})

describe('W6b 定稿后放行（验收 #6——真实凭证+F6 flushFirst 夹具案）', () => {
  it('定稿成功后 picker 异图放行：setFolder 原语义（folderId 变+目标图取数+零 toast）；离场会话注入 pending 队列→flushFirst 执行', async () => {
    stubApi.lineage.graph.mockResolvedValue(chainGraph())
    await mount(<LineagePage />)
    await flush()
    await unmount()
    await finalizeSuccessfully()
    // F6 夹具案（计划明示非真实用户编辑路径）：定稿收口后参与者已清，真实用户
    // 编辑会推进 editRevision 使向量失配被门拦——「真实凭证+待落定写」纯真实
    // 路径不可共存；经 registry 注入口向离场会话注入 pending 队列（不递增
    // editRevision），验证「门放行后 setFolder 副作用链完整」
    lineageRegistry.update('__main__', { queue: [{ kind: 'remove-edge', id: 'e-x' }], saveStatus: 'dirty' })
    const leavingLane = lineageRegistry.entry('__main__')!.lane
    const flushFirstSpy = vi.spyOn(leavingLane, 'flushFirst')
    useLineageStore.setState({ folderId: '__main__', status: 'ready' })
    await renderPicker()
    await openMenu()
    await pickFolder('f-x')
    expect(useLineageStore.getState().folderId, '门放行→setFolder 原语义执行').toBe('f-x')
    expect(graphCalls().at(-1)).toEqual({ folderId: 'f-x' })
    // 既有原语义含立即 flushFirst+拖拽收口后的补发（§8.1 两处调用点）——断言「执行过」
    expect(flushFirstSpy.mock.calls.length, '离场会话 flush-first 执行（副作用链完整）').toBeGreaterThan(0)
    flushFirstSpy.mockRestore()
    expect(toastStoreSpy).not.toHaveBeenCalled()
  })
})

describe('W6b 内部收口不误拦（验收 #7——F3 隔离档零 toast）', () => {
  it('reconcile fallbackToMain（无凭证，picker 挂载路径）：回退主图零 toast 零拦截', async () => {
    // f-x 会话 IO clean；folders.list 落定无 f-x→reconcile 清会话+回退主图
    useLineageStore.setState({ folderId: 'f-x', status: 'ready' })
    const foldersNow = [{ id: '__main__', name: '主图', position: 0, paperCount: 0 }]
    stubApi.folders.list.mockImplementation(async () => ({ ok: true as const, data: foldersNow }))
    await renderPicker()
    await flush()
    expect(useLineageStore.getState().folderId, 'fallbackToMain 照常').toBe('__main__')
    expect(toastStoreSpy, '内部收口不消费门').not.toHaveBeenCalled()
  })
})

describe('W6a 第四点：LineagePage「去文献库」挂载夹具被拦（N6/C2）', () => {
  it('无凭证点「去文献库」：toast=W6a 文案恰一次、零 OPEN_LIBRARY_EVENT、library query/选中不变', async () => {
    stubApi.lineage.graph.mockResolvedValue({
      ok: true as const,
      data: { nodes: [node('A', { title: '扩散模型起点', folderId: 'f-lib' })], edges: [] }
    })
    await mount(<LineagePage />)
    await flush()
    const cardA = host?.querySelector('[data-node-id="A"]')
    if (cardA === null || cardA === undefined) throw new Error('节点 A 未渲染')
    await act(async () => {
      cardA.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()
    const libBtn = host?.querySelector('[data-testid="card-goto-library"]') as HTMLButtonElement | null
    if (libBtn === null) throw new Error('去文献库钮未渲染（侧栏选中面未就绪）')
    const queryBefore = useLibraryStore.getState().query
    const seen: string[] = []
    const listener = (): void => {
      seen.push('fired')
    }
    window.addEventListener(OPEN_LIBRARY_EVENT, listener)
    try {
      await act(async () => {
        libBtn.click()
      })
      await flush()
      expect(seen, 'open-library 总线不派发（零 requestOpenLibrary）').toEqual([])
      expect(useLibraryStore.getState().query, 'setQuery 零调用——query 等价').toEqual(queryBefore)
      expect(useLibraryStore.getState().selectedId, 'selectPaper 零调用').toBeNull()
      expect(toastStoreSpy).toHaveBeenCalledTimes(1)
      expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED, 'info')
    } finally {
      window.removeEventListener(OPEN_LIBRARY_EVENT, listener)
    }
  })
})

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
 *
 * [T6.1-B 迁移（graph-delta §B.1/§C——准入落点=点击后、select 提交前）] 图挂载
 * 依据=已核 C（library.store ctx），原「W6b 挂载门」随显示同步退役：跨夹拒绝
 * 观察点迁至选夹链（真实入口提交、select 提交前判 verdict），新增零 select 提交
 * 等强观察；「挂载异图仍拦」两格的触发链（手改 query 制造切图）与新入口正面冲突，
 * 退役改锁等强负例「沉睡缓存投影 G 不进判定（按 G 误拦即红）」与「failed 后挂载
 * 仍按 C 呈现原图实字」。本件零手改 query 切图夹具（scopeTo 退役）；已核 C 一律
 * 经 verifyCurrentFolder 走真实首核入口（局部桥=显式实夹+严格 expected 四键
 * CAS——禁全局默认核成）。异夹侧板回库拒绝零广播负例保留；「正确归属成功一次」
 * 真实按钮对照=active-folder-return.test.tsx（不重演副作用）。
 * [T6.2 迁移（进入链 D1+folderWork 终查）] 原「无凭证」只读签负例（验收 #1、W6a
 * 异夹回库）改经 installFolderWorkBridge 局部注入准确 hasHistory 事实（严格完整
 * 来源/目标核对）走真门，拦截与文案断言逐字保留；验收 #6 F6 后半段：真门负例
 * （手注待写按现值拦）完成后，仅在该段点击前经 f6-graph-entry-fixture 单笔准入
 * （checkDeparture/hasPendingNavigationWork 各恰一次，真实 select/CAS 与写入，
 * 真实激活后立刻还原）；自然干净/同值豁免正例不使用准入。
 */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import { toastStoreSpy } from '../../utils/api-client-mock'
import { deferred } from '../../utils/reader-note-raw-gates'
import { currentNavigationId } from '../../../src/renderer/app/folder-navigation'
import { Rail } from '../../../src/renderer/app/Rail'
import { useAppNavigation } from '../../../src/renderer/app/useAppNavigation'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'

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
  GATE_GEN,
  graphCalls,
  host,
  installFolderWorkBridge,
  mount,
  node,
  openMenu,
  pickFolder,
  renderPicker,
  setupWorld,
  stubApi,
  teardownWorld,
  unmount,
  verifyCurrentFolder,
  selectCalls,
  WS_ID
} from './lineage-switch-gate-world'
import { grantF6EntryOnce } from './f6-graph-entry-fixture'

beforeEach(() => {
  setupWorld()
})

afterEach(async () => {
  await teardownWorld()
})

/** 有界轮转等待（世界件 flush 之上；不靠超时制造红例） */
async function waitFor(pred: () => boolean, turns = 40): Promise<boolean> {
  for (let i = 0; i < turns && !pred(); i += 1) {
    await flush(1)
  }
  return pred()
}

describe('W6b picker 选异图被拦（验收 #1——无凭证）', () => {
  it('store folderId 不变、registry 零 activate、零 select 提交、零 graph IPC、toast=W6b 文案恰一次、菜单收起', async () => {
    await verifyCurrentFolder('__main__') // 已核 C 经真实首核入口安装（非默认核成）
    // [T6.2 迁移] 原「无凭证」只读签负例：工作前提改局部注入准确 hasHistory 事实
    // （installFolderWorkBridge 严格核对完整来源四键与目标在册；缺桥不得假通过）。
    // 拦截、零提交、零读与 W6b 文案断言逐字保留。
    installFolderWorkBridge({ hasHistory: true })
    useLineageStore.setState({ folderId: '__main__', status: 'ready' })
    await renderPicker()
    const activateSpy = vi.spyOn(lineageRegistry, 'activate')
    await openMenu()
    await pickFolder('f-x')
    expect(useLineageStore.getState().folderId, 'setFolder 零调用').toBe('__main__')
    expect(activateSpy).not.toHaveBeenCalled()
    expect(selectCalls(), '拒绝在 select 提交前（准入落点=点击后、提交前）').toHaveLength(0)
    expect(graphCalls(), '零 graph IPC').toEqual([])
    expect(toastStoreSpy).toHaveBeenCalledTimes(1)
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH, 'info')
    expect(host?.querySelector('[data-testid="lineage-nav-graph-menu"]'), '菜单关闭=交互反馈保留').toBeNull()
    activateSpy.mockRestore()
  })
})

describe('W6b 挂载效应 target≠current（验收 #2——原挂载门随已核 C 显示同步退役）', () => {
  it('沉睡缓存投影 G=f-x 不进判定：无凭证挂载不因 G≠已核 C 误拦课题定稿，按 C 单点同步回原图实字（零 select/零目标读/零 toast）', async () => {
    // 已核 C=__main__ 在装且原图投影就绪（真实链取数）
    stubApi.lineage.graph.mockResolvedValue(chainGraph())
    await verifyCurrentFolder('__main__')
    await mount(<LineagePage />)
    await flush()
    expect(useLineageStore.getState().folderId).toBe('__main__')
    await unmount()
    // 构造沉睡缓存投影 G=f-x（上次图——非来源夹；G 只是旧投影，不进任何判定）
    lineageRegistry.ensure('f-x')
    lineageRegistry.update('f-x', { status: 'ready', folderId: 'f-x' })
    lineageRegistry.activate('f-x')
    expect(useLineageStore.getState().folderId, '前提：缓存投影 G=f-x').toBe('f-x')
    stubApi.lineage.graph.mockClear()
    await mount(<LineagePage />)
    await flush()
    expect(useLineageStore.getState().folderId, '挂载按已核 C 单点同步——G 不误拦不误显').toBe('__main__')
    expect(graphCalls(), '原图=已核来源：零新增读（零目标图取数）').toEqual([])
    expect(selectCalls(), '显示同步不是课题切换决定——零 select').toHaveLength(0)
    expect(host?.textContent, '原图实字仍显示（正文不出现在错夹）').toContain('扩散模型起点')
    expect(toastStoreSpy, '按 G 误拦即红（负例锚）').not.toHaveBeenCalled()
  })
})

it('图页定稿时不能从侧栏进入空阅读器，结束后必须手动重选', async () => {
  function WithRail() {
    const { view, onRailView } = useAppNavigation()
    return <><Rail view={view} onView={onRailView} />{view === 'lineage' && <LineagePage />}</>
  }
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  stubApi.lineage.graph.mockResolvedValue(chainGraph())
  await verifyCurrentFolder()
  await mount(<WithRail />)
  const click = async (label: string) => act(async () => {
    host!.querySelector<HTMLButtonElement>(`nav.rail [aria-label="${label}"]`)!.click()
  })
  const current = () => host?.querySelector('nav.rail [aria-current="page"]')?.getAttribute('aria-label')
  await click('脉络')
  expect(host?.textContent).toContain('扩散模型起点')

  const gate = deferred()
  const bridge = window.apiHistoryIsolation!
  const submit = bridge.submit.bind(bridge)
  const held = vi.spyOn(bridge, 'submit').mockImplementationOnce(async (req) => {
    await gate.promise
    return submit(req)
  })
  let flight!: ReturnType<typeof runTopicGlobalFinalize>
  await act(async () => { flight = runTopicGlobalFinalize() })
  try {
    expect(await waitFor(() => held.mock.calls.length === 1)).toBe(true)
    const before = currentNavigationId()
    await click('阅读器')
    expect(current()).toBe('脉络')
    expect(currentNavigationId()).toBe(before)
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_BUSY, 'info')
  } finally {
    await act(async () => { gate.release(); await flight })
    held.mockRestore()
  }
  expect((await flight).outcome).toBe('success')
  expect(current()).toBe('脉络')
  await click('阅读器')
  expect(current()).toBe('阅读器')
})

describe('W6b failed 终态与 flight 在途（验收 #3/#4）', () => {
  it('定稿 failed 后 picker 异图仍拦（凭证不建档）——有工作时原图 false-pass 负例：原图投影不被顶掉', async () => {
    stubApi.lineage.graph.mockResolvedValue(chainGraph())
    await verifyCurrentFolder('__main__')
    await mount(<LineagePage />)
    await flush()
    expect(host?.textContent, '前提：原图正文在场（有工作）').toContain('扩散模型起点')
    await act(async () => { await finalizeFailed() })
    const callsAtBlock = stubApi.lineage.graph.mock.calls.length
    await openMenu()
    await pickFolder('f-x')
    expect(useLineageStore.getState().folderId).toBe('__main__')
    expect(selectCalls()).toHaveLength(0)
    expect(graphCalls().slice(callsAtBlock), '零目标图读').toEqual([])
    expect(host?.textContent, '原图 false-pass 负例：原图实字仍显示（不被未授权切换顶掉）').toContain('扩散模型起点')
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH, 'info')
  })

  it('定稿 failed 后挂载仍按已核 C 呈现原图实字（拒绝面在点击链——上一格；挂载零误拦零 toast）', async () => {
    stubApi.lineage.graph.mockResolvedValue(chainGraph())
    await verifyCurrentFolder('__main__')
    await mount(<LineagePage />)
    await flush()
    await unmount()
    await act(async () => { await finalizeFailed() })
    stubApi.lineage.graph.mockClear()
    await mount(<LineagePage />)
    await flush()
    expect(useLineageStore.getState().folderId).toBe('__main__')
    expect(graphCalls(), '同图 ready 短路零新增读').toEqual([])
    expect(host?.textContent, '原图实字仍显示').toContain('扩散模型起点')
    expect(toastStoreSpy, '挂载零误拦（原挂载门随显示同步退役）').not.toHaveBeenCalled()
  })

  it('flight 在途（真实写 IO 扣交付——[W11-T]）：picker 异图→busy 文案（busy 优先于 blocked）——原图 false-pass 负例', async () => {
    stubApi.lineage.graph.mockResolvedValue(chainGraph())
    await verifyCurrentFolder('__main__')
    await mount(<LineagePage />)
    await flush()
    expect(host?.textContent, '前提：原图正文在场（有工作）').toContain('扩散模型起点')
    // [W11-T 回炉 B1] 真实 coordinator＋SQLite 世界：写目标=真实库行种子，
    // 门扣在委托之前（release 后真实提交）
    const world = setupFinalizeIoWorld()
    world.seedCommentTarget('p-flight', { instanceId: 'i1', editRevision: 0, unfinalized: true })
    const gate = installCommentWriteGate({ holdReply: true })
    startRealCommentWrite('p-flight', 'W6b 在途批注正文')
    await waitForCommentWriteHeld(gate)
    let flight!: ReturnType<typeof runTopicGlobalFinalize>
    await act(async () => {
      flight = runTopicGlobalFinalize()
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
    })
    const callsAtBlock = stubApi.lineage.graph.mock.calls.length
    await openMenu()
    await pickFolder('f-x')
    expect(useLineageStore.getState().folderId).toBe('__main__')
    expect(selectCalls()).toHaveLength(0)
    expect(graphCalls().slice(callsAtBlock), '零目标图读').toEqual([])
    expect(host?.textContent, '原图投影仍在（busy 拦截非空转——false-pass 负例）').toContain('扩散模型起点')
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_BUSY, 'info')
    await act(async () => {
      gate.release()
      expect((await flight).outcome).toBe('success')
    })
  })
})

describe('W6b 同目标豁免（验收 #5——F3 隔离档零 toast）', () => {
  it('picker 选主图（主图同值重选）：零 toast 零门零 select 零重取、同值语义（folderId 不变；离场 flush-first 正义务在 mount-flush-first 两正格保留）', async () => {
    // 主图同值：已核 C=__main__ 即实夹当前值（同值重选判据=已核 C，非投影 G）
    await verifyCurrentFolder('__main__')
    useLineageStore.setState({ folderId: '__main__', status: 'ready' })
    await renderPicker()
    await openMenu()
    await pickFolder('__main__')
    expect(useLineageStore.getState().folderId).toBe('__main__')
    expect(selectCalls(), '同值重选零提交').toHaveLength(0)
    expect(graphCalls(), '同值重选=既有会话不双取（§8.3）').toEqual([])
    expect(toastStoreSpy).not.toHaveBeenCalled()
    expect(host?.querySelector('[data-testid="lineage-nav-graph-menu"]')).toBeNull()
  })

  it('同图挂载短路：零门零 toast 零 graph IPC（既有 §8.3 短路保持在前；判据=已核 C+会话态，与凭证无关——原「无凭证」框架随挂载门退役）', async () => {
    stubApi.lineage.graph.mockResolvedValue(chainGraph())
    await verifyCurrentFolder('__main__')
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
  it('定稿成功后 picker 异图放行：选夹链 select（严格 expected）→LineagePage 按 C 单点 setFolder 原语义（folderId 变+目标图取数+零 toast）；离场会话注入 pending 队列→flushFirst 执行', async () => {
    stubApi.lineage.graph.mockResolvedValue(chainGraph())
    await verifyCurrentFolder('__main__')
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
    await mount(<LineagePage />) // 重挂按已核 C=__main__：同图 ready 短路零读
    await flush()
    // [T6.2 真门负例] 手注待写后真实入口点击：新进入链 D1 按现值拦——旧确认
    // 不许可继续写（拦截观察点=select 提交前，与验收 #1 同面）
    await openMenu()
    await pickFolder('f-x')
    expect(useLineageStore.getState().folderId, '真门负例：手注待写在 select 提交前被拒').toBe('__main__')
    expect(selectCalls(), '真门负例：零 select 提交').toHaveLength(0)
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH, 'info')
    toastStoreSpy.mockClear()
    // [T6.2 F6 后段] 真门负例断言完成、手注之后、点击之前：单笔准入（两入口各
    // 恰一次；真实 select/CAS、切换、写入与原断言完整；真实激活后立刻还原）
    const f6 = grantF6EntryOnce()
    try {
      await openMenu()
      await pickFolder('f-x')
      expect(await waitFor(() => useLineageStore.getState().folderId === 'f-x'), '门放行→按 C 单点同步目标图').toBe(true)
      f6.assertUsedExactlyOnce()
      f6.restore() // 真实激活后立刻还原（不漏到后续段）
      expect(graphCalls().at(-1)).toEqual({ folderId: 'f-x' })
      expect(selectCalls()).toEqual([
        {
          kind: 'select',
          expected: { workspaceId: WS_ID, generation: GATE_GEN, folderId: '__main__', folderEpoch: 0 },
          targetFolderId: 'f-x'
        }
      ])
      // 既有原语义含立即 flushFirst+拖拽收口后的补发（§8.1 两处调用点）——断言「执行过」
      expect(flushFirstSpy.mock.calls.length, '离场会话 flush-first 执行（副作用链完整）').toBeGreaterThan(0)
      flushFirstSpy.mockRestore()
      expect(toastStoreSpy).not.toHaveBeenCalled()
    } finally {
      f6.restore()
    }
  })
})

describe('W6b 内部收口不误拦（验收 #7——F3 隔离档零 toast）', () => {
  it('reconcile fallbackToMain（无凭证，picker 挂载路径）：回退主图零 toast 零拦截', async () => {
    // 已核 C=__main__ 在清单→含 C 判定沿：f-x 会话 IO clean→#42/#40 清出→
    // fallbackToMain（内部收口不消费门）
    await verifyCurrentFolder('__main__')
    useLineageStore.setState({ folderId: 'f-x', status: 'ready' })
    const foldersNow = [{ id: '__main__', name: '主图', position: 0, paperCount: 0 }]
    stubApi.folders.list.mockImplementation(async () => ({ ok: true as const, data: foldersNow }))
    await renderPicker()
    await flush()
    expect(useLineageStore.getState().folderId, 'fallbackToMain 照常').toBe('__main__')
    expect(selectCalls(), '内部收口零 select').toHaveLength(0)
    expect(toastStoreSpy, '内部收口不消费门').not.toHaveBeenCalled()
  })
})

describe('W6a 第四点：LineagePage「去文献库」异夹卡被拦（N6/C2——受控错属卡实际点侧板）', () => {
  it('无凭证点「去文献库」：toast=W6a 文案恰一次、零 OPEN_LIBRARY_EVENT、library query/选中不变、零 select 提交', async () => {
    stubApi.lineage.graph.mockResolvedValue({
      ok: true as const,
      // 异夹卡目标=在册实夹（folderWork 严格目标核——原 f-lib 不在本世界活夹清单）
      data: { nodes: [node('A', { title: '扩散模型起点', folderId: 'f-x' })], edges: [] }
    })
    await verifyCurrentFolder('__main__') // 主图回库要实夹——已核 C 经真实首核安装
    // [T6.2 迁移] 原「无凭证」异夹回库只读签负例：工作前提改局部注入准确
    // hasHistory 事实（严格核对完整来源与目标）；拦截/零广播/零选中/零 select
    // 与 W6a 文案断言逐字保留
    installFolderWorkBridge({ hasHistory: true })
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
      expect(selectCalls(), '异夹意图在 select 提交前被拒').toHaveLength(0)
      expect(toastStoreSpy).toHaveBeenCalledTimes(1)
      expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED, 'info')
    } finally {
      window.removeEventListener(OPEN_LIBRARY_EVENT, listener)
    }
    // 正确归属回库成功（真实按钮监听 OPEN_LIBRARY_EVENT 核 query/选中/后发一次）
    // =active-folder-return.test.tsx（[MAIN,'p-m']——不重演副作用）
  })
})

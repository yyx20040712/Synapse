// @vitest-environment jsdom
/** [F-UNDOHIST-02 W6b][UI01] 图页挂载与目录进图分开验证。目录请求只负责核实范围，
 *  通过后才挂载 LineagePage 并核实实际正文。失败保留原图，不代重试或定稿。
 *  #1/#5 的菜单与同夹豁免见 folder-nav-switch-gate、active-folder-graph；#4 的侧栏
 *  拦截另见 w6-switch-gate-isolation.spec.ts。离场写入见 lineage-page-mount-flush-first。
 *  [W12-E2 01] 文件级隔离桩仍在本件；严格来源、定稿和挂载夹具在 lineage-switch-gate-world。
 * [T6.1-B 迁移（graph-delta §B.1/§C——准入落点=点击后、select 提交前）] 图挂载
 * 依据=已核 C（library.store ctx），原「W6b 挂载门」随显示同步退役：跨夹拒绝
 * 观察点迁至选夹链（真实入口提交、select 提交前判 verdict），新增零 select 提交
 * 等强观察；「挂载异图仍拦」两格的触发链（手改 query 制造切图）与新入口正面冲突，
 * 退役改锁等强负例「沉睡缓存投影 G 不进判定（按 G 误拦即红）」与「failed 后挂载
 * 仍按 C 呈现原图实字」。本件零手改 query 切图夹具（scopeTo 退役）；已核 C 一律
 * 经 verifyCurrentFolder 走真实首核入口（局部桥=显式实夹+严格 expected 四键
 * CAS——禁全局默认核成）。异夹侧板回库拒绝零广播负例保留；「正确归属成功一次」
 * 真实按钮对照=active-folder-return.test.tsx（不重演副作用）。
 * [T6.2] W6a 异夹回库用真实历史判据，#6 按定稿后的来源事实核实，不替导航放行。
 */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import { toastStoreSpy } from '../../utils/api-client-mock'
import { deferred } from '../../utils/reader-note-raw-gates'
import { currentNavigationId, requestFolderNavigation } from '../../../src/renderer/app/folder-navigation'
import { Rail } from '../../../src/renderer/app/Rail'
import { useAppNavigation } from '../../../src/renderer/app/useAppNavigation'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'

import { useLineageGraphName } from '../../../src/renderer/features/lineage/use-lineage-graph-name'
import { LineagePage } from '../../../src/renderer/features/lineage/LineagePage'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { runTopicGlobalFinalize } from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { TOPIC_SWITCH_FINALIZE_BUSY, TOPIC_SWITCH_FINALIZE_REQUIRED } from '../../../src/renderer/app/topic-finalize/switch-gate'
import { OPEN_LIBRARY_EVENT } from '../../../src/renderer/shared/open-library-bus'
import {
  chainGraph,
  finalizeFailed,
  finalizeSuccessfully,
  flush,
  folderContext,
  GATE_GEN,
  graphCalls,
  host,
  installFolderWorkBridge,
  mount,
  node,
  setupWorld,
  stubApi,
  teardownWorld,
  unmount,
  verifyCurrentFolder,
  selectCalls,
  WS_ID
} from './lineage-switch-gate-world'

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

describe('W6b failed 终态（验收 #3）', () => {
  it('定稿 failed 后目录请求进异图仍拦（凭证不建档）——有工作时原图 false-pass 负例：原图投影不被顶掉', async () => {
    stubApi.lineage.graph.mockResolvedValue(chainGraph())
    await verifyCurrentFolder('__main__')
    await mount(<LineagePage />)
    await flush()
    expect(host?.textContent, '前提：原图正文在场（有工作）').toContain('扩散模型起点')
    await act(async () => { await finalizeFailed() })
    const callsAtBlock = stubApi.lineage.graph.mock.calls.length
    toastStoreSpy.mockClear() // 以下只计目录请求这一笔的提示
    // [UI01 第 2 项] 导航边界：图页离场后由目录公共请求进异图（不在旧图挂载下发导航）
    await unmount()
    const activateSpy = vi.spyOn(lineageRegistry, 'activate')
    try {
      expect(await requestFolderNavigation({ kind: 'lineage', targetFolderId: 'f-x' })).toBe('blocked')
      expect(useLineageStore.getState().folderId, 'setFolder 零调用').toBe('__main__')
      expect(activateSpy).not.toHaveBeenCalled()
      expect(selectCalls(), '拒绝在 select 提交前').toHaveLength(0)
      expect(graphCalls().slice(callsAtBlock), '零目标图读').toEqual([])
      expect(toastStoreSpy).toHaveBeenCalledTimes(1)
      expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED, 'info')
      // 被拒的请求不续切，也不补发核夹请求
      await flush()
      expect([selectCalls().length, folderContext.mock.calls.length], '拒绝后零提交、零补核（仅首核 resolve 一笔）').toEqual([0, 1])
      expect(toastStoreSpy).toHaveBeenCalledTimes(1)
    } finally {
      activateSpy.mockRestore()
    }
    await mount(<LineagePage />)
    await flush()
    expect(useLineageStore.getState().folderId).toBe('__main__')
    expect(graphCalls().slice(callsAtBlock), '同图 ready 短路零新增读').toEqual([])
    expect(host?.textContent, '原图 false-pass 负例：原图实字仍显示（不被未授权切换顶掉）').toContain('扩散模型起点')
    expect(selectCalls()).toHaveLength(0)
    expect(toastStoreSpy).toHaveBeenCalledTimes(1)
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
})

describe('W6b 同图挂载短路（验收 #5 挂载半——F3 隔离档零 toast；同夹右键豁免另件）', () => {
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

describe('W6b 定稿后放行（验收 #6——真实定稿成功＋目录公共请求；不手注门后状态）', () => {
  it('定稿成功不代切换；目录请求进异图放行：严格 select（expected=来源四键）→图页挂载按 C 单点同步（目标图取数＋实字），无额外重核、零 toast', async () => {
    stubApi.lineage.graph.mockImplementation(async ({ folderId }: { folderId: string }) =>
      folderId === 'f-x'
        ? { ok: true as const, data: { nodes: [node('X', { folderId: 'f-x', title: '乙图的独立文献' })], edges: [] } }
        : chainGraph())
    await verifyCurrentFolder('__main__')
    await mount(<LineagePage />)
    await flush()
    await unmount()
    await finalizeSuccessfully()
    // 定稿只收口来源工作，不替用户续切：切换须由其后再发的一次目录请求完成
    expect([selectCalls().length, useLineageStore.getState().folderId], '定稿不代切换：零 select、投影未动').toEqual([0, '__main__'])
    installFolderWorkBridge({ hasHistory: false }) // 定稿收口后主端事实=干净，走真门
    toastStoreSpy.mockClear()
    // [UI01 第 2 项] 导航边界：图页离场后由目录公共请求进异图；回执只换已核范围
    const activateSpy = vi.spyOn(lineageRegistry, 'activate')
    try {
      expect(await requestFolderNavigation({ kind: 'lineage', targetFolderId: 'f-x' })).toBe('entered')
      expect(selectCalls()).toEqual([
        {
          kind: 'select',
          expected: { workspaceId: WS_ID, generation: GATE_GEN, folderId: '__main__', folderEpoch: 0 },
          targetFolderId: 'f-x'
        }
      ])
      expect(activateSpy).not.toHaveBeenCalled()
      expect(graphCalls(), '回执不取目标图：读数发生在图页挂载').toEqual([{ folderId: '__main__' }])
      // 挂载段：LineagePage 按已核 C 单点同步目标图（setFolder 原语义）
      await mount(<LineagePage />)
      await flush()
      expect(activateSpy.mock.calls.map(([id]) => id)).toEqual(['f-x'])
      expect(useLineageStore.getState().folderId, '按已核范围单点同步目标图').toBe('f-x')
      expect(graphCalls().at(-1)).toEqual({ folderId: 'f-x' })
      expect(host?.textContent, '目标图实字').toContain('乙图的独立文献')
      expect(host?.textContent, '原图实字不出现在目标夹').not.toContain('扩散模型起点')
      // 无额外重核：首核 resolve 一笔之后只有本次 select，挂载不再核夹
      expect(folderContext.mock.calls.map(([req]) => req.kind)).toEqual(['resolve', 'select'])
      expect(toastStoreSpy).not.toHaveBeenCalled()
    } finally {
      activateSpy.mockRestore()
    }
  })
})

describe('W6b 内部收口不误拦（验收 #7——F3 隔离档零 toast）', () => {
  it('reconcile fallbackToMain（已核 C=主图的清单落定，图页首拉路径）：死夹会话确实清出、回退主图，零 toast 零 select', async () => {
    // 已核 C=__main__ 在清单→含 C 判定沿：f-x 会话 IO clean→#42/#40 清出→
    // fallbackToMain（内部收口不消费门）
    await verifyCurrentFolder('__main__')
    // 死夹会话真实在场（IO clean）：清出是否发生以此为准，不以投影键为准
    lineageRegistry.ensure('f-x')
    lineageRegistry.update('f-x', { status: 'ready', folderId: 'f-x' })
    lineageRegistry.activate('f-x')
    expect([lineageRegistry.entry('f-x')?.key, useLineageStore.getState().folderId], '前提：死夹会话在场且为活动投影').toEqual(['f-x', 'f-x'])
    const foldersNow = [{ id: '__main__', name: '主图', position: 0, paperCount: 0 }]
    stubApi.folders.list.mockImplementation(async () => ({ ok: true as const, data: foldersNow }))
    // 只挂清单读取，避免页面按已核范围同步投影，掩盖清单自身的清理结果。
    function Title(): JSX.Element { return <>{useLineageGraphName()}</> }
    await mount(<Title />)
    await flush()
    expect(lineageRegistry.entry('f-x') === undefined, '死夹会话清出（会话历史随之清）').toBe(true)
    expect([lineageRegistry.activeFolder(), useLineageStore.getState().folderId], 'fallbackToMain 照常').toEqual(['__main__', '__main__'])
    expect(graphCalls(), '回退只读主图一次').toEqual([{ folderId: '__main__' }])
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

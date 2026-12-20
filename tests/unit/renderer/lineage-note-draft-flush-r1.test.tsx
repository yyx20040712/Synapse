// @vitest-environment jsdom
/**
 * [F-VISFB-63 回炉轮 1] 悬浮笔记草稿×切图打断族（拆件自
 * lineage-note-draft-flush.test.tsx——500 行红线，F-VISFB-44 拆件先例）。
 * always-active（不经 guardedDescribe）。
 *
 * 覆盖：
 * - 切图打断（nav-graph-picker folder onClick fire 前置——62 号 R2③ 族）：
 *   草稿入队+dirty 确认分支挂起（取消=草稿保留）；R6②「放弃修改」确认分支
 *   （草稿随队列全弃：queue 空+clean+图切换生效）；
 * - R1 folders.changed→load 卸载丢稿链（门一双源 B/W）：重取分支+S4 回退
 *   分支均「发起重载前收口+dirty 跳过」——status 不翻 loading（LineagePage
 *   loading 帧卸载子树=组件态消亡，互锁只护 store 数据不护组件态）；
 * - R3 quit ④ noteDraftPending 独立锚（无挂载句柄+store clean→stillDirty=true）；
 * - R4 fire 吞句柄同步 throw（pending 保真+调用方不炸——不阻路由承诺）；
 * - R6① saving→clean 后立刻 fire（视图离场）——靶心后半段跨格。
 * 模块态隔离：单例逐用例复位（unregister+pending 清）；folders.changed
 * 订阅捕获驱动（stubApiEvents 注入）；量测桩口径同主件（own 域）。
 */
import { makeApiStub, stubApiEvents } from '../../utils/api-client-mock'
// [W12-E2 02c-tail] 世界迁移：草稿收口提交=用户语境→课题链——迁 w9-edge-scope-fixture
// 桥世界（先于被测模块加载——api-client-mock/lineage-note-draft 计数透传 mock 经本件注册）。
// 观察点换轨（语义不变）：B8 upsert IPC spy→桥 submit 记录＋dbNote 实读；队列投影→
// forwardSubmits 指令序。
import {
  api,
  dbNote,
  dbNoteRows,
  FOLDER,
  forwardSubmits,
  seedFolderRow,
  seedNote,
  setupEdgeScope,
  snap,
  show,
  teardownEdgeScope
} from './w9-edge-scope-fixture'
// [T6.1 局部夹具] 直接 picker 真实宿主+本地多夹严格 CAS 桥：生产投影 hook 宿主
// 单装、已核 C 只经真实 resolve 回执安装（lineage-picker-host 头注；代=w9 世界
// 当前实际会话代——经桥回包与已绑定历史核对同源）
import {
  bindFolderWorkBridge,
  bindPickerHostBridge,
  confirmPickerFolderGone,
  pickerResolveCount,
  verifyPickerHostFolder,
  waitForActiveGraph
} from './lineage-picker-host'
import { host, mountPickerWithNotes, mountPicker, mountNotes, editDraft, noteElOf, openPickerMenu, pickFolder, unmountNotes } from './lineage-note-draft-host'

const stubApi = makeApiStub({
  folders: { list: vi.fn() }
})
/** folders.changed 订阅捕获（R1 驱动面——重取/S4 两分支的事件入口） */
let foldersChangedCb: (() => void) | null = null
stubApiEvents({
  onFoldersChanged: (cb: () => void): (() => void) => {
    foldersChangedCb = cb
    return () => undefined
  }
})

import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { currentFixtureFolder } from '../../utils/renderer-fixture-folder'
import { lineageFolderReconcile } from '../../../src/renderer/features/lineage/lineage-folder-reconcile'
import { runQuitFlush } from '../../../src/renderer/app/quit-flush'
import { switchViewWithFlush } from '../../../src/renderer/app/view-flush'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import {
  noteDraftPending,
  registerNoteDraftFlush,
  setNoteDraftPending,
  unregisterNoteDraftFlush
} from '../../../src/renderer/features/lineage/lineage-note-draft'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH } from '../../../src/renderer/app/topic-finalize/switch-gate'
import {
  isCurrentFinalized,
  runTopicGlobalFinalize
} from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { toastStoreSpy } from '../../utils/api-client-mock'

/** [W12-E3 批01b·D1=A 门族] 凭证建立（本件=w9 桥世界——真桥已装）：目标图先物化
 *  （捕获集内——01a §7.2 边界）→runTopicGlobalFinalize 终态成功且 isCurrentFinalized()
 *  真（分层验证锁进本格）。凭证后重开的草稿虽未推进 entry 修订，仍使旧凭证不可用；
 *  重新显式定稿并核实原图正文后，用户重新发起切换。 */
async function establishCredential(): Promise<void> {
  lineageRegistry.ensure('f-2')
  const outcome = await runTopicGlobalFinalize()
  expect(outcome.outcome, '前提：真实定稿终态成功').toBe('success')
  expect(isCurrentFinalized(), '分层验证：封口回显后凭证谓词为真').toBe(true)
}

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const MAIN = FOLDER // 桥世界夹具图（会话与投影的图域——picker 字面 '__main__' 键保留）

/** 真库种子+读图投影重植（act 包裹——组件订阅面同帧重渲染） */
async function seedAndShow(id: string, content: string, folderId = MAIN): Promise<void> {
  seedNote(id, content, 100, 100, folderId)
  await act(async () => { show() })
}

const state = () => useLineageStore.getState()
const settle = async (turns = 6): Promise<void> => {
  for (let i = 0; i < turns; i += 1) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}
const upsQueue = () => forwardSubmits().filter((c) => c.command === 'floating-note-edit' || c.command === 'floating-note-add')
/** folders 两拉序（Once 队列——每次新数组引用驱动 [folders] effect） */
const seedFoldersTwoPulls = (
  first: Array<{ id: string; name: string }>,
  second: Array<{ id: string; name: string }>
): void => {
  stubApi.folders.list
    .mockResolvedValueOnce({ ok: true, data: first.map((f, i) => ({ ...f, position: i, paperCount: 0 })) })
    .mockResolvedValueOnce({ ok: true, data: second.map((f, i) => ({ ...f, position: i, paperCount: 0 })) })
}

beforeEach(async () => {
  vi.clearAllMocks()
  await setupEdgeScope()
  stubApi.folders.list.mockReset()
  stubApi.folders.list.mockResolvedValue({
    ok: true,
    data: [
      { id: '__main__', name: '主图', position: 0, paperCount: 0 },
      { id: 'f-2', name: '切换目标图', position: 1, paperCount: 0 },
      // [T6.1 局部夹具] 已核 C 在册（清单含当前夹——picker 清单落定判据=已核 C；
      // 缺失=过期清单沿只触发重核，S4 的 #42/#40 处置沿需要活夹清单含 FOLDER）
      { id: FOLDER, name: '边族图', position: 2, paperCount: 0 }
    ]
  })
  // 图权威读：各夹 folder 的行集（repo 行按 folderId 过滤——f-gone 等夹具图走同一口）
  api.lineage.graph.mockImplementation(async (req: { folderId: string }) => ({
    ok: true as const,
    data: {
      nodes: [],
      edges: [],
      lineTypeNames: ['待命名', '待命名', '待命名', '待命名', '待命名', '待命名'],
      paperMetrics: {},
      pubNos: {},
      tagNames: {},
      floatingNotes: dbNoteRows().filter((n) => n.folderId === req.folderId).map((n) => structuredClone(n))
    }
  }))
  show()
  // [T6.1 局部夹具] 已核夹只经真实首核回执安装：C.folderId=FOLDER 与 w9 桥世界
  // 会话/笔记实际归属完全一致（picker 清单桩已含 FOLDER——清单缺当前夹沿=只触发
  // 重核，不处置会话）；桥回包代=w9 世界当前实际会话代（与已绑定历史一致）。
  // 安装后 picker 切图点击走真实选夹链 W6b 拦截（无凭证 toast 负例照旧成立）
  bindPickerHostBridge({ folders: ['__main__', 'f-2', FOLDER], folderId: FOLDER, generation: snap().currentGeneration })
  await verifyPickerHostFolder(FOLDER)
  useLineageViewStore.setState({ mode: 'edit', tool: 'select', zoom: 1 })
  unregisterNoteDraftFlush()
  setNoteDraftPending(false)
  foldersChangedCb = null
  document.documentElement.style.removeProperty('--ui-scale')
})

afterEach(async () => {
  await unmountNotes()
  unregisterNoteDraftFlush()
  setNoteDraftPending(false)
  teardownEdgeScope()
})

describe('切图打断（[B4 L2 §2.5 #32] 切换=flush-first 挂起——弃改确认框退役）', () => {
  it('folder 点击（D1=A 门族）：无凭证先拦未授权切图（保稿/保原会话/零提交/零目标读）；真凭证后重点——草稿提交（fire-first 课题链）+activeFolder 即切；原会话提交落库（草稿不弃）', async () => {
    mountPickerWithNotes()
    await settle()
    await seedAndShow('fn-p', '基线') // picker 挂载把活动投影重植回主图——种子/投影后置
    await settle()
    // ── 无凭证负格：拦未授权切图，核稿与原会话 ──
    // 这一步尚无草稿。独立的已有历史是拒绝原因，不能把存量正文当成编辑。
    bindFolderWorkBridge({ hasHistory: true })
    openPickerMenu()
    pickFolder('f-2')
    await settle()
    expect(state().folderId, '门拦：activeFolder 不变').toBe(MAIN)
    expect(dbNote('fn-p'), '原会话草稿行原样').toMatchObject({ content: '基线' })
    expect(upsQueue(), '拦截面零提交').toHaveLength(0)
    expect((api.lineage.graph as ReturnType<typeof vi.fn>).mock.calls.filter((c) => (c[0] as { folderId: string }).folderId === 'f-2'), '零目标图读').toEqual([])
    expect(toastStoreSpy).toHaveBeenCalledTimes(1)
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH, 'info')
    // ── 真凭证正格：重新操作 ──
    await act(async () => { await establishCredential() })
    toastStoreSpy.mockClear()
    editDraft('fn-p', '打断草稿')
    openPickerMenu()
    pickFolder('f-2')
    await settle()
    expect(state().folderId).toBe(MAIN)
    expect(noteDraftPending()).toBe(true)
    expect(upsQueue()).toHaveLength(0)
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH, 'info')
    await act(establishCredential)
    // 真定稿回执已到，原稿与双侧都核实后，重选仍须经过真实进入判定。
    expect(noteDraftPending()).toBe(false)
    expect([snap().past.length, snap().future.length]).toEqual([0, 0])
    bindFolderWorkBridge({ hasHistory: false, hasRecoverableRemount: false, hasInFlight: false })
    expect(state().folderId).toBe(MAIN) // 不自动续办
    openPickerMenu()
    pickFolder('f-2')
    await act(async () => { await waitForActiveGraph('f-2') }) // [T6.1 局部夹具] 等回执后立刻激活（生产投影沿）
    await settle()
    // 原会话课题链提交一次，载荷=草稿真值。
    expect(upsQueue()).toHaveLength(1)
    const f = upsQueue()[0]!.forward as { noteId: string; content: string }
    expect(f.noteId).toBe('fn-p')
    expect(f.content).toBe('打断草稿')
    expect(host!.querySelector('[role="dialog"]')).toBeNull() // 弃改框退役
    expect(state().folderId).toBe('f-2') // 等回执后生产投影激活（草稿提交不弃）
    await settle()
    expect(dbNote('fn-p')).toMatchObject({ content: '打断草稿' }) // 提交落库原会话（真库）
    expect(state().queue).toHaveLength(0) // 新会话自身队列空
    expect(state().saveStatus).toBe('clean')
    // 返回原图（MAIN=夹具种子图——旧字面 '__main__' 为另一空会话键，基线未达此行）
    useLineageStore.getState().setFolder(MAIN)
    await settle()
    expect(state().floatingNotes[0]!.content).toBe('打断草稿')
  })

  it('[R6②→B4 L2·D1=A 门族] 原「放弃修改」确认分支退役：无凭证先拦（弃改钮负锚在拦截面成立）；真凭证后 dirty 切图=保留提交并落库（弃改钮负锚）', async () => {
    mountPickerWithNotes()
    await settle()
    await seedAndShow('fn-d', '基线')
    await settle()
    editDraft('fn-d', '待落草稿')
    // ── 无凭证负格：拦截面负锚（弹层零驻留）+保稿 ──
    openPickerMenu()
    pickFolder('f-2')
    expect(host!.querySelector('[data-testid="nav-graph-discard-confirm"]')).toBeNull() // 弃改钮退役负锚
    expect(host!.querySelector('[role="dialog"]')).toBeNull()
    await settle()
    expect(state().folderId, '门拦：留守原图').toBe(MAIN)
    expect(noteDraftPending(), '草稿保真').toBe(true)
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH, 'info')
    // ── 真凭证正格：重新操作（重开草稿——真实用户路径） ──
    await act(async () => { await establishCredential() })
    toastStoreSpy.mockClear()
    editDraft('fn-d', 'R6② 终稿')
    openPickerMenu()
    pickFolder('f-2')
    expect(host!.querySelector('[data-testid="nav-graph-discard-confirm"]')).toBeNull() // 弃改钮退役负锚
    expect(host!.querySelector('[role="dialog"]')).toBeNull()
    await settle()
    expect(state().folderId).toBe(MAIN)
    expect(noteDraftPending()).toBe(true)
    expect(dbNote('fn-d')).toMatchObject({ content: '待落草稿' })
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH, 'info')
    await act(establishCredential)
    // 真定稿回执已到，原稿与双侧都核实后，重选仍须经过真实进入判定。
    expect(noteDraftPending()).toBe(false)
    expect([snap().past.length, snap().future.length]).toEqual([0, 0])
    bindFolderWorkBridge({ hasHistory: false, hasRecoverableRemount: false, hasInFlight: false })
    expect(state().folderId).toBe(MAIN)
    openPickerMenu()
    pickFolder('f-2')
    await act(async () => { await waitForActiveGraph('f-2') }) // [T6.1 局部夹具] 等回执后立刻激活（生产投影沿）
    await settle()
    expect(state().folderId).toBe('f-2')
    expect(dbNote('fn-d')).toMatchObject({ content: 'R6② 终稿' }) // 提交落库（非弃置）
  })
})

describe('回炉轮 1 —— folders.changed×草稿（R1：重载前收口+dirty 跳过）', () => {
  it('[R1①] 编辑中 folders.changed 重取序：草稿先入队+dirty 跳过 load——status 不翻 loading（不卸载子树）', async () => {
    seedFoldersTwoPulls(
      [
        { id: '__main__', name: '主图' },
        { id: 'f-2', name: '切换目标图' }
      ],
      [
        { id: '__main__', name: '主图' },
        { id: 'f-2', name: '切换目标图改' }
      ]
    )
    mountPickerWithNotes()
    await settle()
    await seedAndShow('fn-c1', '基线')
    await settle()
    editDraft('fn-c1', 'changed 草稿')
    const graphCallsAtChange = (api.lineage.graph as ReturnType<typeof vi.fn>).mock.calls.length
    void graphCallsAtChange
    act(() => {
      foldersChangedCb!()
    })
    await settle()
    // [B4 L2 §2.6 #41] 结构事件不再触发 load/卸载（失效经 App 级接线→单飞和解）
    expect(state().status).toBe('ready')
    expect(api.lineage.graph).toHaveBeenCalledTimes(graphCallsAtChange) // folders.changed 零 keyed 读
    // 无卸载风险→草稿保持打开（原「重载前收口」面退役；收口=blur/切换/保存/退出）
    expect(noteDraftPending()).toBe(true)
    expect(upsQueue()).toHaveLength(0)
  })

  it('[R1②→B4 L2 §2.6 #42/#40] S4 目录缺少旧图：草稿未决时 kept，错误投影不能写入', async () => {
    const refresh = vi.spyOn(lineageFolderReconcile, 'onFoldersRefreshed')
    onTestFinished(() => { refresh.mockRestore() })
    // [T6.1 局部夹具] 两拉清单均含已核 FOLDER（已核 C 在册=活夹清单有效沿，
    // 删夹处置按 #42/#40 对 f-gone 判——不误触过期清单重核分支）
    seedFoldersTwoPulls(
      [
        { id: 'f-gone', name: '将删图' },
        { id: 'f-2', name: '切换目标图' },
        { id: FOLDER, name: '边族图' }
      ],
      [
        { id: '__main__', name: '主图' },
        { id: 'f-2', name: '切换目标图' },
        { id: FOLDER, name: '边族图' }
      ]
    )
    seedFolderRow('f-gone', '将删图')
    mountPickerWithNotes()
    await settle()
    await seedAndShow('fn-c2', '基线', 'f-gone')
    act(() => { useLineageStore.getState().setFolder('f-gone') })
    await settle()
    const graphCallsAtS4 = (api.lineage.graph as ReturnType<typeof vi.fn>).mock.calls.length
    editDraft('fn-c2', 'S4 草稿')
    act(() => {
      foldersChangedCb!()
    })
    await settle()
    // 草稿在（未收口）=未决写：不回退不静默清（#40）——folders.changed 零 keyed 读
    expect(state().folderId).toBe('f-gone')
    expect(state().status).toBe('ready')
    expect((api.lineage.graph as ReturnType<typeof vi.fn>).mock.calls.length).toBe(graphCallsAtS4)
    expect(noteDraftPending()).toBe(true)
    expect(refresh).toHaveReturnedWith('kept')
    expect(currentFixtureFolder().folderId).toBe(FOLDER)
    const before = snap()
    act(() => { noteElOf('fn-c2')!.querySelector('textarea')!.blur() })
    await settle()
    expect(upsQueue()).toHaveLength(1)
    expect(state().lastWriteError).toBe('source-scope-conflict')
    expect(dbNote('fn-c2')?.content).toBe('基线')
    expect(noteElOf('fn-c2')?.querySelector('.tl-note-text')?.textContent).toBe('S4 草稿')
    expect(snap()).toEqual(before)
    expect(state().folderId).toBe('f-gone')
  })

  it('[R1②→B4 L2 §2.6 #42/#40] S4 原夹仍在时保稿并落库，核实已删且 clean 后清会话、回退主图', async () => {
    // 目录暂缺不等于库行已删：主端首核和第一次重核均确认原夹。
    seedFolderRow('f-gone', '将删图')
    seedNote('fn-c2', '基线', 100, 100, 'f-gone')
    const main = { id: '__main__', name: '主图' }
    seedFoldersTwoPulls([main, { id: 'f-gone', name: '将删图' }], [main])
    bindPickerHostBridge({ folders: ['__main__', 'f-gone'], folderId: 'f-gone', generation: snap().currentGeneration })
    await verifyPickerHostFolder('f-gone')
    mountPickerWithNotes()
    await settle()
    const source = currentFixtureFolder()
    const reads = api.lineage.graph.mock.calls.length
    const resolves = pickerResolveCount()
    editDraft('fn-c2', 'S4 草稿')
    act(() => { foldersChangedCb!() })
    await settle()
    expect(pickerResolveCount()).toBe(resolves + 1)
    expect(currentFixtureFolder()).toEqual(source)
    expect(state().folderId).toBe('f-gone')
    expect(state().status).toBe('ready')
    expect(api.lineage.graph).toHaveBeenCalledTimes(reads)
    expect(noteDraftPending()).toBe(true)
    expect(upsQueue()).toHaveLength(0)
    // 收口提交（课题链）仍=未决写面→kept（提交落库不随 folders.changed 丢）
    act(() => { noteElOf('fn-c2')!.querySelector('textarea')!.blur() })
    await settle()
    expect(upsQueue()).toHaveLength(1)
    expect(dbNote('fn-c2')).toMatchObject({ content: 'S4 草稿' }) // 提交已落库
    expect(state().folderId).toBe('f-gone')
    // 落库 clean 后再刷新清单→清会话+回退主图
    await act(async () => { await state().save() })
    await settle()
    expect(state().saveStatus).toBe('clean')
    expect(lineageRegistry.entry('f-gone') !== undefined).toBe(true)
    confirmPickerFolderGone('f-gone')
    act(() => {
      foldersChangedCb!()
    })
    await settle()
    expect(pickerResolveCount()).toBe(resolves + 2)
    expect(currentFixtureFolder()).toEqual({ ...source, folderId: '__main__', folderEpoch: 1 })
    expect(state().folderId).toBe('__main__')
    expect(lineageRegistry.entry('f-gone') === undefined).toBe(true)
  })

  it('[S5a] 纯 dirty 无会话（fire no-op）：folders.changed 后 load 仍跳过——暂存图保留', async () => {
    seedFoldersTwoPulls(
      [
        { id: '__main__', name: '主图' },
        { id: 'f-2', name: '切换目标图' }
      ],
      [
        { id: '__main__', name: '主图' },
        { id: 'f-2', name: '切换目标图改' }
      ]
    )
    useLineageStore.setState({ queue: [{ kind: 'remove-edge', id: 'e-x' }], saveStatus: 'dirty' })
    mountPickerWithNotes()
    await settle()
    act(() => {
      foldersChangedCb!()
    })
    await settle()
    expect(state().status).toBe('ready')
    expect(api.lineage.graph).not.toHaveBeenCalled() /* api 域计数 */
    expect(state().queue).toHaveLength(1)
    expect(noteDraftPending()).toBe(false)
  })
})

describe('回炉轮 1 —— R3/R4/R6（④ 独立锚/fire 吞 throw/saving→clean→fire）', () => {
  it('[R3] ④ 独立锚：pending 真无挂载句柄+store clean → stillDirty=true（fire 无句柄不清 pending）', async () => {
    setNoteDraftPending(true)
    let stillDirty = false
    await act(async () => {
      stillDirty = await runQuitFlush()
    })
    expect(stillDirty).toBe(true)
    expect(noteDraftPending()).toBe(true)
  })

  it('[R4] 句柄同步 throw：pending 保真+调用方不炸（switchViewWithFlush 仍切走）', () => {
    registerNoteDraftFlush(() => {
      throw new Error('收口链炸')
    })
    setNoteDraftPending(true)
    const setView = vi.fn()
    expect(() =>
      act(() => {
        switchViewWithFlush('lineage', 'library', setView)
      })
    ).not.toThrow()
    expect(setView).toHaveBeenCalledWith('library')
    expect(noteDraftPending()).toBe(true)
  })

  it('[R6①] saving→clean 后立刻 fire（视图离场）：草稿收口提交+pending 清——靶心后半段跨格', async () => {
    await seedAndShow('fn-r6', '基线')
    mountNotes()
    editDraft('fn-r6', '跨窗终稿')
    act(() => {
      useLineageStore.setState({ flushing: true, saveStatus: 'saving' })
    })
    expect(noteDraftPending()).toBe(true)
    act(() => {
      useLineageStore.setState({ flushing: false, saveStatus: 'clean' })
    })
    act(() => {
      switchViewWithFlush('lineage', 'library', vi.fn())
    })
    await settle()
    expect(upsQueue()).toHaveLength(1)
    const f = upsQueue()[0]!.forward as { noteId: string; content: string }
    expect(f.noteId).toBe('fn-r6')
    expect(f.content).toBe('跨窗终稿')
    expect(dbNote('fn-r6')).toMatchObject({ content: '跨窗终稿' }) // 真实落库
    expect(state().floatingNotes[0]!.content).toBe('跨窗终稿')
    expect(noteDraftPending()).toBe(false)
  })

  it('[S2] fire throw 后 pending 保真×picker 守卫：folders.changed 不发起 load+pending 仍真+组件未卸载', async () => {
    // view-flush 路径 throw 残余=声明边界：unmount 后 cleanup 清 pending——
    // 现网无可达 throw 源（commitRef 链同步 store 写），防御纵深
    seedFoldersTwoPulls([{ id: '__main__', name: '主图' }], [{ id: '__main__', name: '主图改' }])
    registerNoteDraftFlush(() => {
      throw new Error('收口链炸')
    })
    setNoteDraftPending(true)
    mountPicker()
    await settle()
    const graphCallsAtChange = (api.lineage.graph as ReturnType<typeof vi.fn>).mock.calls.length
    act(() => {
      foldersChangedCb!()
    })
    await settle()
    expect(api.lineage.graph).toHaveBeenCalledTimes(graphCallsAtChange)
    expect(state().status).toBe('ready')
    expect(noteDraftPending()).toBe(true)
    expect(host!.querySelector('[data-testid="lineage-nav-graph"]')).not.toBeNull()
  })
})

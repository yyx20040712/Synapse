// @vitest-environment jsdom
/**
 * [F-VISFB-63 回炉轮 1] 悬浮笔记草稿×切图打断族（拆件自
 * lineage-note-draft-flush.test.tsx——500 行红线，F-VISFB-44 拆件先例）。
 * always-active（不经 guardedDescribe）。
 *
 * 覆盖：
 * - R6② 离开图页时交付定稿后的新输入；回库不弃稿、被拒不代定稿，用户重选才进图；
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
// [T6.1] 已核夹和工作事实的来源与 w9 桥世界同代。
import {
  bindFolderWorkBridge,
  bindGraphFolderBridge,
  confirmGraphFolderGone,
  graphResolveCount,
  verifyGraphFolder
} from './lineage-folder-bridge'
import { host, mountGraphWithNotes, mountGraphTitle, mountNotes, editDraft, noteElOf, unmountNotes } from './lineage-note-draft-host'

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
  setNoteDraftSnapshot,
  unregisterNoteDraftFlush
} from '../../../src/renderer/features/lineage/lineage-note-draft'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { TOPIC_SWITCH_FINALIZE_REQUIRED } from '../../../src/renderer/app/topic-finalize/switch-gate'
import { requestFolderNavigation } from '../../../src/renderer/app/folder-navigation'
import { useLibraryStore } from '../../../src/renderer/features/library/library.store'
import {
  isCurrentFinalized,
  runTopicGlobalFinalize
} from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { toastStoreSpy } from '../../utils/api-client-mock'

async function finalizeSource(): Promise<void> {
  const outcome = await runTopicGlobalFinalize()
  expect(outcome.outcome, '前提：真实定稿终态成功').toBe('success')
  expect(isCurrentFinalized(), '分层验证：封口回显后凭证谓词为真').toBe(true)
}

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const MAIN = FOLDER // 桥世界夹具图，与字面主图键分开
/** [R3/R4/S2] 直写注册族的未收口草稿快照（本组不挂编辑器）：原行不在任何会话，残稿出口无从交接 */
const RESIDUE = { noteId: 'fn-residue', text: '未收口草稿' }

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
      // [T6.1 局部夹具] 已核 C 在册（清单含当前夹——图页清单落定判据=已核 C；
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
  // [T6.1] 已核夹只经真实首核回执安装，代与 w9 当前历史同源。
  bindGraphFolderBridge({ folders: ['__main__', 'f-2', FOLDER], folderId: FOLDER, generation: snap().currentGeneration })
  await verifyGraphFolder(FOLDER)
  useLineageViewStore.setState({ tool: 'select', zoom: 1 })
  unregisterNoteDraftFlush()
  setNoteDraftSnapshot(null)
  foldersChangedCb = null
  document.documentElement.style.removeProperty('--ui-scale')
})

afterEach(async () => {
  await unmountNotes()
  unregisterNoteDraftFlush()
  setNoteDraftSnapshot(null)
  teardownEdgeScope()
})

it('[R6②] 定稿后重编原行：离图只交一次终稿，目录拒绝不代定稿；手动重选后往返不弃稿', async () => {
  mountGraphWithNotes()
  await settle()
  await seedAndShow('fn-d', '基线')
  editDraft('fn-d', '第一稿')
  expect(noteDraftPending()).toBe(true)
  expect(upsQueue()).toHaveLength(0)
  await act(finalizeSource)
  expect(noteDraftPending()).toBe(false)
  expect(dbNote('fn-d')?.content).toBe('第一稿')
  expect(upsQueue()).toHaveLength(1)
  expect([snap().past.length, snap().future.length]).toEqual([0, 0])
  editDraft('fn-d', '离图终稿')
  expect(noteDraftPending()).toBe(true)
  expect(dbNote('fn-d')?.content).toBe('第一稿')
  const leave = vi.fn()
  await act(async () => { switchViewWithFlush('lineage', 'library', leave) })
  expect(leave).toHaveBeenCalledWith('library')
  expect(host!.querySelector('[role="dialog"]') === null).toBe(true)
  await unmountNotes()
  await settle()
  expect(upsQueue().map((c) => c.forward)).toMatchObject([
    { noteId: 'fn-d', content: '第一稿' }, { noteId: 'fn-d', content: '离图终稿' }
  ])
  expect(dbNote('fn-d')?.content).toBe('离图终稿')
  expect(noteDraftPending()).toBe(false)
  expect([snap().past.length, snap().future.length]).toEqual([1, 0])

  const enter = (targetFolderId: string) => requestFolderNavigation({ kind: 'lineage', targetFolderId })
  bindFolderWorkBridge({ hasHistory: true })
  expect(await enter('f-2')).toBe('blocked')
  expect(toastStoreSpy).toHaveBeenCalledTimes(1)
  expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED, 'info')
  expect(useLibraryStore.getState().ctx?.folderId).toBe(MAIN)
  expect(api.lineage.graph).not.toHaveBeenCalledWith({ folderId: 'f-2' })
  expect([snap().past.length, snap().future.length]).toEqual([1, 0])
  await act(finalizeSource)
  expect([snap().past.length, snap().future.length]).toEqual([0, 0])
  expect(useLibraryStore.getState().ctx?.folderId).toBe(MAIN)
  bindFolderWorkBridge()
  expect(await enter('f-2')).toBe('entered')
  mountGraphWithNotes()
  await settle()
  expect(state().folderId).toBe('f-2')
  expect(state().queue).toHaveLength(0)
  expect(state().saveStatus).toBe('clean')
  expect(state().floatingNotes).toHaveLength(0)
  await unmountNotes()
  expect(await enter(MAIN)).toBe('entered')
  mountGraphWithNotes()
  await settle()
  expect(state().folderId).toBe(MAIN)
  expect(noteElOf('fn-d')?.textContent).toContain('离图终稿')
  expect(dbNote('fn-d')?.content).toBe('离图终稿')
  expect(upsQueue()).toHaveLength(2)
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
    mountGraphWithNotes()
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
    mountGraphWithNotes()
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
    bindGraphFolderBridge({ folders: ['__main__', 'f-gone'], folderId: 'f-gone', generation: snap().currentGeneration })
    await verifyGraphFolder('f-gone')
    mountGraphWithNotes()
    await settle()
    const source = currentFixtureFolder()
    const reads = api.lineage.graph.mock.calls.length
    const resolves = graphResolveCount()
    editDraft('fn-c2', 'S4 草稿')
    act(() => { foldersChangedCb!() })
    await settle()
    expect(graphResolveCount()).toBe(resolves + 1)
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
    confirmGraphFolderGone('f-gone')
    act(() => {
      foldersChangedCb!()
    })
    await settle()
    expect(graphResolveCount()).toBe(resolves + 2)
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
    mountGraphWithNotes()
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
    setNoteDraftSnapshot(RESIDUE) // 有内容、无挂载句柄、原行不在场：fire 无句柄、残稿 settle 无原行，均不交接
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
    setNoteDraftSnapshot(RESIDUE)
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

  it('[S2] fire throw 后 pending 保真×图页清单：folders.changed 不发起 load+pending 仍真+组件未卸载', async () => {
    // view-flush 路径 throw 残余=声明边界：unmount 后 cleanup 清 pending——
    // 现网无可达 throw 源（commitRef 链同步 store 写），防御纵深
    seedFoldersTwoPulls([{ id: '__main__', name: '主图' }], [{ id: '__main__', name: '主图改' }])
    registerNoteDraftFlush(() => {
      throw new Error('收口链炸')
    })
    setNoteDraftSnapshot(RESIDUE)
    mountGraphTitle()
    await settle()
    const graphCallsAtChange = (api.lineage.graph as ReturnType<typeof vi.fn>).mock.calls.length
    act(() => {
      foldersChangedCb!()
    })
    await settle()
    expect(api.lineage.graph).toHaveBeenCalledTimes(graphCallsAtChange)
    expect(state().status).toBe('ready')
    expect(noteDraftPending()).toBe(true)
    expect(stubApi.folders.list).toHaveBeenCalledTimes(2)
    expect(host?.textContent?.length).toBeGreaterThan(0)
  })
})

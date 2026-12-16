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
  show,
  teardownEdgeScope
} from './w9-edge-scope-fixture'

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
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
import { LineageFloatingNotes } from '../../../src/renderer/features/lineage/LineageFloatingNotes'
import { NavGraphPicker } from '../../../src/renderer/features/lineage/nav-graph-picker'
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

let root: Root | null = null
let host: HTMLDivElement | null = null
let contentEl: HTMLDivElement | null = null

function seedContentEl(): void {
  contentEl = document.createElement('div')
  contentEl.className = 'tl-content'
  host!.appendChild(contentEl)
  contentEl.getBoundingClientRect = () =>
    ({ left: 40, top: 20, right: 1040, bottom: 820, width: 1000, height: 800, x: 40, y: 20 }) as DOMRect
  Object.defineProperty(contentEl, 'offsetWidth', { value: 1000, configurable: true })
  Object.defineProperty(contentEl, 'offsetHeight', { value: 800, configurable: true })
}

/** picker+笔记层共挂（folders 含 __main__ → 无 S4 回退重 load——种子不被冲） */
function mountPickerWithNotes(): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  seedContentEl()
  root = createRoot(host)
  act(() => {
    root?.render(
      <>
        <NavGraphPicker />
        <LineageFloatingNotes contentRef={{ current: contentEl }} />
      </>
    )
  })
}

/** picker 单挂（S2——无笔记层=手动句柄不被桥覆盖） */
function mountPicker(): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root?.render(<NavGraphPicker />)
  })
}

/** 直挂组件面（R6①——无 picker 域） */
function mountNotes(): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  seedContentEl()
  root = createRoot(host)
  act(() => {
    root?.render(<LineageFloatingNotes contentRef={{ current: contentEl }} />)
  })
}

const state = () => useLineageStore.getState()
const settle = async (turns = 6): Promise<void> => {
  for (let i = 0; i < turns; i += 1) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}
const noteElOf = (id: string): HTMLElement | null => document.querySelector(`.tl-note[data-note-id="${id}"]`)
const pdown = (el: Element, clientX: number, clientY: number): void => {
  el.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX, clientY }))
}
const typeInto = (ta: HTMLTextAreaElement, value: string): void => {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
  setter.call(ta, value)
  ta.dispatchEvent(new Event('input', { bubbles: true }))
}
/** 进编辑态并输入草稿（pdown 笔记本体 → textarea 打字） */
const editDraft = (id: string, text: string): void => {
  act(() => {
    pdown(noteElOf(id)!, 150, 150)
  })
  act(() => {
    typeInto(noteElOf(id)!.querySelector('textarea')! as HTMLTextAreaElement, text)
  })
}
const openPickerMenu = (): void => {
  act(() => {
    host!.querySelector('[data-testid="lineage-nav-graph"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
}
const pickFolder = (id: string): void => {
  act(() => {
    host!
      .querySelector(`[data-testid="lineage-nav-graph-menu"] [data-folder-id="${id}"]`)!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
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
      { id: 'f-2', name: '切换目标图', position: 1, paperCount: 0 }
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
  useLineageViewStore.setState({ mode: 'edit', tool: 'select', zoom: 1 })
  unregisterNoteDraftFlush()
  setNoteDraftPending(false)
  foldersChangedCb = null
  document.documentElement.style.removeProperty('--ui-scale')
})

afterEach(async () => {
  await act(async () => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
  contentEl = null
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
    await establishCredential()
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
    expect(state().folderId).toBe(MAIN) // 不自动续办
    openPickerMenu()
    pickFolder('f-2')
    await settle()
    // 原会话课题链提交一次，载荷=草稿真值。
    expect(upsQueue()).toHaveLength(1)
    const f = upsQueue()[0]!.forward as { noteId: string; content: string }
    expect(f.noteId).toBe('fn-p')
    expect(f.content).toBe('打断草稿')
    expect(host!.querySelector('[role="dialog"]')).toBeNull() // 弃改框退役
    expect(state().folderId).toBe('f-2') // activeFolder 即切（不等回执）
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
    await establishCredential()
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
    expect(state().folderId).toBe(MAIN)
    openPickerMenu()
    pickFolder('f-2')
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

  it('[R1②→B4 L2 §2.6 #42/#40] S4 后台删夹：未决写（草稿/Q）=kept 不回退不静默清；落库 clean 后→清会话+回退主图', async () => {
    seedFoldersTwoPulls(
      [
        { id: 'f-gone', name: '将删图' },
        { id: 'f-2', name: '切换目标图' }
      ],
      [
        { id: '__main__', name: '主图' },
        { id: 'f-2', name: '切换目标图' }
      ]
    )
    seedFolderRow('f-gone', '将删图')
    mountPickerWithNotes()
    await settle()
    await seedAndShow('fn-c2', '基线', 'f-gone')
    useLineageStore.getState().setFolder('f-gone')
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
    // 收口提交（课题链）仍=未决写面→kept（提交落库不随 folders.changed 丢）
    act(() => {
      ;(noteElOf('fn-c2')!.querySelector('textarea') as HTMLTextAreaElement).blur()
    })
    await settle()
    expect(upsQueue()).toHaveLength(1)
    expect(dbNote('fn-c2')).toMatchObject({ content: 'S4 草稿' }) // 提交已落库
    expect(state().folderId).toBe('f-gone')
    // 落库 clean 后再刷新清单→清会话+回退主图
    await state().save()
    await settle()
    expect(state().saveStatus).toBe('clean')
    act(() => {
      foldersChangedCb!()
    })
    await settle()
    expect(state().folderId).toBe('__main__')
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

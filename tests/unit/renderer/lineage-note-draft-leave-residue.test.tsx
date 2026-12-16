// @vitest-environment jsdom
/**
 * [回炉 W-B2b·第 4 项 / 设计稿 §8.1 步骤 1「提交 A 的悬浮笔记草稿」、§2.5 #30/#37/#38、§6.3、
 * io-phase-inventory §11] 键入过且未落库的悬浮笔记草稿正文，在页面离开路径上不得静默丢失；
 * 保留下来的残留快照对收口各面的影响。
 *
 * A 页面离开（真实 LineageFloatingNotes）：编辑器开着且提交后的写 IPC 在途时离开脉络页——
 *   离开前后的快照、回页后编辑器与正文恢复、正文最终落库；句柄抛错而草稿仍在时同样保留。
 * B 无挂载句柄的残留 × 收口各面：idle 不空转 / 退出握手 / 离场与回页 / 课题切换 / 切 folder。
 * [Task 4 T2] 磁盘恢复宿主与恢复冻结退役后：B3 改用真实离场与回页再水化，B3b 改用真实
 * 课题切换验证缺行残稿不能落库时不放行且保真；原恢复冻结 B6b 仅退该冻结输入。
 * 既有口径不变（由既有用例锁定，本件不重复）：fire 在 flushing 窗 no-op（lineage-note-draft-flush.test.tsx:180、
 * :299 T10）；无 fire 的卸载清 pending（同文件 :402）。
 * always-active 裸 describe（K3）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IDLE_FLUSH_MS } from '@shared/constants'
// [W12-E2 02c-tail] 桥世界装配单源（先于被测模块——api-client-mock 顺序契约经本件传递）
import {
  api,
  dbNote,
  FOLDER,
  FOLDER_B,
  failNextSubmit,
  forwardSubmits,
  graphPayload,
  holdMain,
  releaseMain,
  rejectNextSubmit,
  seedFrameNode,
  seedFramePaper,
  seedNote,
  setupEdgeScope,
  show,
  snap,
  teardownEdgeScope
} from './w9-edge-scope-fixture'

import { LineageFloatingNotes } from '../../../src/renderer/features/lineage/LineageFloatingNotes'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { noteDraftPending, noteDraftSnapshot, registerNoteDraftFlush, setNoteDraftSnapshot, unregisterNoteDraftFlush } from '../../../src/renderer/features/lineage/lineage-note-draft'
import { runQuitFlush } from '../../../src/renderer/app/quit-flush'
import { prepareWorkspaceSwitch } from '../../../src/renderer/app/workspace-switch'
import { switchViewWithFlush } from '../../../src/renderer/app/view-flush'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { defaultLineTypeNames, type LineageNode } from '../../../src/shared/models/lineage'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const MAIN = FOLDER // 桥世界图身份（会话与桥载荷的图域）
const OTHER = FOLDER_B

let root: Root | null = null
let host: HTMLDivElement | null = null
let contentEl: HTMLDivElement | null = null

const state = () => useLineageStore.getState()
const entry = () => lineageRegistry.entry(MAIN)!
const noteElOf = (id: string): HTMLElement | null => document.querySelector(`.tl-note[data-note-id="${id}"]`)
const taOf = (id: string): HTMLTextAreaElement | null => noteElOf(id)?.querySelector('textarea') ?? null
/** 笔记写提交记录的 (id, folderId, content) 投影（载荷=unit.forward——add/edit 单元） */
const noteIpc = (): Array<[string | undefined, string | undefined, string]> =>
  forwardSubmits()
    .filter((c) => c.command === 'floating-note-edit' || c.command === 'floating-note-add')
    .map((c) => {
      const f = c.forward as { noteId: string; folderId: string; content: string }
      return [f.noteId, f.folderId, f.content]
    })
const settle = async (turns = 12): Promise<void> => {
  await act(async () => {
    for (let i = 0; i < turns; i++) await Promise.resolve()
  })
}
const advance = async (ms: number): Promise<void> => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}
const openEditor = (id: string): void => {
  act(() => { noteElOf(id)!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX: 150, clientY: 150 })) })
}
const type = async (value: string): Promise<void> => {
  const ta = document.querySelector('.tl-note-input')
  if (ta === null) throw new Error('编辑会话 textarea 未挂载')
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
  await act(async () => {
    setter.call(ta, value)
    ta.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
function mountNotes(): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  contentEl = document.createElement('div')
  contentEl.className = 'tl-content'
  host.appendChild(contentEl)
  contentEl.getBoundingClientRect = () => ({ left: 40, top: 20, right: 1040, bottom: 820, width: 1000, height: 800, x: 40, y: 20 }) as DOMRect
  Object.defineProperty(contentEl, 'offsetWidth', { value: 1000, configurable: true })
  Object.defineProperty(contentEl, 'offsetHeight', { value: 800, configurable: true })
  root = createRoot(host)
  act(() => { root?.render(<LineageFloatingNotes contentRef={{ current: contentEl }} />) })
}
/** 挂起笔记提交回执（桥桩 holdMain——放行句柄同形） */
const holdNoteIpc = (): (() => void) => {
  holdMain()
  return () => void releaseMain()
}
/** 残留快照夹具：笔记在场（真库种子+投影）、无挂载句柄（编辑器已卸载） */
function seedResidual(): void {
  seedNote('fn-e', '旧稿', 100, 100)
  act(() => { show() })
  setNoteDraftSnapshot({ noteId: 'fn-e', text: '残留正文' })
}

beforeEach(async () => {
  vi.useFakeTimers()
  vi.clearAllMocks() // 清跨用例调用计数（实现随后逐桩重设）
  await setupEdgeScope()
  seedFramePaper('pA') // 一文献一节点守卫
  seedFrameNode('A', 'pA', '节点A', 0)
  seedNote('fn-e', '旧稿', 100, 100)
  api.lineage.patchNode.mockImplementation(async (req: Partial<LineageNode>) => ({ ok: true as const, data: { id: 'A', paperId: 'pA', title: '节点A', year: 2022, x: 1, y: 1, month: 9, slot: 0, folderId: FOLDER, createdAt: 't', ...req, updatedAt: 'server' } }))
  // 权威读（链尾和解 keyed 读）：主图=真库现值；其他图空
  api.lineage.graph.mockImplementation(async (req: { folderId: string }) => {
    if (req.folderId === OTHER) {
      return { ok: true as const, data: { nodes: [], edges: [], lineTypeNames: defaultLineTypeNames(), paperMetrics: {}, pubNos: {}, tagNames: {}, floatingNotes: [] } }
    }
    return { ok: true as const, data: graphPayload() }
  })
  unregisterNoteDraftFlush()
  setNoteDraftSnapshot(null)
  useNotesStore.getState().resetEditStateForTests()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  show()
  useLineageViewStore.setState({ mode: 'edit', tool: 'select', zoom: 1 })
})

afterEach(async () => {
  await act(async () => { root?.unmount() })
  root = null
  host?.remove()
  host = null
  contentEl = null
  setNoteDraftSnapshot(null)
  teardownEdgeScope()
  vi.useRealTimers()
})

describe('A 页面离开：提交后的写 IPC 在途时离开脉络页', () => {
  it('A1 离开前后的快照：未落库正文保留；回页后编辑器与正文恢复；正文最终落库', async () => {
    mountNotes()
    openEditor('fn-e')
    await type('甲')
    const release = holdNoteIpc() // idle 提交的回执扣放→saving 窗（编辑器保持打开）
    try {
      await advance(IDLE_FLUSH_MS)
      expect(state().saveStatus).toBe('saving')
      await type('甲乙') // 窗内续写＝键入过且未落库
      expect(noteDraftSnapshot()).toEqual({ noteId: 'fn-e', text: '甲乙' })
      // 离开脉络页（setView 真卸载——与 App.changeView 同形）
      const { fireLineageNoteCommit } = await import('../../../src/renderer/features/lineage/lineage-note-draft')
      await act(async () => { fireLineageNoteCommit() })
      await act(async () => { switchViewWithFlush('lineage', 'library', () => void root?.render(null)) })
      expect(noteDraftSnapshot(), '离开页面后：未落库正文的快照保留（不静默丢）').toEqual({ noteId: 'fn-e', text: '甲乙' })
      expect(noteDraftPending()).toBe(true)
    } finally {
      release()
    }
    await settle()
    expect(dbNote('fn-e')).toMatchObject({ content: '甲' }) // 首次提交已落库（真库）
    expect(noteDraftSnapshot(), '在途写落定后：续写部分仍是未落库残留').toEqual({ noteId: 'fn-e', text: '甲乙' })
    await advance(IDLE_FLUSH_MS * 3)
    expect(vi.getTimerCount(), '无挂载句柄的残留：idle 不空转重排').toBe(0)
    expect(noteIpc().map((c) => c[2])).toEqual(['甲'])
    // 回页（同一张图）：再水化恢复编辑器与正文
    mountNotes()
    const ta = taOf('fn-e')
    expect(ta, '回页后编辑器恢复').not.toBeNull()
    expect(ta!.value).toBe('甲乙')
    expect(document.activeElement, '编辑器聚焦').toBe(ta)
    expect(noteDraftPending()).toBe(true)
    await advance(IDLE_FLUSH_MS)
    await settle()
    expect(noteIpc().map((c) => c[2])).toEqual(['甲', '甲乙']) // 正文最终落库
    expect(state().floatingNotes[0]!.content).toBe('甲乙')
    expect(noteDraftPending()).toBe(false)
    expect(entry().data.saveStatus).toBe('clean')
    expect(snap().past).toHaveLength(2) // 两笔提交=两编辑单元（课题链账面）
  })

  it('A2 无挂载句柄的残留：idle 到期不重排（不每 1.5s 空转），零写、残留保真', async () => {
    seedResidual()
    lineageRegistry.lane(MAIN).draftChanged() // 离开前由键入排下的那一个 idle timer
    expect(vi.getTimerCount()).toBe(1)
    await advance(IDLE_FLUSH_MS)
    expect(vi.getTimerCount(), '无句柄→重试无意义→不重排').toBe(0)
    await advance(IDLE_FLUSH_MS * 3)
    expect(vi.getTimerCount()).toBe(0)
    expect(noteIpc()).toEqual([])
    expect(noteDraftSnapshot()).toEqual({ noteId: 'fn-e', text: '残留正文' })
  })

  it('A3 收口句柄同步抛错而草稿仍在：卸载同样保留快照（不静默丢）', async () => {
    seedNote('fn-e', '旧稿', 100, 100)
    await act(async () => { show() })
    mountNotes()
    registerNoteDraftFlush(() => { throw new Error('收口句柄抛错') }) // 盖掉组件自带的句柄
    setNoteDraftSnapshot({ noteId: 'fn-e', text: '抛错前草稿' })
    await act(async () => { switchViewWithFlush('lineage', 'library', () => void root?.render(null)) })
    expect(noteDraftSnapshot(), '句柄抛错≠正文可弃').toEqual({ noteId: 'fn-e', text: '抛错前草稿' })
    expect(noteIpc()).toEqual([])
  })
})

describe('B 无挂载句柄的残留 × 收口各面（出口=内部 settle 写路径落库）', () => {
  it('B1 退出握手：残留落库——正文不丢，也不以 stillDirty 把看不见的草稿推给用户确认', async () => {
    seedResidual()
    const stillDirty = await runQuitFlush()
    await settle() // [02c-tail] 课题链航段结算相位差一拍（航段完成→IO 收口的微任务级联）
    expect(noteIpc(), '残留正文经原会话课题链落库').toEqual([['fn-e', MAIN, '残留正文']])
    expect(dbNote('fn-e')).toMatchObject({ content: '残留正文' }) // 真实落库
    expect(entry().data.floatingNotes[0]!.content).toBe('残留正文')
    expect(noteDraftSnapshot()).toBeNull()
    expect(entry().data.saveStatus).toBe('clean')
    expect(stillDirty).toBe(false)
  })

  // [E2 回炉 r1-F2] 课题链拒绝/结果未知不保留 B8 队列写（ioUnsettled=Q∨F 直判），
  // 快照又已在交接时清除——旧断言 stillDirty=false 实测成丢稿链（审核 r1 F2）：
  // handoff 须等待并识别本次意图真实终态，终局拒绝/传输未知时回驻快照（不覆盖
  // 其间新草稿），quit 查态经 noteDraftPending=true 降级确认，不谎报 clean。
  it('B1b 出口落库失败（终局拒绝）：error 相位如实+真库零写+乐观保留，快照回驻退出确认', async () => {
    rejectNextSubmit('写失败') // 桥桩终局拒绝（残留意图终态明确=rejected）
    seedResidual()
    const stillDirty = await runQuitFlush()
    await settle()
    expect(entry().data.saveStatus).toBe('error') // 失败相位如实
    expect(dbNote('fn-e')).toMatchObject({ content: '旧稿' }) // 真库零写（不谎报已落）
    expect(entry().data.floatingNotes[0]!.content).toBe('残留正文') // 乐观行保留（正文不丢——待落库态）
    expect(stillDirty, '本次意图未落库：quit 不得放行（确认降级，不静默丢）').toBe(true)
    expect(noteDraftSnapshot(), '原快照回驻：正文待重试（回页再水化/下次出口）').toEqual({ noteId: 'fn-e', text: '残留正文' })
    await expect(runQuitFlush(), '同一失败稿第二次退出仍须确认').resolves.toBe(true)
    expect(noteIpc()).toHaveLength(1) // 再次 settle 零写，不因乐观等值签成功
    expect(noteDraftSnapshot()).toEqual({ noteId: 'fn-e', text: '残留正文' })
    mountNotes() // 原组件重挂：同 id 只读展示原实字，不自动恢复编辑或新建
    expect(noteElOf('fn-e')!.querySelector('.tl-note-text')!.textContent).toBe('残留正文')
    expect(taOf('fn-e')).toBeNull()
    expect(noteDraftSnapshot()).toEqual({ noteId: 'fn-e', text: '残留正文' })
  })

  it('B1b-2 出口落库失败（传输未知）：同回驻退出确认（不把「已派发」当「已落库」）', async () => {
    failNextSubmit(1) // 桥桩 transport down——submit 抛系统错误，本次意图结果未知
    seedResidual()
    const stillDirty = await runQuitFlush()
    await settle()
    expect(dbNote('fn-e')).toMatchObject({ content: '旧稿' }) // 真库零写
    expect(entry().data.floatingNotes[0]!.content).toBe('残留正文') // 乐观行保留
    expect(stillDirty, '结果未知≠已落库：quit 确认降级').toBe(true)
    expect(noteDraftSnapshot()).toEqual({ noteId: 'fn-e', text: '残留正文' })
  })

  it('B2 课题切换：残留先落库再放行（不再「确认框之后无任何动作」）', async () => {
    seedResidual()
    await expect(prepareWorkspaceSwitch()).resolves.toBe(true)
    await settle()
    expect(noteIpc()).toEqual([['fn-e', MAIN, '残留正文']])
    expect(noteDraftSnapshot()).toBeNull()
  })

  it('B3 真实离场与回页：无句柄残稿离场保真，回页重挂打开原笔记正文并续存落库', async () => {
    seedResidual()
    await act(async () => { switchViewWithFlush('lineage', 'library', () => void root?.render(null)) })
    expect(noteIpc(), '真实离场无挂载句柄不静默写库').toEqual([])
    expect(noteDraftSnapshot(), '真实离场保真').toEqual({ noteId: 'fn-e', text: '残留正文' })
    expect(noteDraftPending()).toBe(true)
    // 回页（同一张图）：内存残稿再水化恢复编辑器与正文
    mountNotes()
    await settle(24)
    expect(noteDraftSnapshot(), '重挂打开原笔记（同 id 同文）').toEqual({ noteId: 'fn-e', text: '残留正文' })
    const ta = taOf('fn-e')
    expect(ta, '回页后编辑器恢复').not.toBeNull()
    expect(ta!.value).toBe('残留正文')
    await advance(IDLE_FLUSH_MS)
    await settle(24)
    expect(noteIpc()).toEqual([['fn-e', MAIN, '残留正文']])
    expect(dbNote('fn-e')).toMatchObject({ content: '残留正文' })
    expect(noteDraftSnapshot()).toBeNull()
  })

  it('B3b 对照：真实课题切换遇无法落库残稿（笔记已不在任何会话）→不放行、残稿保真', async () => {
    setNoteDraftSnapshot({ noteId: 'fn-gone', text: '孤儿正文' })
    await expect(prepareWorkspaceSwitch()).resolves.toBe(false)
    expect(noteIpc()).toEqual([])
    expect(noteDraftPending()).toBe(true)
    expect(noteDraftSnapshot()).toEqual({ noteId: 'fn-gone', text: '孤儿正文' })
  })

  it('B4 切 folder（离开后回页带不同目标）：残留经离场会话落库，不在目标图错位新建笔记', async () => {
    seedResidual()
    act(() => { useLineageStore.getState().setFolder(OTHER) })
    await settle(40)
    expect(noteIpc()).toEqual([['fn-e', MAIN, '残留正文']])
    expect(noteDraftSnapshot()).toBeNull()
    expect(state().folderId).toBe(OTHER)
    mountNotes() // 回到脉络页（活动图=f-b）
    expect(useLineageStore.getState().floatingNotes, '目标图不得多出一条「原笔记已不存在」的新笔记').toEqual([])
    expect(lineageRegistry.entry(MAIN)!.data.floatingNotes[0]!.content).toBe('残留正文')
  })

  it('B5 在页切 folder 撞提交后的写 IPC 在途窗：续写正文经离场会话落库（不随切图丢）', async () => {
    mountNotes()
    openEditor('fn-e')
    await type('甲')
    const release = holdNoteIpc()
    try {
      await advance(IDLE_FLUSH_MS)
      expect(state().saveStatus).toBe('saving')
      await type('甲乙')
      act(() => { useLineageStore.getState().setFolder(OTHER) })
    } finally {
      release()
    }
    await settle(40)
    expect(noteIpc().map((c) => [c[0], c[2]])).toEqual([['fn-e', '甲'], ['fn-e', '甲乙']])
    expect(lineageRegistry.entry(MAIN)!.data.floatingNotes[0]!.content).toBe('甲乙')
    expect(noteDraftSnapshot()).toBeNull()
    expect(lineageRegistry.entry(MAIN)!.data.saveStatus).toBe('clean')
  })

  it('B7 出口未能成单元（交接与入链之间笔记被删）：原残留不强行落库，也不覆盖其间的新草稿', async () => {
    seedResidual()
    // 占住写链：一条在途写（patchNode 挂起）——出口的 settle 任务排在它之后
    let releaseWrite: ((v: { ok: true; data: LineageNode }) => void) | null = null
    // 访问器形（闭包取现值——TS 的控制流分析会把只在回调里赋值的变量窄成 never）
    const settleWrite = (v: { ok: true; data: LineageNode }): void => {
      releaseWrite?.(v)
    }
    api.lineage.patchNode.mockImplementationOnce(() => new Promise((r) => { releaseWrite = r }))
    act(() => {
      useLineageStore.getState().moveNode('A', 3, 4)
      void useLineageStore.getState().save()
    })
    let quitSettled = false
    const quit = runQuitFlush().then((v) => {
      quitSettled = true
      return v
    })
    try {
      await settle() // 退出握手走到出口：快照已交接，settle 任务排在在途写之后
      expect(noteDraftSnapshot()).toBeNull()
      // 交接与入链之间：笔记被删、用户另起一条新草稿
      useLineageStore.setState({ floatingNotes: [] })
      setNoteDraftSnapshot({ noteId: 'fn-new', text: '新草稿' })
    } finally {
      settleWrite({ ok: true, data: { id: 'A', paperId: 'pA', title: '节点A', year: 2022, x: 3, y: 4, month: 9, slot: 0, folderId: FOLDER, createdAt: 't', updatedAt: 'server' } })
    }
    expect(await quit).toBe(true) // 新草稿仍未落库：如实呈现
    expect(quitSettled).toBe(true)
    expect(noteIpc().filter((c) => c[2] === '残留正文'), '笔记已删——原残留不强行落库').toEqual([])
    expect(noteDraftSnapshot(), '不覆盖其间的新草稿').toEqual({ noteId: 'fn-new', text: '新草稿' })
  })

  it('B8 残留属非活动会话（按笔记找到所属会话）：出口落回原会话，不写活动图', async () => {
    seedNote('fn-e', '旧稿', 100, 100)
    await act(async () => { show() })
    // [W9⑥-B1 返工对齐] 快照在编辑图（主图）活动时置位=真实桥接捕获时序——
    // 身份随捕获指向主图；随后切图，出口按捕获身份落回原会话
    setNoteDraftSnapshot({ noteId: 'fn-e', text: '跨图残留' })
    act(() => { useLineageStore.getState().setFolder(OTHER) }) // 活动图=f-b；主图会话缓存
    await settle(40)
    expect(state().folderId).toBe(OTHER)
    const stillDirty = await runQuitFlush()
    expect(noteIpc()).toEqual([['fn-e', MAIN, '跨图残留']])
    expect(lineageRegistry.entry(MAIN)!.data.floatingNotes[0]!.content).toBe('跨图残留')
    expect(state().floatingNotes, '活动图 f-b 不被写入').toEqual([])
    expect(stillDirty).toBe(false)
  })

  it('B6 对照：笔记已不在任何会话的残留不被强提交——退出仍按未落库呈现（零写）', async () => {
    setNoteDraftSnapshot({ noteId: 'fn-gone', text: '孤儿正文' })
    const stillDirty = await runQuitFlush()
    expect(noteIpc()).toEqual([])
    expect(stillDirty).toBe(true)
    expect(noteDraftSnapshot()).toEqual({ noteId: 'fn-gone', text: '孤儿正文' })
  })
})

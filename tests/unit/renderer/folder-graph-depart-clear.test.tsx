// @vitest-environment jsdom
/**
 * [T6.2 独立反例] 图页清空悬浮笔记×Rail 同夹离页（renderer-plan §3「离场」首次
 * 绑定窗与已派发窗；触发链=真实 App/Rail 点按＋真实注册草稿＋真实图会话写链）。
 *
 * 场景：用户在图页把既有非空悬浮笔记清空（草稿=空文本已注册），随即点 Rail 离页。
 * use-note-edit-session 的空值提交走 removeFloatingNote——结构命令经课题链接纳
 * （同步乐观移除+editRevision 前进）；lineage-topic-forward 的 execute 在 await
 * drain/prepareForward 之后仍查 pageVisible()（lineage-topic-forward.ts）——离页
 * 卸载后该检查不成立时命令被判 unsent 并重读，已接纳的清空被回读复活。
 *
 * 目标合约（plan §3：若卸载会把已接纳稿变为 unsent，仅等其原 owner 越过可见检查
 * 并交付；结构删除无留稿面，不得静默丢失）：
 * - 清空命令恰一次派发（floating-note-remove，原命令载荷，零重复）；
 * - 真实落库：W1 结算面同源实读行已删除；图投影与库一致（无复活）；
 * - 离场交接：派发前保持原图可见，交付后真实卸载（lineagePageMounted 不手工维持）；
 * - 派发后不等回执即可离开（已派发窗正例同件锁定）。
 *
 * 窗口装配（前提自证在用例内断言，不伪造装配事实）：
 * - 首次绑定窗：反例世界不预绑课题会话（夹具装配事实见 folder-graph-depart-fixture
 *   头注），扣住 prepare 的首次 start IPC——真实生产的未绑定窗，非强造；
 * - 已派发窗：扣 submit 于桥桩，离页后放行——回执未到不阻路由。
 * 对照：非空正文（text 动作）失败有留稿保护不丢意图——组词与留稿面见
 * folder-graph-depart-ime.test.tsx；本件只裁清空（结构命令无留稿面）。
 * always-active 裸 describe（K3）。
 */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  MAIN,
  NOTE_ID,
  bootGraphEditor,
  blurTa,
  cancelIdleTimers,
  dbNote,
  fireCommitCount,
  forwardSubmits,
  graphPayload,
  holdFirstStart,
  holdSubmitIpc,
  pageMounted,
  railButton,
  releaseFirstStart,
  releaseSubmitIpc,
  removeSubmits,
  seedDepartGraph,
  setupDepartWorld,
  snap,
  startCallsCount,
  startHoldEngaged,
  storeNotes,
  stubApi,
  stubFrameRequests,
  submitCount,
  submitHoldEngaged,
  taOf,
  teardownDepartWorld,
  topicSessionBound,
  turns,
  typeInto,
  unmountApp
} from './folder-graph-depart-fixture'
import { makeFolderBridge } from './folder-scope-fixture'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useWorkspaceStore } from '../../../src/renderer/features/workspaces/workspace.store'
import { noteDraftPending, noteDraftSnapshot } from '../../../src/renderer/features/lineage/lineage-note-draft'
import { setQuitClosing } from '../../../src/renderer/app/quit-closing-gate'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const storeHasNote = (): boolean => storeNotes().some((n) => n.id === NOTE_ID)
/** 同夹 Rail 离页（App.changeView 单点——脉络→文献库） */
const railDepart = (): void => { act(() => { railButton('文献库').click() }) }
/** 图页真实卸载观察点：.tl-content=LineageTimeline 挂载期无条件渲染的画布节点
 *  （与笔记行是否被乐观移除无关——卸载判读不被清空动作混淆） */
const pageGone = (): boolean => document.querySelector('.tl-content') === null

/** 清空既有非空正文（真实受控输入——草稿经注册族桥置快照） */
async function clearDraft(ta: HTMLTextAreaElement): Promise<void> {
  typeInto(ta, '')
  expect(noteDraftPending(), '前提：清空草稿已注册（pending 真）').toBe(true)
  expect(noteDraftSnapshot(), '前提：草稿快照=空文本').toEqual({ noteId: NOTE_ID, text: '' })
  expect(taOf() !== null, '前提：编辑器仍在场（未 blur 未卸载）').toBe(true)
}

beforeEach(async () => {
  vi.clearAllMocks()
  for (const fn of Object.values(stubApi.lineage)) fn.mockReset()
  stubApi.lineage.graph.mockReset()
  stubFrameRequests()
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { system: { setQuitDirty: stubApi.system.setQuitDirty, windowControl: stubApi.system.windowControl } }
  })
  Object.defineProperty(window, 'apiEvents', {
    configurable: true,
    value: { onWindowState: vi.fn(() => () => undefined) }
  })
  stubApi.system.reportQuitFlush.mockResolvedValue({ ok: true as const, data: { ok: true } })
  stubApi.system.setQuitDirty.mockResolvedValue({ ok: true as const, data: { ok: true } })
  stubApi.system.windowControl.mockResolvedValue({ ok: true as const, data: { ok: true, maximized: false } })
  stubApi.library.list.mockResolvedValue({ ok: true as const, data: { items: [], total: 0 } })
  stubApi.folders.list.mockResolvedValue({ ok: true as const, data: [{ id: MAIN, name: '主图', position: 0, paperCount: 0 }] })
  useWorkspaceStore.setState({ items: [{ id: 'default', name: '默认课题', createdAt: '2026-08-28T00:00:00Z', paperCount: 3 }], currentId: 'default', loading: false, error: null })
  useNotesStore.getState().resetEditStateForTests()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  setQuitClosing(false)
  await setupDepartWorld()
  // [T6.1 局部夹具] App 宿主 folderContext 桥按真实装配（generation=桥世界当前
  // 实际会话代；folderId=主图与种子图域一致——不伪造历史代）
  stubApi.workspaces.folderContext.mockImplementation(
    makeFolderBridge({ workspaceId: 'default', generation: snap().currentGeneration, folderId: MAIN, folderEpoch: 0 })
  )
  stubApi.lineage.graph.mockImplementation(async () => ({ ok: true as const, data: graphPayload() }))
  seedDepartGraph()
})

afterEach(async () => {
  setQuitClosing(false)
  await unmountApp()
  cancelIdleTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  teardownDepartWorld()
})

describe('图页清空笔记×Rail 离页（renderer-plan §3 离场两窗）', () => {
  it('无 blur＋首次绑定窗：清空后点 Rail——已接纳清空须越过可见检查恰一次交付落库', async () => {
    const ta = await bootGraphEditor()
    await clearDraft(ta)
    // 前提自证：首个课题写在场前会话未绑定（库页首核与图读数不触课题历史）
    expect(startCallsCount(), '尚无 start：首次绑定未发生').toBe(0)
    expect(topicSessionBound(), '课题会话未绑定（首次绑定窗前提）').toBe(false)
    const firedBeforeLeaving = fireCommitCount()
    holdFirstStart()
    try {
      railDepart()
      // 路由不阻：图页真实卸载（presence 由 LineagePage 生命周期驱动）
      expect(pageGone(), '首次绑定未交付前原图不能卸载').toBe(false)
      expect(document.querySelector('main.app-main') !== null, '壳层仍在').toBe(true)
      expect(pageMounted(), '交付前保持原图可见').toBe(true)
      expect(fireCommitCount() - firedBeforeLeaving, '路由提交恰一次 fire（桥不重复 flush）').toBe(1)
      await turns()
      // 扣住的首次绑定窗：prepare 停在 start IPC，可见检查未越过、零派发
      expect(startCallsCount(), '首次绑定 start 恰一').toBe(1)
      expect(startHoldEngaged(), 'start 扣住在场').toBe(true)
      expect(topicSessionBound(), '扣住期间会话未绑定（绑定等 start 放行）').toBe(false)
      expect(submitCount(), '可见检查前零派发').toBe(0)
    } finally {
      releaseFirstStart()
      await turns()
    }
    // 目标合约（反例）：已接纳的清空不被 !pageVisible 判 unsent 重读复活
    expect(pageGone() && !pageMounted(), '交付后路由已切换').toBe(true)
    expect(removeSubmits(), '清空命令恰一次派发').toHaveLength(1)
    expect(removeSubmits()[0]).toMatchObject({ command: 'floating-note-remove' })
    expect(removeSubmits()[0]!.forward).toMatchObject({ kind: 'floating-note-remove', noteId: NOTE_ID })
    expect(submitCount(), '零重复（除该命令外无第二笔课题写）').toBe(1)
    expect(stubApi.lineage.removeFloatingNote, '清空不经 B8 笔记 IPC（唯一路由=课题链）').not.toHaveBeenCalled()
    expect(dbNote(NOTE_ID), '清空真实落库：行已删除').toBeNull()
    expect(storeHasNote(), '图投影与库一致：乐观回收不被重读复活').toBe(false)
  })

  it('真实 blur 先到＋首次绑定窗：blur 收口接纳清空后点 Rail——同一交付合约', async () => {
    const ta = await bootGraphEditor()
    await clearDraft(ta)
    expect(startCallsCount(), '尚无 start：首次绑定未发生').toBe(0)
    expect(topicSessionBound(), '课题会话未绑定（首次绑定窗前提）').toBe(false)
    holdFirstStart()
    try {
      blurTa(ta)
      await turns()
      // blur 收口已接纳清空（乐观移除+草稿随收口转写链）；execute 推进到扣住的 start
      expect(storeHasNote(), '乐观移除已接纳').toBe(false)
      expect(noteDraftPending(), '草稿已随收口转写链（pending 清）').toBe(false)
      expect(startCallsCount(), '首次绑定 start 恰一').toBe(1)
      expect(startHoldEngaged(), 'start 扣住在场').toBe(true)
      expect(submitCount(), '可见检查前零派发').toBe(0)
      railDepart()
      expect(pageGone(), '首次绑定未交付前原图不能卸载').toBe(false)
      expect(pageMounted(), '交付前保持原图可见').toBe(true)
    } finally {
      releaseFirstStart()
      await turns()
    }
    expect(pageGone() && !pageMounted(), '交付后路由已切换').toBe(true)
    expect(removeSubmits(), '清空命令恰一次派发').toHaveLength(1)
    expect(submitCount(), '零重复').toBe(1)
    expect(stubApi.lineage.removeFloatingNote, '清空不经 B8 笔记 IPC（唯一路由=课题链）').not.toHaveBeenCalled()
    expect(dbNote(NOTE_ID), '清空真实落库：行已删除').toBeNull()
    expect(storeHasNote(), '图投影与库一致：乐观回收不被重读复活').toBe(false)
  })

  it('交付前重新选择当前图：清空照常交付，但不再按旧意图离开', async () => {
    const ta = await bootGraphEditor()
    await clearDraft(ta)
    holdFirstStart()
    try {
      railDepart()
      await turns()
      expect(startHoldEngaged()).toBe(true)
      act(() => { railButton('脉络').click() })
    } finally {
      releaseFirstStart()
      await turns()
    }
    expect(pageMounted()).toBe(true)
    expect(removeSubmits()).toHaveLength(1)
    expect(dbNote(NOTE_ID)).toBeNull()
  })

  it('已派发窗：blur 收口清空已派发（扣 submit）后点 Rail——离页不等回执、恰一次零重复、真实落库（正例对照）', async () => {
    const ta = await bootGraphEditor()
    await clearDraft(ta)
    holdSubmitIpc()
    try {
      blurTa(ta)
      await turns()
      // 前提自证：清空已派发（请求号已取、submit 扣在桥桩）；prepare 已越过首次绑定
      expect(storeHasNote(), '乐观移除已接纳').toBe(false)
      expect(noteDraftPending(), '草稿已随收口转写链').toBe(false)
      expect(startCallsCount(), '首次绑定 start 恰一（prepare 越过绑定）').toBe(1)
      expect(submitCount(), '清空命令已派发恰一').toBe(1)
      expect(removeSubmits()[0]).toMatchObject({ command: 'floating-note-remove' })
      expect(submitHoldEngaged(), 'submit 扣住在场（回执未到）').toBe(true)
      railDepart()
      // 派发后不等回执即可离开：路由同步完成，submit 仍在途
      expect(pageGone(), '离页不阻路由：图页 DOM 同步消失').toBe(true)
      expect(pageMounted(), '可见边界随真实卸载翻转').toBe(false)
      expect(submitHoldEngaged(), '离页未等回执（submit 仍扣住）').toBe(true)
    } finally {
      releaseSubmitIpc()
      await turns()
    }
    expect(submitCount(), '零重复（回执到达后无重发）').toBe(1)
    expect(dbNote(NOTE_ID), '清空真实落库：行已删除').toBeNull()
    expect(storeHasNote(), '图投影与库一致').toBe(false)
    expect(forwardSubmits(), '正向命令恰该一笔（无未决正向写）').toHaveLength(1)
  })
})

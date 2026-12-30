// @vitest-environment jsdom
/**
 * [B4-A R2 §2.5 #38] workspace-switch —— 课题切换全量 flush 编排测试（新建，
 * always-active）。锁链：确认通过后先全量 flush（switch IPC 前 DB 落库）；
 * flush 失败=留旧课题（不 switch 不清史不 discard——零副作用）；成功=清全部
 * reader 历史/U+lineage 快照栈+focusSet；lineage IO 脏经 save() 正道收口。
 * [B4-A R2 审查 7 回归] 清史前 drain 各打开 tab 的写链：在途 history/普通写属
 * IO——prepare 等其落定后再做全量 IO clean 判定（不把在途写下的会话清掉）。
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeAnnotation, makeTab } from '../../utils/factories'
import { seedPaper } from '../../utils/lineage-history-db'
import {
  setupW4IsolationFixture,
  teardownW4IsolationFixture,
  db,
  repos,
  type W4SubmitGate
} from '../../utils/w4-isolation-fixture'
import { setReaderHistoryWorkspaceId, configureReaderHistoryBackend } from '../../../src/renderer/shared/history/reader-history-backend'

const mocks = vi.hoisted(() => ({
  notesGet: vi.fn(),
  notesSave: vi.fn(),
  lineageGraph: vi.fn(),
  deleteAnnotation: vi.fn(),
  updateAnnotation: vi.fn(),
  lineageSaveFaces: {} as Record<string, ReturnType<typeof vi.fn>>
}))
const stubApi = makeApiStub({
  notes: { get: mocks.notesGet, save: mocks.notesSave },
  reader: { deleteAnnotation: mocks.deleteAnnotation, updateAnnotation: mocks.updateAnnotation },
  lineage: {
    graph: mocks.lineageGraph,
    upsertNode: vi.fn(),
    removeNode: vi.fn(),
    upsertEdge: vi.fn(),
    removeEdge: vi.fn(),
    upsertLineTypes: vi.fn(),
    upsertFloatingNote: vi.fn(),
    removeFloatingNote: vi.fn()
  }
})
void stubApi
void mocks.lineageSaveFaces

import { prepareWorkspaceSwitch } from '../../../src/renderer/app/workspace-switch'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { clearStack, pushUndo, stackDepth } from '../../../src/renderer/features/reader/state/annotation-undo'
import { undoTabOperations } from '../../../src/renderer/features/reader/state/reader-history-commands'
import {
  useAnnotationPopupActions,
  type AnnotationPopupActions
} from '../../../src/renderer/features/reader/interact/annotation-popups-actions'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import { setNoteDraftSnapshot } from '../../../src/renderer/features/lineage/lineage-note-draft'
import type { Annotation } from '../../../src/shared/models/annotation'
// [W12-E2 02b] 真桥世界旋钮（仅 topic 写观察格安装；在途=门扣，失败=执行刻
// workspace 陈旧——严格条件写拒绝的真实失败路）
const wsWorkspaceRef = { current: 'default' }
const wsSubmitIds: number[] = []
let wsHoldGate: W4SubmitGate | null = null
let wsGateArmed = false
let wsWorldUp = false
const wsArmGate = (): void => { wsGateArmed = true }
const wsReleaseGateStale = (): void => {
  wsHoldGate?.release(); wsHoldGate = null; wsGateArmed = false
  wsWorkspaceRef.current = 'stale' // release 后续跑下一微任务才读装配——同步置值窗口成立
}
function setupWorkspaceTopicWorld(): void {
  wsHoldGate = null; wsGateArmed = false
  wsWorkspaceRef.current = 'default'
  wsSubmitIds.length = 0
  setupW4IsolationFixture({
    workspaceRef: wsWorkspaceRef,
    submitCalls: () => wsSubmitIds,
    submitCommands: () => [],
    submitGate: () => {
      if (wsHoldGate !== null) return wsHoldGate
      if (wsGateArmed && wsSubmitIds.length > 0) {
        wsHoldGate = { requestId: wsSubmitIds[wsSubmitIds.length - 1] ?? 0, release: () => undefined, armed: false }
      }
      return wsHoldGate
    },
    failRequestIds: () => new Set<number>()
  })
  wsWorldUp = true
}


const noteResult = (paperId: string, contentMd: string) => ({
  ok: true as const,
  data: { id: `n-${paperId}`, paperId, contentMd, createdAt: 't0', updatedAt: 't1' }
})

beforeEach(() => {
  vi.clearAllMocks()
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('default')
  mocks.notesGet.mockReset()
  mocks.notesSave.mockReset()
  mocks.deleteAnnotation.mockReset()
  mocks.updateAnnotation.mockReset()
  // notes 编辑态清扫（弃改 API 退役——测试隔离锚）
  useNotesStore.getState().resetEditStateForTests()
  for (const id of useReaderStore.getState().order) clearStack(id)
  resetTabLanes()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  useLineageStore.setState({
    nodes: [],
    edges: [],
    saveStatus: 'clean',
    queue: [],
    flushing: false,
    lastWriteError: null,
    undoStack: [],
    redoStack: []
  })
  useLineageViewStore.setState({ focusSet: ['n-1'] })
  setNoteDraftSnapshot(null)
  wsReleaseGateStaleSafe()
})
function wsReleaseGateStaleSafe(): void {
  if (wsHoldGate !== null) {
    wsHoldGate.release()
    wsHoldGate = null
  }
  wsGateArmed = false
  wsWorkspaceRef.current = 'default'
}

describe('prepareWorkspaceSwitch —— 全量 flush→查态（不清史）→release/switch 前置编排（§2.5 #38；02d 清史后移）', () => {
  it('全净：true——prepare 不清史（旧栈/U/focusSet/打开 tab 原样；清史=成功后 afterSwitch）', async () => {
    const anno = makeAnnotation('批注')
    useReaderStore.setState({
      tabs: { 'p-1': makeTab('p-1', { annotations: [anno] }) },
      order: ['p-1'],
      activeId: 'p-1'
    })
    useReaderStore.getState().markTabUnfinalized('p-1')
    pushUndo('p-1', { kind: 'create', annotation: anno })
    // [R2 夹具] 单图旧机制快照栈（SessionSnapshot）——最小合法占位载荷（L1 迁
    // HistoryEntry 时随 registry 接线换形）
    const snap = {} as never
    useLineageStore.setState({ undoStack: [snap], redoStack: [snap] })
    expect(stackDepth('p-1')).toBe(1)
    await expect(prepareWorkspaceSwitch()).resolves.toBe(true)
    // prepare 成功但 switch 未成功前：旧栈/U/focusSet/打开 tab 全在（零失效动作）
    expect(useReaderStore.getState().order).toEqual(['p-1'])
    expect(stackDepth('p-1')).toBe(1)
    expect(useReaderStore.getState().tabs['p-1']?.unfinalized).toBe(true)
    expect(useLineageStore.getState().undoStack).toHaveLength(1)
    expect(useLineageStore.getState().redoStack).toHaveLength(1)
    expect(useLineageViewStore.getState().focusSet).toHaveLength(1)
  })

  it('flush 失败：false——留旧课题零副作用（不 discard 不清史，草稿/栈/U 原样）', async () => {
    useReaderStore.setState({
      tabs: { 'p-2': makeTab('p-2') },
      order: ['p-2'],
      activeId: 'p-2'
    })
    useReaderStore.getState().markTabUnfinalized('p-2')
    // notes 待写且保存失败（IO 脏）
    mocks.notesGet.mockResolvedValueOnce(noteResult('p-2', '基线'))
    await useNotesStore.getState().load('p-2')
    useNotesStore.getState().edit('p-2', { contentMd: '最新值' })
    mocks.notesSave.mockResolvedValueOnce({ ok: false as const, error: { code: 'E', message: '写失败' } })
    await expect(prepareWorkspaceSwitch()).resolves.toBe(false)
    // 零清账：tab/U/草稿全保留（可重试）
    expect(useReaderStore.getState().tabs['p-2']).toBeDefined()
    expect(useReaderStore.getState().tabs['p-2']?.unfinalized).toBe(true)
    expect(useNotesStore.getState().noteByPaper['p-2']?.contentMd).toBe('最新值')
    expect(useNotesStore.getState().noteByPaper['p-2']?.saveFailed).toBe(true)
    expect(useLineageViewStore.getState().focusSet).toHaveLength(1)
  })

  it('成功格：switch IPC 前真实 DB 落库（notes.save 携最新值；lineage 脏经 save() 正道）', async () => {
    // [W12-E2 02b] 离场落库唯一路由=topic 正向：真实库行核账、switch 前落为最新值；
    // api.notes.save 作旧正向零调用哨兵
    setupWorkspaceTopicWorld()
    if (db.prepare('SELECT id FROM papers WHERE id = ?').get('p-3') === undefined) seedPaper(db, 'p-3')
    const baseline = repos.notes.upsert({ paperId: 'p-3', contentMd: '基线' })
    if (baseline === null) throw new Error('权威行预置失败')
    useReaderStore.setState({
      tabs: { 'p-3': makeTab('p-3', { instanceId: 'tab-ws3' }) },
      order: ['p-3'],
      activeId: 'p-3'
    })
    mocks.notesGet.mockResolvedValueOnce({ ok: true, data: baseline })
    await useNotesStore.getState().load('p-3')
    useNotesStore.getState().edit('p-3', { contentMd: '切换前最新值' })
    // lineage 实际待写：真实队列 Q=1→编排 await 会话链 save()（写队列正道——
    // [B4 L2] 编排面=registry 全会话收口，spy 落活动会话 lane）。
    // [B5 设计稿 §7 C2=B 断言翻转] 原只置 saveStatus=dirty（相位）即触发 lane.save——
    // 两源语义下相位不再是输入，改为真实队列驱动成功格（Q0/F0 error 不等待的判别例见
    // lineage-io-unsettled-two-source.test.tsx）
    stubApi.lineage.removeEdge.mockResolvedValueOnce({ ok: true, data: { ok: true } })
    useLineageStore.setState({ saveStatus: 'dirty', queue: [{ kind: 'remove-edge', id: 'e-pending' }] })
    const saveSpy = vi.spyOn(lineageRegistry.lane('__main__'), 'save')
    await expect(prepareWorkspaceSwitch()).resolves.toBe(true)
    expect(repos.notes.findByPaper('p-3')?.contentMd).toBe('切换前最新值')
    expect(mocks.notesSave).not.toHaveBeenCalled()
    expect(saveSpy).toHaveBeenCalledTimes(1)
    saveSpy.mockRestore()
  })
})

/** 覆写 id/paperId 的标注（模块态隔离） */
function annoOf(id: string, paperId: string): Annotation {
  return { ...makeAnnotation(), id, paperId }
}

/** 微任务排空（async 链逐跳） */
async function drain(turns = 30): Promise<void> {
  for (let i = 0; i < turns; i++) await Promise.resolve()
}

/** Probe：取弹层动作 hook 面（普通写入口——真实 annotation-popups-actions） */
function mountActions(paperId: string, a: Annotation): AnnotationPopupActions {
  useReaderStore.setState({
    tabs: { [paperId]: makeTab(paperId, { annotations: [a] }) },
    order: [paperId],
    activeId: paperId
  })
  let actions: AnnotationPopupActions | null = null
  function Probe(): null {
    actions = useAnnotationPopupActions({
      busy: false,
      setBusy: () => undefined,
      closeEditing: () => undefined,
      closeMenu: () => undefined,
      onChanged: () => undefined
    })
    return null
  }
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  popupsRoots.push(root)
  popupsHosts.push(host)
  act(() => {
    root.render(createElement(Probe))
  })
  return actions!
}

const popupsRoots: Root[] = []
const popupsHosts: HTMLElement[] = []

describe('prepareWorkspaceSwitch × reader 写链 drain（§2.5 #38，审查 7 回归）—— 在途写落定后才放行', () => {
  it('reader 操作写在途：prepare 不返回、会话不被清（写落定后才做 clean 判定；放行后历史仍驻留待 afterSwitch）', async () => {
    const paperId = 'p-workspace-lane'
    const a = annoOf('a-workspace-lane', paperId)
    useReaderStore.setState({
      tabs: { [paperId]: makeTab(paperId, { annotations: [a] }) },
      order: [paperId],
      activeId: paperId
    })
    pushUndo(paperId, { kind: 'create', annotation: a })
    let resolveDelete!: () => void
    mocks.deleteAnnotation.mockImplementationOnce(
      () =>
        new Promise((r) => {
          // [W12-E2 02b] 独立删除回包=trueAck（data:{ok:true}——rewrite 'id' in echo
          // 以回显台账重建身份，undefined 会在 settle TypeError）
          resolveDelete = () => r({ ok: true, data: { ok: true } })
        })
    )
    const undoing = undoTabOperations(paperId)
    await drain()
    expect(mocks.deleteAnnotation).toHaveBeenCalledTimes(1)
    let settled = false
    let preparing: Promise<boolean> | null = null
    await act(async () => {
      preparing = prepareWorkspaceSwitch().then((v) => {
        settled = true
        return v
      })
      await drain()
    })
    // 在途写未落定：不返回、不清会话
    expect(settled).toBe(false)
    expect(useReaderStore.getState().tabs[paperId]).toBeDefined()
    resolveDelete()
    await expect(undoing).resolves.toMatchObject({ done: true })
    await expect(preparing).resolves.toBe(true)
    expect(settled).toBe(true)
    // 放行后清史=afterSwitch（成功路径）——prepare 本段零清（打开 tab 驻留；
    // 栈内条目归属由 undo 语义自转，清史判据=tab 集合不归零）
    expect(useReaderStore.getState().order).toEqual([paperId])
    expect(useReaderStore.getState().tabs[paperId]).toBeDefined()
  })

  it('drain 后 IO 仍脏（普通写失败残留）：false 留旧课题——tab/U 保留、不清史', async () => {
    // [W12-E2 02b] comment 普通写唯一路由=topic 正向：在途=门扣；失败=release 后
    // 执行刻 workspace 陈旧（严格条件写拒绝——真实失败路）；updateAnnotation 作
    // 旧正向零调用哨兵
    setupWorkspaceTopicWorld()
    const paperId = 'p-workspace-fail'
    if (db.prepare('SELECT id FROM papers WHERE id = ?').get(paperId) === undefined) seedPaper(db, paperId)
    const a = repos.annotations.insert(paperId, {
      page: 0, kind: 'highlight', color: 'yellow', quoteText: '被标注的引文内容',
      prefixText: '前', suffixText: '后', startOffset: 1, endOffset: 10,
      rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.05 }], comment: ''
    })
    wsArmGate()
    const actions = mountActions(paperId, a)
    useReaderStore.setState({
      tabs: { [paperId]: makeTab(paperId, { annotations: [a], instanceId: 'tab-wsfail' }) },
      order: [paperId],
      activeId: paperId
    })
    useReaderStore.getState().markTabUnfinalized(paperId)
    void actions.autosaveComment(a, '将失败')
    await drain()
    expect(mocks.updateAnnotation).not.toHaveBeenCalled()
    let settled = false
    let preparing: Promise<boolean> | null = null
    await act(async () => {
      preparing = prepareWorkspaceSwitch().then((v) => {
        settled = true
        return v
      })
      await drain()
    })
    expect(settled).toBe(false)
    await act(async () => {
      wsReleaseGateStale()
      await drain()
    })
    await expect(preparing).resolves.toBe(false)
    expect(useReaderStore.getState().tabs[paperId]?.dirty).toBe(true)
    expect(useReaderStore.getState().tabs[paperId]?.unfinalized).toBe(true)
    expect(useLineageViewStore.getState().focusSet).toHaveLength(1)
  })
})

afterEach(() => {
  for (const r of popupsRoots.splice(0)) {
    act(() => {
      r.unmount()
    })
  }
  for (const h of popupsHosts.splice(0)) h.remove()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  if (wsWorldUp) {
    wsWorldUp = false
    teardownW4IsolationFixture()
  }
})

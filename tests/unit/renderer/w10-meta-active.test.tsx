// @vitest-environment jsdom
/**
 * [W10-MA] 元数据：已加载活动图＋草稿联验（验证优先片，产品零改动预期；受控
 * 变异已证 test1 依赖和解链）。夹具如实反映 ViewHost 条件挂载（ViewHost.tsx:
 * 43-50——库页/图页互斥，不假称同窗两页同挂）：库面=P3 fixture 生产编排面合成，
 * 图面=真实 LineagePage；写源=真库 updateMeta（F→L 双播经真实 apiEvents 桥）。
 * 断言（w10 计划 §3 MA 行）：绘图前旧组旧实字；写后节点仍原节点题（论文改题
 * 不驱动节点改题——P3 语义）、年/月分组/编号/指标新值、边与 x/y 不变、slot 只
 * 按变组规则；先扣旧读→真更新/新读晚回不覆盖新值/输入/选区；图 Q/F 在场不强拉；
 * P3 A/B/D 取消零写沿新基线（保存只写差量=P3 既有锁）；reader 侧沿
 * reader-authority-reconcile-r1:130-181、:240-280 扩真实写来源。Q/F 在场时
 * updateMeta 被 INV-91 拒——事件按异窗广播语义到达，不绕闸强造并发。always-active。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'

const graphStub = vi.fn()
const patchNodeStub = vi.fn()
const listAnnoStub = vi.fn()
const noteGetStub = vi.fn()
const noteSaveStub = vi.fn()
makeApiStub({
  lineage: { graph: graphStub, patchNode: patchNodeStub },
  reader: { listAnnotations: listAnnoStub, deleteAnnotation: vi.fn() },
  notes: { get: noteGetStub, save: noteSaveStub },
  ai_sensor: { listByPaper: vi.fn(async () => ({ ok: true as const, data: [] })) } // 侧板 AI 节挂载读（空档恒 ok）
})
// 顺序契约：api mock 注册后、被测组件求值前 import P3 夹具与其余被测模块
import {
  FOLDERS, ListProbe, PID, QUERY, dbRow, env, fireFoldersChanged, foldersChangedCbs,
  lineageChangedCbs, resetEnv, seedPaper, stubApi, wireLibraryStubs
} from './library-meta-reload-fixture'
import { makeFolderContext } from './folder-scope-fixture'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
import { makeTab } from '../../utils/factories'
import { FolderNav } from '../../../src/renderer/features/library/FolderNav'
import { folderRowsOnly } from './library-directory-fixture'
import { PaperDetailPanel } from '../../../src/renderer/features/library/PaperDetailPanel'
import { useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { LineagePage } from '../../../src/renderer/features/lineage/LineagePage'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { bindStructureEvents } from '../../../src/renderer/app/structure-events'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { resetReaderStructureReconcileForTests } from '../../../src/renderer/features/reader/state/reader-structure-reconcile'
import { installNoteTopicBridgeFromAssembly, resetNoteTopicBridgeForTests } from '../../../src/renderer/features/reader/state/note-topic-bridge-assembly'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { resetNotesAuthoritativeLoadForTests } from '../../../src/renderer/features/notes/notes-authoritative-load'
import {
  configureReaderHistoryBackend, resetReaderHistoryBackendForTests, setReaderHistoryWorkspaceId
} from '../../../src/renderer/shared/history/reader-history-backend'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'
import { createRepos } from '../../../src/main/db/repos'
import { createLibraryService } from '../../../src/main/services/library.service'
import { createNotesService } from '../../../src/main/services/notes.service'
import { createReaderService } from '../../../src/main/services/reader.service'
import { createReaderTopicAdapter } from '../../../src/main/services/history/reader-topic-adapter'
import { createReaderTextReconcileJudge } from '../../../src/main/services/history/reader-text-reconcile-judge'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import {
  topicHistoryCancelResSchema,
  topicHistoryResponseSchema,
  topicHistorySnapshotSchema
} from '../../../src/shared/history/topic-isolation-surface'
import type { TopicHistoryRequest } from '../../../src/shared/history/topic-contract'
import { readLineageGraph } from '../../../src/main/services/lineage/lineage-graph-read.service'
import type { PaperMetaPatch } from '@shared/models/paper'
// [T6.3-B 旧合约接线·B-fixture-3b] 主端半：四字段核实＋live repos（renderer 半
// 已在 beforeEach 经真实 store 公布通道安装已核 ws-meta 主图夹——种子行同夹）。
import { installFixtureFolder, resetFixtureFolder } from '../../utils/renderer-fixture-folder'
import { fixtureFolderPorts, fixtureSource } from '../../utils/history-folder-fixture'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
let reposInst: ReturnType<typeof createRepos>, notesSvc: ReturnType<typeof createNotesService>, readerSvc: ReturnType<typeof createReaderService>
let root: Root | null = null
let host: HTMLDivElement | null = null
let offStructure: (() => void) | null = null
const fireLineageChanged = (): void => { for (const cb of [...lineageChangedCbs]) cb() }
const settle = async (turns = 8): Promise<void> => { for (let i = 0; i < turns; i += 1) await act(async () => { await Promise.resolve() }) }
const meta = async (patch: PaperMetaPatch): Promise<void> => { await act(async () => { await env.svc!.updateMeta({ paperId: PID, patch }) }) }
/** reader 面扣交付门（get/listAnnotations 各自计数，与 P3 库面 holdNext 互不共用） */
const mkGate = (): { next: number; held: Array<() => void> } => ({ next: 0, held: [] })
let getGate = mkGate(), listGate = mkGate()
const gatedWith = <T,>(p: Promise<T>, gate: { next: number; held: Array<() => void> }): Promise<T> | Promise<unknown> =>
  gate.next <= 0 ? p : new Promise((resolve, reject) => {
    gate.next -= 1; void p.then((v) => gate.held.push(() => resolve(v)), (e) => gate.held.push(() => reject(e)))
  })
const release = async (gate: { next: number; held: Array<() => void> }): Promise<void> => { await act(async () => { for (const r of [...gate.held]) r() }) }
/** 种子：题A(2024/7,IF3.7)+排序论文乙(2020/3,更早入库)+双节点（独立题名）+一条边 */
function seedWorld(): { idA: string; idB: string; edgeId: string } {
  seedPaper()
  env.db!.prepare("UPDATE papers SET impact_factor=3.7, doi='10.0/a', abstract='原摘要' WHERE id=?").run(PID)
  env.db!.prepare('INSERT INTO papers (id,file_ref,sha256,title,authors_json,year,venue,impact_factor,added_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)').run(
    'p-old', 'o.pdf', 's-old', '排序论文乙', '["乙"]', 2020, '乙刊', 1.5, '2019-01-01T00:00:00.000Z', '2019-01-01T00:00:00.000Z')
  const nA = reposInst.lineage.upsertNode({ folderId: '__main__', paperId: PID, title: '节点原题', year: 2024, month: 7, slot: 1, x: 7, y: 9 })
  const nB = reposInst.lineage.upsertNode({ folderId: '__main__', paperId: 'p-old', title: '节点乙', year: 2020, month: 3, slot: 1, x: 5, y: 6 })
  const e = reposInst.lineage.upsertEdge({ fromNode: nA.id, toNode: nB.id, label: '' })
  return { idA: nA.id, idB: nB.id, edgeId: e.id }
}
/** 条件挂载（ViewHost 互斥：先卸旧面再挂新面——库面=P3 生产编排面合成，图面=真实 LineagePage） */
async function mountSurface(surface: 'library' | 'lineage'): Promise<void> {
  if (root !== null) await act(async () => { root?.unmount() })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  const library = (
    <>
      <FolderNav query={QUERY} onMutated={() => { void useLibraryStore.getState().load() }} renderDirectory={folderRowsOnly} />
      <ListProbe />
      <PaperDetailPanel paperId={PID} />
    </>
  )
  await act(async () => { root?.render(surface === 'library' ? library : <LineagePage />) })
  if (surface === 'library') await act(async () => { void useLibraryStore.getState().load() }) // LibraryPage :94-98 重挂 load
  await settle()
}
const unmountAll = async (): Promise<void> => { if (root !== null) await act(async () => { root?.unmount() }); root = null; host?.remove(); host = null }
const cardEl = (nodeId: string): HTMLElement | null | undefined => host?.querySelector(`[data-node-id="${nodeId}"]`)
const cardText = (nodeId: string, sel: string): string | null | undefined => cardEl(nodeId)?.querySelector(sel)?.textContent
const yearNums = (): Array<string | null | undefined> => [...(host?.querySelectorAll('.tl-year-num') ?? [])].map((e) => e.textContent)
const keyVal = (k: string): string | null | undefined => [...(host?.querySelectorAll('.lib-fld') ?? [])].find((el) => el.querySelector('.lib-fld-k')?.textContent === k)?.querySelector('.lib-fld-v')?.textContent
const dialogEl = (): HTMLElement => host?.querySelector('[role="dialog"]') as HTMLElement
const fieldInput = (label: string): HTMLInputElement => {
  const lab = Array.from(dialogEl().querySelectorAll('label')).find((el) => el.textContent?.includes(label))
  if (lab === undefined) throw new Error(`字段缺失：${label}`)
  return lab.querySelector('input') as HTMLInputElement
}
const typeInto = (input: HTMLInputElement, value: string): void => {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  act(() => { setter.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })) })
}
const clickButton = async (text: string): Promise<void> => {
  const btn = [...(host?.querySelectorAll('button') ?? [])].find((b) => b.textContent === text)
  if (btn === undefined) throw new Error(`按钮缺失：${text}`)
  await act(async () => { btn.dispatchEvent(new MouseEvent('click', { bubbles: true })); await Promise.resolve() })
}
const ANNO = { page: 0, kind: 'highlight' as const, color: 'yellow' as const, quoteText: '引文', prefixText: '前', suffixText: '后', startOffset: 0, endOffset: 3, rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }] }

// [W12-E2 02b] reader 侧显式保存唯一路由=topic 正向：真桥（w4 夹具同构——
// 真实 W1 协调器＋reader adapter，库=本件真实 reposInst；七方法桥），观察点=
// 桥 submit 包装（命令名＋forward 载荷）
let metaSubmitCommands: string[] = []
let metaSubmitForwards: Array<Record<string, unknown>> = []
let metaBridgeUp = false
function installMetaTopicBridge(workspace: string): void {
  const adapter = createReaderTopicAdapter({ repos: reposInst, currentWorkspaceId: () => workspace })
  const coord = createTopicHistoryCoordinator({
    processEpoch: 'w10-meta-renderer-epoch',
    domainAdapters: new Map([['reader', adapter]]),
    withTransaction: <T,>(fn: () => T): T => reposInst.withTransaction(fn),
    reconcileJudge: createReaderTextReconcileJudge(),
    ...fixtureFolderPorts(reposInst, () => fixtureSource(workspace, gen, '__main__'))
  })
  const gen = coord.newSession(workspace).sessionGeneration
  installFixtureFolder(workspace, gen)
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true as const, data: { workspaceId: workspace, acknowledgedRequestId: coord.getAcknowledgedRequestId(gen)!, snapshot: topicHistorySnapshotSchema.parse(coord.getSnapshot(gen)) } }),
    submit: async (req: { generation: string; request: TopicHistoryRequest }) => {
      metaSubmitCommands.push('unit' in req.request ? req.request.unit.command : 'direction' in req.request ? req.request.direction : 'reconcile')
      const unit = ('unit' in req.request ? req.request.unit : undefined) as { forward?: Record<string, unknown> } | undefined
      if (unit?.forward !== undefined) metaSubmitForwards.push(unit.forward)
      const data = topicHistoryResponseSchema.parse(await coord.submit(req.generation, req.request))
      return { ok: true as const, data }
    },
    snapshot: async (req: { generation: string }) => ({ ok: true as const, data: topicHistorySnapshotSchema.parse(coord.getSnapshot(req.generation)) }),
    acknowledge: async (req: { generation: string; requestId: number }) => ({ ok: true as const, data: { ok: coord.acknowledgeThrough(req.generation, req.requestId) } }),
    cancel: async (req: { generation: string; request: TopicHistoryRequest }) => ({ ok: true as const, data: topicHistoryCancelResSchema.parse(coord.cancelRequest(req.generation, req.request)) }),
    scopeBoundary: async () => { throw new Error('w10-meta 桥不触 scopeBoundary') },
    onEvicted: () => () => undefined
  }
  // 与生产组合根同形：总评 tab 实例桥随业务装配态安装（writeNoteViaTopic 的
  // originInstance 唯一来源）
  installNoteTopicBridgeFromAssembly()
  metaBridgeUp = true
}
beforeEach(async () => {
  vi.clearAllMocks()
  resetLineageSessionsForTests()
  resetReaderHistoryBackendForTests()
  resetEnv()
  reposInst = createRepos(env.db!)
  notesSvc = createNotesService({ repos: reposInst, currentWorkspaceId: () => 'ws-meta' })
  readerSvc = createReaderService({ repos: reposInst, currentWorkspaceId: () => 'default' })
  // P3 夹具 L 出口为 noop（面板不订 L 负锚）——重建 service：F/L 双播沿真实出口驱动
  env.svc = createLibraryService({ repos: reposInst, sendFoldersChanged: fireFoldersChanged, sendLineageChanged: fireLineageChanged })
  wireLibraryStubs()
  foldersChangedCbs.length = 0
  lineageChangedCbs.length = 0
  stubApi.folders.list.mockResolvedValue({ ok: true, data: FOLDERS })
  stubApi.tags.list.mockResolvedValue({ ok: true, data: [] })
  graphStub.mockImplementation((req: { folderId: string }) => Promise.resolve({
    ok: true as const,
    data: readLineageGraph({ repo: reposInst.lineage, starred: reposInst.papers.starredByIds, pubNos: reposInst.papers.pubNoByIds, paperMetrics: reposInst.papers.listMetricsByIds }, req.folderId)
  }))
  patchNodeStub.mockImplementation(async (req: { id?: string; x?: number; y?: number }) => {
    const n = reposInst.lineage.listGraph().nodes.find((x) => x.id === req.id)
    if (n === undefined) throw new Error('节点不在图中')
    return { ok: true as const, data: reposInst.lineage.upsertNode({ ...n, x: req.x ?? n.x, y: req.y ?? n.y }) }
  })
  noteGetStub.mockImplementation((req: { paperId: string }) => gatedWith(notesSvc.get(req).then((d) => ({ ok: true as const, data: d })), getGate))
  noteSaveStub.mockImplementation((req: Parameters<typeof notesSvc.save>[0]) => notesSvc.save(req).then((d) => ({ ok: true as const, data: d })))
  listAnnoStub.mockImplementation((req: { paperId: string }) => gatedWith(readerSvc.listAnnotations(req).then((d) => ({ ok: true as const, data: d })), listGate))
  getGate = mkGate(); listGate = mkGate()
  useLibraryStore.setState(useLibraryStore.getInitialState())
  // [T6.1 局部夹具] 显式安装已核实主图夹（C.folderId=种子行与节点同夹 '__main__'）：
  // 库面 load 出站门与图面（LineagePage 按已核 C 挂载）由此放行；workspaceId 与
  // notesSvc/reader 侧 'ws-meta' 一致，reader 历史注入面零冲突
  useLibraryStore.getState().installActiveContext(
    makeFolderContext({ workspaceId: 'ws-meta', generation: 'gen-meta', folderId: '__main__', folderEpoch: 0 })
  )
  // 活动投影复位（植入建同键新会话；status=loading 强制挂载走 reload——防同图 ready 缓存分支吃旧投影）
  useLineageStore.setState({
    nodes: [], edges: [], paperMetrics: {}, pubNos: {}, tagNames: {}, status: 'loading', error: null,
    folderId: '__main__', needsReload: false, queue: [], inflight: null, saveStatus: 'clean',
    lastWriteError: null, undoStack: [], redoStack: [], unfinalized: false, editRevision: 0
  })
  useNotesStore.setState({ noteByPaper: {} })
  offStructure = bindStructureEvents()
})
afterEach(async () => {
  offStructure?.(); offStructure = null
  await unmountAll()
  vi.clearAllTimers()
  vi.useRealTimers()
  resetLineageSessionsForTests()
  resetReaderHistoryBackendForTests()
  if (metaBridgeUp) {
    metaBridgeUp = false
    resetNoteTopicBridgeForTests()
    resetFixtureFolder()
    delete window.apiHistoryIsolation
  }
  metaSubmitCommands = []
  metaSubmitForwards = []
})

describe('W10-MA 原活动图在场联验（库↔图条件挂载）', () => {
  it('真实 updateMeta：节点题不变/年月分组/编号指标新值/边x-y不变/slot变组归一；迟回旧读不覆盖；取消零写', async () => {
    const ids = seedWorld()
    await mountSurface('library') // 库面（条件挂载 1/2）：旧实字在场
    expect([host?.querySelector('.lib-r-title')?.textContent, host?.querySelector('.lib-dr-title')?.textContent]).toEqual(['题A', '题A'])
    await mountSurface('lineage') // 图面（条件挂载 2/2）：原活动图首拉——旧组旧实字可见
    await vi.waitFor(() => expect(useLineageStore.getState().status).toBe('ready'))
    expect(yearNums()).toEqual(['2020', '2024'])
    expect(host?.querySelector('[data-year="2024"]')?.contains(cardEl(ids.idA) as Node)).toBe(true)
    expect([cardText(ids.idA, '.c-title'), cardText(ids.idA, '.c-no'), cardText(ids.idB, '.c-no')]).toEqual(['节点原题', '·002', '·001'])
    expect([cardText(ids.idA, '.c-venue'), cardText(ids.idA, '.c-if'), host?.querySelector('[data-year="2024"] .month-tag')?.textContent]).toEqual(['原刊', 'IF 3.7', '7 月 · 1 篇'])
    await act(async () => { cardEl(ids.idA)?.dispatchEvent(new MouseEvent('click', { bubbles: true })) }) // 选中（选区面）
    expect(cardEl(ids.idA)?.classList.contains('sel')).toBe(true)
    await meta({ title: '题B', year: 2019, month: 9, venue: '新刊', impactFactor: 9.9 }) // 原活动图在场真写
    await vi.waitFor(() => expect(useLineageStore.getState().needsReload).toBe(false))
    // 同一内容节点仍是原节点题（论文改题不驱动节点改题——P3 语义）；分组/编号/指标新值
    expect(cardText(ids.idA, '.c-title')).toBe('节点原题')
    expect(yearNums()).toEqual(['2019', '2020'])
    expect(host?.querySelector('[data-year="2019"]')?.contains(cardEl(ids.idA) as Node)).toBe(true)
    expect([cardText(ids.idA, '.c-no'), cardText(ids.idB, '.c-no')]).toEqual(['·001', '·002'])
    expect([cardText(ids.idA, '.c-venue'), cardText(ids.idA, '.c-if'), host?.querySelector('[data-year="2019"] .month-tag')?.textContent]).toEqual(['新刊', 'IF 9.9', '9 月 · 1 篇'])
    expect(cardEl(ids.idA)?.classList.contains('sel'), '选区不因和解丢失').toBe(true)
    // 既有边、x/y 不变；slot 只按变组规则（目标组 max+1=1；组不变保留）
    const s = useLineageStore.getState()
    const nA = s.nodes.find((n) => n.id === ids.idA)!
    expect(s.edges.map((e) => [e.id, e.fromNode, e.toNode])).toEqual([[ids.edgeId, ids.idA, ids.idB]])
    expect([nA.x, nA.y, nA.slot, s.nodes.find((n) => n.id === ids.idB)!.slot]).toEqual([7, 9, 1, 1])
    expect(dbRow()).toMatchObject({ title: '题B', venue: '新刊' })
    // 切回库面：新读交付——列表/抽屉/YEAR-MO 各自新值
    await mountSurface('library')
    expect([host?.querySelector('.lib-r-title')?.textContent, host?.querySelector('.lib-dr-title')?.textContent]).toEqual(['题B', '题B'])
    expect(keyVal('YEAR-MO')).toContain('2019（脉络框：2019-09）')
    // 先扣已取旧值的读（捕获现值 新刊）→真更新→新读交付→晚回旧读不覆盖
    env.holdNext = 2
    fireFoldersChanged()
    await settle()
    expect(env.held.length, '旧 list+detail 读已捕获在扣').toBe(2)
    await meta({ venue: '另刊' })
    await settle()
    expect(keyVal('VENUE')).toContain('另刊')
    await act(async () => { for (const rel of [...env.held]) rel() })
    await settle()
    expect(keyVal('VENUE'), '晚回旧读不覆盖新值').toContain('另刊')
    expect(host?.querySelector('.lib-dr-title')?.textContent).toBe('题B')
    // P3 A/B/D 取消语义沿新基线：草稿 D 零写、重开取当前权威详情
    await clickButton('编辑元数据')
    expect(fieldInput('期刊/会议').value).toBe('另刊')
    typeInto(fieldInput('期刊/会议'), 'D刊')
    await clickButton('取消')
    await settle()
    expect((stubApi.library.updateMeta as ReturnType<typeof vi.fn>).mock.calls, '取消零 IPC').toHaveLength(0)
    expect(dbRow()).toMatchObject({ venue: '另刊' })
    await clickButton('编辑元数据')
    expect(fieldInput('期刊/会议').value, '草稿 D 不复用').toBe('另刊')
  })
  it('图 Q/F 在场不强拉：位保留、零 graph IPC；显式保存链尾续拉才采用', async () => {
    const ids = seedWorld()
    await mountSurface('lineage')
    await vi.waitFor(() => expect(useLineageStore.getState().status).toBe('ready'))
    const pulls0 = graphStub.mock.calls.length
    act(() => { useLineageStore.getState().moveNode(ids.idA, 100, 200) }) // 真实业务动作入 Q
    expect(useLineageStore.getState().queue.length).toBe(1)
    act(() => { fireFoldersChanged(); fireLineageChanged() }) // 结构事件到达（INV-91 下异窗广播语义）
    await settle()
    expect(useLineageStore.getState().needsReload).toBe(true)
    expect(graphStub.mock.calls.length, 'Q/F 在场零强拉').toBe(pulls0)
    expect(yearNums()).toEqual(['2020', '2024'])
    expect(useLineageStore.getState().queue.length, '队列不被事件清').toBe(1)
    await act(async () => { await useLineageStore.getState().save() })
    await vi.waitFor(() => expect(useLineageStore.getState().needsReload).toBe(false))
    expect(graphStub.mock.calls.length, '链尾续拉恰一次').toBe(pulls0 + 1)
    expect(useLineageStore.getState().nodes.find((n) => n.id === ids.idA)).toMatchObject({ x: 100, y: 200 })
  })
  it('reader 侧真实写来源：双播驱动权威重读——读期草稿保冲突零自动写；跨事件旧读弃、尾随最新采用', async () => {
    vi.useFakeTimers()
    seedWorld()
      configureReaderHistoryBackend('reader')
      setReaderHistoryWorkspaceId('ws-meta')
      installMetaTopicBridge('ws-meta')
      resetReaderStructureReconcileForTests()
      resetNotesAuthoritativeLoadForTests()
      useReaderStore.setState({ tabs: { [PID]: makeTab(PID, { instanceId: 'tab-meta' }) }, order: [PID], activeId: PID })
      await act(async () => {
        // 真实写来源（条件写，T6.3 A2）：expected 声明缺行后落权威行
        await notesSvc.save({ paperId: PID, contentMd: '权威V1', expected: { workspaceId: 'ws-meta', paperId: PID, row: null } })
        await readerSvc.saveAnnotation({ paperId: PID, annotation: { ...ANNO, comment: '批注A1' }, expected: { workspaceId: 'default', paperId: PID, annotationId: 'w12-meta-anno', row: null } })
      })
      getGate.next = 1
      await meta({ title: '题B' })
      await settle()
      expect(noteGetStub.mock.calls, '权威读#1 已发起且在扣').toHaveLength(1)
      useNotesStore.getState().edit(PID, { contentMd: '草稿D' })
      await release(getGate)
      await settle()
      expect(useNotesStore.getState().noteByPaper[PID]).toMatchObject({ contentMd: '草稿D', pending: true, saveFailed: true, structureConflict: true })
      await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS + 100)
      expect(noteSaveStub, '自动口零写').not.toHaveBeenCalled()
      await act(async () => { await useNotesStore.getState().saveNow(PID) })
      // [W12-E2 02b] 显式保存唯一路由=topic 正向：提交恰一且命令=paper-note-save，
      // forward=草稿D（扁平 contentMd）、expectedRow=最新权威行（真实库行——执行体
      // 核账）；旧普通写零降级
      expect(metaSubmitCommands, '显式保存恰一 paper-note-save').toEqual(['paper-note-save'])
      const forward = metaSubmitForwards[0] as { contentMd?: string; expectedRow?: { contentMd: string } | null }
      expect(forward, '显式保存=草稿D、expectedRow=最新权威行').toMatchObject({ contentMd: '草稿D', expectedRow: { contentMd: '权威V1' } })
      expect(noteSaveStub, '旧普通写零降级').not.toHaveBeenCalled()
      expect((await notesSvc.get({ paperId: PID }))?.contentMd, '真落库草稿 D').toBe('草稿D')
      getGate.next = 1 // 跨第二次事件：老权威读弃、尾随最新采用（读#2 在扣期间真库行前移=真实写来源）
      await meta({ venue: '另刊' })
      await settle()
      expect(noteGetStub.mock.calls).toHaveLength(2)
      await act(async () => {
        // 权威行前移（条件写，T6.3 A2）：expected=当前真实库行（草稿D）
        const authoritative = await notesSvc.get({ paperId: PID })
        await notesSvc.save({ paperId: PID, contentMd: '权威V2', expected: { workspaceId: 'ws-meta', paperId: PID, row: authoritative } })
      })
      await meta({ doi: '10.0/b' })
      await settle()
      await release(getGate)
      await settle()
      expect(useNotesStore.getState().noteByPaper[PID]?.contentMd, '尾随最新权威采用').toBe('权威V2')
      listGate.next = 1 // 批注面：第一读在扣期间真实落库新批注——晚回旧读不回写，尾随读带新行集
      await meta({ venue: '又刊' })
      await settle()
      await act(async () => { await readerSvc.saveAnnotation({ paperId: PID, annotation: { ...ANNO, comment: '批注A2' }, expected: { workspaceId: 'default', paperId: PID, annotationId: 'w12-meta-anno', row: null } }) })
      expect(useReaderStore.getState().tabs[PID]?.annotations.map((a) => a.comment)).toEqual(['批注A1'])
      await release(listGate)
      await settle()
      expect(useReaderStore.getState().tabs[PID]?.annotations.map((a) => a.comment)).toEqual(['批注A1', '批注A2'])
      expect(useNotesStore.getState().noteByPaper[PID]?.contentMd, '后续事件不丢已保存正文').toBe('权威V2')
  })
})
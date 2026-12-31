// @vitest-environment jsdom
/**
 * [W10-MH] 元数据：挂起图恢复联验（验证优先片，产品零改动预期；w10 计划 §3 MH 行）。
 * 单 LineagePage 宿主；A/B 事先各有 ready 会话（真实 graph 读＋真迁移 SQLite），A 活动 B
 * 挂起；真实 library.updateMeta（F→L 双播经真实 apiEvents 桥→全 registry 失效）改 B 篇
 * 年/月。四格=主格（SQLite 核两篇和节点/A 编号重排题名不串/B 位保留零强取不建未访问
 * C/再激活才读新 year-month-slot-pubNo）、扣读格（旧读按 #43 身份不写 A 不清新 epoch，
 * 按当前 epoch 有界续拉恰一次）、dirty 路径（F 被扣期间失效保位保原、写安全后链尾按当
 * 前 epoch 收敛，U/H/R 不动）、挂起会话结构失效路径（普通就绪会话落定后挂起保位，事件推
 * 进 epoch 零强取；显式重选单飞补读并收敛，U/H 保原；Q0/F0 下 updateMeta 不涉 INV-91）。
 * [Task 4 T4] 原恢复草稿路径（applyRecoverySession/restoredAwaitingCommand）随恢复域退役。
 * dirty 在场（F≠0）时单窗真实
 * updateMeta 会被 INV-91 拒——该格失效源按异窗广播语义直发同通道事件（MA 件同型先例），
 * 库面写以真实 repo 行变更表达。always-active。
 */
import { createElement, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub, stubApiEvents } from '../../utils/api-client-mock'

const graphStub = vi.fn()
const patchNodeStub = vi.fn()
const foldersListStub = vi.fn()
makeApiStub({
  lineage: { graph: graphStub, patchNode: patchNodeStub },
  reader: { listAnnotations: vi.fn(async () => ({ ok: true as const, data: [] })), deleteAnnotation: vi.fn() },
  notes: { get: vi.fn(async () => ({ ok: true as const, data: null })), save: vi.fn() },
  folders: { list: foldersListStub },
  ai_sensor: { listByPaper: vi.fn(async () => ({ ok: true as const, data: [] })) } // 侧板 AI 节挂载读（空档恒 ok）
})
// 顺序契约：api mock 注册后、被测模块求值前 import（api-client-mock 头注同款契约）
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
import { LineagePage } from '../../../src/renderer/features/lineage/LineagePage'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { bindStructureEvents } from '../../../src/renderer/app/structure-events'
import { useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { makeFolderContext } from './folder-scope-fixture'
import { createRepos } from '../../../src/main/db/repos'
import { createLibraryService } from '../../../src/main/services/library.service'
import { readLineageGraph } from '../../../src/main/services/lineage/lineage-graph-read.service'
import { createTestDb } from '../../utils/fixtures'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
let db: ReturnType<typeof createTestDb>, repos: ReturnType<typeof createRepos>, lib: ReturnType<typeof createLibraryService>
let root: Root | null = null, host: HTMLDivElement | null = null, offStructure: (() => void) | null = null
const folderCbs: Array<() => void> = [], lineageCbs: Array<() => void> = []
const fireFoldersChanged = (): void => { for (const cb of [...folderCbs]) cb() }
const fireLineageChanged = (): void => { for (const cb of [...lineageCbs]) cb() }
/** 扣交付门（readHolds 按 folder FIFO；writeHolds=patchNode 写；stub 消费即持引用，
 *  释放走测试侧局部变量）——读/写值在调用时刻实取，交付由测试放行（projection-fixture 同口径） */
type Hold = { release(): void; wait: Promise<void> }
const mkHold = (): Hold => { let r!: () => void; const wait = new Promise<void>((x) => { r = x }); return { release: r, wait } }
const readHolds: Record<string, Hold[]> = {}, writeHolds: Hold[] = []

const settle = async (turns = 8): Promise<void> => { for (let i = 0; i < turns; i += 1) await act(async () => { await Promise.resolve() }) }
const state = () => useLineageStore.getState()
const entry = (folderId: string) => lineageRegistry.entry(folderId)
const graphCalls = (folderId: string): number => graphStub.mock.calls.filter(([q]) => (q as { folderId: string }).folderId === folderId).length
const cardText = (nodeId: string, sel: string): string | null | undefined => host?.querySelector(`[data-node-id="${nodeId}"]`)?.querySelector(sel)?.textContent
const yearNums = (): Array<string | null | undefined> => [...(host?.querySelectorAll('.tl-year-num') ?? [])].map((e) => e.textContent)
/** [T6.1 局部夹具] 切图夹具：投影 setFolder 原语义不变，同批经生产换装单点
 *  installActiveContext 安装对应已核实夹（C.folderId=目标投影，真实切夹序号
 *  +1）——直接组件单测显式跟随已核 C，LineagePage 投影一致门按真实对齐放行 */
let switchEpoch = 0
const switchFolder = async (folderId: string): Promise<void> => {
  await act(async () => {
    state().setFolder(folderId)
    switchEpoch += 1
    useLibraryStore.getState().installActiveContext(
      makeFolderContext({
        workspaceId: 'ws-suspend', generation: 'gen-suspend', folderId, folderEpoch: switchEpoch
      })
    )
  })
}
const metaB = async (patch: { year: number; month: number }): Promise<void> => { await act(async () => { await lib.updateMeta({ paperId: 'pb', patch }) }) }
const paperRow = (id: string): { title: string; year: number; folder_id: string } =>
  db.prepare('SELECT title, year, folder_id FROM papers WHERE id=?').get(id) as { title: string; year: number; folder_id: string }
const nodeRow = (paperId: string): { title: string; year: number; month: number; slot: number; x: number; y: number } =>
  db.prepare('SELECT title, year, month, slot, x, y FROM lineage_nodes WHERE paper_id=?').get(paperId) as { title: string; year: number; month: number; slot: number; x: number; y: number }

/** 种子：甲(主图 2020/1)+乙(夹乙 2024/1)——pubNo 库级序=year ASC：甲 ·001、乙 ·002；
 *  夹丙全程不访问。夹行直 INSERT（repo create 生成随机 id——测试键需恒定） */
function seedWorld(): { a: string; b: string } {
  const mkFolder = db.prepare('INSERT INTO collections (id,name,position) VALUES (?,?,?)')
  mkFolder.run('f-b', '夹乙', 1); mkFolder.run('f-c', '夹丙', 2)
  const ins = db.prepare('INSERT INTO papers (id,file_ref,sha256,title,authors_json,abstract,year,folder_id,added_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
  const t0 = '2010-01-01T00:00:00.000Z'
  ins.run('pa', 'pa.pdf', 's-pa', '论文甲', '["甲"]', '甲摘要', 2020, '__main__', t0, t0)
  ins.run('pb', 'pb.pdf', 's-pb', '论文乙', '["乙"]', '乙摘要', 2024, 'f-b', t0, t0)
  const nA = repos.lineage.upsertNode({ folderId: '__main__', paperId: 'pa', title: '节点甲', year: 2020, month: 1, slot: 1, x: 7, y: 9 })
  const nB = repos.lineage.upsertNode({ folderId: 'f-b', paperId: 'pb', title: '节点乙', year: 2024, month: 1, slot: 1, x: 5, y: 6 })
  return { a: nA.id, b: nB.id }
}
/** 装配 LineagePage（status=loading 植入→挂载效应走 reload 建活动会话） */
async function mountPage(): Promise<void> {
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
  await act(async () => { root?.render(createElement(LineagePage)) })
  await settle()
}
/** 异窗广播语义失效源（dirty 在场时单窗 updateMeta 被 INV-91 拒——MA 件先例）：库面写以
 *  真实 repo 行变更表达（另一窗已提交的等价结果——节点同步与 library.service 同写面），事件沿 F→L 同通道直发 */
function fireMetaCommittedElsewhere(): void {
  act(() => {
    db.prepare('UPDATE papers SET year=2018 WHERE id=?').run('pb')
    const n = repos.lineage.listGraph().nodes.find((x) => x.paperId === 'pb')!
    repos.lineage.upsertNode({ ...n, year: 2018, month: 7, slot: 1 })
    fireFoldersChanged(); fireLineageChanged()
  })
}

beforeEach(async () => {
  vi.clearAllMocks()
  resetLineageSessionsForTests()
  db = createTestDb()
  repos = createRepos(db)
  lib = createLibraryService({ repos, sendFoldersChanged: fireFoldersChanged, sendLineageChanged: fireLineageChanged })
  folderCbs.length = 0; lineageCbs.length = 0
  stubApiEvents({
    onFoldersChanged: (cb: () => void) => (folderCbs.push(cb), () => undefined),
    onLineageChanged: (cb: () => void) => (lineageCbs.push(cb), () => undefined)
  })
  foldersListStub.mockResolvedValue({ ok: true, data: [
    { id: '__main__', name: '主图', position: 0, paperCount: 1 }, { id: 'f-b', name: '夹乙', position: 1, paperCount: 1 }, { id: 'f-c', name: '夹丙', position: 2, paperCount: 0 }
  ] })
  readHolds.__main__ = []; readHolds['f-b'] = []; writeHolds.length = 0
  graphStub.mockImplementation(async (req: { folderId: string }) => {
    const data = readLineageGraph({ repo: repos.lineage, starred: repos.papers.starredByIds, pubNos: repos.papers.pubNoByIds, paperMetrics: repos.papers.listMetricsByIds }, req.folderId)
    const hold = readHolds[req.folderId]?.shift(); if (hold !== undefined) await hold.wait
    return { ok: true as const, data }
  })
  patchNodeStub.mockImplementation(async (req: { id?: string; x?: number; y?: number }) => {
    const n = repos.lineage.listGraph().nodes.find((x) => x.id === req.id)
    if (n === undefined) throw new Error('节点不在图中')
    const hold = writeHolds.shift(); const row = repos.lineage.upsertNode({ ...n, x: req.x ?? n.x, y: req.y ?? n.y })
    if (hold !== undefined) await hold.wait
    return { ok: true as const, data: row }
  })
  // 活动投影复位（status=loading 强制挂载走 reload——防同图 ready 缓存分支吃旧投影）
  useLineageStore.setState({
    nodes: [], edges: [], paperMetrics: {}, pubNos: {}, tagNames: {}, status: 'loading', error: null, folderId: '__main__', needsReload: false,
    queue: [], inflight: null, saveStatus: 'clean', lastWriteError: null, undoStack: [], redoStack: [], unfinalized: false, editRevision: 0
  })
  // [T6.1 局部夹具] 首屏已核夹=主图（真实切夹序号从 0 起算）——挂载同步效应按
  // 已核 C 单点走 setFolder('__main__')，首次 graph 读/会话建立链路原样
  switchEpoch = 0
  useLibraryStore.getState().installActiveContext(
    makeFolderContext({ workspaceId: 'ws-suspend', generation: 'gen-suspend', folderId: '__main__', folderEpoch: 0 })
  )
  offStructure = bindStructureEvents()
})
afterEach(async () => {
  offStructure?.(); offStructure = null
  if (root !== null) await act(async () => { root?.unmount() })
  root = null; host?.remove(); host = null
  resetLineageSessionsForTests(); db.close()
})

describe('W10-MH 挂起图恢复（A 活动 B 挂起，改 B 篇年/月令跨库编号变动）', () => {
  it('主格：独立 SQLite 核两篇和节点；A 可见编号重排而题名不串；B 位保留零强取、不建未访问 C；再激活才读新 year/month/slot/pubNo', async () => {
    const ids = seedWorld()
    await mountPage()
    await vi.waitFor(() => expect(state().status).toBe('ready'))
    expect([state().pubNos.pa, cardText(ids.a, '.c-title'), cardText(ids.a, '.c-no')]).toEqual([1, '节点甲', '·001'])
    await switchFolder('f-b') // B 事先 ready（真实 graph 读）
    await vi.waitFor(() => expect(entry('f-b')?.data.status).toBe('ready'))
    expect(state().pubNos.pb).toBe(2)
    await switchFolder('__main__') // A 活动、B 挂起（缓存分支零 IPC）
    await settle()
    expect(entry('f-b')?.data.needsReload).toBe(false)
    const preB = graphCalls('f-b')
    expect([paperRow('pb'), nodeRow('pb')]).toEqual([
      { title: '论文乙', year: 2024, folder_id: 'f-b' }, { title: '节点乙', year: 2024, month: 1, slot: 1, x: 5, y: 6 }
    ])
    await metaB({ year: 2018, month: 7 }) // 真实 updateMeta：papers+节点同事务、提交后 F→L
    await vi.waitFor(() => expect(state().pubNos.pa).toBe(2)) // A 活动会话和解：库级 pubNo 重排
    expect([cardText(ids.a, '.c-title'), cardText(ids.a, '.c-no'), yearNums()]).toEqual(['节点甲', '·002', ['2020']])
    expect(host?.textContent, 'A 图不串 B 题名').not.toContain('节点乙')
    const bEntry = entry('f-b')!
    expect(bEntry.data.needsReload, 'B 标记失效').toBe(true)
    expect(bEntry.data.invalidationEpoch, 'F→L 双事件各 +1').toBe(2)
    expect([bEntry.data.pubNos.pb, bEntry.data.nodes[0]?.year]).toEqual([2, 2024]) // 挂起保留旧投影
    expect(graphCalls('f-b'), 'B 不在后台强取').toBe(preB)
    expect(entry('f-c'), '不新建未访问的 C').toBeUndefined()
    expect([paperRow('pb'), nodeRow('pb'), paperRow('pa'), nodeRow('pa')]).toEqual([ // 独立 SQLite：两篇和节点
      { title: '论文乙', year: 2018, folder_id: 'f-b' }, { title: '节点乙', year: 2018, month: 7, slot: 1, x: 5, y: 6 },
      { title: '论文甲', year: 2020, folder_id: '__main__' }, { title: '节点甲', year: 2020, month: 1, slot: 1, x: 7, y: 9 }
    ])
    await switchFolder('f-b') // B 正常再激活：恰一次单飞读新组键
    await vi.waitFor(() => expect(state().needsReload).toBe(false))
    expect(graphCalls('f-b')).toBe(preB + 1)
    expect(state().pubNos.pb).toBe(1)
    expect([cardText(ids.b, '.c-title'), cardText(ids.b, '.c-no'), yearNums()]).toEqual(['节点乙', '·001', ['2018']])
    expect(host?.querySelector('[data-year="2018"] .month-tag')?.textContent).toBe('7 月 · 1 篇')
    expect(state().nodes.find((n) => n.id === ids.b)).toMatchObject({ year: 2018, month: 7, slot: 1, x: 5, y: 6 })
  })

  it('扣读格：B 发起的旧读切 A、B 失效再回——旧读不写 A 投影、不清新 epoch，loader 按当前 epoch 有界续拉恰一次', async () => {
    const ids = seedWorld()
    await mountPage()
    await vi.waitFor(() => expect(state().status).toBe('ready'))
    const r1 = mkHold(); readHolds['f-b']!.push(r1)
    await switchFolder('f-b') // B 首载 R1 在途被扣（读值=发起时刻实读：旧年月）
    await settle()
    expect([graphCalls('f-b'), entry('f-b')?.data.status]).toEqual([1, 'loading'])
    await switchFolder('__main__') // 切 A：B 挂起、R1 仍在途
    await settle()
    expect(cardText(ids.a, '.c-no')).toBe('·001')
    const r2 = mkHold(); readHolds['f-b']!.push(r2) // 续拉读也扣
    await metaB({ year: 2018, month: 7 }) // B 失效（epoch+2）；A 活动 IO clean 立即和解
    await vi.waitFor(() => expect(state().pubNos.pa).toBe(2))
    const callsA = graphCalls('__main__')
    await switchFolder('f-b') // 再回来：在途 keyed 读→reuse（零新读）
    await settle()
    expect(graphCalls('f-b'), 'reuse 不发新读').toBe(1)
    await act(async () => { r1.release() }) // 事件前旧读到达
    await settle()
    expect([entry('__main__')!.data.pubNos.pa, entry('__main__')!.data.nodes.map((n) => n.paperId)], '旧读不写 A 会话').toEqual([2, ['pa']])
    expect(graphCalls('__main__'), '旧读到达不触发 A 读').toBe(callsA)
    const bEntry = entry('f-b')!
    expect([bEntry.data.needsReload, bEntry.data.invalidationEpoch], '旧读不清新 epoch 位').toEqual([true, 2])
    expect(bEntry.data.nodes, '旧读未写 B 图态').toEqual([])
    expect(graphCalls('f-b'), '按当前 epoch 有界续拉恰一次').toBe(2)
    await act(async () => { r2.release() }) // 新 epoch 读（发起时刻实读=新年月）
    await settle()
    expect([bEntry.data.needsReload, bEntry.data.pubNos.pb]).toEqual([false, 1])
    expect([cardText(ids.b, '.c-title'), cardText(ids.b, '.c-no'), yearNums()]).toEqual(['节点乙', '·001', ['2018']])
    expect(state().nodes.find((n) => n.id === ids.b)).toMatchObject({ year: 2018, month: 7, slot: 1 })
  })

  it('dirty 路径：flush-first 在途写（F）被扣期间失效——位保留、F 保原、零强取；写安全后链尾按当前 epoch 收敛，U/H/R 不动', async () => {
    const ids = seedWorld()
    await mountPage()
    await vi.waitFor(() => expect(state().status).toBe('ready'))
    await switchFolder('f-b')
    await vi.waitFor(() => expect(entry('f-b')?.data.status).toBe('ready'))
    const w = mkHold(); writeHolds.push(w)
    await act(async () => { state().moveNode(ids.b, 50, 60) }) // B：Q=1、H=1、U=1
    expect(entry('f-b')?.data.queue).toHaveLength(1)
    await switchFolder('__main__') // 离场 flush-first：写入链（被扣在途）
    await settle()
    const bEntry = entry('f-b')!
    expect(bEntry.data.inflight, 'F 在场').not.toBeNull()
    expect([bEntry.data.undoStack.length, bEntry.data.unfinalized]).toEqual([1, true])
    const preB = graphCalls('f-b')
    fireMetaCommittedElsewhere()
    await settle()
    expect([bEntry.data.needsReload, bEntry.data.invalidationEpoch, bEntry.data.undoStack.length], 'dirty 在场位保留').toEqual([true, 2, 1])
    expect([bEntry.data.inflight !== null, graphCalls('f-b')], 'F 保原（写不被事件取消）、零后台强取').toEqual([true, preB])
    await switchFolder('f-b') // 回 B：inflight 在场→cached（不自动和解）
    await settle()
    expect([graphCalls('f-b'), bEntry.data.needsReload]).toEqual([preB, true])
    await act(async () => { w.release() }) // 真实写安全：落库→drain 收尾→链尾和解
    await vi.waitFor(() => expect(entry('f-b')?.data.needsReload).toBe(false))
    expect([graphCalls('f-b'), entry('f-b')?.data.pubNos.pb], '链尾单飞恰一次').toEqual([preB + 1, 1])
    expect(entry('f-b')?.data.nodes.find((n) => n.id === ids.b)).toMatchObject({ year: 2018, month: 7, slot: 1, x: 50, y: 60 })
    expect([entry('f-b')?.data.undoStack.length, entry('f-b')?.data.unfinalized], '和解≠定稿：U/H 不动').toEqual([1, true])
    expect([yearNums(), cardText(ids.b, '.c-no'), cardText(ids.b, '.c-title')]).toEqual([['2018'], '·001', '节点乙'])
  })

  it('挂起会话结构失效路径：普通就绪会话落定后挂起——事件保位零强取；显式重选按当前 epoch 单飞补读，Q0/F0、U/H 保原', async () => {
    const ids = seedWorld()
    await mountPage()
    await vi.waitFor(() => expect(state().status).toBe('ready'))
    await switchFolder('f-b') // 真实加载 f-b 就绪会话（Q0/F0）
    await vi.waitFor(() => expect(entry('f-b')?.data.status).toBe('ready'))
    await act(async () => { state().moveNode(ids.b, 50, 60) }) // f-b：Q=1、H=1、U=1
    await act(async () => { await state().save() }) // 落库后 Q0/F0；U/H 保留（和解不改定稿/历史基线）
    const bEntry = entry('f-b')!
    const historyBefore = bEntry.data.undoStack.map((e) => e.id)
    expect([state().folderId, bEntry.data.unfinalized, bEntry.data.queue, bEntry.data.inflight, bEntry.data.undoStack.length, bEntry.data.redoStack.length])
      .toEqual(['f-b', true, [], null, 1, 0])
    await switchFolder('__main__') // 挂起（Q0/F0→无 flush-first）
    await settle()
    const preB = graphCalls('f-b')
    expect([bEntry.data.needsReload, bEntry.data.unfinalized]).toEqual([false, true])
    await metaB({ year: 2018, month: 7 }) // 真实 updateMeta（全场 Q0/F0——INV-91 不涉）：事件→B 保位
    await vi.waitFor(() => expect(state().pubNos.pa).toBe(2))
    expect([bEntry.data.needsReload, bEntry.data.invalidationEpoch], '事件置位+推进 epoch').toEqual([true, 2])
    expect(graphCalls('f-b'), '挂起会话不后台强取').toBe(preB)
    await switchFolder('f-b') // 显式重选：单飞和解（当前 epoch）
    await vi.waitFor(() => expect(state().needsReload).toBe(false))
    expect([graphCalls('f-b'), bEntry.data.pubNos.pb], '重选单飞补读恰一次').toEqual([preB + 1, 1])
    expect(state().nodes.find((n) => n.id === ids.b)).toMatchObject({ year: 2018, month: 7, slot: 1 })
    expect([state().unfinalized, bEntry.data.undoStack.map((e) => e.id), bEntry.data.redoStack], '和解≠定稿：U 保原、H 保原、R 空').toEqual([true, historyBefore, []])
    expect(yearNums()).toEqual(['2018'])
  })
})

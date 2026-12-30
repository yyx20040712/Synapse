// @vitest-environment jsdom
/**
 * [W10-SL] 库行/菜单接收投影（w10-impl-plan §3 SL——新测试先红后绿；菜单格先测，
 * 红才改 LibraryPage 按 id 派生当前行）。真库（createTestDb+真实 papers/library
 * service）经 api 桩委托=SQLite 权威 oracle；扣交付=扣真实 list 响应/星标回执。
 * 覆盖：扣旧 list→点星→放旧读（行/菜单文案/再点语义吻合 SQLite、其余字段仍采用、
 * 零全表重载）；图发起 settled/adopted 命中已加载库行；筛掉/删掉/换课题同 id 不补行；
 * 菜单打开期间该键被更新→文案与再点即时跟随。
 */
import { makeApiStub, stubApiEvents } from '../../utils/api-client-mock'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SqliteDb } from '../../../src/main/db/connection'
import { createRepos } from '../../../src/main/db/repos'
import { createLibraryService, createPapersService } from '../../../src/main/services/library.service'
import { createTestDb } from '../../utils/fixtures'
import { setReaderHistoryWorkspaceId } from '../../../src/renderer/shared/history/reader-history-backend'
import type { LibraryQuery, PaperSummary } from '../../../src/shared/models/paper'
import { defaultLineTypeNames, type LineageNode } from '../../../src/shared/models/lineage'
import { makeFolderContext } from './folder-scope-fixture'
const stubApi = makeApiStub({
  papers: { setStarred: vi.fn() },
  library: { detail: vi.fn(), list: vi.fn() },
  lineage: { graph: vi.fn(), patchNode: vi.fn(), upsertEdge: vi.fn(), removeEdge: vi.fn() },
  folders: { list: vi.fn() },
  tags: { list: vi.fn() }
})
stubApiEvents({ onFoldersChanged: () => () => undefined, onImportProgress: () => () => undefined })
import { LibraryPageWithFolderRows } from './library-directory-fixture'
import { useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { togglePaperStar } from '../../../src/renderer/features/library/paper-star'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
let db: SqliteDb
let papersSvc: ReturnType<typeof createPapersService>
let libSvc: ReturnType<typeof createLibraryService>
const env = <A, B>(fn: (req: A) => Promise<B>) => async (req: A) => ({ ok: true as const, data: await fn(req) })
type StarEnvelope = { ok: true; data: { ok: true } } | { ok: false; error: { code: string; message: string } }
const FAIL = (message: string): StarEnvelope => ({ ok: false, error: { code: 'DB_ERROR', message } }); const okStar: StarEnvelope = { ok: true, data: { ok: true } }
const MAIN = '__main__'
const row = (pid: string): PaperSummary | undefined => useLibraryStore.getState().papers.find((p) => p.id === pid)
const dbStar = (pid: string): boolean => (db.prepare('SELECT is_starred FROM papers WHERE id=?').get(pid) as { is_starred: number }).is_starred === 1
const listCalls = (): number => stubApi.library.list.mock.calls.length
const starReqs = (): boolean[] => stubApi.papers.setStarred.mock.calls.map((c) => (c[0] as { starred: boolean }).starred)
const setPapers = (ps: PaperSummary[]): void => useLibraryStore.setState({ papers: ps, total: ps.length, loading: false, error: null })
const setLineage = (nodes: LineageNode[]): void =>
  useLineageStore.setState({
    nodes, edges: [], floatingNotes: [], paperMetrics: {}, pubNos: {}, tagNames: {}, lineTypeNames: defaultLineTypeNames(),
    status: 'ready', error: null, saveStatus: 'clean', lastWriteError: null, queue: [], flushing: false, inflight: null,
    needsReload: false, undoStack: [], redoStack: [], unfinalized: false, editRevision: 0, folderId: MAIN })
const flush = async (): Promise<void> => { await act(async () => { await new Promise((r) => setTimeout(r, 0)) }) }
function seedPaper(id: string): void {
  db.prepare('INSERT INTO papers (id,file_ref,sha256,title,added_at,updated_at) VALUES (?,?,?,?,?,?)').run(id, `${id}.pdf`, `sha-${id}`, `论文${id}`, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')
}
/** 挂起下一次 library.list 交付（读已真实捕获 DB 终值——扣的只是响应） */
function holdNextList(): () => void {
  let release!: () => void
  stubApi.library.list.mockImplementationOnce((q: LibraryQuery) => {
    const p = libSvc.list(q).then((d) => ({ ok: true as const, data: d }))
    return new Promise((res) => { release = () => void p.then((v) => res(v)) })
  })
  return () => release()
}
/** 挂起一次星标写（真实写在派发同步段已落库——扣回执；result 注入=明确未写） */
function holdStar(result?: StarEnvelope): () => void {
  let release!: () => void
  stubApi.papers.setStarred.mockImplementationOnce((req: { paperId: string; starred: boolean }) => {
    if (result !== undefined) return new Promise<StarEnvelope>((res) => { release = () => res(result) })
    const real = papersSvc.setStarred(req).then(() => okStar)
    return new Promise<StarEnvelope>((res) => { release = () => void real.then((v) => res(v)) })
  })
  return () => release()
}
/** 节点快照（S0 同款配方——setState 经 patchActive 植入活动会话） */
function node(id: string, paperId: string, isStarred?: boolean): LineageNode {
  return { id, paperId, title: `节点${id}`, year: 2022, x: 1, y: 1, month: 9, slot: 0, folderId: MAIN, createdAt: 't', updatedAt: 't', ...(isStarred !== undefined ? { isStarred } : {}) } as LineageNode
}
function summary(id: string, isStarred = false): PaperSummary {
  return { id, title: `论文${id}`, authors: [], year: 2021, venue: '', doi: null, tagNames: [], annotationCount: 0,
    noteCount: 0, lastReadPage: 0, addedAt: 't', folderId: MAIN, impactFactor: null, isStarred }
}
let root: Root | null = null
let host: HTMLDivElement | null = null
async function renderPage(): Promise<void> {
  host = document.createElement('div'); document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => { root?.render(createElement(LibraryPageWithFolderRows)) })
  await flush()
}
const rowEl = (pid: string): HTMLElement | undefined => [...(host?.querySelectorAll<HTMLElement>('.lib-row') ?? [])].find((r) => r.querySelector('.lib-r-title')?.textContent === row(pid)?.title)
const menuEl = (): HTMLElement | null => host?.querySelector('[data-testid="paper-row-menu"]') ?? null
const menuStarBtn = (): HTMLButtonElement | undefined => [...(menuEl()?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find((b) => b.dataset.testid === 'menu-toggle-star')
const menuStarText = (): string => menuStarBtn()?.textContent ?? '(菜单未开)'
async function openMenu(pid: string): Promise<void> {
  const el = rowEl(pid)
  expect(el, `行在视图中：${pid}`).toBeDefined()
  await act(async () => { el!.dispatchEvent(new MouseEvent('contextmenu', { clientX: 200, clientY: 150, bubbles: true, cancelable: true })) })
}
async function clickMenuStar(): Promise<void> {
  await act(async () => { menuStarBtn()?.click() })
}
beforeEach(() => {
  db = createTestDb()
  const repos = createRepos(db)
  papersSvc = createPapersService({ repos })
  libSvc = createLibraryService({ repos })
  stubApi.papers.setStarred.mockReset(); stubApi.papers.setStarred.mockImplementation(env(async (r: { paperId: string; starred: boolean }) => papersSvc.setStarred(r)))
  stubApi.library.list.mockReset(); stubApi.library.list.mockImplementation(env(async (q: LibraryQuery) => libSvc.list(q)))
  stubApi.library.detail.mockReset(); stubApi.library.detail.mockImplementation(env(async (r: { paperId: string }) => libSvc.detail(r)))
  stubApi.folders.list.mockReset(); stubApi.folders.list.mockImplementation(async () => ({ ok: true as const, data: [{ id: MAIN, name: '主图', position: 0, paperCount: 0 }] }))
  stubApi.tags.list.mockReset(); stubApi.tags.list.mockImplementation(async () => ({ ok: true as const, data: [] }))
  // [T6.1 局部夹具] 显式安装已核实主图夹（生产换装单点；C.folderId=种子行实际
  // folder_id 缺省 '__main__'）——LibraryPage 挂载 load 出站门放行，扣旧读/投影
  // 合并/零重载/菜单文案合约原样保留
  useLibraryStore.getState().installActiveContext(
    makeFolderContext({ workspaceId: 'ws-star', generation: 'gen-star', folderId: MAIN, folderEpoch: 0 })
  )
  setPapers([])
  setReaderHistoryWorkspaceId('')
  Element.prototype.scrollIntoView = () => undefined
})
afterEach(async () => {
  await act(async () => { root?.unmount() })
  root = null
  host?.remove()
  host = null
  db.close()
  setReaderHistoryWorkspaceId('')
})

describe('W10-SL 库行/菜单接收投影', () => {
  it('扣已抓取旧 list→点星成功→放旧读：行星标不回退=SQLite、其余合法字段仍采用、菜单文案/再点语义吻合、零全表重载', async () => {
    seedPaper('p-hold')
    db.prepare('UPDATE papers SET title=? WHERE id=?').run('论文乙', 'p-hold') // 旧读将携带的新合法字段
    const release = holdNextList()
    await renderPage() // 挂载触发 load：读已捕获（starred=0、题=乙）被扣
    expect(useLibraryStore.getState().papers).toHaveLength(0)
    await togglePaperStar('p-hold', true) // 点星成功（SQLite=true）
    expect(dbStar('p-hold')).toBe(true)
    expect(listCalls()).toBe(1) // 成功零全表重载
    release()
    await flush() // 旧读交付→合并
    expect(row('p-hold')?.isStarred).toBe(true) // 未被旧读盖回 false
    expect(row('p-hold')?.isStarred).toBe(dbStar('p-hold'))
    expect(row('p-hold')?.title).toBe('论文乙') // 旧读其余合法字段照常采用
    await openMenu('p-hold')
    expect(menuStarText()).toBe('取消星标') // 文案吻合 DB
    await clickMenuStar() // 下一次点击语义=对现值反转
    await flush()
    expect(starReqs()).toEqual([true, false])
    expect(dbStar('p-hold')).toBe(false)
    expect(row('p-hold')?.isStarred).toBe(false)
  })
  it('图发起 settled 命中已加载库行：行实字/星钮 aria-pressed/菜单「取消星标」，零重载（origin=lineage 跨页投影）', async () => {
    seedPaper('p-cross')
    await renderPage() // 真实 list 交付：行 isStarred=false
    expect(row('p-cross')?.isStarred).toBe(false)
    setLineage([node('n-1', 'p-cross', false)])
    await useLineageStore.getState().toggleNodeStar({ id: 'n-1', paperId: 'p-cross', isStarred: false }) // 图点成功
    expect(dbStar('p-cross')).toBe(true)
    expect(row('p-cross')?.isStarred).toBe(true) // 已加载库行就地更新
    expect(host?.querySelector('[data-testid="lib-row-star"]')?.getAttribute('aria-pressed')).toBe('true')
    expect(listCalls()).toBe(1) // 无全表重载
    await openMenu('p-cross')
    expect(menuStarText()).toBe('取消星标')
  })
  it('图发起：r1 成功扣回执+r2 明确失败回滚不落值→批末 adopted 补权威值，库行=SQLite', async () => {
    seedPaper('p-adopt')
    await renderPage()
    setLineage([node('n-1', 'p-adopt', false)])
    const rel1 = holdStar() // r1（true）真实落库，回执扣住
    const g1 = useLineageStore.getState().toggleNodeStar({ id: 'n-1', paperId: 'p-adopt', isStarred: false })
    const rel2 = holdStar(FAIL('明确未写')) // r2（false）不落库
    const g2 = useLineageStore.getState().toggleNodeStar({ id: 'n-1', paperId: 'p-adopt', isStarred: true })
    rel2() // r2 先结算：回滚显示，不落值
    rel1() // r1 后结算：旧 r=dropped；批末 detail 核实
    await Promise.all([g1, g2])
    await flush()
    expect(stubApi.library.detail).toHaveBeenCalledTimes(1)
    expect(row('p-adopt')?.isStarred).toBe(true) // adopted 采用权威值（原行 false→true）
    expect(row('p-adopt')?.isStarred).toBe(dbStar('p-adopt'))
  })
  it('筛掉/删掉同 id 不补行不复活：结算只更新在场行，他行不被写错', async () => {
    seedPaper('p-vis')
    seedPaper('p-gone')
    seedPaper('p-del')
    setPapers([summary('p-vis', false)]) // 视图=p-vis；p-gone 已被筛出
    await togglePaperStar('p-gone', true) // 库源写成功（p-gone 在 DB 有行）
    expect(dbStar('p-gone')).toBe(true)
    expect(useLibraryStore.getState().papers).toHaveLength(1) // 不补行
    expect(row('p-vis')?.isStarred).toBe(false) // 他行不被写错
    setPapers([summary('p-del', false)])
    const rel = holdStar()
    const g = togglePaperStar('p-del', true)
    setPapers([]) // 写结算前该行被删出列表
    rel()
    await g
    await flush()
    expect(useLibraryStore.getState().papers).toHaveLength(0) // 不复活已删行
    expect(dbStar('p-del')).toBe(true)
  })
  it('换课题同 id：旧课题在途写不写错新课题行（dropped 不落值）；新课题正常读采用 DB 真值', async () => {
    seedPaper('p-ws')
    setPapers([summary('p-ws', false)])
    setReaderHistoryWorkspaceId('ws-a')
    const rel = holdStar()
    const g = togglePaperStar('p-ws', true) // ws-a 在途：乐观先行（S0 合同）
    expect(row('p-ws')?.isStarred).toBe(true)
    setReaderHistoryWorkspaceId('ws-b') // 切课题：同 paperId 行=新课题对象
    rel()
    await g
    await flush()
    expect(useLibraryStore.getState().papers).toHaveLength(1) // 不补行
    expect(row('p-ws')?.isStarred).toBe(dbStar('p-ws')) // 显示不被旧课题事件改写（dropped）
    await useLibraryStore.getState().load() // 新课题正常读
    await flush()
    expect(row('p-ws')?.isStarred).toBe(dbStar('p-ws')) // 合并不挡合法读
  })
  it('菜单打开期间该键被更新：文案即时翻转、再点发反转目标（快照实现此格红→按 id 派生）', async () => {
    seedPaper('p-menu')
    await renderPage()
    await openMenu('p-menu')
    expect(menuStarText()).toBe('星标')
    setLineage([node('n-m', 'p-menu', false)])
    await useLineageStore.getState().toggleNodeStar({ id: 'n-m', paperId: 'p-menu', isStarred: false }) // 菜单开着时该键被更新
    expect(menuEl()).not.toBeNull() // 菜单未被关闭
    expect(menuStarText()).toBe('取消星标') // ← 快照实现红：仍「星标」
    await clickMenuStar()
    await flush()
    expect(starReqs()).toEqual([true, false]) // 再点语义=对 DB 现值反转（非发同值）
    expect(dbStar('p-menu')).toBe(false)
    expect(row('p-menu')?.isStarred).toBe(false)
  })
})

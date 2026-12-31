// @vitest-environment jsdom
/**
 * [W10-SG] 图卡/侧板接收投影（w10-impl-plan §3 SG——新测试先红后绿）。暖图前置
 * （先预热再验收，防首拉假绿）：会话经 setState 植入 ready 后断言，不靠首拉。
 * 真库（createTestDb+真实 papers service）经 api 桩委托=SQLite 权威 oracle。
 * 覆盖：暖图下库改星→卡/侧板星态新、题名实字在场、零 graph 取数、H/R/Q/U/
 * editRevision/needsReload 不动；扣旧 graph 读→点星（库/图两向）→旧读交付不把
 * 碰撞键星标盖回；失活重建（旧 entry 被移除、同键新建代）/就地换代/切活动图后旧回执不触碰
 * 新 entry、挂起他图收投影、他篇节点不变；未建图不 ensure 不强取（挂起图不清和解读）。
 */
import { makeApiStub } from '../../utils/api-client-mock'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SqliteDb } from '../../../src/main/db/connection'
import { createRepos } from '../../../src/main/db/repos'
import { createPapersService } from '../../../src/main/services/library.service'
import { createTestDb } from '../../utils/fixtures'
import { setReaderHistoryWorkspaceId } from '../../../src/renderer/shared/history/reader-history-backend'
import { defaultLineTypeNames, type LineageNode } from '../../../src/shared/models/lineage'
import type { LineageGraphRes } from '../../../src/shared/ipc/schemas'

const stubApi = makeApiStub({
  papers: { setStarred: vi.fn() },
  library: { detail: vi.fn(), list: vi.fn() },
  lineage: { graph: vi.fn(), patchNode: vi.fn(), upsertEdge: vi.fn(), removeEdge: vi.fn() }
})

import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { rebuildLineageEntry } from './lineage-entry-rebuild'
import { togglePaperStar } from '../../../src/renderer/features/library/paper-star'
import { LineageTimelineCard } from '../../../src/renderer/features/lineage/LineageTimelineCard'
import { SideCapRow } from '../../../src/renderer/features/lineage/SideCapRow'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

let db: SqliteDb
let realSetStar: (req: { paperId: string; starred: boolean }) => Promise<{ ok: true }>
const env = <A, B>(fn: (req: A) => Promise<B>) => async (req: A) => ({ ok: true as const, data: await fn(req) })
type StarEnvelope = { ok: true; data: { ok: true } } | { ok: false; error: { code: string; message: string } }
const MAIN = '__main__'
const node = (id: string, paperId: string, isStarred?: boolean, title = `节点${id}`): LineageNode =>
  ({ id, paperId, title, year: 2022, x: 1, y: 1, month: 9, slot: 0, folderId: MAIN, createdAt: 't', updatedAt: 't', ...(isStarred !== undefined ? { isStarred } : {}) }) as LineageNode
const dbStar = (pid: string): boolean =>
  (db.prepare('SELECT is_starred FROM papers WHERE id=?').get(pid) as { is_starred: number }).is_starred === 1
const graphCalls = (): number => stubApi.lineage.graph.mock.calls.length
const store = () => useLineageStore.getState()
const nodeStar = (id: string): boolean | undefined => store().nodes.find((n) => n.id === id)?.isStarred

/** 活动投影消费面（真卡/骑缝行渲染器订阅 store——卡与侧板星态/题名实字断言面） */
function CardPanelFace(): JSX.Element | null {
  const n = useLineageStore((s) => s.nodes)[0]
  if (n === undefined) return null
  return (
    <>
      <LineageTimelineCard node={n} no={1} metrics={null} selected onStarClick={() => undefined} />
      <SideCapRow node={n} pubNo={1} />
    </>
  )
}

let root: Root | null = null
let host: HTMLDivElement | null = null
async function mountFace(): Promise<void> {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => { root?.render(createElement(CardPanelFace)) })
}
const cardStar = (): HTMLElement | null => host?.querySelector('[data-testid="card-star"]') ?? null
const panelStar = (): HTMLElement | null => host?.querySelector('[data-testid="panel-star"]') ?? null
const flush = async (): Promise<void> => { await act(async () => { await new Promise((r) => setTimeout(r, 0)) }) }
/** 植入 ready 暖图会话（setState 经 patchActive 同键就地植入 registry entry——S0 同款配方） */
function implantGraph(folderId: string, nodes: LineageNode[]): void {
  const patch = {
    nodes, edges: [], floatingNotes: [], paperMetrics: {}, pubNos: {}, tagNames: {}, lineTypeNames: defaultLineTypeNames(),
    status: 'ready' as const, error: null, saveStatus: 'clean' as const, lastWriteError: null, queue: [], flushing: false,
    inflight: null, needsReload: false, undoStack: [], redoStack: [], unfinalized: false, editRevision: 0, folderId
  }
  if (folderId === MAIN) useLineageStore.setState(patch)
  else lineageRegistry.update(folderId, patch)
}
function seedPaper(id: string): void {
  db.prepare('INSERT INTO papers (id,file_ref,sha256,title,added_at,updated_at) VALUES (?,?,?,?,?,?)').run(
    id, `${id}.pdf`, `sha-${id}`, `论文${id}`, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'
  )
}
/** 挂起一次星标写（真实写在派发同步段已落库——扣回执；result 注入=明确未写） */
function holdStar(result?: StarEnvelope): () => void {
  let release!: () => void
  stubApi.papers.setStarred.mockImplementationOnce((req: { paperId: string; starred: boolean }) => {
    if (result !== undefined) return new Promise<StarEnvelope>((res) => { release = () => res(result) })
    const real = Promise.resolve(realSetStar(req)).then((v) => ({ ok: true as const, data: v }))
    return new Promise<StarEnvelope>((res) => { release = () => void real.then((v) => res(v)) })
  })
  return () => release()
}
/** 挂起一次 graph 读交付（payload=读将携带的旧节点——扣的只是响应） */
function holdGraph(payload: LineageGraphRes): () => void {
  let release!: () => void
  stubApi.lineage.graph.mockImplementationOnce(() => new Promise((res) => { release = () => res({ ok: true as const, data: payload }) }))
  return () => release()
}
const graphRes = (nodes: LineageNode[]): LineageGraphRes =>
  ({ nodes, edges: [], paperMetrics: {}, lineTypeNames: defaultLineTypeNames(), pubNos: {}, tagNames: {}, floatingNotes: [] })

beforeEach(() => {
  db = createTestDb()
  const repos = createRepos(db)
  const papers = createPapersService({ repos })
  realSetStar = async (req) => {
    await papers.setStarred(req)
    return { ok: true }
  }
  stubApi.papers.setStarred.mockReset()
  stubApi.papers.setStarred.mockImplementation(env(realSetStar))
  stubApi.library.detail.mockReset()
  stubApi.library.detail.mockImplementation(async () => ({ ok: true as const, data: { id: 'x', isStarred: false } }))
  stubApi.library.list.mockReset()
  stubApi.library.list.mockImplementation(async () => ({ ok: true as const, data: { items: [], total: 0 } }))
  stubApi.lineage.graph.mockReset()
  stubApi.lineage.graph.mockImplementation(async () => ({ ok: true as const, data: graphRes([]) }))
  setReaderHistoryWorkspaceId('')
})
afterEach(async () => {
  await act(async () => { root?.unmount() })
  root = null
  host?.remove()
  host = null
  db.close()
})

describe('W10-SG 图卡/侧板接收投影', () => {
  it('暖图前置：库改星→同图卡与侧板星态新、题名实字在场；零 graph 取数、H/R/Q/U/editRevision 不动', async () => {
    seedPaper('p-warm')
    implantGraph(MAIN, [node('n-1', 'p-warm', false, '节点甲')])
    await mountFace()
    expect(cardStar()?.getAttribute('aria-pressed')).toBe('false') // 暖图前置：先预热再验收
    expect(host?.querySelector('.c-title')?.textContent).toBe('节点甲') // 题名实字在场
    const before = {
      undoStack: store().undoStack, redoStack: store().redoStack, queue: store().queue, editRevision: store().editRevision,
      unfinalized: store().unfinalized, needsReload: store().needsReload, inflight: store().inflight
    }
    await togglePaperStar('p-warm', true) // 库入口改星（真实落库）
    expect(dbStar('p-warm')).toBe(true)
    expect(nodeStar('n-1')).toBe(true) // ← SG 缺席=红（库向唯一入口更新不达图）
    expect(cardStar()?.getAttribute('aria-pressed')).toBe('true')
    expect(panelStar()?.getAttribute('aria-pressed')).toBe('true') // 侧板同篇星态新
    expect(graphCalls()).toBe(0) // 无全图刷新/不双取
    expect(store()).toMatchObject(before) // H/R/Q/U/editRevision/needsReload/inflight 不动
  })

  it('扣已捕获旧 graph 读→库点星→放旧读：碰撞键星标不盖回=SQLite，其余字段照原读门采用', async () => {
    seedPaper('p-hold')
    implantGraph(MAIN, [node('n-1', 'p-hold', false)])
    const release = holdGraph(graphRes([{ ...node('n-1', 'p-hold', false), year: 2023 }])) // 旧读另携新合法字段
    void store().load() // 读起步（捕获水位）——扣住交付
    await flush()
    await togglePaperStar('p-hold', true) // 点星成功（SG 就地更新节点）
    expect(dbStar('p-hold')).toBe(true)
    expect(graphCalls()).toBe(1) // 无全图刷新（成功零重读）
    release()
    await flush()
    expect(nodeStar('n-1')).toBe(true) // ← 旧读交付不把碰撞键盖回 false
    expect(nodeStar('n-1')).toBe(dbStar('p-hold'))
    expect(store().nodes[0]?.year).toBe(2023) // 其余合法字段照常采用
    expect(store().status).toBe('ready')
  })

  it('扣旧 graph 读→图点星（乐观先行）→放旧读：在途键保现显值，结算后=SQLite', async () => {
    seedPaper('p-lineage')
    implantGraph(MAIN, [node('n-2', 'p-lineage', false)])
    const release = holdGraph(graphRes([node('n-2', 'p-lineage', false)]))
    void store().load()
    await flush()
    const g = store().toggleNodeStar({ id: 'n-2', paperId: 'p-lineage', isStarred: false }) // 乐观翻转 true
    expect(nodeStar('n-2')).toBe(true)
    release() // 旧读（isStarred=false）交付
    await g
    await flush()
    expect(nodeStar('n-2')).toBe(true) // ← 旧读不盖回乐观/结算值
    expect(nodeStar('n-2')).toBe(dbStar('p-lineage'))
  })

  it('失活重建（旧 entry 被移除、同键新建代）后旧回执不触碰新 entry；同篇挂起他图收投影；他篇节点对象不变', async () => {
    seedPaper('p-gen')
    implantGraph(MAIN, [node('n-1', 'p-gen', false)])
    lineageRegistry.ensure('f-b')
    lineageRegistry.update('f-b', {
      nodes: [{ ...node('nb-1', 'p-gen', false), folderId: 'f-b' }, { ...node('nb-2', 'p-other', false), folderId: 'f-b' }],
      status: 'ready', folderId: 'f-b'
    })
    const rel = holdStar()
    const g = togglePaperStar('p-gen', true) // intent 捕获 MAIN+f-b 身份对
    // [Task 4 T5] 原输入=registry.replace（恢复替换）；现=真实移除＋同名新代
    const { previous, entry: fresh } = rebuildLineageEntry(lineageRegistry, MAIN, { nodes: [node('n-1', 'p-gen', false)], edges: [], lineTypeNames: defaultLineTypeNames(), floatingNotes: [], status: 'ready' })
    const stale = previous!
    expect(lineageRegistry.isAlive(stale), '旧 entry 出表成孤儿（对照：下一格同 entry 原位换代仍存活）').toBe(false)
    expect(fresh.data.sessionGeneration, '同名新代').toBeGreaterThan(stale.data.sessionGeneration)
    const beforeNodes = fresh?.data.nodes
    const otherBefore = lineageRegistry.entry('f-b')?.data.nodes[1]
    rel() // 旧回执（发起于替换前）
    await g
    await flush()
    expect(lineageRegistry.entry(MAIN)).toBe(fresh)
    expect(fresh?.data.nodes).toBe(beforeNodes) // 新 entry 节点数组未被旧回执触碰（同引用）
    expect(nodeStar('n-1')).toBe(false)
    expect(lineageRegistry.entry('f-b')?.data.nodes[0]?.isStarred).toBe(true) // 挂起他图同篇收投影
    expect(lineageRegistry.entry('f-b')?.data.nodes[1]).toBe(otherBefore) // 他篇节点对象不变
  })

  it('就地换代（存活会话换代际）后旧回执丢回写：节点数组不被触碰，DB 写已提交', async () => {
    seedPaper('p-inplace')
    implantGraph(MAIN, [node('n-1', 'p-inplace', false)])
    const rel = holdStar()
    const g = togglePaperStar('p-inplace', true)
    const entry = lineageRegistry.entry(MAIN)!
    lineageRegistry.update(MAIN, { sessionGeneration: entry.data.sessionGeneration + 1 })
    const before = entry.data.nodes
    rel()
    await g
    await flush()
    expect(lineageRegistry.entry(MAIN)).toBe(entry)
    expect(entry.data.nodes).toBe(before)
    expect(nodeStar('n-1')).toBe(false)
    expect(dbStar('p-inplace')).toBe(true) // DB 写已提交（丢弃的只是回写投影）
  })

  it('切活动图后旧回执按各自身份准入：挂起图（存活）与活动图照收', async () => {
    seedPaper('p-switch')
    implantGraph(MAIN, [node('n-1', 'p-switch', false)])
    lineageRegistry.ensure('f-b')
    lineageRegistry.update('f-b', { nodes: [{ ...node('nb-1', 'p-switch', false), folderId: 'f-b' }], status: 'ready', folderId: 'f-b' })
    const rel = holdStar()
    const g = togglePaperStar('p-switch', true)
    lineageRegistry.activate('f-b') // 切活动图：MAIN 挂起（存活）
    rel()
    await g
    await flush()
    expect(lineageRegistry.entry('f-b')?.data.nodes[0]?.isStarred).toBe(true)
    expect(lineageRegistry.entry(MAIN)?.data.nodes[0]?.isStarred).toBe(true) // 挂起但存活照收
    expect(dbStar('p-switch')).toBe(true)
  })

  it('未建图不 ensure：星标事件对无会话 paperId 零建图零强取；挂起图不清和解读', async () => {
    seedPaper('p-nograph')
    implantGraph(MAIN, [node('n-1', 'p-other', false)])
    lineageRegistry.update(MAIN, { needsReload: true })
    const sessionsBefore = lineageRegistry.sessions().length
    await togglePaperStar('p-nograph', true)
    expect(dbStar('p-nograph')).toBe(true)
    expect(lineageRegistry.sessions().length).toBe(sessionsBefore) // 不 ensure 新会话
    expect(graphCalls()).toBe(0) // 不后台强取
    expect(store().needsReload).toBe(true) // 投影不清和解位
  })
})

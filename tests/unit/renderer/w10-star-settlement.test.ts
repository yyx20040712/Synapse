// @vitest-environment jsdom
/**
 * [W10-S0] 同篇星标意图与结算（w10-impl-plan §3 S0 验收——新测试先红后绿）。
 *
 * 真库（createTestDb+真实 service）经 api 桩委托=SQLite 权威 oracle；失败注入=
 * 拦截一次 IPC 回真实 Result 信封（{ok:false,error}→ApiClientError=明确未写）。
 * 覆盖：三连翻转（旧 r 扣失败交付不落值）、双失败（相交批末 detail 核实）、
 * 下一帧前连续点击（两笔布尔相反）、库点未回执切图反向点（两笔相反+图终显
 * 示=SQLite）、另篇并发互不等待、同 ID 换课题（旧键写丢回写）、图失活重建（旧回
 * 滚不写新会话）、NOT_FOUND 不插回行、通知出口带类型可订阅（SL/SG 信号；
 * 本片不安装接收器）。
 */
import { makeApiStub, toastSpy, toastStoreSpy } from '../../utils/api-client-mock'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SqliteDb } from '../../../src/main/db/connection'
import { createRepos } from '../../../src/main/db/repos'
import { createLibraryService, createPapersService } from '../../../src/main/services/library.service'
import { createTestDb } from '../../utils/fixtures'
import { setReaderHistoryWorkspaceId } from '../../../src/renderer/shared/history/reader-history-backend'
import { defaultLineTypeNames, type LineageNode } from '../../../src/shared/models/lineage'
import type { PaperSummary } from '../../../src/shared/models/paper'

const stubApi = makeApiStub({
  papers: { setStarred: vi.fn() },
  library: { detail: vi.fn(), list: vi.fn() },
  lineage: { graph: vi.fn(), patchNode: vi.fn(), upsertEdge: vi.fn(), removeEdge: vi.fn() }
})

import { togglePaperStar } from '../../../src/renderer/features/library/paper-star'
import { PaperList } from '../../../src/renderer/features/library/PaperList'
import { useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { rebuildLineageEntry } from './lineage-entry-rebuild'
import { hasPendingNavigationWork } from '../../../src/renderer/app/folder-work'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

let db: SqliteDb
let realSetStar: (req: { paperId: string; starred: boolean }) => Promise<{ ok: true }>
const env = <A, B>(fn: (req: A) => Promise<B>) => async (req: A) => ({ ok: true as const, data: await fn(req) })
const okStar = { ok: true as const, data: { ok: true } }
type StarEnvelope = typeof okStar | { ok: false; error: { code: string; message: string } }
const FAIL = (message: string): StarEnvelope => ({ ok: false, error: { code: 'DB_ERROR', message } })

function summary(id: string, isStarred = false): PaperSummary {
  return {
    id, title: `论文 ${id}`, authors: [], year: 2021, venue: 'J', doi: null, tagNames: [],
    annotationCount: 0, noteCount: 0, lastReadPage: 0, addedAt: 't', folderId: '__main__',
    impactFactor: null, isStarred
  }
}

function node(id: string, paperId: string, isStarred?: boolean): LineageNode {
  return { id, paperId, title: `节点${id}`, year: 2022, x: 1, y: 1, month: 9, slot: 0, folderId: '__main__', createdAt: 't', updatedAt: 't', ...(isStarred !== undefined ? { isStarred } : {}) } as LineageNode
}

const MAIN = '__main__'
const row = (pid: string): boolean | undefined => useLibraryStore.getState().papers.find((p) => p.id === pid)?.isStarred
const setPapers = (ps: PaperSummary[]): void => useLibraryStore.setState({ papers: ps, total: ps.length, loading: false, error: null })
const setLineage = (nodes: LineageNode[]): void =>
  useLineageStore.setState({
    nodes, edges: [], floatingNotes: [], paperMetrics: {}, pubNos: {}, tagNames: {}, lineTypeNames: defaultLineTypeNames(),
    status: 'ready', error: null, saveStatus: 'clean', lastWriteError: null, queue: [], flushing: false, inflight: null,
    needsReload: false, undoStack: [], redoStack: [], unfinalized: false, editRevision: 0, folderId: MAIN
  })
const nodeStar = (id: string): boolean | undefined => useLineageStore.getState().nodes.find((n) => n.id === id)?.isStarred
const starReqs = (): boolean[] => stubApi.papers.setStarred.mock.calls.map((c) => (c[0] as { starred: boolean }).starred)
const dbStar = (pid: string): boolean => (db.prepare('SELECT is_starred FROM papers WHERE id=?').get(pid) as { is_starred: number }).is_starred === 1

/** 挂起一次星标写 IPC（扣的只是回执交付）：成功挂起=真实写在派发同步段落库后扣
 *  响应（main FIFO 语义）；失败注入=不落库（明确未写），放行时交付该信封 */
function holdStar(result?: StarEnvelope): () => void {
  let release!: (r: StarEnvelope) => void
  stubApi.papers.setStarred.mockImplementationOnce((req: { paperId: string; starred: boolean }) => {
    const real = result === undefined ? realSetStar(req) : undefined
    return new Promise<StarEnvelope>((res) => {
      release = () => {
        if (result !== undefined) res(result)
        else void Promise.resolve(real).then((v) => res((v ?? okStar) as StarEnvelope))
      }
    })
  })
  return () => release(okStar as StarEnvelope)
}

const flush = async (): Promise<void> => {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0))
  })
}

beforeEach(() => {
  db = createTestDb()
  const repos = createRepos(db)
  const papers = createPapersService({ repos })
  const lib = createLibraryService({ repos })
  realSetStar = async (req) => {
    await papers.setStarred(req)
    return { ok: true }
  }
  stubApi.papers.setStarred.mockReset()
  stubApi.papers.setStarred.mockImplementation(env(realSetStar))
  stubApi.library.detail.mockReset()
  stubApi.library.detail.mockImplementation(env((req: { paperId: string }) => lib.detail(req)))
  stubApi.library.list.mockReset()
  stubApi.library.list.mockImplementation(env(async () => ({ items: [], total: 0 })))
  toastSpy.mockClear()
  toastStoreSpy.mockClear()
  setPapers([])
  setLineage([])
  setReaderHistoryWorkspaceId('')
})

afterEach(() => {
  db.close()
})

function seedPaper(id: string): void {
  db.prepare('INSERT INTO papers (id,file_ref,sha256,title,added_at,updated_at) VALUES (?,?,?,?,?,?)').run(
    id, `${id}.pdf`, `sha-${id}`, `论文${id}`, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'
  )
}

describe('W10-S0 同篇星标结算', () => {
  it('三连翻转：r1 明确未写扣失败交付→r2 成功→r3 成功→放 r1；库最终 true=SQLite，旧失败仍 toast', async () => {
    seedPaper('p-3flip')
    setPapers([summary('p-3flip', false)])
    const r1 = holdStar(FAIL('明确未写'))
    const g1 = togglePaperStar('p-3flip', true)
    expect(starReqs()).toEqual([true])
    expect(row('p-3flip')).toBe(true)
    const g2 = togglePaperStar('p-3flip', false)
    const g3 = togglePaperStar('p-3flip', true)
    expect(starReqs()).toEqual([true, false, true])
    r1()
    await Promise.all([g1, g2, g3])
    await flush()
    expect(dbStar('p-3flip')).toBe(true)
    expect(row('p-3flip')).toBe(true)
    expect(row('p-3flip')).toBe(dbStar('p-3flip'))
    expect(toastSpy).toHaveBeenCalledWith('明确未写', 'error')
  })

  it('双失败（相交）：两笔均明确未写→批末 library.detail 核实采用权威值', async () => {
    seedPaper('p-dblfail')
    setPapers([summary('p-dblfail', false)])
    const r1 = holdStar(FAIL('写一失败'))
    const g1 = togglePaperStar('p-dblfail', true)
    const r2 = holdStar(FAIL('写二失败'))
    const g2 = togglePaperStar('p-dblfail', false)
    expect(row('p-dblfail')).toBe(false)
    r2()
    r1()
    await Promise.all([g1, g2])
    await flush()
    expect(stubApi.library.detail).toHaveBeenCalledTimes(1)
    expect(row('p-dblfail')).toBe(false)
    expect(row('p-dblfail')).toBe(dbStar('p-dblfail'))
    expect(toastSpy).toHaveBeenCalledTimes(2)
  })

  it('下一帧前连续点击：两笔请求布尔相反；终值=SQLite', async () => {
    seedPaper('p-ui')
    setPapers([summary('p-ui', false)])
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root: Root = createRoot(host)
    await act(async () => {
      root.render(createElement(PaperList, { papers: useLibraryStore.getState().papers, selectedId: null, onSelect: () => undefined }))
    })
    const r1 = holdStar()
    const r2 = holdStar()
    await act(async () => {
      const star = host.querySelector('.lib-r-star') as HTMLElement
      star.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      star.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(starReqs()).toEqual([true, false])
    r1()
    r2()
    await flush()
    expect(dbStar('p-ui')).toBe(false)
    expect(row('p-ui')).toBe(dbStar('p-ui'))
    await act(async () => {
      root.unmount()
    })
    host.remove()
  })

  it('库点未回执切图反向点：两笔布尔相反；图终显示=SQLite', async () => {
    seedPaper('p-xentry')
    setPapers([summary('p-xentry', false)])
    setLineage([node('n-1', 'p-xentry', false)])
    const r1 = holdStar()
    const g1 = togglePaperStar('p-xentry', true)
    expect(row('p-xentry')).toBe(true)
    const g2 = useLineageStore.getState().toggleNodeStar({ id: 'n-1', paperId: 'p-xentry', isStarred: false })
    expect(starReqs()).toEqual([true, false])
    r1()
    await Promise.all([g1, g2])
    await flush()
    expect(dbStar('p-xentry')).toBe(false)
    expect(nodeStar('n-1')).toBe(false)
    expect(nodeStar('n-1')).toBe(dbStar('p-xentry'))
    expect(row('p-xentry')).toBe(dbStar('p-xentry'))
  })

  it('另篇并发：互不等待，各自结算与 SQLite 一致', async () => {
    seedPaper('p-a')
    seedPaper('p-b')
    setPapers([summary('p-a', false), summary('p-b', false)])
    const r1 = holdStar()
    const g1 = togglePaperStar('p-a', true)
    const g2 = togglePaperStar('p-b', true)
    await g2
    expect(dbStar('p-b')).toBe(true)
    expect(row('p-b')).toBe(true)
    r1()
    await g1
    await flush()
    expect(dbStar('p-a')).toBe(true)
    expect(row('p-a')).toBe(true)
    expect(stubApi.library.detail).not.toHaveBeenCalled()
  })

  it('同 ID 换课题：旧课题在途失败丢回写（不回滚新课题显示、不重绑定为新课题写）', async () => {
    seedPaper('p-ws')
    setPapers([summary('p-ws', false)])
    setReaderHistoryWorkspaceId('ws-a')
    const r1 = holdStar(FAIL('旧课题失败'))
    const g1 = togglePaperStar('p-ws', true)
    setReaderHistoryWorkspaceId('ws-b')
    const g2 = togglePaperStar('p-ws', false)
    expect(starReqs()).toEqual([true, false])
    r1()
    await Promise.all([g1, g2])
    await flush()
    expect(row('p-ws')).toBe(false)
    expect(row('p-ws')).toBe(dbStar('p-ws'))
    expect(toastSpy).toHaveBeenCalledWith('旧课题失败', 'error')
    setReaderHistoryWorkspaceId('')
  })

  it('图失活重建（旧 entry 被移除、同键新建代）：旧回滚不写新会话（节点数组引用不变），错误仍可见', async () => {
    seedPaper('p-gen')
    setLineage([node('n-1', 'p-gen', false)])
    const r1 = holdStar(FAIL('明确未写'))
    const g1 = useLineageStore.getState().toggleNodeStar({ id: 'n-1', paperId: 'p-gen', isStarred: false })
    expect(nodeStar('n-1')).toBe(true)
    // [Task 4 T5] 原输入=registry.replace（恢复替换）；现=真实移除＋同名新代
    const { previous, entry: fresh } = rebuildLineageEntry(lineageRegistry, MAIN, { nodes: [node('n-1', 'p-gen', false)], edges: [], lineTypeNames: defaultLineTypeNames(), floatingNotes: [], status: 'ready' })
    const stale = previous!
    expect(lineageRegistry.isAlive(stale), '旧 entry 出表成孤儿').toBe(false)
    expect(fresh.data.sessionGeneration, '同名新代').toBeGreaterThan(stale.data.sessionGeneration)
    const before = fresh?.data.nodes
    r1()
    await g1
    expect(lineageRegistry.entry(MAIN)).toBe(fresh)
    expect(fresh?.data.nodes).toBe(before)
    expect(nodeStar('n-1')).toBe(false)
    expect(toastStoreSpy).toHaveBeenCalledWith('明确未写', 'error')
  })

  it('NOT_FOUND 明确未写：不插回行（删行后失败结算零结构副作用）', async () => {
    seedPaper('p-nf')
    setPapers([summary('p-nf', false)])
    useLibraryStore.setState({ papers: [], total: 0 })
    const r1 = holdStar({ ok: false, error: { code: 'NOT_FOUND', message: '文献不存在' } })
    const g1 = togglePaperStar('p-nf', true)
    expect(starReqs()).toEqual([true])
    r1()
    await g1
    expect(useLibraryStore.getState().papers).toHaveLength(0)
    expect(toastSpy).toHaveBeenCalledWith('文献不存在', 'error')
  })

  it('通知出口带类型可订阅（SL/SG 采用/失效信号；本片不安装接收器）', async () => {
    const w = await import('../../../src/renderer/shared/paper-star-write')
    seedPaper('p-evt')
    setPapers([summary('p-evt', false)])
    const seen: string[] = []
    const off = w.subscribePaperStarWrites((e) => {
      seen.push(e.kind)
    })
    await togglePaperStar('p-evt', true)
    const observed = seen.length
    off()
    await togglePaperStar('p-evt', false)
    expect(seen[0]).toBe('intent')
    expect(seen.length).toBe(observed)
  })
})

describe('W10-S0 星标写计入离夹在途', () => {
  it('星标写在途：计入离夹在途工作，结算后解除', async () => {
    seedPaper('p-dep')
    setPapers([summary('p-dep', false)])
    const r1 = holdStar()
    const g1 = togglePaperStar('p-dep', true)
    expect(starReqs()).toEqual([true])
    expect(hasPendingNavigationWork(), '星标写在途计入离夹检查').toBe(true)
    r1()
    await g1
    await flush()
    expect(row('p-dep')).toBe(true)
    expect(hasPendingNavigationWork(), '结算后解除').toBe(false)
  })

  it('批末核实进行中未完：核实结束才解除；明确失败仍 toast 且采用权威值不假确认', async () => {
    seedPaper('p-dep2')
    setPapers([summary('p-dep2', false)])
    let releaseVerify!: () => void
    stubApi.library.detail.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseVerify = () => resolve({ ok: true as const, data: { isStarred: false } })
        })
    )
    const r1 = holdStar(FAIL('写一失败'))
    const r2 = holdStar(FAIL('写二失败'))
    const g1 = togglePaperStar('p-dep2', true)
    const g2 = togglePaperStar('p-dep2', false)
    r2()
    r1()
    await Promise.all([g1, g2])
    await flush()
    expect(stubApi.library.detail).toHaveBeenCalledTimes(1)
    expect(hasPendingNavigationWork(), '批末库读核实未完仍计入在途').toBe(true)
    await act(async () => {
      releaseVerify()
    })
    await flush()
    expect(hasPendingNavigationWork(), '核实落定后解除').toBe(false)
    expect(row('p-dep2')).toBe(false)
    expect(row('p-dep2')).toBe(dbStar('p-dep2'))
    expect(toastSpy).toHaveBeenCalledWith('写一失败', 'error')
    expect(toastSpy).toHaveBeenCalledWith('写二失败', 'error')
  })
})

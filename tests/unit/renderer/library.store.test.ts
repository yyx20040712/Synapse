import { beforeEach, expect, it, vi } from 'vitest'
import type { PaperSummary } from '../../../src/shared/models/paper'
import { guardedDescribe } from '../../utils/guard'
import { makeFolderContext } from './folder-scope-fixture'

const summary: PaperSummary = {
  id: 'p-1',
  title: '智慧水务',
  authors: ['张三'],
  year: 2025,
  venue: '',
  doi: null,
  tagNames: [],
  folderId: '__main__',
  impactFactor: null,
  isStarred: false, // [F-DBCAMP-01 DB-1 U2 / F-STAR-01] paperSummarySchema 必填随链
  annotationCount: 0,
  noteCount: 0,
  lastReadPage: 0,
  addedAt: 't'
}

// [T6.1 局部夹具] 已核主图夹 C（显式课题/夹/代/序号——与 summary.folderId 同夹）。
// 仅依赖 load 出站的用例经生产入口 installActiveContext 显式安装；install 会把
// query.folderScope 对齐 C（换装单点），故「setQuery 合并查询」例在预置 offset=40
// 之后安装以保留原查询基线。零调用/竞态/清选等其余合约零触碰。
const HOST_CTX = makeFolderContext({
  workspaceId: 'ws-store', generation: 'gen-store', folderId: '__main__', folderEpoch: 0
})

/** 动态导入 + 桩掉 window.api（store 经 api/client 引用 window） */
async function loadStore(api: unknown) {
  vi.resetModules()
  vi.stubGlobal('window', { api })
  const mod = await import('../../../src/renderer/features/library/library.store')
  return mod.useLibraryStore
}

guardedDescribe('SR-LIB-07', 'library.store —— 列表/筛选/选中', () => {
  beforeEach(() => {
    vi.unstubAllGlobals()
  })

  it('load：调用 api.library.list 并写入 papers/total；loading 正确翻转', async () => {
    const list = vi.fn(async () => ({ ok: true as const, data: { items: [summary], total: 1 } }))
    const useStore = await loadStore({ library: { list } })
    useStore.getState().installActiveContext(HOST_CTX) // [T6.1 局部夹具] 已核 C 在装——出站门放行
    const loadingFlip: boolean[] = []
    const p = useStore.getState().load()
    loadingFlip.push(useStore.getState().loading)
    await p
    expect(loadingFlip).toEqual([true])
    const s = useStore.getState()
    expect(s.loading).toBe(false)
    expect(s.papers).toEqual([summary])
    expect(s.total).toBe(1)
  })

  it('load 失败：error 写入中文消息且不抛', async () => {
    const list = vi.fn(async () => ({ ok: false as const, error: { code: 'DB_ERROR', message: '数据库错误' } }))
    const useStore = await loadStore({ library: { list } })
    useStore.getState().installActiveContext(HOST_CTX) // [T6.1 局部夹具] 已核 C 在装——出站门放行
    await useStore.getState().load()
    expect(useStore.getState().error).toBe('数据库错误')
    expect(useStore.getState().papers).toEqual([])
  })

  it('setQuery 合并查询并重载（offset 归零）', async () => {
    const list = vi.fn(async () => ({ ok: true as const, data: { items: [], total: 0 } }))
    const useStore = await loadStore({ library: { list } })
    useStore.setState({ query: { sort: 'added_desc', offset: 40, limit: 50 } })
    useStore.getState().installActiveContext(HOST_CTX) // [T6.1 局部夹具] 安装在预置 offset 之后——保留原查询基线并对齐范围
    await useStore.getState().setQuery({ search: '水务', sort: 'year_desc' })
    const q = useStore.getState().query
    expect(q).toMatchObject({ search: '水务', sort: 'year_desc', offset: 0 })
    expect(list).toHaveBeenCalledTimes(1)
  })

  it('setQuery 清空选中态——旧选中可能已被新查询过滤掉（防详情与列表脱钩）', async () => {
    const list = vi.fn(async () => ({ ok: true as const, data: { items: [], total: 0 } }))
    const useStore = await loadStore({ library: { list } })
    useStore.setState({ selectedId: 'p-1' })
    await useStore.getState().setQuery({ search: '水务' })
    expect(useStore.getState().selectedId).toBe(null)
  })

  it('load 竞态：先发后至的旧响应不得覆盖新响应，也不得提前熄灭 loading', async () => {
    // 场景：setQuery 连续变更 / StrictMode 双挂载——第一次请求慢、第二次先完成
    let resolveFirst!: (v: { ok: true; data: { items: PaperSummary[]; total: number } }) => void
    const slowOld = new Promise<{ ok: true; data: { items: []; total: 0 } }>((r) => {
      resolveFirst = r as typeof resolveFirst
    })
    const list = vi
      .fn()
      .mockReturnValueOnce(slowOld)
      .mockReturnValueOnce(Promise.resolve({ ok: true as const, data: { items: [summary], total: 1 } }))
    const useStore = await loadStore({ library: { list } })
    useStore.getState().installActiveContext(HOST_CTX) // [T6.1 局部夹具] 已核 C 在装——两笔读同范围，竞态守卫原判
    const p1 = useStore.getState().load() // 旧查询：慢
    const p2 = useStore.getState().load() // 新查询：先完成
    await p2
    expect(useStore.getState().papers).toEqual([summary]) // 新结果已落
    resolveFirst({ ok: true, data: { items: [], total: 0 } }) // 旧响应晚到
    await p1
    expect(useStore.getState().papers).toEqual([summary]) // 旧响应被丢弃
    expect(useStore.getState().loading).toBe(false)
  })

  it('selectPaper 更新选中', async () => {
    const useStore = await loadStore({ library: { list: vi.fn() } })
    useStore.getState().selectPaper('p-9')
    expect(useStore.getState().selectedId).toBe('p-9')
  })
})

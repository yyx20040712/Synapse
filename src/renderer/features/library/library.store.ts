/**
 * [SR-LIB-07] library.store —— 文献库状态（工单：done / weak）
 *
 * ── 行为层 ──
 * - Zustand store：{ papers: PaperSummary[]; total: number; query: LibraryQuery;
 *     selectedId: string | null; loading: boolean; error: string | null }
 * - load()：unwrap(api.library.list(query))；带请求序号 stale-guard——并发 load
 *   （setQuery 连发 / StrictMode 双挂载）时晚到的旧响应直接丢弃，不得覆盖新结果
 * - setQuery(patch) 合并后自动 load，并清空 selectedId（旧选中可能已被新查询过滤）
 * - selectPaper(id)；openPaper(id)：切 reader tab（经 ui 事件，见 ReaderPage 规约）
 *
 * ── 接口层 ──
 * - export const useLibraryStore: UseBoundStore<StoreApi<LibraryStore>>
 * - export interface LibraryStore（动作与状态如上）
 *
 * ── 架构层 ──
 * - 只 import api/client 与 shared 模型；禁止 import 组件
 * - 错误契约（全 store 统一）：列表型动作（load 等，持续展示型）失败不抛、保留旧数据，
 *   写 error 字段供内联展示；动作型动作（openPaper/save/diagnose 等，单次触发型）
 *   失败上抛（unwrap 的 ApiClientError），由调用组件 catch 后 toast
 * - [F-LGRAPH-01①U4] query.folderScope 跨域只读消费面：脉络页缺省图=库页
 *   文件夹上下文同步（kind='folder' 用其 folderId，否则主图——接缝双向锚定
 *   本头注+lineage.store 头注；本 store 对该消费零感知零耦合）。
 *   [F-UIRES-03 C3·v1.7] **跨域写面扩注**：脉络卡面「去文献库」钮（LineagePage
 *   编排单点——COMPOSITION_ROOT_ALLOW 受控例外）调 setQuery（所在文件夹
 *   过滤）+selectPaper（定位该文）后 requestOpenLibrary 广播切视图（先置数
 *   后广播——FolderNav→lineage 同序先例）；folderId='__main__'=未归夹文献
 *   →folderScope 置 undefined 全库视图（降级语义，C3 自裁申报）。
 *
 * ── 生命周期层 ── / ── 文化层 ──
 * - 测试：tests/unit/renderer/library.store.test.ts（已锁定，api 桩）
 */
import { create } from 'zustand'
import { api, ApiClientError, unwrap } from '../../api/client'
import { requestOpenPaper } from '../../shared/open-paper-bus'
import { installLibraryStarProjection, mergeStarProjection, starWatermark } from './library-star-projection'
import type { LibraryQuery, PaperSummary } from '@shared/models/paper'

export interface LibraryStore {
  papers: PaperSummary[]
  total: number
  query: LibraryQuery
  selectedId: string | null
  loading: boolean
  error: string | null
  /** [v2 第二期 2026-11-19] 详情抽屉收起/展开会话态（null=本会话未定——
   *  首次进入按视口推导默认；定值后 resize 永不覆盖；不落 settings/
   *  localStorage/DB——重启回 null。状态机单源=use-detail-open.ts） */
  detailOpen: boolean | null
  load(): Promise<void>
  setQuery(patch: Partial<LibraryQuery>): void
  selectPaper(id: string | null): void
  openPaper(id: string): void
  /** [v2 第二期] 会话选择记录（FilterBar「详情」钮/详情头「收起详情」钮） */
  setDetailOpen(open: boolean): void
  /** [F-DBCAMP-01 DB-4 / F-STAR-01 A1] 行星标本地态直写（无广播口径——
   *  U2 简报裁决⑧：setStarred 非图/夹结构面，列表行本地状态即可；乐观先行
   *  +失败回滚的编排收口=paper-star.ts togglePaperStar） */
  patchPaperStarred(paperId: string, isStarred: boolean): void
}

export function createLibraryStoreInitialState() {
  return {
    papers: [] as PaperSummary[],
    total: 0,
    query: { sort: 'added_desc', offset: 0, limit: 50 } as LibraryQuery,
    selectedId: null as string | null,
    loading: false,
    error: null as string | null,
    detailOpen: null as boolean | null
  }
}

/** 列表加载失败的兜底中文消息（仅捕获到非 ApiClientError 的意外异常时使用） */
const LIST_LOAD_FAILED = '文献列表加载失败'

/** [F-DBCAMP-01 DB-4 / R1] folderScope 值级相等判别（kind+folderId 两字段——
 *  值级变更检出后清 tagIds：旧域标签 id 残留=全局 EXISTS 过滤缺陷
 *  〔papers.queries 的 tagIds 过滤无域限定，跨域 id 恒空集→列表假空〕）。
 *  [F-UNDOHIST-02 W6] 加 export：W6a 定稿门的同值豁免键委托本单源（第二
 *  消费方，尚不触发 Rule of Three——判别不手写两份；零行为变化） */
export function sameFolderScope(
  a: LibraryQuery['folderScope'],
  b: LibraryQuery['folderScope']
): boolean {
  if (a === b) return true
  if (a === undefined || b === undefined) return false
  if (a.kind !== b.kind) return false
  return a.kind === 'folder' && b.kind === 'folder' ? a.folderId === b.folderId : true
}

export const useLibraryStore = create<LibraryStore>()((set, get) => {
  // 请求序号（模块内闭包）：只认最后一次发起的 load
  let loadSeq = 0
  return {
    ...createLibraryStoreInitialState(),
    // 列表型错误契约：失败不抛、保留旧 papers/total，写 error 供内联展示
    load: async () => {
      const seq = ++loadSeq
      const starWm = starWatermark() // [W10-SL] 读起步星标水位（读撞在途写不能靠 loadSeq 单独过关）
      set({ loading: true, error: null })
      try {
        const { items, total } = await unwrap(api.library.list(get().query))
        // 旧响应晚到：丢弃（loading 由最新请求负责熄灭）
        if (seq !== loadSeq) return
        // [W10-SL] 交付合并：只对起步后被本窗星标写命中的键改写 isStarred，其余字段照常采用
        set({ papers: mergeStarProjection(items, starWm, get().papers), total, loading: false })
      } catch (e) {
        if (seq !== loadSeq) return
        set({
          loading: false,
          error: e instanceof ApiClientError ? e.message : LIST_LOAD_FAILED
        })
      }
    },
    // 合并筛选条件并回到第一页（offset 归零），随后用新查询自动重载；
    // 清空选中——旧选中项可能已被新查询过滤出列表，残留会致详情与列表脱钩。
    // [F-DBCAMP-01 DB-4 / R1] folderScope 值级变更→tagIds 清空（换域清残留：
    // TagDropdown 选中态随清=selection 单源 query.tagIds）。同 patch 显式
    // folderScope+tagIds 组合时 tagIds 强制清（现调用面分开发 patch，防误用）
    setQuery: (patch) => {
      const cur = get().query
      const scopeChanged =
        patch.folderScope !== undefined && !sameFolderScope(patch.folderScope, cur.folderScope)
      const merged: LibraryQuery = { ...cur, ...patch, offset: 0 }
      if (scopeChanged) merged.tagIds = undefined
      set({ query: merged, selectedId: null })
      void get().load()
    },
    selectPaper: (id) => {
      set({ selectedId: id })
    },
    // [v2 第二期] 会话选择记录（默认值推导只在 use-detail-open 挂载沿）
    setDetailOpen: (open) => {
      set({ detailOpen: open })
    },
    // 切 reader tab（经 open-paper-bus 事件；文档加载由 reader.store.openPaper 负责）
    openPaper: (id) => {
      requestOpenPaper(id)
    },
    // [F-STAR-01 A1] 星标本地态直写（不可变数组更新——undo/快照面零关涉）
    patchPaperStarred: (paperId, isStarred) => {
      set({
        papers: get().papers.map((p) => (p.id === paperId ? { ...p, isStarred } : p))
      })
    }
  }
})

// [W10-SL] 星标写→库行投影接收器装配（可卸读端：撤本调用+load 合并=SL 整体退役；
// 与 SG 互不 import）。patch 只重映射现有行（不在行中的键零操作=不补行）
installLibraryStarProjection((paperId, starred) => {
  useLibraryStore.getState().patchPaperStarred(paperId, starred)
})

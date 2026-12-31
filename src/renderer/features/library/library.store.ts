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
 * - [T6.1-B] 活动夹已核上下文（编排单源=app/folder-navigation）：ctx=唯一已核
 *   C（类型单源=shared/history/folder-context）；ctxState 就绪门=组合根挂业务
 *   子装配的唯一判据；installActiveContext 换装=范围唯一变更通道。
 *
 * ── 接口层 ──
 * - export const useLibraryStore: UseBoundStore<StoreApi<LibraryStore>>
 * - export interface LibraryStore（动作与状态如上）
 * - export canUseLibraryRows（旧行只读纯谓词——PaperList/行菜单/拖放/移动/
 *   详情入口的单一准入源）
 *
 * ── 架构层 ──
 * - 只 import api/client 与 shared 模型；禁止 import 组件
 * - 错误契约（全 store 统一）：列表型动作（load 等，持续展示型）失败不抛、保留旧数据，
 *   写 error 字段供内联展示；动作型动作（openPaper/save/diagnose 等，单次触发型）
 *   失败上抛（unwrap 的 ApiClientError），由调用组件 catch 后 toast
 * - [F-FOLDERFLOW-01] 普通列表只读当前夹，回包中有任一行不属于请求夹就整批拒绝。
 *   只有 installActiveContext 可以发布范围，setQuery 只改筛选。
 * - [F-LGRAPH-01①U4] 图页与普通查询都从已核上下文取夹，不从查询条件反推图。
 *   [F-UIRES-03 C3·v1.7] 侧板「去文献库」经 app/folder-navigation 提交定位意图，
 *   先核实归属再同步发布范围、偏移和选中，最后通知库页。
 *
 * ── 生命周期层 ── / ── 文化层 ──
 * - 测试：tests/unit/renderer/library.store.test.ts（已锁定，api 桩）；
 *   active-folder-app/selection 为 T6.1-B 行为对照（主端模拟收口在其世界件）
 */
import { create } from 'zustand'
import { api, ApiClientError, unwrap } from '../../api/client'
import { requestOpenPaper } from '../../shared/open-paper-bus'
import { installRendererHistorySourceReader, sameFolderContext } from '../../shared/history/renderer-history-source'
import { getTopicFinalizeView, setTopicFinalizeView } from '../../app/topic-finalize/result-store'
import { installLibraryStarProjection, mergeStarProjection, starWatermark } from './library-star-projection'
import type { TopicSearch } from './topic-search'
import type { FolderContext } from '@shared/history/folder-context'
import type { LibraryQuery, PaperSummary } from '@shared/models/paper'

/** [T6.1-B] 核夹状态：idle=待首核；verifying=resolve 在途；ready=已核 C 在装；
 *  error=首核失败（显原因+重试——组合根失败面；业务页不挂载） */
export type FolderContextState = 'idle' | 'verifying' | 'ready' | 'error'

export interface LibraryStore {
  papers: PaperSummary[]
  total: number
  query: LibraryQuery
  selectedId: string | null
  /** 课题检索不接管普通列表；换装或显式定位回库时让位给新的范围或选篇。 */
  topicSearch: TopicSearch | null
  setTopicSearch(search: TopicSearch | null): void
  loading: boolean
  error: string | null
  /** [v2 第二期 2026-11-19] 详情抽屉收起/展开会话态（null=本会话未定——
   *  首次进入按视口推导默认；定值后 resize 永不覆盖；不落 settings/
   *  localStorage/DB——重启回 null。状态机单源=use-detail-open.ts） */
  detailOpen: boolean | null
  /** [T6.1-B] 唯一已核活动夹 C。null=未核实：不发普通读、不挂业务页；
   *  换装只能经 installActiveContext（原值不被任何通知/缓存改写） */
  ctx: FolderContext | null
  /** [T6.1-B] 核夹状态标量（组合根就绪门+失败面消费——业务页/历史键在
   *  ready 前不挂） */
  ctxState: FolderContextState
  /** [T6.1-B] 首核失败原因（组合根 alert 面实字）；重核失败=同字段横幅
   *  （ctxState 保持 ready，不卸页面不丢输入），install/重试成功即清 */
  ctxError: string | null
  /** [T6.1-B] 旧行只读标量之一：在途选夹目标（select 已提交、回执未落定）；
   *  非空=旧行仍在但禁止打开/写。与范围发布的关系：该窗口内 ctx/query 保持
 *  原夹不换装、不发普通读；回执落定才原子换装 C 并清本值（编排单点=
 *  app/folder-navigation）。完整只读判据=canUseLibraryRows */
  pendingFolderId: string | null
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
  /** [T6.1-B] 首核在途标置（编排方 runVerify 进入时调用） */
  beginContextVerify(): void
  /** [T6.1-B] 首核失败落账（组合根 alert 面实字+重试） */
  failContextVerify(message: string): void
  /** [T6.1-B] 重核失败横幅（ctxState 保持 ready——页面与输入保留，可重试） */
  flagContextError(message: string): void
  /**
   * [T6.1-B] 换装已核 C（主进程是唯一裁决者，值只来自 resolve/select 回执）。
   * 真实变化（夹/序号/代任一不同）→原子同批换装：旧行、总数、选择、领域标签
   * （tagIds）、偏移随旧范围一并废弃，搜索/排序/年份保留；同步 ++loadSeq 废弃
   * 在途旧读（含迟到失败）并终止旧 loading；返回 'changed' 且**不自动读**——
   * 显示读由挂起标在落定沿/调用方发起（中间夹不读）。同值→只清失败横幅返回
   * 'unchanged'（不重读不丢输入）。
   */
  installActiveContext(ctx: FolderContext, locate?: string | null): 'changed' | 'unchanged'
  /** 进入等待时废弃在途读，只有核实后的范围或失败提示能解除等待。 */
  setSelectPending(folderId: string): void
  /** [T6.1-B] 取走挂起显示读标（编排落定沿、无更新意图且无新在途时调用；
   * true=有换装/筛选挂起，须按最新 state 重读一次） */
  takeDeferredLoad(): boolean
  /** [T6.1-B] 同夹重选：不定稿不发 select，按原义归零偏移、清选中、刷新
   *  （按已核夹标识重选，保留标签与筛选） */
  reselectCurrentFolder(): void
}

export function createLibraryStoreInitialState() {
  return {
    papers: [] as PaperSummary[],
    total: 0,
    query: { sort: 'added_desc', offset: 0, limit: 50 } as LibraryQuery,
    selectedId: null as string | null,
    topicSearch: null as TopicSearch | null,
    loading: false,
    error: null as string | null,
    detailOpen: null as boolean | null,
    ctx: null as FolderContext | null,
    ctxState: 'idle' as FolderContextState,
    ctxError: null as string | null,
    pendingFolderId: null as string | null
  }
}

/** 列表加载失败的兜底中文消息（仅捕获到非 ApiClientError 的意外异常时使用） */
const LIST_LOAD_FAILED = '文献列表加载失败'
/** [T6.1-B] 未核范围请求拦截（运行时拒绝面——正常流程不可达：业务页在
 *  ctxState ready 后才挂载） */
const LIST_SCOPE_UNVERIFIED = '当前文件夹未核实，已阻止文献列表读取'
/** [T6.1-B] 响应越域拦截（整批不发布——保旧行+报错，不采纳任何一行） */
const LIST_SCOPE_MISMATCH = '文献列表返回越出当前夹范围，已整批拒绝'

/**
 * [T6.1-B] 旧行只读纯谓词（单一准入源——PaperList/行菜单/拖放/移动/详情
 * 入口消费；不另设判定）。false=所显示行不可继续打开或写，四窗并集：
 * ①已核 C 不在装（ctxState≠ready 或 ctx=null——未核实不授予默认身份）；
 * ②切夹在途（pendingFolderId 非空——回执未落定，旧行即将被换装废弃）；
 * ③读未落定（loading——显示行不是已核范围的落定投影，同夹刷新同判）；
 * ④失败窗（error=普通读失败，或 ctxError=重核/范围失败——旧行与已核 C 的
 * 一致性未证实，页面保留供重试但不给写权）。行归属保证在发布沿：load 按
 * 请求夹核行归属，任一行不符整批不发布——在装行恒属 ctx.folderId；C 的
 * 课题归属由编排方核实链保证（resolve/select 均核当前装配课题）。已受理
 * 动作不受影响：提交于判定翻转前的写按原身份完成回执，不改签、不撤销。
 */
export function canUseLibraryRows(s: LibraryStore): boolean {
  return (
    s.ctxState === 'ready' &&
    s.ctx !== null &&
    s.pendingFolderId === null &&
    !s.loading &&
    s.error === null &&
    s.ctxError === null
  )
}

export const useLibraryStore = create<LibraryStore>()((set, get) => {
  // 请求序号（模块内闭包）：只认最后一次发起的 load
  let loadSeq = 0
  // [T6.1-B] 显示读挂起标：换装或在途选夹窗内的筛选变更使显示行与（ctx,query）
  // 不一致——核实后以最新筛选重读一次
  let needsLoad = false
  return {
    ...createLibraryStoreInitialState(),
    setTopicSearch: (topicSearch) => set({ topicSearch }),
    // 列表型错误契约：失败不抛、保留旧 papers/total，写 error 供内联展示
    load: async () => {
      const st = get()
      // [T6.1-B] 出站闭合（普通 list 仅真实已核夹）：已核 C 在装 ∧ 查询范围=C
      // ∧ 无在途选夹。未核/失配不发请求；在途选夹窗不发给中间/旧夹——挂起
      // 落定沿重读。INV-87 引导态独立总数探针走 useWsGuideImportBridge 直连口，
      // 不经本 action
      if (st.ctxState !== 'ready' || st.ctx === null) {
        set({ loading: false, error: LIST_SCOPE_UNVERIFIED })
        return
      }
      const scopeId = st.ctx.folderId
      const requested = st.query.folderScope
      if (requested?.kind !== 'folder' || requested.folderId !== scopeId) {
        set({ loading: false, error: LIST_SCOPE_UNVERIFIED })
        return
      }
      if (st.pendingFolderId !== null || st.ctxError !== null) {
        // 在途选夹窗/核实失败横幅期不发读（源未证实，不让 load 走错源）——
        // 落定/重核恢复沿以最新 state 重读一次
        needsLoad = true
        set({ loading: false })
        return
      }
      const query = st.query
      needsLoad = false
      const seq = ++loadSeq
      const starWm = starWatermark() // [W10-SL] 读起步星标水位（读撞在途写不能靠 loadSeq 单独过关）
      set({ loading: true, error: null })
      try {
        const { items, total } = await unwrap(api.library.list(query))
        // 旧响应晚到：丢弃（loading 由最新请求负责熄灭）
        if (seq !== loadSeq) return
        // [T6.1-B] 发布闭合：任一行归属≠已核 C=整批不发布（旧行保留）
        if (items.some((p) => p.folderId !== scopeId)) {
          set({ loading: false, error: LIST_SCOPE_MISMATCH })
          return
        }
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
    // [T6.1-B] setQuery 不得改签范围：folderScope 补丁在入口剥除（单一变更
    // 通道=已核 select 的 installActiveContext）；同范围筛选/排序原义保留。
    // 在途选夹窗筛选仍可输入、不发查询——落定沿以最新筛选重读（needsLoad）。
    // [F-DBCAMP-01 DB-4] 换域清残留 tagIds 随范围收紧迁入 installActiveContext
    //（换装=唯一换域沿）
    setQuery: (patch) => {
      const { folderScope: _refusedScope, ...rest } = patch
      const merged: LibraryQuery = { ...get().query, ...rest, offset: 0 }
      set({ query: merged, selectedId: null })
      if (get().pendingFolderId !== null || get().ctxError !== null) {
        // 在途选夹窗/核实失败横幅期：筛选仍可输入、不发查询——恢复沿以最新筛选重读
        needsLoad = true
        return
      }
      void get().load()
    },
    selectPaper: (id) => {
      set({ selectedId: id })
    },
    // 切 reader tab（经 open-paper-bus 事件；文档加载由 reader.store.openPaper 负责）
    // [T6.1-B] 旧行只读+行内 ID 准入：在途选夹/读未落定/失败窗内禁止打开（零
    // 广播——范围发布前不产生跨域打开意图）；且只开已发布行内的篇（任意 id
    // 不入阅读器——图定位详情走带篇已验证入口，另一单元）；行菜单/拖放/移动
    // 接同一谓词 canUseLibraryRows
    openPaper: (id) => {
      if (!canUseLibraryRows(get())) return
      const paper = get().papers.find((p) => p.id === id)
      if (!paper || paper.folderId !== get().ctx?.folderId) return
      requestOpenPaper(id, paper.folderId)
    },
    // [v2 第二期] 会话选择记录（默认值推导只在 use-detail-open 挂载沿）
    setDetailOpen: (open) => {
      set({ detailOpen: open })
    },
    // [F-STAR-01 A1] 星标本地态直写（不可变数组更新——undo/快照面零关涉）
    patchPaperStarred: (paperId, isStarred) => {
      set({
        papers: get().papers.map((p) => (p.id === paperId ? { ...p, isStarred } : p))
      })
    },
    beginContextVerify: () => {
      set({ ctxState: 'verifying', ctxError: null })
    },
    failContextVerify: (message) => {
      set({ ctxState: 'error', ctxError: message })
    },
    flagContextError: (message) => {
      set({ ctxError: message, pendingFolderId: null })
    },
    installActiveContext: (ctx, locate) => {
      const cur = get().ctx
      if (sameFolderContext(cur, ctx)) {
        // 同夹重核不动筛选和输入。侧板回库定位另回到首页，主题节点显式清选。
        set({
          ctxState: 'ready', ctxError: null, pendingFolderId: null,
          ...(locate === undefined ? {} : { query: { ...get().query, offset: 0 }, selectedId: locate, topicSearch: null })
        })
        return 'unchanged'
      }
      // 真实换夹：原子同批换装——旧行/总数/选择/领域标签/偏移随旧范围一并
      // 废弃（换域清残留 tagIds，同 F-DBCAMP-01 DB-4 判据）；搜索/排序/年份
      // 保留；解除等待时不可短暂恢复旧行的操作权限。
      // 同步 ++loadSeq：废弃在途旧读（含未跟新读的窗与迟到失败）并终止旧
      // loading；挂起显示读标置位（落定沿/调用方发起，中间夹不读）
      loadSeq += 1
      needsLoad = true
      // 换夹不能沿用旧成功提示；原夹消失后回退主图仍需展示改存或放弃的结果。
      if (getTopicFinalizeView().kind === 'success') setTopicFinalizeView({ kind: 'idle' })
      set({
        ctx,
        ctxState: 'ready',
        ctxError: null,
        pendingFolderId: null,
        papers: [],
        total: 0,
        selectedId: locate ?? null,
        topicSearch: null,
        error: null,
        loading: false,
        query: {
          ...get().query,
          folderScope: { kind: 'folder', folderId: ctx.folderId },
          offset: 0,
          tagIds: undefined
        }
      })
      return 'changed'
    },
    setSelectPending: (folderId) => {
      needsLoad ||= get().loading
      loadSeq += 1
      set({ pendingFolderId: folderId, loading: false })
    },
    takeDeferredLoad: () => {
      if (!needsLoad) return false
      needsLoad = false
      return true
    },
    reselectCurrentFolder: () => {
      const q = get().query
      if (q.folderScope?.kind !== 'folder') return
      set({ query: { ...q, offset: 0 }, selectedId: null, topicSearch: null })
      void get().load()
    }
  }
})

// [W10-SL] 星标写→库行投影接收器装配（可卸读端：撤本调用+load 合并=SL 整体退役；
// 与 SG 互不 import）。patch 只重映射现有行（不在行中的键零操作=不补行）
installLibraryStarProjection((paperId, starred) => {
  useLibraryStore.getState().patchPaperStarred(paperId, starred)
})

// [T6.3-B] 活动夹唯一状态源接入历史来源读口：读取恒经本 store 现值 ctx，不另存
// 副本——同夹重核（installActiveContext unchanged 分支不改 ctx）读到同值；真实
// 换装后读到新值；未核实（首核失败 ctx 仍 null）或读口未装配为 null，意图面在
// 取号前拒绝。重核失败窗（flagContextError/failContextVerify）不改 ctx：保留最后
// 一次已核值，过期由 main 准入复核拒绝，不伪造、不提前清除。
installRendererHistorySourceReader(() => useLibraryStore.getState().ctx)

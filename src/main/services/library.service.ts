/**
 * [SR-SVC-01] library.service —— 文献库用例（工单：done）
 *
 * ── 行为层 ──
 * - 列表：透传 LibraryQuery 到 papers.searchSummaries（[F-FOLDER-01] folderScope
 *   判别联合三态过滤在 buildFilters——窗口之外，B3：不改 pubNo 编号）；
 *   lineage 关联行（year/month）已由 LIST_SQL LEFT JOIN 单源直选（service 层
 *   join 装配退役——catalogNo 随 pubNo 单源化删除）
 * - 详情：papers.detailById；不存在 → 抛 DomainError（code=NOT_FOUND）；
 *   lineage 关联装配（节点命中挂 {year, month, edgeCount}）
 * - 元数据编辑：papers.updateMeta（patch 空对象不落库、直接返回现状）；
 *   [F-FOLDER-01] patch.year/month → 同事务同步节点排序键（§3.4：在图文献
 *   跨组迁移 slot=目标组 max+1——normalizeMonthSlot 单源；[UI02-6 月内占槽]
 *   槽宽沿目标组现行值（resolveSlotWidth——手调组采纳其宽/自动组=自动）；未入
 *   脉络照实无节点面，patch.month 无落点忽略）；patch.impactFactor → papers.impact_factor
 *   （PATCH_COLS）；S1 队列闸（INV-91）——lineagePending 拒绝；
 *   [F-STRUCTGATE-01 ②] 仅 (P∨N)∧提交成功 提交后依次双播 folders.changed→
 *   lineage.changed（P=论文可写列差集=library-meta-diff 单源、N=已有节点年月
 *   实变组键；noop/拒绝/失败零写零广播——见 updateMeta 注）
 * - 集合列表：collections.list()（导入面历史只读形状）
 * - [F-FOLDER-01] papers 域：moveFolder（§3.4+W2 终裁事务序——见下方注释）；
 *   [F-UIRES-01 批 B] +delete（§2.4 统一级联契约+事务内重验=零比对直删）；
 *   [F-DBCAMP-01 DB-1 U2 / F-STAR-01] +setStarred（017 is_starred 数据面——
 *   UI 点亮=DB-4；事件面不广播+无 S1 队列闸，见 createPapersService 注）
 *
 * ── 接口层 ──
 * - export function createLibraryService(deps): ApiHandlers['library']
 * - export function createPapersService(deps): ApiHandlers['papers']
 *
 * ── 架构层 ──
 * - 只依赖 repos 桶；禁止 import db/connection（ESLint 强制）
 * - 本服务不做 IO（文件/网络都归别的 service）
 *
 * ── 生命周期层 ──
 * - P7E-07 已兑现：智能排序（引用数排序）——ORDER_BY 映射扩展（加值向后兼容）
 * - [F-UIRES-01 批 B] 已兑现：删除文献（papers/delete 通道+级联=DDL 承担；
 *   弹窗分流在 renderer usePaperDelete/PaperDeleteDialog）；[F-DBCAMP-01 DB-4]
 *   文件清理已落地（设计 §5.d②——最后引用方 moveToTrash 隔离 .trash/，见
 *   delete 行为注与 INV-133）
 *
 * ── 文化层 ──
 * - NOT_FOUND 场景抛 DomainError（F-DEDUP-01 单源 re-export 保持既有导出面）
 * - updateMeta 落库后重读 detailById 返回聚合详情（契约要求 PaperDetail）
 * - 测试：tests/unit/services/library.service.test.ts（已锁定）
 *   + folders-move-paper.test.ts [F-FOLDER-01 受锁新增]（移动事务序矩阵）
 */
import type { ApiHandlers } from '../../shared/ipc/api-surface'
import type { Repos } from '../db/repos'
import type { ImportGate } from '../import-gate'
import { DomainError } from './shared/domain-error'
import type { HistoryDeletePort } from './history/history-delete-boundary'
import { normalizeMonthSlot, nextSlotInGroup, resolveSlotWidth } from './lineage/lineage.write-guards'
import { diffPaperMetaColumns } from './library-meta-diff'

/**
 * 域错误：service 层业务语义（如"资源不存在"）的载体。
 * toAppError 对带合法 code 字段的 Error 会保留 code 与 message 折叠成 AppError，
 * 前端据此按码分支。（定义已上提 shared/domain-error 单源——F-DEDUP-01；
 * 此处 re-export 维持本文件历史导出面。）
 */
export { DomainError }

/** 统一的"文献不存在"错误（detail / updateMeta / moveFolder 共用同一语义与文案） */
function paperNotFound(paperId: string): DomainError {
  return new DomainError('NOT_FOUND', `文献不存在：${paperId}`)
}

/** S1 队列闸拒绝（INV-91——移动/删除该图文献会使 renderer 排队中的旧 upsert
 *  复活孤儿节点；拒绝型=用户先保存再重试） */
function lineageSavePending(): DomainError {
  return new DomainError('CONFLICT', '脉络图编辑保存中，请先完成保存再操作文献归属')
}

/** [F-IMPORTGATE-01] import 互斥拒绝（INV-133 TOCTOU 窗闭合双侧 BUSY——
 *  import in-flight 期并发删除会在其 COUNT 判定窗内消失/移动同 sha 文件；
 *  用户稍后重试，拒时零库副作用） */
function importSessionInFlight(): DomainError {
  return new DomainError('CONFLICT', '导入进行中，请稍后再删除')
}

/** [F-FOLDER-01] library/papers 两 service 共用依赖形状（三项注入可选缺省=
 * 闸常开/事件静默——既有单测装配兼容（paperMetrics 先例）；生产装配恒真值） */
/** [F-DBCAMP-01 DB-4 / 设计 §5.d②] 受管文件隔离出口（file-store.moveToTrash
 *  注入面——结构性最小类型，可选缺省=旧单测装配兼容，生产装配恒真值） */
export interface PaperFileTrash {
  moveToTrash(fileRef: string): Promise<void>
}

/** [F-VISFB-42] 派生图表资产清理出口（figure-store.removePaperAssets 注入面
 *  ——结构性最小类型，同 PaperFileTrash 先例：可选缺省=旧单测装配兼容，
 *  生产装配恒真值）。INV-133 扩面：派生物可重建=硬删语义（非 moveToTrash
 *  隔离），失败非致命 warn+照常同构 */
export interface FigureAssetsCleanup {
  removePaperAssets(paperId: string): Promise<void>
}

export interface LibraryServiceDeps {
  repos: Repos
  requirePaperScope?: (paperId: string) => void
  /** INV-91 S1 队列闸判定源（bootstrap 注入——写操作入口拒绝） */
  lineagePending?: () => boolean
  /** folders.changed 事件出口（moveFolder 后侧栏计数失效） */
  sendFoldersChanged?: () => void
  /** lineage.changed 事件出口（moveFolder 后图结构失效） */
  sendLineageChanged?: () => void
  /** [F-DBCAMP-01 DB-4] papers/delete 文件隔离出口（最后引用方判定后调） */
  fileStore?: PaperFileTrash
  /** [F-VISFB-42] papers/delete 派生图表资产清理出口（tx 提交后篇目录硬删） */
  figureAssets?: FigureAssetsCleanup
  /** [F-IMPORTGATE-01 INV-133] import↔delete 互斥 gate（createImportGate 产物——
   *  services/index folderDeps 注入；可选缺省=旧单测装配兼容（无互斥面），
   *  生产装配恒真值——fileStore 先例） */
  importGate?: ImportGate
  /** W7a 删除历史边界口（history-delete-boundary——可选缺省=常规根/旧单测装配
   *  零接线零清除；生产仅隔离构建注入）。注入面只收端口类型，服务不触碰
   *  repo/SQL（分层单向不变） */
  historyDelete?: HistoryDeletePort
}

export function createLibraryService(deps: LibraryServiceDeps): ApiHandlers['library'] {
  const { papers, collections, lineage } = deps.repos
  const pending = deps.lineagePending ?? (() => false)
  // [F-STRUCTGATE-01 ②] 双播出口（folderDeps 同源注入——papers/folders service
  // 同名依赖先例；可选缺省=旧单测装配兼容（事件静默），生产装配恒真值）
  const sendFoldersChanged = deps.sendFoldersChanged ?? (() => undefined)
  const sendLineageChanged = deps.sendLineageChanged ?? (() => undefined)

  return {
    // 查询已在上游（ipc register）过 zod 校验并补全默认值，此处原样透传；
    // [F-FOLDER-01] folderScope 两态（all/folder——[F-ALIGN-01 D5] null 归属
    // 过滤变体随 D5 退役）在 buildFilters 收口
    async list(req) {
      return papers.searchSummaries(req)
    },

    async detail(req) {
      const d = papers.detailById(req.paperId)
      if (d === null) throw paperNotFound(req.paperId)
      // [T3-P3] 跨域关联行装配：命中脉络节点才挂 lineage（year/month=edgeCount
      // 经 repo 只读对；[F-FOLDER-01] catalogNo 已随 pubNo 退役——编号=pubNo）
      const node = lineage.nodeByPaperId(req.paperId)
      if (node === null) return d
      return {
        ...d,
        lineage: {
          year: node.year,
          month: node.month,
          edgeCount: lineage.edgeCountByNode(node.id)
        }
      }
    },

    async updateMeta(req) {
      // [F-FOLDER-01] S1 队列闸（INV-91）：year/month 同步节点=图排序键写，
      // 队列 pending 期拒绝（拒时零库副作用）。闸序（回炉 N8 主控裁有意）：
      // 闸先于空 patch 早退——pending 期 updateMeta 全拒（含纯 papers 写），
      // 单一入口零例外
      if (pending()) throw lineageSavePending()
      deps.requirePaperScope?.(req.paperId)
      // 空 patch：不写库（避免空更新刷动 updated_at），校验存在性后直接返回现状
      if (Object.keys(req.patch).length === 0) {
        const current = papers.detailById(req.paperId)
        if (current === null) throw paperNotFound(req.paperId)
        return current
      }
      const month = req.patch.month
      const year = req.patch.year
      const nodeSync = month !== undefined || year !== undefined
      // [F-STRUCTGATE-01 ②] 变更判据：P=论文可写七列差集（library-meta-diff
      // 单源——同值/同内容新引用 authors/同 null 均零差异零写）；N=已有节点且
      // 请求年月实际改变节点组键。仅 (P∨N)∧提交成功 发 F→L 双播；noop 零写零
      // 时戳零 slot 动零广播。事务回传 {detail, changed}（内部量——IPC 返回形不变）
      const { detail, changed } = deps.repos.withTransaction(() => {
        // 先实读存在（findById 的 SELECT 无 impact_factor——IF 真值仅在 patch
        // 提供时经 listMetricsByIds 另读，缺行≠null）；失败路径在事务内上抛=零半写零广播
        const row = papers.findById(req.paperId)
        if (row === null) throw paperNotFound(req.paperId)
        const diff = diffPaperMetaColumns(
          row,
          req.patch,
          req.patch.impactFactor === undefined
            ? undefined
            : (papers.listMetricsByIds([req.paperId])[0]?.impactFactor ?? null)
        )
        let paperChanged = false
        if (Object.keys(diff).length > 0) {
          // 仅实际差异列落库（null=清除、0 是值）；null=目标行不存在（事务内
          // 防御上抛——并发窗口已被删按 NOT_FOUND 拒）
          const updated = papers.updateMeta(req.paperId, diff)
          if (updated === null) throw paperNotFound(req.paperId)
          paperChanged = true
        }
        // 节点排序键同步：判据用原 patch（显式 null 不被 ?? 吞掉）；年月均同
        // 值则不 upsert、不读全图（noop）；无节点不补建；改题名不改节点题。
        // [回炉码 14/d1-W12] 仅 month 时 papers 侧零写（「空 patch 不落库」随列族扩展）
        let nodeChanged = false
        if (nodeSync) {
          const node = lineage.nodeByPaperId(req.paperId)
          if (node !== null) {
            const newYear = year !== undefined ? year : node.year
            const newMonth = month !== undefined ? month : node.month
            if (newYear !== node.year || newMonth !== node.month) {
              // 全行 upsert（整行语义——LG-03 惯例）+组变归一（slot 缺省走
              // normalizeMonthSlot：组变=目标图组 max+1 落组末/组不变=保留）
              const graphNodes = lineage.listGraph().nodes
              const { month: nm, slot } = normalizeMonthSlot(
                { ...node, id: node.id, year: newYear, month: newMonth, slot: undefined },
                graphNodes
              )
              // [UI02-6 月内占槽] 年月组变=入组：槽宽沿目标组现行值（手调组采纳
              // 其宽、自动组=自动——原手调宽不随行）；移出后源组余下成员不紧缩
              const entry = { ...node, id: node.id, year: newYear, month: nm }
              lineage.upsertNode({ ...node, year: newYear, month: nm, slot, slotWidth: resolveSlotWidth(entry, graphNodes) })
              nodeChanged = true
            }
          }
        }
        // 详情读失败在事务内抛（防部分写已提交后才报失败）；null=并发窗口已删
        const detail = papers.detailById(req.paperId)
        if (detail === null) throw paperNotFound(req.paperId)
        return { detail, changed: paperChanged || nodeChanged }
      })
      // 提交成功且确有变更才依次双播（事务/finally 内不发——失败零广播；载荷
      // 无 paperId，消费面按既有投影失效语义自重读）
      if (changed) {
        sendFoldersChanged()
        sendLineageChanged()
      }
      return detail
    },

    // 请求体为空对象（voidReqSchema），无参数可用
    async collections() {
      return collections.list()
    }
  }
}

/**
 * [F-FOLDER-01] papers 域 service（papers/move-folder 单通道；[F-UIRES-01 批 B]
 * +papers/delete）。移动事务序（design-final §3.4，withTransaction 原子）：
 * 1. papers.folder_id F1→F2（[F-ALIGN-01 D5 2026-10-04] toFolderId 收紧 string——
 *    「移出」路径全域退役：null 载荷 schema 拒（INV-NEW-2 所有文献必在
 *    文件夹），移出分支随之消亡）
 * 2. 移入分支：节点存在→UPDATE folder_id=F2 且 slot=目标图组 max+1 归一
 *    （[回炉码 6/R2 勘正]不透写原 slot——跨图移入同组同 slot 值→归一保 INV-75
 *    唯一；旧注「不重排」句废止）；节点不存在→INSERT（year/month 取节点缺省
 *    null，slot=目标图组 max+1——normalizeMonthSlot 落组末）；[UI02-6 月内占槽]
 *    两路槽宽均沿目标夹同年月组现行值（resolveSlotWidth——手调组采纳其宽、
 *    自动组/空组=自动，原手调宽不随行；源组余下成员不紧缩）
 * 2b. 同值移动（folderId===toFolderId）幂等早退（R2——k1'-W2/d1'-W2：
 *    无早退则 slot 自计重排组末+updated_at 刷新=非幂等副作用，早退零库写零广播）
 * 3. 跨图边清理：节点换图后其与旧图邻居的边=跨图（INV-90 违例）——同事务删除
 *    （边属图派生，连线不迁移——survey 矩阵「移动 F1→F2」行用户明示）
 * 3b. [F-TAGS-02 乙 / F-DBCAMP-01 DB-1 U4] 摘挂接步：setFolderId 后该文献全部
 *    paper_tags 挂接随域消亡（标签=工作区资产不随文献走——表级域一致 INV-126）
 * 4. 广播 folders.changed + lineage.changed（侧栏计数+图结构双失效）
 *
 * [F-UIRES-01 批 B] delete 事务序（设计稿 §2.4 统一级联契约）：
 * 1. pending() → CONFLICT 拒（INV-91 S1 队列闸——图结构级联变，与 moveFolder/
 *    updateMeta 同闸先例；拒时零库副作用）
 * 2. papers.findById===null → NOT_FOUND（paperNotFound 单源）
 * 3. withTransaction 零比对直删——「事务内重验」=DDL 按事务内实际状态级联，
 *    service 不取数不回滚不比对预检值（弹窗计数=提示值——落定瞬态规避）
 * 4. 成功→sendFoldersChanged+sendLineageChanged 双播（夹计数减+图结构级联变
 *    ——folders.service delete 双播先例）；级联清单=paper_tags/annotations/
 *    notes/ai_notes/lineage_nodes CASCADE→边二跳+papers_fts 触发器自清（DDL）
 */
export function createPapersService(deps: LibraryServiceDeps): ApiHandlers['papers'] {
  const { papers, folders, lineage } = deps.repos
  const pending = deps.lineagePending ?? (() => false)
  const sendFoldersChanged = deps.sendFoldersChanged ?? (() => undefined)
  const sendLineageChanged = deps.sendLineageChanged ?? (() => undefined)
  const fileStore = deps.fileStore
  const figureAssets = deps.figureAssets
  const gate = deps.importGate

  return {
    async moveFolder(req) {
      if (pending()) throw lineageSavePending()
      deps.requirePaperScope?.(req.paperId)
      const paper = papers.findById(req.paperId)
      if (paper === null) throw paperNotFound(req.paperId)
      // [F-ALIGN-01 D5] toFolderId 恒 string（null 移出路径退役——schema 层拒收；
      // 此处存在性判定随之收窄为无条件检查，类型外 null 载荷防御面=NOT_FOUND）
      if (folders.findById(req.toFolderId) === null) {
        throw new DomainError('NOT_FOUND', `目标文件夹不存在：${req.toFolderId}`)
      }
      // 同值移动幂等早退（R2）：移到当前所在文件夹=零变更——不落库不重排不广播
      // （归属读取走 folderIdOf 单源——findById 列单不保证携带 folder_id；
      // [F-ALIGN-01 D5] 两侧恒 string=同型比较）
      if (papers.folderIdOf(req.paperId) === req.toFolderId) {
        return { ok: true as const }
      }
      deps.repos.withTransaction(() => {
        papers.setFolderId(req.paperId, req.toFolderId)
        // [F-TAGS-02 乙 / F-DBCAMP-01 DB-1 U4] 摘挂接步（INV-126 机制面②——
        // papers.folder_id 变更面）：移夹后其挂接全为原域（表级域一致下跨域行
        // 永不存在）→ 同事务摘除；标签行不动（工作区资产留原域），文献在新夹
        // 白手起家；广播面零改动（标签非图/夹结构面——INV-124 星标同口径）
        deps.repos.tags.detachAllByPaper(req.paperId)
        const node = lineage.nodeByPaperId(req.paperId)
        if (node === null) {
          // 移入且无节点：自动入图（「挂入=自动入同名图」——survey §2.3）；
          // 排序键=文献元数据缺省（year 取 papers.year，month 无源=null 未定
          // 月框——W6 漏格「month=NULL 缺省归组」）；slot=目标图组 max+1
          // （W3——normalizeMonthSlot 落组末，repo 级直写须先归一）
          const graphNodes = lineage.listGraph().nodes
          const seed = {
            paperId: req.paperId,
            title: paper.title.trim() === '' ? '（无标题）' : paper.title,
            year: paper.year,
            x: null,
            y: null,
            month: null,
            folderId: req.toFolderId
          }
          const { month, slot } = normalizeMonthSlot(seed, graphNodes)
          // [UI02-6 月内占槽] 新建入组：槽宽沿目标图组现行值
          lineage.upsertNode({ ...seed, month, slot, slotWidth: resolveSlotWidth(seed, graphNodes) })
          return
        }
        // 节点在场：整行 upsert 改图归属；slot=目标图组 (folderId,year,month)
        // 现行 max+1（[回炉码 6/d1-W3] 不透传原 slot——跨图移入同组已有同 slot
        // 值→归一不重复，保 INV-75 同图内唯一；目标组空=落组末 1）
        const preNodes = lineage.listGraph().nodes
        const slot = nextSlotInGroup(preNodes, req.toFolderId, node.year, node.month)
        // [UI02-6 月内占槽] 换夹=入组：槽宽沿目标夹同年月组现行值
        const moved = { ...node, slot, folderId: req.toFolderId }
        lineage.upsertNode({ ...moved, slotWidth: resolveSlotWidth(moved, preNodes) })
        // 跨图边清理：该文献节点换图后，对端不同图的直接连线同删（§3.4 步 2）
        const graph = lineage.listGraph()
        const myFolder = req.toFolderId
        for (const e of graph.edges) {
          if (e.fromNode !== node.id && e.toNode !== node.id) continue
          const otherId = e.fromNode === node.id ? e.toNode : e.fromNode
          const other = graph.nodes.find((n) => n.id === otherId)
          if (other !== undefined && other.folderId !== myFolder) {
            lineage.removeEdge(e.id)
          }
        }
      })
      sendFoldersChanged()
      sendLineageChanged()
      return { ok: true as const }
    },

    // [F-UIRES-01 批 B] §2.4 删除（静默/保护两分支同一数据效果——差异仅弹窗
    // 与否，弹窗面在 renderer；事务内重验=零比对直删见上注释）；
    // [F-DBCAMP-01 DB-4 / 设计 §5.d②] 事务提交且 removed 成功后文件隔离：
    // sha 引用计数=0（最后引用方——共引判定覆盖导入去重/快照 upsert 两路径）
    // →file-store.moveToTrash（await+try/catch 非致命——失败 console.warn 不
    // 阻断删除返回；孤儿文件=既定边界，GC=后续票）。
    // [F-IMPORTGATE-01 已接线终态——回炉 r1-R7 登记边界清偿] importGate 互斥
    // 双侧 BUSY：入口先拒 import in-flight（gate 分计——kind='delete' 持有期
    // import.service 入口对称拒，见 import_/import.service；workspace 三入口
    // 连带被拒=票面 D-3 正向预期）；gate 段=try/finally 全裹 tx remove→COUNT
    // 判定→await moveToTrash 窗（INV-133 TOCTOU 窗闭合——并发导入同 sha 理论
    // 窗消除）；enter 置于 pending/findById 纯读校验后=最小侵入（拒路径零库
    // 副作不占计数，非互斥路径行为与现状逐位一致）
    async delete(req) {
      if (gate?.importInFlight()) throw importSessionInFlight()
      if (pending()) throw lineageSavePending()
      deps.requirePaperScope?.(req.paperId)
      const paper = papers.findById(req.paperId)
      if (paper === null) throw paperNotFound(req.paperId)
      gate?.enter('delete')
      try {
        // [W7a] 冻结集=删除事务内第一条 DELETE 前的实读（边界件纯读转换、不开
        // 第二事务）；NOT_FOUND/闸拒/事务失败路径回调零调用=零清零登记
        const plan: { run: (() => void) | null } = { run: null }
        // [RR1-3/d1-N1] removed===false=并发窗口已被删——如实 NOT_FOUND 非假成功
        //（findById 前置后单进程同步序不可达，防御面；gate 段内上抛经 finally 释计数）
        const removed = deps.repos.withTransaction(() => {
          plan.run = deps.historyDelete?.onPaperDelete(req.paperId) ?? null
          return papers.remove(req.paperId)
        })
        if (!removed) throw paperNotFound(req.paperId)
        // [W7a] 最外层成功返回→无 await 立即 evict（首次 count/moveToTrash/
        // figureAssets 与 gate.exit 之前；F1 try/catch 在边界件内置——异常=
        // historyFault 锁，删除事实与双播照常）
        plan.run?.()
        if (fileStore !== undefined && papers.countBySha256(paper.sha256) === 0) {
          try {
            await fileStore.moveToTrash(paper.file_ref)
          } catch (e) {
            console.warn(
              `[papers.delete] 受管文件隔离失败（孤儿文件=既定边界）：${paper.file_ref}`,
              e instanceof Error ? e.message : String(e)
            )
          }
        }
        // [F-VISFB-42] 派生图表资产清理（INV-133 扩面挂点）：DB 行已随 papers
        // FK CASCADE 消亡，此处只清磁盘篇目录（硬删——可重建派生物不走 .trash）；
        // 失败非致命 warn+照常（与文件隔离同构——孤儿目录=既定边界，重提取自愈）
        if (figureAssets !== undefined) {
          try {
            await figureAssets.removePaperAssets(req.paperId)
          } catch (e) {
            console.warn(
              `[papers.delete] 派生图表资产清理失败（孤儿目录=既定边界）：${req.paperId}`,
              e instanceof Error ? e.message : String(e)
            )
          }
        }
      } finally {
        gate?.exit('delete')
      }
      sendFoldersChanged()
      sendLineageChanged()
      return { ok: true as const }
    },

    // [F-DBCAMP-01 DB-1 U2 / F-STAR-01] 星标切换（数据面——UI 点亮=DB-4）：
    // 1. findById===null → NOT_FOUND（paperNotFound 单源——papers/delete 先例）
    // 2. 单语句 UPDATE 原子（无跨表编排=不开事务）；防御面 removed===null=
    //    并发窗口已被删→如实 NOT_FOUND 非假成功（delete RR1-3 同型）
    // 3. 无 S1 队列闸（INV-91 互斥域=图/夹结构写；星标零结构耦合）+
    //    无事件广播（U2 简报裁决⑧：星标非图/夹结构面，列表行本地状态即可）
    async setStarred(req) {
      if (papers.findById(req.paperId) === null) throw paperNotFound(req.paperId)
      deps.requirePaperScope?.(req.paperId)
      const updated = papers.setStarred(req.paperId, req.starred)
      if (updated === null) throw paperNotFound(req.paperId)
      return { ok: true as const }
    }
  }
}

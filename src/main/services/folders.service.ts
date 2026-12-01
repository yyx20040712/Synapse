/**
 * [F-FOLDER-01] folders.service —— 文件夹域用例（CRUD 编排+事件广播+S1 闸）。
 *
 * ── 行为层（design-final §2.1/§3.1）──
 * - list：repos.folders.listWithCounts()（paperCount=papers.folder_id 计数）
 * - create：trim 空→INVALID_REQUEST；同名→CONFLICT（name UNIQUE 于 collections
 *   ——DOMAIN_PINS，预检先例=tags rename）；成功→folders.changed 广播
 * - rename：trim 空→INVALID_REQUEST；不存在→NOT_FOUND；他名占用→CONFLICT；
 *   成功→folders.changed（图名 1:1 跟随=同表 name 列，无独立 graph 元数据——S3）
 * - delete：不存在→NOT_FOUND；[F-ALIGN-01 D4 2026-10-04] 域删级联（INV-NEW-3：
 *   删夹=删除域内全部文献及其脉络/笔记/标注/标签关联）——应用层事务先文献后
 *   夹行（papers.remove×N 的 DDL 级联链：paper_tags/annotations/notes/ai_notes/
 *   lineage_nodes CASCADE→edges 二跳+FTS 触发器自清，再 folders.remove）；
 *   [B4 L1 D2 §5.4] 同事务删该夹 keyed 色行名 meta 行（lineage.repo.removeMeta，
 *   键=lineTypeNamesKey(folderId)）；
 *   成功→folders.changed+lineage.changed（图结构级联变=S4 脉络页回退依据）
 * - 写三入口（create/rename/delete）S1 队列闸（INV-91）：lineagePending()=true
 *   →CONFLICT 拒绝（沿 workspace.service importInFlight 先例——拒时零库副作用）
 *
 * ── 接口层 ──
 * - export function createFoldersService(deps): ApiHandlers['folders']
 *
 * ── 架构层 ──
 * - 只依赖 repos 桶+注入判定源/事件出口（services 禁直连 db——ESLint 强制）
 *
 * ── 文化层 ──
 * - 测试：tests/unit/services/folders.service.test.ts [F-FOLDER-01 受锁新增]
 */
import type { ApiHandlers } from '../../shared/ipc/api-surface'
import { MAIN_GRAPH_ID } from '../../shared/models/lineage'
import type { Repos } from '../db/repos'
import { lineTypeNamesKey } from '../db/repos/lineage.repo'
import type { ImportGate } from '../import-gate'
import { DomainError } from './shared/domain-error'
import type { HistoryDeletePort } from './history/history-delete-boundary'
import type { FigureAssetsCleanup, PaperFileTrash } from './library.service'

/** 域错误载体（基类一行继承=F-DEDUP-01 单源） */
class FoldersDomainError extends DomainError {}

/** S1 队列闸拒绝（INV-91——renderer 脉络写队列 pending 期间文件夹突变会复活
 *  孤儿节点/产生跨图残留；用户稍后重试：先保存编辑再操作文件夹） */
function lineageSavePending(): FoldersDomainError {
  return new FoldersDomainError('CONFLICT', '脉络图编辑保存中，请先完成保存再操作文件夹')
}

/** [F-IMPORTGATE-01] import 互斥拒绝（INV-133 TOCTOU 窗闭合双侧 BUSY——
 *  import in-flight 期并发域删会在其逐 sha 判定窗内移动同 sha 文件；
 *  papers.delete importSessionInFlight 同文案单源语义） */
function importSessionInFlight(): FoldersDomainError {
  return new FoldersDomainError('CONFLICT', '导入进行中，请稍后再删除')
}

export interface FoldersServiceDeps {
  repos: Repos
  /** [F-FOLDER-01] INV-91 S1 队列闸判定源（bootstrap 注入 main-window
   *  lineagePending 缓存读——renderer useLineageDirty 沿 setQuitDirty 通道上报） */
  lineagePending: () => boolean
  /** folders.changed 事件出口（main→renderer 失效通知——空载荷，renderer 重拉） */
  sendFoldersChanged: () => void
  /** lineage.changed 事件出口（图结构级联变——delete 后脉络页回退 S4） */
  sendLineageChanged: () => void
  /** [F-DBCAMP-01 DB-4 / 设计 §5.d②] 域删文件隔离出口（可选缺省=旧装配兼容） */
  fileStore?: PaperFileTrash
  /** [F-VISFB-42] 域删派生图表资产清理出口（tx 后逐篇硬删——可选缺省同上） */
  figureAssets?: FigureAssetsCleanup
  /** [F-IMPORTGATE-01 INV-133] import↔delete 互斥 gate（可选缺省=旧单测装配
   *  兼容（无互斥面），生产装配恒真值——services/index folderDeps 注入） */
  importGate?: ImportGate
  /** W7a 删除历史边界口（可选缺省=常规根/旧单测装配零接线零清除——同
   *  library.service 注入面纪律：服务不触碰 repo/SQL） */
  historyDelete?: HistoryDeletePort
}

export function createFoldersService(deps: FoldersServiceDeps): ApiHandlers['folders'] {
  const { folders } = deps.repos

  return {
    async list(_req) {
      return folders.listWithCounts()
    },

    async create(req) {
      const name = req.name.trim()
      if (name === '') {
        // zod min(1) 拦不住纯空格——service 防御（tags upsert/rename 同序）
        throw new FoldersDomainError('INVALID_REQUEST', '文件夹名不能为空')
      }
      if (deps.lineagePending()) throw lineageSavePending()
      if (folders.findByName(name) !== null) {
        throw new FoldersDomainError('CONFLICT', '文件夹名已被占用')
      }
      const folder = folders.create(name)
      deps.sendFoldersChanged()
      return folder
    },

    async rename(req) {
      const name = req.name.trim()
      if (name === '') {
        throw new FoldersDomainError('INVALID_REQUEST', '文件夹名不能为空')
      }
      if (deps.lineagePending()) throw lineageSavePending()
      if (folders.findById(req.id) === null) {
        throw new FoldersDomainError('NOT_FOUND', `文件夹不存在：${req.id}`)
      }
      const clash = folders.findByName(name)
      if (clash !== null && clash.id !== req.id) {
        throw new FoldersDomainError('CONFLICT', '文件夹名已被占用')
      }
      folders.rename(req.id, name)
      deps.sendFoldersChanged() // 图名 1:1 跟随（S3 联动数据源）
      return { ok: true as const }
    },

    async delete(req) {
      // [F-IMPORTGATE-01 INV-133] 对称半入口闸：import in-flight 先拒（双侧 BUSY
      // 无排队——papers.delete 同型；拒时零库副作用）
      if (deps.importGate?.importInFlight()) throw importSessionInFlight()
      // [回炉码 4/d1-W2/k1-W1] 主图禁删：id='__main__'=存量脉络承载锚（迁移
      // 012 存量行全集）——删除将灭主图全部节点/边（DDL 级联），特例域错误
      // 拒绝；整理路径=先把文献移至其他文件夹
      if (req.id === MAIN_GRAPH_ID) {
        throw new FoldersDomainError('CONFLICT', '主图不可删除——请先将文献移动到其他文件夹')
      }
      if (deps.lineagePending()) throw lineageSavePending()
      if (folders.findById(req.id) === null) {
        throw new FoldersDomainError('NOT_FOUND', `文件夹不存在：${req.id}`)
      }
      // [F-ALIGN-01 D4] 域删级联（INV-NEW-3）：事务内先删夹内全部文献（papers.remove
      // 的 DDL 级联链：paper_tags/annotations/notes/ai_notes/lineage_nodes→edges
      // 二跳+FTS 触发器自清）→再删夹行；确认弹窗计数面（paperCount/nodeCount/
      // edgeCount）=renderer 经 folders.list+lineage.graph(folderId) 派生，不经本通道；
      // [F-DBCAMP-01 DB-4 / 设计 §5.d②] tx 内收集夹内文件引用（listFileRefsByFolder
      // 新读法），tx 提交后逐 sha 同判定隔离（同 sha 去重单次；countBySha256>0
      // =他夹共引不动；失败 console.warn 非致命）。
      // [F-IMPORTGATE-01 已接线终态——回炉 r1-R7 登记边界清偿] importGate 互斥
      // 双侧 BUSY：gate 段=try/finally 全裹 tx→逐 sha 隔离循环（tx 后循环全程
      // 在 gate 段内——INV-133 TOCTOU 窗闭合，kind='delete' 持有期 import.service
      // 入口对称拒+workspace 三入口连带拒=票面 D-3 正向预期）；enter 置于
      // 主图/pending/findById 纯读校验后=最小侵入（拒路径不占计数，非互斥
      // 路径行为与现状逐位一致）
      let refs: Array<{ sha256: string; fileRef: string }> = []
      let paperIds: string[] = []
      // [W7a] 冻结集回调槽（对象属性载体——事务闭包内赋值不被 TS 收窄）
      const plan: { run: (() => void) | null } = { run: null }
      // [W7a 返工 F2] 删除核验=仅隔离档（historyDelete 接线在场）：常规根行为
      // 逐位不变；隔离档在事务内核对删除返回值与可验证冻结足迹后态。
      const verifyDelete = deps.historyDelete !== undefined
      const verifyFailed = (what: string): void => {
        throw new FoldersDomainError('CONFLICT', `删除结果核验失败（${what}），本次删除已整体回滚`)
      }
      deps.importGate?.enter('delete')
      try {
        deps.repos.withTransaction(() => {
          // [W7a] 冻结集=事务内第一条 DELETE 前的实读（逐篇 P 路＋主题节点＋
          // 域标签挂接＋悬浮笔记＋graph meta＋边——边界件纯读转换）
          plan.run = deps.historyDelete?.onFolderDelete(req.id) ?? null
          refs = deps.repos.papers.listFileRefsByFolder(req.id)
          paperIds = deps.repos.papers.listIdsByFolder(req.id)
          for (const id of paperIds) {
            const removedPaper = deps.repos.papers.remove(id)
            // [W7a 返工 F2] Q4 结果核验：隔离档逐篇 remove 必须 true——零变化
            // 即抛错回滚（evict/双播/IPC 成功路径全部不达）
            if (verifyDelete && removedPaper !== true) verifyFailed(`文献 ${id}`)
          }
          const removedRoot = folders.remove(req.id)
          // [W7a 返工 F2] 夹根 changes 必须=1；根行与域内可精确核对的足迹行
          // （图节点/悬浮笔记）必须确已消失——任一不满足=假成功，抛错回滚：
          // 零清史零双播零 evict（夹仍在而历史被清的审核反例在此拦截）
          if (verifyDelete && removedRoot !== 1) verifyFailed('夹根')
          if (verifyDelete) {
            if (folders.findById(req.id) !== null) verifyFailed('夹根足迹')
            if (deps.repos.lineage.listGraph().nodes.some((node) => node.folderId === req.id)) {
              verifyFailed('域内图节点足迹')
            }
            if (deps.repos.floatingNotes.listByFolder(req.id).length > 0) verifyFailed('域内悬浮笔记足迹')
          }
          // [B4 L1 D2 §5.4] 同事务清理该夹 keyed 色行名 meta 行（无孤儿残留；
          // 删事件随卷携带——对端经 graph_meta 删事件与 collections 派生清理双路闭合）
          deps.repos.lineage.removeMeta(lineTypeNamesKey(req.id))
        })
        // [W7a] 最外层成功返回→无 await 立即 evict（逐 sha count/moveToTrash 与
        // figureAssets 循环、gate.exit 之前；F1 try/catch 在边界件内置）
        plan.run?.()
        if (deps.fileStore !== undefined) {
          const seen = new Set<string>()
          for (const r of refs) {
            if (seen.has(r.sha256)) continue
            seen.add(r.sha256)
            if (deps.repos.papers.countBySha256(r.sha256) > 0) continue
            try {
              await deps.fileStore.moveToTrash(r.fileRef)
            } catch (e) {
              console.warn(
                `[folders.delete] 受管文件隔离失败（孤儿文件=既定边界）：${r.fileRef}`,
                e instanceof Error ? e.message : String(e)
              )
            }
          }
        }
        // [F-VISFB-42] 域删级联图表资产清理（INV-133 扩面挂点）：DB 行已随
        // papers FK CASCADE 消亡，此处逐篇硬删磁盘目录（可重建派生物不走
        // .trash；失败非致命 warn+照常——与文件隔离循环同构同窗）
        if (deps.figureAssets !== undefined) {
          for (const id of paperIds) {
            try {
              await deps.figureAssets.removePaperAssets(id)
            } catch (e) {
              console.warn(
                `[folders.delete] 派生图表资产清理失败（孤儿目录=既定边界）：${id}`,
                e instanceof Error ? e.message : String(e)
              )
            }
          }
        }
      } finally {
        deps.importGate?.exit('delete')
      }
      deps.sendFoldersChanged()
      deps.sendLineageChanged()
      return { ok: true as const }
    }
  }
}

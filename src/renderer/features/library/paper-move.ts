/**
 * [F-UIRES-01 批 A U4→F-STRUCTGATE-01] paper-move —— 文献移动收口（菜单移动/
 * 拖放共用链，§2.3/R12/R13）。moveFolder 既有通道（INV-88：节点随归属+同值幂等+
 * 跨图边拒）。[F-ALIGN-01 D5 2026-10-04] toFolderId 收窄 string——「移出」路径
 * 全域退役（null 移出入口消亡，INV-NEW-2）。
 *
 * ── 行为层 ──
 * - [R13 移动前先关篇] 被移动篇的阅读器签在场（任意相位：活动/非活动/关闭中/
 *   关闭失败）即拦：一次 info 提示「请先关闭该文献，再移动」，零 IPC、零列表
 *   重载、零改选；不代关、不保存、不排队不记目标；真关后由用户重新发起，
 *   届时仍走下方结构写全量检查。
 * - [F-STRUCTGATE-01] 前置保存门：首个业务动作、任何 await/IPC 之前同步只读
 *   判定 structuralWriteBlocked()（W7b 同族公式——app 门件单源，INV-91 renderer
 *   侧前置检查）。被拦=一次 info 提示「请先定稿保存，再移动文献」、零 IPC、
 *   零列表重载、零改选；不自动 flush/保存/定稿，不排队不记目标；用户经原入口
 *   显式定稿后须重新发起。main 侧 lineagePending 互斥（CONFLICT）独立兜底不动。
 * - move IPC 经 observePreparingWrite 登记在途（仅提交期；回执后即释放，
 *   完成不重放）——在途期间离夹判定按在途写处理。
 * - 成功：重载后仅当选中项仍是被移动的文献且该行已离开列表时，才清除
 *   选中与同源详情。移动期间用户新选的旁篇不受旧回执影响。
 * - 失败：拒因中文 toast（ApiClientError.message 透传/意外兜底）非静默 no-op
 * - folders.changed 计数刷新=main 侧广播既有事件（FolderNav 订阅自愈，此处零耦合）
 *
 * ── 接口层 ──
 * - export async function movePaperToFolder(paperId, toFolderId: string): Promise<void>
 *
 * ── 架构层 ── / ── 生命周期层 ── / ── 文化层 ──
 * - 本域 store 直取（library feature 内——消费方 LibraryPage/FolderNav）；
 *   feature→app 薄 import 门件（lineage-finalize-ui 先例），不反向引
 *   reader/notes/lineage 内部
 */
import { api, unwrap, ApiClientError } from '../../api/client'
import { showToast } from '../../shared/ui/Toast'
import { readerTabPresent, structuralWriteBlocked } from '../../app/structural-write-gate'
import { observePreparingWrite } from '../../shared/navigation-input'
import { useLibraryStore } from './library.store'

/** 意外异常（非 ApiClientError）时的兜底中文消息 */
const MOVE_PAPER_FAILED = '移动文献失败'

/** [R13] 先关篇门文案 */
const MOVE_TAB_OPEN = '请先关闭该文献，再移动'

/** [F-STRUCTGATE-01] 移动前置保存门文案（被拦只提示一次——不自动保存/定稿） */
const MOVE_FINALIZE_REQUIRED = '请先定稿保存，再移动文献'

export async function movePaperToFolder(paperId: string, toFolderId: string): Promise<void> {
  // [R13] 先关篇门：任何 await/IPC 之前同步判定，优先于结构写门（语义见头注）
  if (readerTabPresent(paperId)) {
    showToast(MOVE_TAB_OPEN, 'info')
    return
  }
  // [F-STRUCTGATE-01] 前置保存门：任何 await/IPC 之前同步只读现态判定
  if (structuralWriteBlocked()) {
    showToast(MOVE_FINALIZE_REQUIRED, 'info')
    return
  }
  try {
    await observePreparingWrite(unwrap(api.papers.moveFolder({ paperId, toFolderId })))
  } catch (e) {
    showToast(e instanceof ApiClientError ? e.message : MOVE_PAPER_FAILED, 'error')
    return
  }
  // 成功：列表重载后判行去留（两分支收尾——§2.3）
  await useLibraryStore.getState().load()
  const current = useLibraryStore.getState()
  if (current.selectedId === paperId && !current.papers.some((p) => p.id === paperId)) {
    current.selectPaper(null)
  }
}

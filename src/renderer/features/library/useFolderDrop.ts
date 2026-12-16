/**
 * [F-UIRES-01 批 A U4] useFolderDrop —— 左栏行拖放目标逻辑（FolderNav 拆件：
 * 组件 250 行红线）。§2.3/§2.5/R13 承接：
 * - 只有真实文件夹行能接收文献（[F-ALIGN-01 D5] DndTarget 恒为 folder）。
 *   释放时同时核对来源行和目标夹；仅响应内部 MIME
 *   （application/x-synapse-paper）——OS 文件拖入（types 含 Files）不响应；
 * - drop：busy 双重校验+moveFolder 链（收尾两分支在 paper-move）+drag 期目标
 *   消失护栏（folderId 不在现行列表→no-op+toast「目标文件夹已不存在」）；
 * - [RR1-3/k2-B2+d1-W2] 空白/原处释放=取消（§2.3 末行）：行 dragleave 即清
 *   候选——空白 drop 到达容器时 over 恒空=取消回 idle（零 IPC 零 toast）；
 *   「行消失残留位」护栏仅对 over 非空且 folderId 不在现行列表时 toast。
 */
import type { DragEvent } from 'react'
import { showToast } from '../../shared/ui/Toast'
import { useImportBusyStore } from '../../shared/import-busy.store'
import { PAPER_DRAG_MIME, useLibraryDnd, type DndTarget } from './library-dnd.store'
import { canUseLibraryRows, useLibraryStore } from './library.store'
import { movePaperToFolder } from './paper-move'
import type { Folder } from '@shared/models/folder'

/** [R13] drag 期目标消失护栏文案（§2.3） */
const DROP_TARGET_GONE = '目标文件夹已不存在'

type FolderRowDragEvent = DragEvent<HTMLButtonElement>
type NavDragEvent = DragEvent<HTMLElement>

export function useFolderDrop(folders: readonly Folder[] | null): {
  rowDragOver(e: FolderRowDragEvent, target: DndTarget): void
  /** [RR1-3] 行 dragleave：候选即清（子元素内移动不误清）——空白/原处释放=取消 */
  rowDragLeave(e: FolderRowDragEvent): void
  rowDrop(e: FolderRowDragEvent, target: DndTarget): void
  navDragOver(e: NavDragEvent): void
  navDrop(e: NavDragEvent): void
} {
  function finishDrop(target: DndTarget | null): void {
    const dnd = useLibraryDnd.getState()
    const paperId = dnd.drag?.paperId
    dnd.end()
    if (paperId === undefined || target === null || useImportBusyStore.getState().busy) return
    if (!folders?.some((f) => f.id === target.folderId)) {
      showToast(DROP_TARGET_GONE, 'info')
      return
    }
    // 拖动期间列表可能正在刷新，或源文献已移出。不能只凭拖动开始时的 ID 写入。
    const library = useLibraryStore.getState()
    if (!canUseLibraryRows(library) || !library.papers.some((paper) => paper.id === paperId)) return
    void movePaperToFolder(paperId, target.folderId)
  }

  function rowDragOver(e: FolderRowDragEvent, target: DndTarget): void {
    if (!e.dataTransfer.types.includes(PAPER_DRAG_MIME)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    useLibraryDnd.getState().setOver(target)
  }

  function rowDragLeave(e: FolderRowDragEvent): void {
    // relatedTarget 仍在行内（移入子元素）≠离开——不清候选
    const to = e.relatedTarget
    if (to instanceof Node && e.currentTarget.contains(to)) return
    useLibraryDnd.getState().setOver(null)
  }

  function rowDrop(e: FolderRowDragEvent, target: DndTarget): void {
    if (!e.dataTransfer.types.includes(PAPER_DRAG_MIME)) return
    e.preventDefault()
    e.stopPropagation()
    finishDrop(target)
  }

  function navDragOver(e: NavDragEvent): void {
    if (!e.dataTransfer.types.includes(PAPER_DRAG_MIME)) return
    e.preventDefault()
  }

  function navDrop(e: NavDragEvent): void {
    if (!e.dataTransfer.types.includes(PAPER_DRAG_MIME)) return
    e.preventDefault()
    finishDrop(useLibraryDnd.getState().over)
  }

  return { rowDragOver, rowDragLeave, rowDrop, navDragOver, navDrop }
}

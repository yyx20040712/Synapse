import type { FolderContext, FolderWork, FolderWorkRequest } from '@shared/history/folder-context'
import { ApiClientError } from '../api/client'
import { hasEnrichingPaper } from '../features/library/usePaperDetailActions'
import { lineageRegistry } from '../features/lineage/lineage-session-registry'
import { useNotesStore } from '../features/notes/notes.store'
import { useReaderStore } from '../features/reader/state/reader.store'
import { tabFlushError, tabNoteAwaitingVerify } from '../features/reader/state/reader-close-tab'
import { finalizeInFlight } from '../features/reader/state/reader-save-coordinator'
import { tabClosingFlight } from '../features/reader/state/tab-closing-gate'
import { readFolderWork } from '../shared/folder-context-client'
import { useImportBusyStore } from '../shared/import-busy.store'
import { hasUnsettledTopicFinalizeIntents } from '../shared/history/topic-finalize-intent-registry'
import { closingHistoryScope } from '../shared/history/topic-scope-boundary'
import { hasPreparingWrite, pendingInput } from '../shared/navigation-input'
import { laneDepth } from '../shared/tab-write-lane'
import { showToast } from '../shared/ui/toast-store'
import { showFolderNotice } from './FolderNavigationNotice'
import { hasPendingWrites } from './pending-writes'
import { quitUserCommandFrozen } from './quit-closing-gate'
import { hasTopicFinalizeUnknownFlight, topicFinalizeBusy } from './topic-finalize/finalize-coordinator'
import { folderVerdict, type FolderVerdict } from './topic-finalize/folder-verdict'
import { TOPIC_SWITCH_FINALIZE_BUSY } from './topic-finalize/switch-gate'
import { peekGlobalHistorySurfaceFlight } from './topic-history/global-history-surface'

/**
 * 已接收的工作不能因为页面卸载或写链暂时为空而消失。这里只读，不重试失败稿。
 * [T6.3 增强与离夹] 库域即时写按各自既有单点纳入：增强（按篇共享态单点）、
 * 拖拽导入 busy（import-busy 单点，FolderNav 之外的第二消费面）；元数据保存、
 * 标签写（含残留失败输入）、星标写与批末核实、快照导入、新建/重命名夹经各写
 * 入口登记 observePreparingWrite/pendingInput 后由上行两查承载，不再另列。
 */
export function hasPendingNavigationWork(): boolean {
  if (hasPendingWrites() || hasUnsettledTopicFinalizeIntents() || hasTopicFinalizeUnknownFlight()) return true
  if (hasPreparingWrite() || pendingInput() || closingHistoryScope() || peekGlobalHistorySurfaceFlight() !== null) return true
  if (hasEnrichingPaper() || useImportBusyStore.getState().busy) return true
  if (Object.entries(useNotesStore.getState().noteByPaper).some(([id, note]) => note.saving || tabNoteAwaitingVerify(id))) return true
  if (lineageRegistry.sessions().some(({ key }) => lineageRegistry.dragPending(key))) return true
  return useReaderStore.getState().order.some((id) =>
    laneDepth(id) > 0 || finalizeInFlight(id) || tabClosingFlight(id) !== undefined || tabFlushError(id) !== null
  )
}

function verdict(work?: FolderWork): FolderVerdict {
  return folderVerdict({
    blocked: quitUserCommandFrozen() || topicFinalizeBusy(),
    sameFolder: false,
    pending: hasPendingNavigationWork(),
    modified: lineageRegistry.sessions().some(({ data }) => data.savedOutsideHistory === true),
    work
  })
}

export function canStartNavigation(): boolean {
  if (quitUserCommandFrozen()) return false
  if (!topicFinalizeBusy()) return true
  showToast(TOPIC_SWITCH_FINALIZE_BUSY, 'info')
  return false
}

/** 跨夹和跨课题共用。来源有失败、未决或待处理的输入时交回原入口，本次不自动续切。 */
export async function checkDeparture(
  expected: FolderContext,
  target: FolderWorkRequest['target'],
  current: () => boolean,
  graph: boolean
): Promise<'enter' | 'cancelled' | 'blocked' | 'failed'> {
  let result = verdict()
  if (result === 'inspect') {
    try {
      const work = await readFolderWork({ expected, ...(target ? { target } : {}) })
      if (!current()) return 'cancelled'
      result = verdict(work)
    } catch (error) {
      if (!current()) return 'cancelled'
      showToast(error instanceof ApiClientError ? error.message : '无法核实当前文件夹的工作，请重试', 'error')
      return 'failed'
    }
  }
  if (result === 'enter') return 'enter'
  if (result === 'blocked') canStartNavigation()
  else showFolderNotice(expected.folderId, result === 'settle', graph)
  return 'blocked'
}

import type { FolderContext, FolderWork, FolderWorkRequest } from '@shared/history/folder-context'
import { ApiClientError } from '../api/client'
import { hasEnrichingPaper } from '../features/library/usePaperDetailActions'
import { lineageRegistry } from '../features/lineage/lineage-session-registry'
import { useNotesStore } from '../features/notes/notes.store'
import { useReaderStore } from '../features/reader/state/reader.store'
import { commentAwaitingVerify, tabNoteAwaitingVerify } from '../features/reader/state/reader-close-tab'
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
 * [RW4/D8 B1] hasPendingEditWork 是其中与编辑和历史有关的部分：定稿要处理的待写、
 * 失败稿、结果未知、历史意图、待输入和原稿。结构写只用它——另一篇增强、文献拖入或
 * 库中即时写在途不要求先定稿。离夹与切课题仍取全部（hasPendingNavigationWork）。
 * [T6.3 增强与离夹] 库域即时写按各自既有单点纳入：增强（按篇共享态单点）、
 * 拖拽导入 busy（import-busy 单点，FolderNav 之外的第二消费面）；元数据保存、
 * 标签写（含残留失败输入）、星标写与批末核实、快照导入、新建/重命名夹经各写
 * 入口登记 observePreparingWrite/pendingInput 后由下方的 hasPreparingWrite 与
 * pendingInput 两查承载，不再另列。
 * [F-FOLDERFLOW-01] 阅读器只补 hasPendingWrites 未含的在途与结果未知：总评在途
 * 与结果未知、原实例批注原请求未决、写链、关页与定稿在途。标注脏与总评失败已由
 * hasPendingWrites 承载；是否阻塞不读关页错误文字 tabFlushError。
 */
export function hasPendingEditWork(): boolean {
  if (hasPendingWrites() || hasUnsettledTopicFinalizeIntents() || hasTopicFinalizeUnknownFlight()) return true
  if (pendingInput() || closingHistoryScope() || peekGlobalHistorySurfaceFlight() !== null) return true
  if (Object.entries(useNotesStore.getState().noteByPaper).some(([id, note]) => note.saving || tabNoteAwaitingVerify(id))) return true
  if (lineageRegistry.sessions().some(({ key }) => lineageRegistry.dragPending(key))) return true
  return useReaderStore.getState().order.some((id) =>
    laneDepth(id) > 0 || finalizeInFlight(id) || tabClosingFlight(id) !== undefined || commentAwaitingVerify(id)
  )
}

export function hasPendingNavigationWork(): boolean {
  return hasPendingEditWork() || hasPreparingWrite() || hasEnrichingPaper() || useImportBusyStore.getState().busy
}

function verdict(work?: FolderWork): FolderVerdict {
  return folderVerdict({
    blocked: quitUserCommandFrozen() || topicFinalizeBusy(),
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
  current: () => boolean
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
  else showFolderNotice(expected.folderId, result === 'settle')
  return 'blocked'
}

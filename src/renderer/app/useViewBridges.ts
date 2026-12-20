/**
 * [F-FOLDERFLOW-01] App 只接收已核准的视图结果。选择与查篇在发布前完成，
 * 不用原生同名事件构造另一个入口。阅读器惰性挂载仍由 ReaderPage 领取锚。
 */
import { useEffect } from 'react'
import { useLibraryStore } from '../features/library/library.store'
import { bindReaderNavigation } from '../features/reader/reader-navigation'
import { isFolderViewEvent } from '../shared/folder-view-event'
import { isApprovedPaperEvent, OPEN_PAPER_EVENT } from '../shared/open-paper-bus'
import { OPEN_LINEAGE_EVENT } from '../shared/open-lineage-bus'
import { OPEN_LIBRARY_EVENT } from '../shared/open-library-bus'
import { canLeaveEditor, currentNavigationId, requestFolderNavigation } from './folder-navigation'
import type { ViewId } from './Rail'

export function useViewBridges(setView: (v: ViewId) => void): void {
  useEffect(() => bindReaderNavigation({
    requestFolderNavigation, currentNavigationId, canLeaveEditor,
    activeFolderId: () => useLibraryStore.getState().ctx?.folderId ?? null
  }), [])
  useEffect(() => {
    const toReader = (event: Event): void => { if (isApprovedPaperEvent(event)) setView('reader') }
    const toLineage = (event: Event): void => { if (isFolderViewEvent(event)) setView('lineage') }
    const toLibrary = (event: Event): void => { if (isFolderViewEvent(event)) setView('library') }
    window.addEventListener(OPEN_PAPER_EVENT, toReader)
    window.addEventListener(OPEN_LINEAGE_EVENT, toLineage)
    window.addEventListener(OPEN_LIBRARY_EVENT, toLibrary)
    return () => {
      window.removeEventListener(OPEN_PAPER_EVENT, toReader)
      window.removeEventListener(OPEN_LINEAGE_EVENT, toLineage)
      window.removeEventListener(OPEN_LIBRARY_EVENT, toLibrary)
    }
  }, [setView])
}

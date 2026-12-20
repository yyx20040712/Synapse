import { useSyncExternalStore } from 'react'
import { useFolderCatalog } from '../features/library/folder-catalog.store'
import { showToast } from '../shared/ui/toast-store'
import { TOPIC_SWITCH_FINALIZE_REQUIRED, TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH } from './topic-finalize/switch-gate'

interface Notice {
  folderId: string
  pending: boolean
}

let current: Notice | null = null
const listeners = new Set<() => void>()
function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function dismissFolderNotice(notice = current): void {
  if (!notice || notice !== current) return
  current = null
  for (const notify of listeners) notify()
}

export function showFolderNotice(folderId: string, pending: boolean, graph: boolean): void {
  current = { folderId, pending }
  for (const notify of listeners) notify()
  showToast(graph ? TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH : TOPIC_SWITCH_FINALIZE_REQUIRED, 'info')
}

/** 仅告知本次未切换；取消后不保留待执行目标。现有显式定稿仍只能从图页发起。 */
export function FolderNavigationNotice(): JSX.Element | null {
  const notice = useSyncExternalStore(subscribe, () => current)
  const name = useFolderCatalog((s) => s.folders?.find((f) => f.id === notice?.folderId)?.name)
  if (!notice) return null
  return (
    <section
      role="region"
      aria-label="文件夹切换确认"
      data-testid="folder-navigation-notice"
      className="fixed right-4 bottom-4 z-(--z-pop) max-w-sm rounded border bg-[var(--panel)] p-4 shadow-lg"
    >
      <p role="status">
        {name ? `「${name}」` : '当前文件夹'}尚未切换。
        {notice.pending
          ? '请等待正在处理的操作完成，或回到原文献或脉络图核实保存结果后再试。'
          : '当前夹仍有修改或可恢复的历史。定稿后将无法撤销或重做这些操作。'}
      </p>
      <button type="button" className="mt-2 rounded border px-3 py-1" onClick={() => dismissFolderNotice(notice)}>
        取消
      </button>
    </section>
  )
}

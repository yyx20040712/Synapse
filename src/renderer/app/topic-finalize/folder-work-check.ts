import type { FolderContext } from '@shared/history/folder-context'
import { readFolderWork } from '../../shared/folder-context-client'
import { currentRendererHistorySource, sameFolderContext } from '../../shared/history/renderer-history-source'
import { peekTopicHistorySession } from '../../shared/history/topic-history-client'
import { hasFolderHistory } from './folder-verdict'

/** D1：非零版本的双空投影可能还有重挂资格。工具栏和夹状态共用一次只读核实，
 * 不把结果交给离夹、移动或导入，也不在回包后补发用户命令。 */
interface WorkCheck {
  source: FolderContext
  version: number
  state: 'checking' | 'unavailable' | 'work' | 'empty'
}

let check: WorkCheck | null = null
const listeners = new Set<() => void>()

export function subscribeWorkCheck(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) check = null
  }
}

export function checkedWork(source: FolderContext, version: number): WorkCheck['state'] | undefined {
  if (check && sameFolderContext(source, check.source) && check.version === version) return check.state
  return undefined
}

function finish(request: WorkCheck, state: WorkCheck['state']): void {
  if (check !== request || !sameFolderContext(currentRendererHistorySource(), request.source) ||
      peekTopicHistorySession()?.projection.snapshot?.version !== request.version) return
  request.state = state
  for (const notify of listeners) notify()
}

export function checkFolderWork(source: FolderContext, version: number, retry = false): void {
  const previous = checkedWork(source, version)
  if (previous !== undefined && !(retry && previous === 'unavailable')) return
  const request: WorkCheck = { source, version, state: 'checking' }
  check = request
  if (retry) for (const notify of listeners) notify()
  void readFolderWork({ expected: source }).then(work => {
    if (work.version !== version || work.hasInFlight) finish(request, 'unavailable')
    else finish(request, hasFolderHistory(work) ? 'work' : 'empty')
  }, () => finish(request, 'unavailable'))
}

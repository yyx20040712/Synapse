/**
 * [F-FOLDERFLOW-01] 本次运行的活动夹由主进程核实。库、图只消费已经公布的范围。
 * 选择、目录通知和删夹回执串行处理；核实期间收到的点击只保留最后一次，
 * 包括点回原夹。中间回包只作为下一笔的来源，不公布、不查列表、不广播。
 */
import { ApiClientError } from '../api/client'
import { useLibraryStore } from '../features/library/library.store'
import { useWorkspaceStore } from '../features/workspaces/workspace.store'
import { subscribeQuitFreezeChanged } from '../shared/command-freeze-events'
import { resolveActiveFolderContext, selectActiveFolderContext } from '../shared/folder-context-client'
import { requestOpenLibrary } from '../shared/open-library-bus'
import { requestOpenLineage } from '../shared/open-lineage-bus'
import { showToast } from '../shared/ui/toast-store'
import { quitUserCommandFrozen } from './quit-closing-gate'
import { topicFinalizeBusy } from './topic-finalize/finalize-coordinator'
import {
  blockFolderScopeSwitchUnlessFinalized,
  blockGraphSwitchUnlessFinalized,
  TOPIC_SWITCH_FINALIZE_BUSY
} from './topic-finalize/switch-gate'
import { isWorkspaceSwitchPreparing } from './workspace-switch'
import type { FolderContext } from '@shared/history/folder-context'

/** 首核失败需用户重试。已有清单的刷新不再发起另一笔首核。 */
async function verifyInitial(): Promise<void> {
  const workspaceId = useWorkspaceStore.getState().currentId
  if (!workspaceId) return
  const lib = useLibraryStore.getState()
  lib.beginContextVerify()
  try {
    const ctx = await resolveActiveFolderContext(workspaceId)
    if (!useWorkspaceStore.getState().bindVerifiedWorkspace(ctx)) {
      lib.failContextVerify('当前课题已变化，请重新核实文件夹')
      return
    }
    // 先注入历史课题身份，再由库页首次挂载读取。
    lib.installActiveContext(ctx)
  } catch (error) {
    lib.failContextVerify(error instanceof ApiClientError ? error.message : '活动夹核实失败')
  }
}

export async function ensureActiveFolderVerified(): Promise<void> {
  if (useLibraryStore.getState().ctxState === 'idle') await verifyInitial()
}

export async function retryActiveFolderVerify(): Promise<void> {
  if (useLibraryStore.getState().ctxState === 'error') await verifyInitial()
}

type Destination =
  | { kind: 'row' | 'lineage' }
  | { kind: 'picker'; reselect(): void }
  | { kind: 'library'; paperId: string | null }

type Selection = Destination & { targetFolderId: string }

interface SelectionRun {
  next: Selection | null
  recheck: boolean
  // 离页只取消尚未交付的意图和广播；已经送达的选择仍按主进程实值结算。
  cancelled: boolean
  // 是否仍需发布列表与原意图是否取消是两件事。图页选择未回时也可能已回到库页。
  libraryVisible: boolean
}

let running: SelectionRun | null = null

export function cancelFolderNavigation(nextView?: 'library' | 'other'): void {
  if (!running) return
  running.next = null
  running.cancelled = true
  if (nextView) running.libraryVisible = nextView === 'library'
}

function commandsFrozen(): boolean {
  return quitUserCommandFrozen() || isWorkspaceSwitchPreparing() || topicFinalizeBusy()
}

/** [W6] 判据是本次已经核实的来源夹，不是上次离开图页时的缓存投影。 */
function allowed(source: FolderContext, intent: Selection): boolean {
  if (commandsFrozen()) {
    if (topicFinalizeBusy()) showToast(TOPIC_SWITCH_FINALIZE_BUSY, 'info')
    return false
  }
  if (intent.kind === 'picker') return !blockGraphSwitchUnlessFinalized(intent.targetFolderId, source.folderId)
  return !blockFolderScopeSwitchUnlessFinalized(
    { kind: 'folder', folderId: intent.targetFolderId },
    { kind: 'folder', folderId: source.folderId }
  )
}

function start(ctx: FolderContext, next: Selection | null): void {
  const run: SelectionRun = {
    next, recheck: next === null, cancelled: false,
    libraryVisible: next === null || next.kind === 'row' || next.kind === 'lineage'
  }
  running = run
  const off = subscribeQuitFreezeChanged((frozen) => {
    if (frozen) cancelFolderNavigation()
  })
  if (!next) useLibraryStore.getState().setSelectPending(ctx.folderId)
  void drain(run, ctx, off)
}

async function drain(run: SelectionRun, source: FolderContext, off: () => void): Promise<void> {
  let ctx = source
  let effect: Selection | null = null
  const lib = useLibraryStore.getState()
  try {
    while (run.recheck || run.next) {
      if (run.recheck) {
        run.recheck = false
        const checked = await resolveActiveFolderContext(source.workspaceId)
        // 结构回退不能继承原夹的进图或篇定位。
        if (checked.folderId !== ctx.folderId || checked.folderEpoch !== ctx.folderEpoch) effect = null
        ctx = checked
        continue
      }
      const intent = run.next
      run.next = null
      effect = null
      if (!intent || run.cancelled) continue
      // 原门拒绝不能废弃仍在加载的来源。若已经提交过选择，仍需公布实核结果。
      const first = useLibraryStore.getState().pendingFolderId === null
      if (!allowed(ctx, intent)) {
        if (first) return
        continue
      }
      if (first) lib.setSelectPending(intent.targetFolderId)
      const paperId = intent.kind === 'library' ? intent.paperId : null
      if (intent.targetFolderId !== ctx.folderId || paperId !== null) {
        try {
          ctx = await selectActiveFolderContext({
            kind: 'select', expected: ctx, targetFolderId: intent.targetFolderId,
            ...(paperId === null ? {} : { paperId })
          })
        } catch (error) {
          // 拒绝和回执丢失都只核现值，不重发。此时可能已有另一次合法点击。
          showToast(error instanceof ApiClientError ? error.message : '切换结果未确认，正在核实当前文件夹', 'error')
          run.recheck = true
          continue
        }
      }
      effect = intent
    }
  } catch (error) {
    lib.flagContextError(error instanceof ApiClientError ? error.message : '当前文件夹核实失败，请重试')
    return
  } finally {
    off()
    running = null
  }

  if (run.cancelled || commandsFrozen()) effect = null
  // 同步订阅者在解除等待时就要读到最终范围、偏移和选中；回库只由挂载读一次。
  lib.installActiveContext(ctx, effect?.kind === 'library' ? effect.paperId : undefined)
  const needsLoad = lib.takeDeferredLoad()
  if (effect?.kind === 'library') {
    requestOpenLibrary()
    return
  }
  if (needsLoad && run.libraryVisible) void lib.load()
  if (effect?.kind === 'lineage') requestOpenLineage()
}

/** 选夹、右键、图选择器和侧板回库使用同一选择入口。 */
export function requestFolderSelection(targetFolderId: string, destination: Destination = { kind: 'row' }): void {
  const st = useLibraryStore.getState()
  if (!st.ctx || st.ctxState !== 'ready' || st.ctxError !== null) return
  const intent = { ...destination, targetFolderId }
  if (running) {
    if (!commandsFrozen()) {
      // 只接受当前页面的新点击，原页面尚未交付的动作已由 cancel 清除。
      running.cancelled = false
      running.next = intent
    }
    return
  }
  if (targetFolderId === st.ctx.folderId && intent.kind !== 'library') {
    if (!allowed(st.ctx, intent)) return
    if (intent.kind === 'picker') intent.reselect()
    else st.reselectCurrentFolder()
    if (intent.kind === 'lineage') requestOpenLineage()
    return
  }
  start(st.ctx, intent)
}

/** 目录快照和通知不是删除证明。只重核实库，不按原删除目标抢回选择。 */
export function requestActiveFolderRecheck(): void {
  const { ctx, ctxState } = useLibraryStore.getState()
  if (!ctx || ctxState !== 'ready' || !useWorkspaceStore.getState().currentId) return
  if (running) running.recheck = true
  else start(ctx, null)
}

import { useLibraryStore } from '../features/library/library.store'
import { useWorkspaceStore } from '../features/workspaces/workspace.store'
import { showToast } from '../shared/ui/toast-store'
import { waitForFolderSelection } from './folder-navigation'
import { canStartNavigation, checkDeparture, hasPendingNavigationWork } from './folder-work'
import { confirmSwitchWriteConfirmations } from './workspace-switch-ack'

/** 创建即切与选卡共用。既有选夹已经送达时先等它公布实值，不能拿旧范围核账。 */
export async function blockWorkspaceEntry(targetId: string): Promise<boolean> {
  const selection = waitForFolderSelection()
  if (selection) await selection
  if (!canStartNavigation()) return true
  const { ctx, ctxState, ctxError } = useLibraryStore.getState()
  if (ctxState === 'error' && ctx && targetId === ctx.workspaceId) {
    // 只有真实 switch 失败且原装配无法再核实时，才会同时有旧 C 和 error 状态。
    // 此前已通过来源检查，回选原库仍须全量准备和补确认。普通重核失败保持 ready。
    return hasPendingNavigationWork()
  }
  if (ctxState !== 'ready' || !ctx || ctxError || ctx.workspaceId !== useWorkspaceStore.getState().currentId) {
    showToast('当前文件夹尚未核实，请先重新核实', 'error')
    return true
  }
  const current = (): boolean => {
    const now = useLibraryStore.getState()
    return now.ctx === ctx && now.ctxState === 'ready' && !now.ctxError && now.pendingFolderId === null &&
      ctx.workspaceId === useWorkspaceStore.getState().currentId
  }
  const result = await checkDeparture(ctx, undefined, current, false)
  return result !== 'enter' || !current() || !canStartNavigation() || hasPendingNavigationWork()
}

/** 全量保存可以刚好产生历史。补确认仍由原入口执行，哪怕补核成功也不能自动续切。 */
export async function recheckWorkspaceEntry(targetId: string): Promise<boolean> {
  if (await blockWorkspaceEntry(targetId)) return true
  return !(await confirmSwitchWriteConfirmations())
}

import { checkWorkspaceAfterFailure } from './useAppNavigation'
import { blockWorkspaceEntry, recheckWorkspaceEntry } from './workspace-entry'
import { clearAllMemoryHistoryForSwitch, prepareWorkspaceSwitch } from './workspace-switch'

/** [F-UNDOHIST-02 W6→W12-E2 02d] 目录选择和故障回选共用同一组门。
 *  prepare 注入零改动；afterSwitch 仅在 switch 成功后、reload 前执行一次。 */
export function workspaceActions(dirty: boolean, onSwitchPending?: (pending: boolean) => void) {
  return {
    dirty,
    onSwitchPending,
    prepare: prepareWorkspaceSwitch,
    gate: blockWorkspaceEntry,
    recheck: recheckWorkspaceEntry,
    afterSwitch: clearAllMemoryHistoryForSwitch,
    onSwitchFailed: checkWorkspaceAfterFailure
  }
}

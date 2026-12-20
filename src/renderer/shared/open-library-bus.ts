/**
 * [F-UIRES-03 C3] 「去文献库」的视图通知。图侧板定位时先由组合层核实夹和篇，
 * 设好查询与选中再广播。真关活动篇且没有可用同夹标签时保持原查询回库。
 * 事件不携带数据，不在 feature 之间互引 store。LibraryPage 挂载只读当前范围。
 */
import { publishFolderView } from './folder-view-event'

export const OPEN_LIBRARY_EVENT = 'synapse:open-library'

export function requestOpenLibrary(): void {
  publishFolderView(OPEN_LIBRARY_EVENT)
}

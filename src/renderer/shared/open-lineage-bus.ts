/**
 * [F-UIRES-01 R7/P-8] 「在脉络图中打开」的视图通知。FolderNav 请求进入目标夹，
 * 组合层核实并公布最终范围后才广播。LineagePage 只消费当前夹的投影，事件不携带
 * 数据、不暂存目标，不在 feature 之间互引 store。
 */
import { publishFolderView } from './folder-view-event'

export const OPEN_LINEAGE_EVENT = 'synapse:open-lineage'

export function requestOpenLineage(): void {
  publishFolderView(OPEN_LINEAGE_EVENT)
}

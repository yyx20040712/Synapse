/**
 * [T6.3-B] 协调器 submit 入口的来源核（新号登记冻结后的同步 C/session 核）。
 * 核 requireCurrent 端口、请求顶层来源与非定稿请求的 originInstance 必填
 * （正向/逆向/和解一律——缺原实例主端拒绝），不读归属实库——归属核在领域
 * 执行面/和解门分相位进行。拒绝已登记为终态（可确认），零写零发布。定稿
 * 同样核实来源，但不属于某个实例。start/ack/边界不扩来源。
 * [T6.4 去重] table=调用方本次判定的局部实读表（可缺省）：定稿队列执行
 * 传入，来源夹实读结果交随后的整栈归属核取用；submit 入口核不传。
 */
import type { ActiveFolderScope } from './active-folder-scope'
import type { TopicHistoryRequest } from '../../../shared/history/topic-contract'
import type { FolderReadTable } from './folder-history-scope'
import { isFinalizeRequest } from './topic-history-state'

/**
 * null=放行；'source-missing'=端口或来源（和解含 originInstance）缺失——生产
 * 装配缺失 fail-closed，不豁免；'source-scope-conflict'=requireCurrent 判定
 * 冲突（错代/越界/来源消失/未核实——可确认拒绝终态）。
 */
export function submitSourceRejectionReason(
  requireCurrent: ActiveFolderScope['requireCurrent'] | undefined,
  request: TopicHistoryRequest,
  table?: FolderReadTable
): string | null {
  if (requireCurrent === undefined || request.source === undefined) return 'source-missing'
  if (!isFinalizeRequest(request) && request.originInstance === undefined) return 'source-missing'
  try {
    requireCurrent(request.source, table)
  } catch {
    return 'source-scope-conflict'
  }
  return null
}

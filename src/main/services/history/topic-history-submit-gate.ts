/**
 * [T6.3-B] 协调器 submit 入口的来源核（新号登记冻结后的同步 C/session 核）。
 * 核 requireCurrent 端口、请求顶层来源与非定稿请求的 originInstance 必填
 * （正向/逆向/和解一律——缺原实例主端拒绝），不读归属实库——归属核在领域
 * 执行面/和解门分相位进行。拒绝已登记为终态（可确认），零写零发布。定稿/
 * start/ack/边界不扩来源（finalize 显式放行）。
 */
import type { FolderContext } from '../../../shared/history/folder-context'
import type { TopicHistoryRequest } from '../../../shared/history/topic-contract'
import { isFinalizeRequest } from './topic-history-state'

/**
 * null=放行；'source-missing'=端口或来源（和解含 originInstance）缺失——生产
 * 装配缺失 fail-closed，不豁免；'source-scope-conflict'=requireCurrent 判定
 * 冲突（错代/越界/来源消失/未核实——可确认拒绝终态）。
 */
export function submitSourceRejectionReason(
  requireCurrent: ((source: FolderContext) => void) | undefined,
  request: TopicHistoryRequest
): string | null {
  if (isFinalizeRequest(request)) return null
  if (requireCurrent === undefined) return 'source-missing'
  if (request.source === undefined) return 'source-missing'
  if (request.originInstance === undefined) return 'source-missing'
  try {
    requireCurrent(request.source)
  } catch {
    return 'source-scope-conflict'
  }
  return null
}

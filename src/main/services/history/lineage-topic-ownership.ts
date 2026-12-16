/**
 * [T6-A] 图历史命令实读判属共用面（scopeRejection 家族自 lineage-topic-edge 迁
 * 驻本件——同族分派不加新域）。
 *
 * scopeRejection 正逆两向共用（正向执行体与逆向结算都经它做外层终检），拒因
 * 序保留：workspace-stale → scope-conflict；[T6-A] 增声明夹存活检查
 * （repos.folders.findById——缺夹在任何业务写与 no_change 同值早退前拒绝；
 * lineage.service 行名写面不核夹存活，edge/note/行名各执行体经本层统一拦）。
 * 业务条件失败沿用全域统一 conditional-write-conflict，不新增拒因（§3 保留原
 * 错误种类）。scopeId[0]===payload.folderId 仍可能假：展示读投影把空
 * folder_id 映主图（lineage.repo.rows.ts toNode），不能作授权证据——判属一律
 * 走原始键实读，不经投影。
 *
 * ownsGraphNodes 只用于正向写前（同值早退前）：只核触及端点去重集
 * （repo.nodeBelongsToFolder——原始节点键在场、原始夹非空且相等、绑定文献
 * papers.folder_id 一致、无文献存量节点保留；删除/移夹/库外 NULL 在此判假），
 * 内部去重、短路第一不符端。逆向不经本函数：撤销/重做需恢复缺席实体（正向
 * 存在性一刀切会误拒合法恢复），逆向归属由 lineage-history-unit.service 按
 * 当前图与模拟目标图核双端。
 */
import type { TopicHistoryUnit } from '../../../shared/history/topic-contract'
import type { Repos } from '../../db/repos'

export interface LineageEdgeExecutorDeps {
  repos: Repos
  currentWorkspaceId(): string
}

/** workspace/scope 终检（拒因序保留）＋[T6-A] 声明夹存活；null=放行 */
export function scopeRejection(deps: LineageEdgeExecutorDeps, selected: TopicHistoryUnit, payload: { workspaceId: string; folderId: string }): string | null {
  if (deps.currentWorkspaceId() !== payload.workspaceId) return 'workspace-stale'
  if (selected.scopeId.length !== 1 || selected.scopeId[0] !== payload.folderId) return 'scope-conflict'
  if (deps.repos.folders.findById(payload.folderId) === null) return 'conditional-write-conflict'
  return null
}

/** [T6-A] 触及端点判属（原始键实读；内部去重短路第一不符端；仅正向写前调用） */
export function ownsGraphNodes(repos: Repos, folderId: string, nodeIds: Iterable<string>): boolean {
  const seen = new Set<string>()
  for (const id of nodeIds) {
    if (seen.has(id)) continue
    seen.add(id)
    if (!repos.lineageHistory.nodeBelongsToFolder(id, folderId)) return false
  }
  return true
}

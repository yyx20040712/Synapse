/**
 * [T6.3-B] 领域执行面的写前来源核（主端正向/逆向）。三次准入（任务起步、
 * admit 放行后、最外层事务 execute 前）共用同一判定：C（requireCurrent 端口
 * ——组合根注入的同一 ActiveFolderScope 实例）→ 归属（folder-history-scope
 * 纯归属核：scopeId 唯一、papers.folderIdOf/图夹在场、载荷与可信图键一致）
 * → 逆向原顶真实 sourceInstance 等值。拒绝理由稳定、零副作用；事务内失败走
 * TopicTransactionAbort（外层 SQLite 回滚零残留）。截止/锁判定先于本件（runner
 * 既有 rejectIfAdmissionHits/historyFault 序），history-instance-expired 原因
 * 不被本件遮蔽。结算/替换项的写后再核走 settlementSourceRejectionReason。
 * [T6.4 去重] 每次准入新建一张局部实读表：requireCurrent 实读的来源夹交随
 * 后的整栈归属核取用，同一准入内同一图夹只查库一次；任务起步、admit 放行后、
 * 事务准入互不沿用，结算面另核。
 */
import type { FolderContext } from '../../../shared/history/folder-context'
import type { ActiveFolderScope } from './active-folder-scope'
import type { TopicHistoryRequest, TopicHistoryUnit } from '../../../shared/history/topic-contract'
import { isFinalizeRequest, isForwardRequest, isReconcileRequest, type TopicSessionState } from './topic-history-state'
import {
  assertStackOwnership,
  assertUnitsOwnership,
  createFolderReadTable,
  type FolderHistoryReads
} from './folder-history-scope'
import type { PreparedTopicSettlement } from './topic-history-settlement'

/** 写前来源核端口（组合根注入；生产缺失必须拒——source-missing） */
export interface WriteSourcePorts {
  requireCurrent?: ActiveFolderScope['requireCurrent']
  folderHistoryReads?: FolderHistoryReads
}

/**
 * 领域执行面单点判定（同步零副作用）：端口或来源缺失=source-missing（生产
 * 装配缺失 fail-closed，不豁免）；requireCurrent/整栈与单元归属核冲突=
 * source-scope-conflict；逆向 originInstance 与实顶结算时登记的 sourceInstance
 * 不等=history-source-instance-conflict（实顶缺席身份保守不命中——与清除匹
 * 配器同口径，不给旧合成单元强加身份）。null=放行。
 */
export function writeGateRejectionReason(
  ports: WriteSourcePorts,
  session: TopicSessionState,
  request: TopicHistoryRequest,
  selectedUnit: TopicHistoryUnit | null
): string | null {
  // 领域执行面只收正向/逆向（和解/定稿由 enqueue 路到 commandQueue）——防御性
  // 拒绝，生产路由不会到达。
  if (isReconcileRequest(request) || isFinalizeRequest(request)) return 'domain-scope-conflict'
  if (ports.requireCurrent === undefined || request.source === undefined) {
    return 'source-missing'
  }
  const table = createFolderReadTable()
  try {
    ports.requireCurrent(request.source, table)
  } catch {
    return 'source-scope-conflict'
  }
  if (ports.folderHistoryReads === undefined) return 'source-missing'
  if (selectedUnit === null) return 'history-top-conflict'
  try {
    // [b-review] 整栈归属核先行：正向 pushForward 清 future、容量裁决摘资格
    // ——双侧或资格链混入异夹归属项时，本夹新写必须零写拒绝。
    // [T6.4 去重] 声明/选中单元自身归属（正向声明单元尚未入栈）复用整栈核的
    // 同一次读口记忆——同实体不再实读，载荷核照做；记忆不跨本次准入。
    const assertSelected = assertStackOwnership(session, request.source, ports.folderHistoryReads, table)
    assertSelected([selectedUnit])
  } catch {
    return 'source-scope-conflict'
  }
  if (!isForwardRequest(request)) {
    const declared = request.originInstance
    const registered = selectedUnit.sourceInstance
    if (registered !== undefined && declared !== registered) {
      return 'history-source-instance-conflict'
    }
  }
  return null
}

/**
 * 最外层事务内 execute 后的结算面再核：实际结算单元与全部替换项按同一归属
 * 核复核（纸/图夹期间移出、载荷混形即拒绝）→ TopicTransactionAbort 零残留
 * 回滚。同一同步段 C 不可能变化，不重复 requireCurrent。
 */
export function settlementSourceRejectionReason(
  ports: WriteSourcePorts,
  source: FolderContext | undefined,
  settled: PreparedTopicSettlement
): string | null {
  if (source === undefined || ports.folderHistoryReads === undefined) return 'source-missing'
  try {
    assertUnitsOwnership(
      source,
      [settled.settlementUnit, ...settled.dependencyById.values()],
      ports.folderHistoryReads
    )
  } catch {
    return 'source-scope-conflict'
  }
  return null
}

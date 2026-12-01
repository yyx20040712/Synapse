/**
 * [W7c/R4/R3] recovery-topic-replace —— 隔离档恢复替换专用载入端口（生产宿主
 * 经 recovery-host-ports 装配；B8/off 原同步端口与 load→onLoaded→save 顺序不
 * 变，本件不挂 registry.replace 通用方法、不挂 discardLoadedSession）。
 *
 * ── 行为层（R4 成功界线=实际 registry.replace）──
 * - 载入前捕获目标图旧 entry（身份源=entry.sessionGeneration——lane 正向 origin
 *   同源；无旧 entry=无可判旧实例，沿 R3 等值匹配保守零清，不造第二身份源）。
 * - 经原宿主 loadPayload 载入（applyRecoverySession 内 registry.replace 真实
 *   换代；载入体同步执行，其内抛错不误判：抛错后按 registry 实际 entry 引用
 *   鉴别——replace 后段（activate/工具复位）抛错不可解封旧代，按实际 entry
 *   身份收口。
 * - 真实换代鉴别=旧/新 entry 引用不等（replace 恒建新 entry；未 replace 时引
 *   用不变）→false=替换未发生（取消/过代/载入未完成）→零清双侧保持。
 * - 换代确认→单相 boundary commit（closedInstance=旧会话身份字符串形）→等待
 *   权威收口才返回 true；边界终态沿 R3.3 良性降级（同号重试/会话结束自愈），
 *   不阻塞替换——「已 replace 但回执未知」由边界客户端续同 boundaryId 查/补
 *   commit，禁止重跑整次 replace 当重试。
 * - replace 后 takeOver 失败=「已替换、槽待接管」：清除保持、槽按旧规则重试，
 *   旧历史不回装（recovery-restore-flow 原序承载）。
 *
 * ── 架构层 ── 只依赖 registry/store 读面与 W1 边界客户端；不 import scheduler。
 */
import { currentReaderHistoryWorkspaceId } from '../../shared/history/reader-history-backend'
import { peekTopicHistorySession, topicHistoryIsolationActive } from '../../shared/history/topic-history-client'
import { commitLineageScopeClosedInstance } from '../../shared/history/topic-scope-boundary'
import { lineageRegistry } from './lineage-session-registry'
import type { LineageRecoveryPayload } from '@shared/recovery/schemas'

/** 隔离载入端口签名：alive=原流程操作身份复核闭包（opSeq——过代操作静默放弃）。 */
export type RecoveryTopicReplacePort = (
  payload: LineageRecoveryPayload,
  alive: () => boolean
) => Promise<boolean>

export function createRecoveryTopicReplacePort(loadPayload: (payload: LineageRecoveryPayload) => void): RecoveryTopicReplacePort {
  return async (payload, alive) => {
    if (!alive() || !topicHistoryIsolationActive()) return false // 过代/非隔离档：不载入零清
    const folderId = payload.folderId
    // 载入前捕获旧实例身份（旧 entry 引用即换代鉴别基线）
    const oldEntry = lineageRegistry.entry(folderId)
    const oldGeneration = oldEntry?.data.sessionGeneration
    // 原同步载入体（宿主 loadPayload——loadedFolderId 绑定与 B8/off 端口同一份）；
    // 同步执行零 await 空档，其内抛错由下方引用鉴别裁定是否已换代
    try {
      loadPayload(payload)
    } catch {
      // 不外抛不提前判未替换——真实换代以 registry 引用为准（见头注）
    }
    const freshEntry = lineageRegistry.entry(folderId)
    if (freshEntry === undefined || freshEntry === oldEntry) return false // 未实际换代→零清（R4 替换失败=真 replace 前失败）
    if (oldGeneration === undefined) return true // 无旧 entry：无旧实例身份可判——等值匹配保守零清，替换本体成立
    const session = peekTopicHistorySession()
    if (session === null) return true // 未绑定 W1 会话：零受控工作免请求（R3 同 W7d 关页口径）
    // W7 返工 F5：接管与边界确认分开记录——边界终态（committed/stale/failed/
    // unconfirmed）如实落诊断日志，接管收口由恢复流程原序结算（终态沿 R3.3
    // 良性降级不阻塞——R4 语义不变：replace 已生效，清除沿同号重试自愈）。
    const boundaryOutcome = await commitLineageScopeClosedInstance({
      workspaceId: currentReaderHistoryWorkspaceId(),
      sessionGeneration: session.generation,
      folderId,
      closedInstance: String(oldGeneration)
    })
    console.info(
      `[recovery-topic-replace] 两事终态分开记录：边界确认=${boundaryOutcome.phase}` +
        `${boundaryOutcome.phase === 'committed' ? ` epoch=${boundaryOutcome.epoch} version=${boundaryOutcome.version}` : ''}` +
        `${boundaryOutcome.phase === 'failed' ? ` reason=${boundaryOutcome.reason}` : ''}；` +
        '接管收口由恢复流程原序结算（replace 已生效——R4）'
    )
    return true
  }
}

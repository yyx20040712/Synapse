/**
 * [W8/R11] 领域结算的零写事实载体（main 私有——不改 shared adapter/IPC 形状）。
 * 仅 W4 逆向领域在事务内区分实际 UPDATE 与已达端态：真写 committed 维持 reason
 * 缺省现状；零写移栈 committed 由 runner 以共享常量（topic-contract 单源）登记
 * reason。标记经结构子类型随 committed 领域结果传递，prepareSettlement 在最外层
 * 事务内转记到结算（PreparedTopicSettlement.zeroWrite）——事务成功返回后 runner
 * 才读取登记，事务回滚零登记。
 */
import type { TopicHistoryDomainResult } from '../../../shared/history/topic-contract'

/** 零写 committed 的领域结果扩展（adapter 返回值的 main 内部附加字段）。 */
export type ZeroWriteCommittedResult = Extract<TopicHistoryDomainResult, { kind: 'committed' }> & {
  /** true=零写移栈（已达端态，未执行 UPDATE）；缺席=真写（reason 缺省维持现状）。 */
  readonly zeroWrite?: true
}

/** 领域结果标记读取（专用 helper——通用协调器不检查 comment/业务正文、不以 SQL 计数猜）。 */
export function zeroWriteFactOf(result: TopicHistoryDomainResult): boolean {
  return result.kind === 'committed' && (result as ZeroWriteCommittedResult).zeroWrite === true
}

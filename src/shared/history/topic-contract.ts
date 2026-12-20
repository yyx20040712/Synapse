/**
 * W1 课题会话历史的隔离协议合约。类型只描述 main 协调器、测试领域适配器
 * 和 renderer 只读投影之间的数据面；本波不声明 IPC 通道。
 */

import type { TopicEntityDeps } from './topic-entity-deps'
import type { FolderContext } from './folder-context'

export type TopicHistoryDomain = 'reader' | 'lineage'
export type TopicHistoryDirection = 'forward' | 'undo' | 'redo'
export type TopicHistorySessionGeneration = string

export interface TopicHistoryChange {
  readonly [key: string]: unknown
}

export interface TopicHistoryUnit {
  unitId: string
  domain: TopicHistoryDomain
  scopeId: readonly string[]
  command: string
  forward: TopicHistoryChange
  inverse: {
    undo: TopicHistoryChange
    redo: TopicHistoryChange
  }
  /**
   * G/R1：单元两端引用的实体键（类型化契约单源=topic-entity-deps）。适配器
   * 在事务内重建可信值；renderer 指定值不作清除判据。
   */
  entityDeps?: TopicEntityDeps
  /**
   * G/R3：产生者来源实例身份（reader=提交请求携带的 tab instanceId、
   * lineage=图会话 sessionGeneration；两域都经请求契约必填字段传输，接线随
   * W7d/W7c 落地）。外部作用域边界只有 reader 关页一条；lineage 没有外部边界，
   * 单元来源实例仍由结算面登记，供 expire-scope 内部算法等值匹配。缺席=身份
   * 未知——expire-scope 等值匹配保守不命中，delete-entities 仍按 entityDeps 匹配。
   */
  sourceInstance?: string
}

export interface TopicHistoryForwardRequest {
  requestId: number
  unit: TopicHistoryUnit
  /**
   * W7d/W7c/R3-补编：意图创建时绑定的来源实例身份（reader=TabState.instanceId、
   * lineage=图会话 sessionGeneration 的字符串形）。main 结算面据此登记单元
   * sourceInstance，admit/事务终检据此拒绝已截止实例的迟到意图——renderer 声明
   * 的单元字段不作清除判据。strict schema 在两域正向成员均必填拒绝缺省；TS 侧
   * 可选=非产品合成夹具不强制契约硬迁（生产构造点两域均必填）。
   */
  /** W7d/R3-补编：来源实例身份必填（TS 生产请求同样必带；缺省主端拒绝）。 */
  originInstance: string
  /**
   * [T6.3-B] 写前来源核的活动夹上下文（意图创建时绑定的已核实 C；strict
   * schema 顶层必填拒绝缺省，混入 reconcile 载荷同样拒绝）。main 在入口登记
   * 冻结后同步核 C（错代/越界=可确认拒绝终态），领域接纳前后与最外事务再核；
   * cloneRequest 随冻结载荷深拷贝，canonical 等值区分来源。TS 生产请求必带
   * ——主端缺失按 source-missing 拒绝，不为旧调用兼容。
   */
  source: FolderContext
}

export interface TopicHistoryReverseRequest {
  requestId: number
  direction: 'undo' | 'redo'
  expectedUnitId: string
  expectedHistoryVersion: number
  /** W7d/R3-补编：同正向——提交该逆向意图的来源实例身份（TS 生产请求必带）。 */
  originInstance: string
  /**
   * [T6.3-B] 同正向顶层来源 C（strict 必填；TS 生产请求必带）。逆向在原
   * commandQueue 选真实顶/版本后，main 另核实顶真实 sourceInstance 与
   * originInstance 等值。
   */
  source: FolderContext
}

/** W4 局部文本撤销的和解命令：零 SQL 写，结算本体在协调器栈内执行。
 *  W9①：目标分型扩总评——annotationId（批注目标）与 noteId（总评目标）恰居其
 *  一（IPC strict 按 noteSchema/annotationSchema 分成员拒绝混填/缺填）。 */
export interface TopicHistoryReconcileRequest {
  requestId: number
  /**
   * [T6.3-B] 和解补必填来源实例身份（同正向信封口径——跨实例不得移除、改指
   * 或重挂原件；strict schema 与 TS 生产请求均必填）。
   */
  originInstance: string
  /**
   * [T6.3-B] 请求顶层来源 C（strict 必填；不在 reconcile 载荷内——载荷的
   * source 字段仍是 local-undo/local-redo 方向来源）。commandQueue 结算前核
   * C、原件实例、scope/课题/篇/目标类型和 ID 归属。
   */
  source: FolderContext
  reconcile: {
    kind: 'text-local-reconcile'
    workspaceId: string
    paperId: string
    annotationId?: string
    noteId?: string
    relatedUnitId: string
    source: 'local-undo' | 'local-redo'
    actualEndRow: unknown
    expectedHistoryVersion: number
    /** 重挂（裁决 5）：完全抵消响应返回的锚与原载荷由 renderer 原样回传。 */
    remount?: {
      anchor: { side: 'past'; predecessorUnitId: string | null }
      unit: TopicHistoryUnit
    }
  }
}

/**
 * [W5 / T6.4] 定稿当前文件夹：核实来源独占后同时结束两侧历史，零业务写。
 * 不是单篇操作，不带实例；后续选夹是独立请求，不在定稿中指定目标。
 */
export interface TopicHistoryFinalizeRequest {
  requestId: number
  source: FolderContext
  finalize: {
    kind: 'finalize-folder'
    expectedHistoryVersion: number
  }
}

export type TopicHistoryRequest =
  | TopicHistoryForwardRequest
  | TopicHistoryReverseRequest
  | TopicHistoryReconcileRequest
  | TopicHistoryFinalizeRequest

export type TopicHistoryRequestStatus =
  | 'unknown'
  | 'accepted'
  | 'executing'
  | 'committed'
  | 'no_change'
  | 'rejected'
  | 'failed'
  | 'cancelled'
  | 'stale'

/**
 * [W8/R11 主控裁决] 零写移栈 committed 的 reason 标记（共享常量单源）。committed
 * 响应的 reason 取值域：main 真写（事务内有实际 UPDATE/INSERT/DELETE）维持缺省
 * 不携带；零写移栈（W4 逆向目标端态已达，零 SQL 写、仅移栈记账）恒携带本标记；
 * noop 走 'empty'/'unchanged'（domain result 既有取值）；rejected/failed 携带各自
 * 原因词。renderer 定位判读＝「committed 且 reason 无本标记」——有实际业务写才
 * 定位（wave-plan:37「取消、零写或失败都不触发定位」；判读与标记消费见
 * renderer topic-reader-reverse-result.isLocateEligibleCommit）。W4 零写移栈的
 * 移栈/版本/载荷行为不变（ADR-0034 决策 10 增补段申报此协议语义扩展）。
 */
export const TOPIC_HISTORY_COMMITTED_ZERO_WRITE = 'zero-write-settled'

export type TopicHistoryResponseStatus = Extract<
  TopicHistoryRequestStatus,
  'committed' | 'no_change' | 'rejected' | 'failed' | 'cancelled' | 'stale'
>

export interface TopicHistoryResponse {
  generation: TopicHistorySessionGeneration
  requestId: number
  status: TopicHistoryResponseStatus
  /** 取值域见 TOPIC_HISTORY_COMMITTED_ZERO_WRITE 注释（committed 两分支的区分标记）。 */
  reason?: string
  /** 已提交且移栈成功后的权威版本；提交时发布异常也保留该版本。 */
  settledUnit?: TopicHistoryUnit
  committedVersion?: number
  /** 入口拒绝，没有替该 ID 登记终态。 */
  unrecorded?: true
  /** W4 和解命令的栈内结算结果；零变化时缺席。 */
  reconcile?: TopicHistoryReconcileOutcome
  currentGeneration: TopicHistorySessionGeneration
  currentVersion: number
}

/** W4 和解结算结果：removed=完全抵消移栈（携带重挂锚），repointed=部分抵消改指。 */
export interface TopicHistoryReconcileOutcome {
  outcome: 'removed' | 'unchanged' | 'repointed' | 'remounted'
  removedAnchor?: { side: 'past'; predecessorUnitId: string | null }
  removedUnit?: TopicHistoryUnit
  repointedUnit?: TopicHistoryUnit
  remountedUnit?: TopicHistoryUnit
}

/**
 * W4 局部文本和解的标准化判定（裁决 1）：比较判定在 reader 域端口实现，
 * 协调器不 import 领域实现，只接收判定并执行栈结算。
 */
export type TextLocalReconcileSource = 'local-undo' | 'local-redo'
export type TextLocalReconcileJudgement =
  | { kind: 'unit-before' }
  | { kind: 'unit-after' }
  | { kind: 'repointed'; unit: TopicHistoryUnit }
  | { kind: 'unrelated' }
export type TextLocalReconcileJudge = (input: {
  relatedUnit: TopicHistoryUnit
  actualEndRow: unknown
  source: TextLocalReconcileSource
}) => TextLocalReconcileJudgement

export interface TopicHistoryRequestSnapshot {
  requestId: number
  /** 被查询的请求所属代际；已回收或未登记仍返回原代际。 */
  generation: TopicHistorySessionGeneration
  status: TopicHistoryRequestStatus
  reason?: string
  committedVersion?: number
  unrecorded?: true
  currentGeneration: TopicHistorySessionGeneration
  currentVersion: number
}

export interface TopicHistorySnapshot {
  status: 'active' | 'stale'
  generation: TopicHistorySessionGeneration
  version: number
  past: readonly TopicHistoryUnit[]
  future: readonly TopicHistoryUnit[]
  currentGeneration: TopicHistorySessionGeneration
  currentVersion: number
}

export interface TopicHistoryEvent {
  generation: TopicHistorySessionGeneration
  version: number
  past: readonly TopicHistoryUnit[]
  future: readonly TopicHistoryUnit[]
}

export interface TopicHistoryDomainInput {
  sessionGeneration: TopicHistorySessionGeneration
  requestId: number
  direction: TopicHistoryDirection
  command: string
  unitId: string | null
  selectedUnit: TopicHistoryUnit | null
  unit: TopicHistoryChange | null
  expectedHistoryVersion: number
  /** 同域同 scope 的两侧现有单元；依赖重映射必须从这里按 ID 选择。 */
  relatedUnits: readonly TopicHistoryUnit[]
}

export interface TopicHistoryActualWrite {
  unitId: string
  domain: TopicHistoryDomain
  change: TopicHistoryChange
}

/** SQLite 成功写入后由领域适配器返回的实际回显和用它准备好的结算单元。 */
export interface TopicHistoryCommittedWrite {
  actualWrite: TopicHistoryActualWrite
  settlementUnit: TopicHistoryUnit
  /** 事务内准备的完整替换单元；ID 必须命中 relatedUnits 且仍在两侧栈中。 */
  dependencyUnits?: readonly TopicHistoryUnit[]
}

export type TopicHistoryDomainResult =
  | { kind: 'committed'; committedWrite: TopicHistoryCommittedWrite }
  | { kind: 'noop'; reason: 'empty' | 'unchanged' }
  | { kind: 'rejected'; reason: string }
  | { kind: 'failed'; rolledBack: boolean; reason: string; message: string }

/** admit 等待领域队列；execute 在协调器提供的最外层同步事务中读写。 */
export interface TopicHistoryDomainAdapter {
  admit(request: TopicHistoryRequest): Promise<void>
  execute(input: TopicHistoryDomainInput): TopicHistoryDomainResult
  /**
   * W7 返工 F6：合成测试夹具豁免口（显式 opt-in——生产 reader/lineage 适配器
   * 恒不设）。非豁免适配器的正向结算单元/依赖替换单元必须携带事务内重建的
   * 可信 entityDeps，缺席即 fail-closed 拒绝（trusted-deps-missing，零残留
   * 回滚）；豁免=既有非产品夹具（手工造单元不硬迁契约）不受此检约束。
   */
  trustedDepsExempt?: true
}

export interface TopicHistoryTransactionPort {
  withTransaction<T>(fn: () => T): T
}

/** 冻结请求与栈内单元，防止调用方在等待领域队列时改写冻结内容。 */
export function freezeTopicHistoryUnit(unit: TopicHistoryUnit): TopicHistoryUnit {
  const freezeValue = (value: unknown): void => {
    if (Array.isArray(value)) {
      Object.freeze(value)
      value.forEach(freezeValue)
      return
    }
    if (value === null || typeof value !== 'object') return
    Object.freeze(value)
    Object.values(value).forEach(freezeValue)
  }
  freezeValue(unit.scopeId)
  freezeValue(unit.entityDeps)
  freezeValue(unit.forward)
  freezeValue(unit.inverse)
  return Object.freeze(unit)
}

export function isSameTopicHistoryRequest(
  left: TopicHistoryRequest,
  right: TopicHistoryRequest
): boolean {
  return canonicalTopicHistoryJson(left) === canonicalTopicHistoryJson(right)
}

/** W5 重挂资格核实：单元按规范化 JSON 全等比较（冻结载荷不被旧引用混淆）。 */
export function isSameTopicHistoryUnit(
  left: TopicHistoryUnit,
  right: TopicHistoryUnit
): boolean {
  return canonicalTopicHistoryJson(left) === canonicalTopicHistoryJson(right)
}

function canonicalTopicHistoryJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalTopicHistoryJson).join(',')}]`
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  const record = value as Record<string, unknown>
  const keys = Object.keys(record).sort()
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${canonicalTopicHistoryJson(record[key])}`)
    .join(',')}}`
}

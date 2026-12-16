/**
 * 写入轮次起点与逐身份失败序号（L3b-r3）。
 *
 * 区分「一次操作内的多次检查」与「后一次用户重试」。课题定稿与本篇显式保存
 * 会出具成功结论并清账，是严格轮：严格轮内某篇的实际写失败或核实未决按原身份
 * 记入失败序号；此后同轮收口不再为该篇派发，也不因稍后状态转净而报成功
 * （V04：本轮发生失败不能在同一轮悄悄重试并清史）。后一次独立操作取新起点，
 * 此前的失败不计入，重试才可成功。
 *
 * ── 起点取值时点 ──
 * - 课题定稿：通过入口门、排除待核实定稿后，在 capturing、发布忙态和第一次
 *   await 之前同步取（首个异步窗口内落定的失败同样属于本轮）。
 * - 显式保存：准入后、通知与第一次等待之前。
 * - 直接调用未传起点：收口入口取默认轮。默认轮起点=当前序号且非严格——退出、
 *   普通卸载、关页、切换各自的重试语义不变。
 *
 * ── 判据 ──
 * failedThisRound(lastFailure, cut) 即 lastFailure > cut。它是单个参与者的
 * 本轮判据，不能代替已有修订、权威版本和在途检查。失败按原身份记录（课题、
 * 篇、打开实例——没有实例留空段，不编造身份）；本轮判据按篇：同篇任一身份在
 * 本轮实际失败，同轮后续收口即不再为该篇派发。
 *
 * ── 在途严格轮 ──
 * 严格轮自取起点到出具结论之间登记为在途。轮开始前已被接纳、轮内才轮到执行
 * 且不携带起点的写（排队中的后稿、到期的防抖写）在派发前按在途严格轮复查，
 * 同轮已失败的篇同样不再派发；携带起点的写只按所传起点判定。
 *
 * ── 架构层 ──
 * 驻 renderer/shared：notes（记失败、派发前复查）、reader（起点透传、显式
 * 保存取起点）与课题定稿组合根（取起点、合并身份、末次检查）共用，各 feature
 * 域不互引。纯模块级状态，无 React/window.api 依赖。
 */

/** 一次写的身份：课题、篇与接纳刻冻结的打开实例。 */
export interface WriteIdentity {
  workspaceId: string
  paperId: string
  /** 打开实例；缺席留空段（没有实例不得编造身份）。 */
  instanceId: string | undefined
}

export function writeIdentityKey(identity: WriteIdentity): string {
  return `${identity.workspaceId}\u0000${identity.paperId}\u0000${identity.instanceId ?? ''}`
}

export interface WriteRound {
  /** 起点序号：此后记录的失败属于本轮。 */
  readonly cut: number
  /** 严格轮=出具成功结论的操作（课题定稿、显式保存）；默认轮恒 false。 */
  readonly strict: boolean
  /** 本轮涉及身份（键→篇）；末次检查逐身份遍历，不只看最新 pending。 */
  readonly identities: ReadonlyMap<string, string>
}

let failureSeq = 0
const lastFailure = new Map<string, { paperId: string; seq: number }>()
const activeRounds: WriteRound[] = []

/** 单个参与者的本轮判据；不能代替已有修订、权威版本和在途检查。 */
export const failedThisRound = (lastFailure: number, cut: number): boolean => lastFailure > cut

function toIdentityMap(identities: Iterable<WriteIdentity>): Map<string, string> {
  const map = new Map<string, string>()
  for (const identity of identities) map.set(writeIdentityKey(identity), identity.paperId)
  return map
}

/** 默认轮（收口入口未传起点时取）：起点=当前序号，非严格。 */
export function takeWriteRound(): WriteRound {
  return { cut: failureSeq, strict: false, identities: new Map() }
}

/** 严格轮起点：操作协调器在第一次异步之前调用并传入涉及身份；登记为在途。 */
export function beginStrictWriteRound(identities: Iterable<WriteIdentity> = []): WriteRound {
  const round: WriteRound = { cut: failureSeq, strict: true, identities: toIdentityMap(identities) }
  activeRounds.push(round)
  return round
}

/** 严格轮出具结论后注销（结论已定，其后落定的失败不归本轮）。 */
export function endWriteRound(round: WriteRound): void {
  const index = activeRounds.indexOf(round)
  if (index >= 0) activeRounds.splice(index, 1)
}

/**
 * 与稍后捕获的身份合并：起点不变，身份并入同一轮对象（在途登记项不替换，
 * 调用方持有的起点引用始终有效）。
 */
export function mergeWriteRoundIdentities(round: WriteRound, identities: Iterable<WriteIdentity>): void {
  // 轮对象只由 beginStrictWriteRound 构造，identities 即其可变映射的只读视图
  const map = round.identities as Map<string, string>
  for (const identity of identities) map.set(writeIdentityKey(identity), identity.paperId)
}

/** 该篇最新的在途严格轮（无在途严格轮=undefined）。 */
export function activeStrictWriteRound(paperId: string): WriteRound | undefined {
  for (let index = activeRounds.length - 1; index >= 0; index -= 1) {
    const round = activeRounds[index]
    if (round !== undefined && [...round.identities.values()].includes(paperId)) return round
  }
  return undefined
}

/** 实际写失败或核实未决：先按原身份记失败，再由调用方发布、释放。 */
export function recordWriteFailure(identity: WriteIdentity): void {
  failureSeq += 1
  lastFailure.set(writeIdentityKey(identity), { paperId: identity.paperId, seq: failureSeq })
}

/** 该篇最近一次实际失败的序号（任意身份；无=0）。 */
function lastFailureOf(paperId: string): number {
  let seq = 0
  for (const failure of lastFailure.values()) {
    if (failure.paperId === paperId && failure.seq > seq) seq = failure.seq
  }
  return seq
}

/**
 * 派发前复查：该篇在本轮已实际失败=true。传入的起点原样生效（默认轮非严格
 * ——直接收口调用不受在途严格轮牵动）；未传起点的写（轮开始前已接纳、轮内才
 * 轮到执行的排队后稿与到期防抖写）按该篇在途的严格轮复查。
 */
export function writeFailedInRound(round: WriteRound | undefined, paperId: string): boolean {
  const effective = round ?? activeStrictWriteRound(paperId)
  if (effective === undefined || !effective.strict) return false
  return failedThisRound(lastFailureOf(paperId), effective.cut)
}

/**
 * 末次检查：本轮涉及篇中实际失败过的篇。按原身份遍历本轮身份，并覆盖同篇
 * 其他身份在本轮的失败（等待中换实例的迟到失败不漏记）。
 */
export function papersFailedInRound(round: WriteRound | undefined): ReadonlySet<string> {
  const papers = new Set<string>()
  if (round === undefined || !round.strict) return papers
  const involved = new Set(round.identities.values())
  for (const paperId of involved) {
    if (failedThisRound(lastFailureOf(paperId), round.cut)) papers.add(paperId)
  }
  return papers
}

/** 测试隔离锚（生产代码不调用）：清失败序号与在途轮。 */
export function resetWriteRoundsForTests(): void {
  failureSeq = 0
  lastFailure.clear()
  activeRounds.length = 0
}

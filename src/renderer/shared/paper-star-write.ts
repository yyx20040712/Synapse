/**
 * [W10-S0] paper-star-write —— 同篇星标意图与结算（renderer 内部薄写件）。两个原 IPC 直写
 * 入口（库=paper-star.ts、图=lineage-paper-star.ts）收口至此单点：词法捕获 K（课题会话＋
 * paperId）／修订 r（每意图单调）／来源与原显示；底层 papers.setStarred 仍是明确设值非
 * toggle，每动作一次同步起步派发。结算规则（w10-impl-plan §2 星标行）：目标推导以同键最近
 * 乐观值优先——新手势 requested 与其相同且该值仍被某来源显示=未重渲染旧 props 连续算出相同
 * 目标，反转为 !lastTarget，否则采用 requested；旧 r 的成功/失败不直接落值，失败一律经原来源
 * toast（已锁合同），不把后来成功改报失败；最新 r 明确失败且来源准入→回滚原显示（NOT_FOUND
 * 不插回行/节点；图换代/键失效回执丢回写）；多笔相交或传输结果未知→等本键已派发写全部有
 * 结论后以 library.detail 核实并按来源准入采用权威值，新点击使核实失效，读失败不确认猜值、
 * 不循环重试。课题会话标识=已发布 workspaceId（workspace.store 注入单点=reader-history-
 * backend），未发布时=本窗口短生命周期令牌（不作任一课题通配符；发布后旧键写按键失效丢弃，
 * 不重绑定为新课题写）。出口=submitPaperStarIntent／subscribePaperStarWrites（带类型的本窗
 * 按键通知——SL/SG 投影适配器的采用/失效信号；本片不安装接收器）。
 */
import { api, unwrap, ApiClientError } from '../api/client'
import { currentReaderHistoryWorkspaceId } from './history/reader-history-backend'
import { observePreparingWrite } from './navigation-input'
export type PaperStarOrigin = 'library' | 'lineage'
/** 带类型的本窗按键通知（SL/SG 投影适配器的采用/失效信号）。kind：intent=手势起步、
 *  settled=回执结算（outcome：confirmed=最新 r 成功确认／rolled-back=明确失败回滚原
 *  显示／dropped=非最新 r 或键失效）、adopted=批末核实采用权威值、unverified=读失败。
 *  origin 仅 intent/settled 携带发起来源；starred 仅 intent/settled/adopted 携带该次值 */
export interface PaperStarWriteEvent {
  kind: 'intent' | 'settled' | 'adopted' | 'unverified'
  paperId: string
  workspace: string
  /** 发起序（每键每意图单调递增） */
  r: number
  origin?: PaperStarOrigin
  starred?: boolean
  outcome?: 'confirmed' | 'rolled-back' | 'dropped'
}
/** 来源面：显示读取／回写准入（行在场或图会话身份未变；false=丢弃回写）／回写／
 *  原错误提示（每来源保留原即时翻转与 toast 面）。id=同键登记标识（library 恒一；
 *  图按 folder:node——多图同篇并存）；displayed=此刻显示值（行/节点缺席=undefined） */
export interface PaperStarSource {
  readonly id: string
  readonly origin: PaperStarOrigin
  displayed(): boolean | undefined
  admits(value: boolean | undefined): boolean
  apply(value: boolean | undefined): void
  notifyFailure(message: string): void
}
/** 手势输入：requested=调用面按其显示快照推导的目标；prev=手势捕获的原显示（图旧值
 *  可为 undefined——回滚恢复缺席态）；flip=原即时翻转（同步——保留每来源乐观先行语义） */
interface StarInput {
  paperId: string
  requested: boolean
  prev: boolean | undefined
  source: PaperStarSource
  flip(target: boolean): void
}
/** 每键结算态：rev=发起序；inflight/batch=在途与本轮未核实窗口派发数（批末判相交）；
 *  unknownOutcome=传输结果未知（非 ApiClientError）→批末强制核实 */
interface KeyState {
  workspace: string
  rev: number
  lastTarget: boolean | undefined
  sources: PaperStarSource[]
  inflight: number
  batch: number
  unknownOutcome: boolean
}
/** 意外异常（非 ApiClientError=传输结果未知）时的兜底中文消息 */
const STAR_FAILED = '星标操作失败'
/** 初载课题名未发布时的本窗口短生命周期令牌（不作任一课题的通配符） */
const SESSION_TOKEN = `win:${Math.random().toString(36).slice(2)}`
const keys = new Map<string, KeyState>()
const listeners = new Set<(e: PaperStarWriteEvent) => void>()
/** 课题会话标识：已发布 workspaceId 优先（workspace.store 注入单点），未发布=窗口令牌 */
const workspaceOf = (): string => currentReaderHistoryWorkspaceId() || SESSION_TOKEN
const emit = (e: PaperStarWriteEvent): void => { for (const cb of listeners) cb(e) }
/** 带类型的本窗按键通知订阅（SL/SG 投影适配器安装点——返回退订函数） */
export function subscribePaperStarWrites(cb: (e: PaperStarWriteEvent) => void): () => void {
  listeners.add(cb)
  return () => { listeners.delete(cb) }
}

/**
 * 星标手势结算入口（同步段：目标推导→原即时翻转→一次起步派发）。
 * [T6.3 增强与离夹] 起步写与批末核实各经 observePreparingWrite 登记离夹在途
 * （R14：星标即时写在途与既有批末 verifyByDetail 结束前不换夹；结算/回执
 * 语义零变——同步段先行次序保持，错误按原入口传播）。
 */
export function submitPaperStarIntent(input: StarInput): Promise<void> {
  return observePreparingWrite(submitStarIntent(input))
}

async function submitStarIntent(input: StarInput): Promise<void> {
  const workspace = workspaceOf()
  const k = `${workspace}\u0000${input.paperId}`
  let st = keys.get(k)
  if (st === undefined) {
    st = { workspace, rev: 0, lastTarget: undefined, sources: [], inflight: 0, batch: 0, unknownOutcome: false }
    keys.set(k, st)
  }
  // 目标推导：同键最近乐观值仍被某来源显示且 requested 与其相同=旧 props 连续同目标→反转
  const target =
    st.lastTarget !== undefined && input.requested === st.lastTarget && st.sources.some((s) => s.displayed() === st.lastTarget)
      ? !st.lastTarget
      : input.requested
  if (!st.sources.some((s) => s.id === input.source.id)) st.sources.push(input.source)
  const r = ++st.rev
  st.lastTarget = target
  st.inflight += 1
  st.batch += 1
  input.flip(target)
  emit({ kind: 'intent', paperId: input.paperId, workspace, r, origin: input.source.origin, starred: target })
  try {
    await unwrap(api.papers.setStarred({ paperId: input.paperId, starred: target }))
    settle(st, input, r, target, true, true, '')
  } catch (e) {
    const definite = e instanceof ApiClientError
    settle(st, input, r, target, false, definite, definite ? e.message : STAR_FAILED)
  }
}

/** 回执结算：旧 r 成功/失败不直接落值；失败一律按原 toast；最新 r 明确失败且准入→回滚原显示 */
function settle(st: KeyState, input: StarInput, r: number, target: boolean, ok: boolean, definite: boolean, message: string): void {
  st.inflight -= 1
  const staleKey = st.workspace !== workspaceOf()
  const latest = r === st.rev
  let outcome: PaperStarWriteEvent['outcome'] = 'dropped'
  if (!ok) {
    input.source.notifyFailure(message)
    if (!definite) st.unknownOutcome = true
    if (definite && latest && !staleKey && input.source.admits(input.prev)) {
      input.source.apply(input.prev)
      outcome = 'rolled-back'
    }
  } else if (latest && !staleKey) {
    outcome = 'confirmed'
  }
  emit({ kind: 'settled', paperId: input.paperId, workspace: st.workspace, r, origin: input.source.origin, starred: target, outcome })
  if (st.inflight === 0) finalizeBatch(st, input.paperId)
}

/** 批末结算：单笔明确结算已在 settle 落定=零重读；多笔相交或结果未知→等结论后核实 */
function finalizeBatch(st: KeyState, paperId: string): void {
  const { batch: count, unknownOutcome: unknown } = st
  st.batch = 0
  st.unknownOutcome = false
  if (count === 0 || st.workspace !== workspaceOf()) return
  if (count === 1 && !unknown) return
  void observePreparingWrite(verifyByDetail(st, paperId))
}

/** 相交/未知批末核实：读 isStarred 权威值按来源准入采用；新点击使读失效；读失败不确认猜值不重试 */
async function verifyByDetail(st: KeyState, paperId: string): Promise<void> {
  const atRev = st.rev
  try {
    const detail = await unwrap(api.library.detail({ paperId }))
    if (st.rev !== atRev || st.workspace !== workspaceOf()) return
    for (const s of st.sources) if (s.admits(detail.isStarred)) s.apply(detail.isStarred)
    emit({ kind: 'adopted', paperId, workspace: st.workspace, r: st.rev, starred: detail.isStarred })
  } catch {
    emit({ kind: 'unverified', paperId, workspace: st.workspace, r: st.rev })
  }
}

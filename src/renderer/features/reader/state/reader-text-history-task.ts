/**
 * [B4-A 回炉 R5/三 A；F-SLIMB4A-01 拆件] reader-text-history-task —— 文本 history
 * 命令的复合链任务组成件（自 reader-text-controller 外抽 2026-11-25；拆件切面=
 * 复合链任务与代际校验胶水：条目 peek、预 flush 捕获、入链任务体三件；命令步的
 * 状态机〔延后单元/在途抑制账/回执结算〕留驻控制器）。
 *
 * ── 行为层 ──
 * - peekTextCommand：history 命令的目标项（按方向 peek；空栈 null）——反向写目标值
 *   与回执结算闭包成对携带（条目身份随命令持有到回执）。
 * - captureTextPreflush：history 命令起步时的预 flush 捕获（文本层 step 与操作层
 *   flushPendingRaw 共用）——起步时点同步读取，run=链任务体内直调的裸预 flush 体。
 * - enqueueTextHistoryTask：复合链任务——起步即入链占位；任务体内代际校验→预 flush
 *   →反向写，只调裸写体。
 *   （总述=reader-text-controller 头注「文本 undo/redo」「history 写=链任务」两段；
 *   本件只承载其组成件，语义不变。）
 *
 * ── 接口层 ──
 * - export interface TextHistoryCommand / TextPreflushInput / TextHistoryTaskArgs /
 *   TextPreflightStart（re-export 自 model）/ TextPreflushBuildArgs（迁驻 model）
 * - export function peekTextCommand / buildTextPreflushInput / captureTextPreflush /
 *   enqueueTextHistoryTask
 *
 * ── 架构层 ──
 * - 纯函数件：不持控制器状态——起步时刻的值/在途写快照与裸写体端口经入参显式传入
 *   （控制器同步读取自身状态后调用，读取时点与原内联实现同刻）。只 import
 *   reader-text-history/tab-write-lane 与 model 类型件；不 import controller 运行时
 *   （零环）。
 */
import {
  peekTextRedo,
  peekTextUndo,
  settleTextRedo,
  settleTextUndo,
  type TextTargetKey
} from './reader-text-history'
import { enqueueTabTask } from '../../../shared/tab-write-lane'
import { currentReaderAuthorityEpoch } from '../../../shared/history/reader-history-backend'
import {
  normalizeTextRawWriteResult,
  type TextPreflightStart,
  type TextPreflushBuildArgs,
  type TextRawWriteEcho,
  type TextRawWriteResult,
  type TextSaveState,
  type TextHistoryCommandContext,
  type RawWriteStartTicket
} from './reader-text-controller-model'
export type { TextPreflightStart } from './reader-text-controller-model'

/** 一次文本 history 命令：expected=反向写目标值；settle=成功回执结算（按条目身份，
 *  pending=在途窗内闭合单元的 before 值） */
export interface TextHistoryCommand {
  expected: string
  settle(base: string, pending: string[]): void
}

/** history 命令的目标项（按方向 peek；空栈 null）：反向写目标值与回执结算
 *  闭包成对携带（条目身份随命令持有到回执） */
export function peekTextCommand(target: TextTargetKey, direction: 'undo' | 'redo'): TextHistoryCommand | null {
  if (direction === 'undo') {
    const entry = peekTextUndo(target)
    if (entry === null) return null
    return {
      expected: entry.before,
      settle: (base, pending) => settleTextUndo(target, entry, base, pending)
    }
  }
  const entry = peekTextRedo(target)
  if (entry === null) return null
  return {
    expected: entry.after,
    settle: (base, pending) => settleTextRedo(target, entry, base, pending)
  }
}

/** 预 flush 捕获的起步快照（控制器状态→本件显式入参；读取时点=命令起步） */
export interface TextPreflushInput {
  /** 起步时刻的在途普通写（null=无在途） */
  inflight: Promise<TextSaveState> | null
  /** 起步时刻的显示值与已知落库值 */
  value: string
  lastSaved: string | null
  /** 在途且有待写值时重挂空闲计时（控制器 TextUnitMachine.schedule） */
  reschedule(): void
  /** 裸预 flush 写体（TextControllerPorts.persistRaw——链任务体内直调）；
   *  [回炉 B1] rawStart=起步票据（载荷/结算按准入刻凭据） */
  persistRaw(value: string, commandContext?: TextHistoryCommandContext, rawStart?: RawWriteStartTicket): Promise<TextRawWriteResult>
  /** [回炉 B1] 命令准入同步段捕获的起步快照（缺席=轮到时捕获的旧路径——兼容
   *  未随命令入队的新挂载宿主）；载荷/序号/代际一律取自快照而非轮到时状态 */
  start?: TextPreflightStart
  /** history 命令上下文；普通独立 preflush 可缺席 */
  commandContext?: TextHistoryCommandContext
  /** 预 flush 写结果结算（控制器 settleWrite——账面照记） */
  settle(value: string, ok: boolean): TextSaveState
  /** [F-NOTESRAW-01] 裸预 flush 真实失败回调（控制器据此撤等值遗留 idle——同一失败
   *  修订的既有 timer 到期不得偷重试；新输入重排不受影响） */
  onPreflightFailure?(value: string): void
}

/** history 命令起步时的预 flush 捕获（[回炉 R5] 文本层 step 与 [回炉三 A] 操作层
 *  flushPendingRaw 共用）：pending=预 flush 对象=起步时的待写值且无在途写（null=无待
 *  写，或起步时在途写已承载落库——不叠发同值写；在途且有待写值=重挂空闲计时，在途
 *  写失败时未落库值由该计时自动重试）；run=链任务体内直调的裸预 flush 体（true=成功）。
 *  - 起步时在途的普通写先于本命令任务落库（§2.5 #13「drain 当前对象写链」——lane
 *    适配器下在链上排在本任务之前）。run 只等起步时的那一笔——起步后入链的写排在
 *    本任务之后，等它即循环等待；该写失败且值未变=预 flush 失败（#14）。
 *  - 待写值经裸写体先落库；写失败即止——不反向写、两栈不动（#14）。 */
export type TextPreflushRunResult = boolean | TextRawWriteEcho

export function normalizeTextPreflushResult(value: TextPreflushRunResult): TextRawWriteEcho {
  return normalizeTextRawWriteResult(value)
}

export function buildTextPreflushInput(args: TextPreflushBuildArgs): TextPreflushInput {
  // [R2-B4] 失败修订判据=入队刻（快照携带）——轮到时捕获会把排队期新输入的修订当本命令修订
  const editSeqAtIssue = args.start !== undefined ? args.start.editSeqAtStart : args.failureGuard().editSeq
  const epochAtIssue = args.start?.ticket?.authorityEpochAtStart ?? args.commandContext?.authorityEpochAtStart
  return {
    inflight: args.inflight,
    value: args.value,
    lastSaved: args.lastSaved,
    start: args.start,
    reschedule: args.reschedule,
    persistRaw: (value, runtimeContext) => args.persistRaw(value, runtimeContext ?? args.commandContext, args.start?.ticket ?? undefined),
    commandContext: args.commandContext,
    settle: args.settle,
    // [回炉 B4] 只撤「失败修订=入队刻修订未进且代际未进」的 timer：同字 ABA（editSeq 前进）
    // 或换代判废（epoch 已进）均不撤——新修订的 idle 调度不被旧失败回执偷走
    onPreflightFailure: (value) => {
      if (editSeqAtIssue !== args.failureGuard().editSeq) return
      if (epochAtIssue !== undefined && epochAtIssue !== currentReaderAuthorityEpoch()) return
      if (args.failureGuard().value !== value) return
      args.cancelIdle()
    }
  }
}

export function captureTextPreflush(input: TextPreflushInput): { pending: string | null; run(commandContext?: TextHistoryCommandContext): Promise<TextRawWriteResult> } {
  const inflightAtStart = input.start !== undefined ? input.start.inflight : input.inflight
  const pendingAtStart = input.start !== undefined
    ? input.start.pendingValue
    : (input.value !== input.lastSaved && input.inflight === null ? input.value : null)
  // [回炉 B1] 在途且有待写（轮到时 value≠基线）→重挂空闲计时：在途写失败后由该
  // 计时自动重试（B4-A R1 原条件——start.pendingValue 不承载重试链）
  if (input.value !== input.lastSaved && inflightAtStart !== null) input.reschedule()
  return {
    pending: pendingAtStart,
    run: async (commandContext?: TextHistoryCommandContext) => {
      if (inflightAtStart !== null && (await inflightAtStart.catch(() => 'failed')) === 'failed') return false
      // [回炉 B1] 载荷=起步捕获的待写值；已被前驱落定（==轮到时基线）则不回写已满足的 S
      const payload = pendingAtStart !== null && pendingAtStart !== input.lastSaved ? pendingAtStart : null
      if (payload === null) return true
      // F-WINNOTE-01：先交待写稿是正向保存，不能用上次撤销前的旧行或首读后尚空的方向记录。
      // 只替换本次预写的条件；补预写和反向写仍核各自的历史端态。
      const ticket = input.start?.ticket ?? undefined
      const context = commandContext ?? input.commandContext
      const forward = context && ticket?.preflushRow ? { ...context, expectedRow: ticket.preflushRow() } : context
      const flushed = await input.persistRaw(payload, forward, ticket).catch(() => false)
      const normalized = normalizeTextRawWriteResult(flushed)
      // [回炉 B3] 过期结果（起步代际已进）不进 settleWrite(false)、不撤新代 timer——
      // 控制器视图与调度留给新代；只有真实同代失败进失败结算
      const epochAtStart = input.start?.ticket?.authorityEpochAtStart ?? input.commandContext?.authorityEpochAtStart
      // W12-E2 02b：唯一路由——epoch 失配不 settle（不撤新代 timer），两支均保留
      // normalized 结构（真实 row/echoUnits，不退化布尔）
      if (epochAtStart !== undefined && epochAtStart !== currentReaderAuthorityEpoch()) {
        return normalized
      }
      input.settle(payload, normalized.ok)
      if (!normalized.ok) input.onPreflightFailure?.(payload)
      return normalized
    }
  }
}

/** 复合链任务入参（控制器在命令起步的同步段内调用） */
export interface TextHistoryTaskArgs {
  /** 本控制器 target 所属 tab（per-tab lane 键） */
  paperId: string
  /** 代际校验：目标代际是否仍为命令起步时代际（排队期间读控制器当前代际） */
  isGenerationCurrent(): boolean
  /** 预 flush 体（captureTextPreflush 的 run） */
  run(): Promise<TextRawWriteResult>
  /** 裸反向写体（TextControllerPorts.historyWriteRaw——写命令的目标值 expected） */
  reverseWrite(context?: TextHistoryCommandContext): Promise<TextRawWriteResult>
  /** 命令起步捕获的宿主上下文 */
  context?: TextHistoryCommandContext
}

// [回炉 R5] 复合链任务——命令起步即入链占位：起步时已在链的任务先落库（「history
// 请求前的 drain」由链位承载），起步后入链的写一律排在反向写之后。任务体内只调
// 裸写体（单层入链契约——tab-write-lane 头注）：预 flush 失败即止（#14），否则
// 反向写
export function enqueueTextHistoryTask(args: TextHistoryTaskArgs): Promise<boolean> {
  return enqueueTabTask(args.paperId, async (): Promise<boolean> => {
    // [回炉三 A] 排队期间操作层 history 命令已推进本 target 代际（恢复了该标注旧文
    // ——旧文本 past/future 已失效，§3）：不预 flush、不反向写（否则把旧分支值写回）
    if (!args.isGenerationCurrent()) return false
    if (!normalizeTextRawWriteResult(await args.run()).ok) return false
    const written = await args.reverseWrite(args.context).catch(() => false)
    return normalizeTextRawWriteResult(written).ok
  }).catch(() => false)
}

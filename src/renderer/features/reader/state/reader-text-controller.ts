/**
 * reader-text-controller —— 批注 comment 与总评 contentMd 共用的非 React 文本内核。
 *
 * 职责边界：
 * - IME/空闲/粘贴单元边界在 reader-text-unit；契约类型在 controller-model。
 * - off 档值栈在 reader-text-legacy-stack，reader 档共享栈/run 在
 *   reader-text-shared-history 与 reader-text-run；复合链预 flush 在 history-task。
 * - 本件保留值镜像、保存状态、冻结门、history 在途窗与回执采纳。
 * - 输入/undo/redo 成功置 reader U；显式 finalize 才清 redo；关闭期拒绝新命令。
 */
import { quitWriteBlocked } from '../../../app/quit-closing-gate'
import { tabWriteBlocked } from './tab-closing-gate'
import {
  canRedoText,
  canUndoText,
  pushTextCommit,
  pushTextCommits,
  subscribeTextTarget,
  textGeneration,
  type TextTargetEvent,
  type TextTargetKey
} from './reader-text-history'
import {
  allocateSharedTextUnit,
  readerTextHistoryRegistry,
  readerTextHistoryScope,
  type SharedTextUnitChanges
} from './reader-text-shared-history'
import { TextUnitMachine } from './reader-text-unit'
import type { NoteInput } from '../../../shared/note-input'
import {
  captureTextPreflush,
  type TextPreflightStart
} from './reader-text-history-task'
import { runSharedTextHistory } from './reader-text-run'
import {
  captureTextHistoryCommandContext,
  ordinaryTextHistoryContext
} from './reader-text-ordinary-context'
import { TextPreflushSettleCoordinator, type TextPreflushSettleHost } from './reader-text-preflush-settle'
import type { WriteRound } from '../../../shared/history/write-round'
import type { RawPreflush, TextControllerPorts, TextFlushOptions, TextSaveState, TextView, TextHistoryCommandContext } from './reader-text-controller-model'

// [F-SLIMB4A-01 拆件] 契约类型迁驻 reader-text-controller-model——原名再导出，既有导入面零改动
export type { RawPreflush, RawWriteStartTicket, TextControllerPorts, TextFlushOptions, TextPreflightStart, TextPreflushBuildArgs, TextSaveState, TextView, TextHistoryCommandContext, TextRawWriteEcho, TextRawWriteResult } from './reader-text-controller-model'

export class TextController {
  private value: string
  /** 已知落库值（null=当前显示值来源未落库——外部未落库值采用） */
  private lastSaved: string | null
  private state: TextSaveState = 'clean'
  private inflight: Promise<TextSaveState> | null = null
  private historyTail: Promise<unknown> = Promise.resolve()
  private disposed = false
  private restored = false
  private generation = 0
  private unsubscribe: () => void = () => undefined
  /** history 步在途（本 target）：其间的单元提交不入栈，延后到回执后按写链序落地 */
  private historyBusy = false
  /** 在途共享命令的选中 unitId；延后单元尚未入栈时据此生成稳定台账键。 */
  private historyPendingBase: string | null = null
  /** history 步在途窗内闭合单元的 before 值（时序） */
  private deferredCommits: Array<{
    before: string
    after: string
    unitId?: string
    operationUnitId?: string
  }> = []
  /** [回炉 R5] history 命令起步时的待写值（任务体内预 flush 的对象；null=无待写
   *  或在途普通写已承载落库） */
  private historyPending: string | null = null
  /** [回炉 R5] 在途 history 命令的复合链任务（等值普通写抑制后的兑现句柄） */
  private historyFlight: Promise<boolean> | null = null
  /** [回炉三 A] 用户输入序号（edit 递增；外部值采用/反向值采纳不计）与操作层命令起步
   *  时的序号——恢复旧文时判「命令起步后是否有新输入」（值不等会误判：文本层采纳
   *  反向值同样改值） */
  private editSeq = 0
  private readonly machine: TextUnitMachine
  /** [W12-E2 01 批中性拆件] 预写/结算协作件（rawPending/rawFlight/rawStartEdit/
   *  blurHeld 冻结面与 settleWrite 单源在此；队列身份与值镜像仍在本件） */
  private readonly preflushSettle = new TextPreflushSettleCoordinator()
  private readonly preflushHost: TextPreflushSettleHost

  constructor(
    readonly target: TextTargetKey,
    initial: string,
    private readonly ports: TextControllerPorts
  ) {
    this.value = initial
    this.lastSaved = initial
    this.machine = new TextUnitMachine({
      onCommit: (before, after) => {
        // 单元提交：恰 push 一个 past 项、清一次 future
        if (this.historyBusy) {
          // history 写在途：提交排在其后（§4.3）——回执时随 settle 重基入栈
          // W12-E2 02b：延后输入一律总分配共享身份（off 判读删除）
          const allocated = allocateSharedTextUnit(this.target)
          this.deferredCommits.push({ before, after, ...allocated })
        } else {
          pushTextCommit(this.target, before, after)
        }
        this.emit()
      },
      onIdle: () => {
        void this.writeNow()
        // 打开单元已闭合（零差单元无提交）——canRedo 投影需重算
        this.emit()
      }
    })
    // [W12-E2 01 批中性拆件] 协作件宿主面：值镜像/账面单源仍在本件（箭头闭包读
    // 写私有态；emit 沿本件卸载守卫），协作件只持预写/意图冻结字段
    this.preflushHost = {
      machine: this.machine,
      ports: this.ports,
      inflight: (): Promise<TextSaveState> | null => this.inflight,
      disposed: (): boolean => this.disposed,
      editSeq: (): number => this.editSeq,
      getValue: () => this.value,
      getLastSaved: () => this.lastSaved,
      setBaseline: (lastSaved, state) => { this.lastSaved = lastSaved; this.state = state },
      setState: (state) => { this.state = state },
      emit: () => this.emit()
    }
  }

  /** 已知落库值（null=当前显示值来源未落库） */
  persistedValue(): string | null {
    return this.lastSaved
  }

  /** A→B 未收到回执后改回 A，库中可能已是 B。保留真实基线，不能据此短路。 */
  needsWrite(): boolean {
    return this.value !== this.lastSaved || this.ports.needsVerification?.() === true
  }

  /** 本挂载是否为注册表恢复携带（卸载注册条件之一——恢复草稿经无编辑收开循环不丢失） */
  wasRestored(): boolean {
    return this.restored
  }

  /** 挂载：存活位复位+订阅注册表（StrictMode 模拟卸载后的重挂载回真） */
  attach(): void {
    this.disposed = false
    this.restored = false
    this.generation = textGeneration(this.target)
    this.unsubscribe()
    this.unsubscribe = subscribeTextTarget(this.target, (e) => this.onRegistry(e))
  }

  /** 卸载：编辑会话终止+退订+撤计时（在途写结果不再迁移本件状态） */
  dispose(): void {
    this.disposed = true
    this.ports.onSessionEnd?.()
    this.unsubscribe()
    this.unsubscribe = () => undefined
    this.machine.dispose()
  }

  navigationState(): 'composing' | 'pending' | 'ready' {
    if (this.machine.isComposing()) return 'composing'
    if (this.historyBusy || this.inflight || this.state === 'failed' || this.state === 'saving') return 'pending'
    return this.state === 'dirty' && this.value !== this.lastSaved ? 'pending' : 'ready'
  }

  view(): TextView {
    // 延后提交（history 在途窗内已闭合、未入栈）与打开单元同为「未入栈的新输入」
    const unsettled = this.machine.hasOpenUnit() || this.deferredCommits.length > 0
    return {
      comment: this.value,
      saveState: this.state,
      // 未提交有效输入可一步撤回（关闭即提交→撤该单元）；其存在时 redo 投影 false
      canUndo: canUndoText(this.target) || unsettled,
      canRedo: canRedoText(this.target) && !unsettled
    }
  }

  /** 用户输入（prev=当前显示值；opts.paste=粘贴独立单元）。[E1] 返回=是否通过原准入
   *  且值已接收（拒绝=false；同值在当前控制器可返回 true——不重复推进修订） */
  edit(next: string, opts?: { paste?: boolean }): boolean {
    // [F-VISFB-64·门二 P0-1] closing 冻结期用户输入拒绝（值入口）
    if (quitWriteBlocked()) return false
    // [B4-A R2 审查 3] 目标 tab 关闭在途（§2.5 #1「非 closing」）：拒绝——值/单元/U 不动
    if (tabWriteBlocked(this.target.paperId)) return false
    const prev = this.value
    if (next === prev) return true
    this.machine.input(prev, next, opts)
    this.value = next
    this.editSeq += 1
    // [B4-A R2 §2.5 #1] 新读者文本输入：立即 U=1（不等单元提交）
    this.ports.onUserEdit?.()
    this.ports.mirror?.(next, this.target, false)
    this.state = this.needsWrite() ? 'dirty' : 'clean'
    this.emit()
    return true
  }

  compositionStart(): void {
    this.machine.compositionStart(this.value)
  }

  compositionEnd(): void {
    this.machine.compositionEnd(this.value)
  }

  /**
   * [E1] 原生输入（readNoteInput 单源读取的真实 InputEvent）：先判读原组再经 edit
   * 更新 value，返回后才走结束处理。返回仅表示本次应结束原组，不表示写入；
   * 程序化插入走 edit，不伪造原生事件。
   */
  acceptNativeInput(input: NoteInput, paste: boolean): boolean {
    const restored = this.machine.restoredByUndo(input)
    const accepted = this.edit(input.value, { paste })
    return accepted && restored && this.value === input.value && this.machine.isComposing()
  }

  /** 控制器当前编辑代际（W4 意图判废比对——快照换代/宿主恢复推进后旧意图判废） */
  currentGeneration(): number {
    return this.generation
  }

  /** [W4 隔离] blur/closeout 意图登记（冻结面字段与登记逻辑在预写/结算协作件）。 */
  holdBlurIntent(value: string, flight: Promise<unknown>): void {
    this.preflushSettle.holdBlurIntent(this.preflushHost, value, flight)
  }

  /** [W4 隔离] 意图任务回执结算（账面推进同 writeNow 回执——settleWrite 单源）。 */
  settleBlurIntent(value: string, ok: boolean): void {
    this.preflushSettle.settleBlurIntent(this.preflushHost, value, ok)
  }

  /** [W4 隔离] blur/closeout 因果边界：意图由宿主收口边界接管（冻结结束值→篇
   *  链意图任务→W1 写），不再走 writeNow 的定时器重排路径。 */
  private dispatchIsolationIntent(): boolean {
    const handler = this.ports.blurIntent
    return handler === undefined ? false : handler(this.value, this.generation)
  }

  /** blur：同步关闭当前单元（提交）后立即落库（不等 1.5s；幂等不双提交） */
  blur(): void {
    this.machine.close()
    this.emit()
    if (!this.dispatchIsolationIntent()) void this.writeNow()
    this.ports.onSessionEnd?.()
  }

  /** 收口面：闭合单元→等在途→有待存立即派发写；返回终态（兑现≠已落库）。
   *  finalize 传 retryFailed=false；其他收口不传，保持失败后的原有自动重试。
   *  [L3b-r3] 以 failed 终态返回时按目标上报（options.reportFailure），并沿
   *  options.round 把写入轮次起点交给宿主落库通道。 */
  async flush(options?: TextFlushOptions): Promise<TextSaveState> {
    this.machine.close()
    this.emit()
    const inflight = this.inflight
    // [B6 返工 5b] 只有 finalize 等待在途写时，失败回执就是本句柄终态；不在同一次
    // flush 内自动重试。其他收口维持原语义，失败后仍待写则立即重试。
    if (inflight !== null) {
      const settled = await inflight.catch(() => 'failed' as const)
      if (settled === 'failed' && options?.retryFailed === false) return this.reportFlush(this.state, options)
    }
    if (this.needsWrite()) {
      return this.reportFlush(await this.writeNow(options?.bypassStructureConflict, options?.round), options)
    }
    return this.reportFlush(this.state, options)
  }

  /** flush 终态上报：failed 时按目标上报（收口编排据此归因），返回原终态。 */
  private reportFlush(state: TextSaveState, options?: TextFlushOptions): TextSaveState {
    if (state === 'failed') options?.reportFailure?.(this.target)
    return state
  }

  /** 卸载收口（宿主草稿另有卸载收口通道时用）：闭合打开单元并立存未尝试 dirty
   *  （不随计时器消亡）。在途写未落定时 writeNow 不叠发第二路（在途写的完成/重试
   *  归宿主通道——其重挂的空闲计时随 dispose 撤除）。隔离档经意图边界（同 blur） */
  closeout(): void {
    this.machine.close()
    this.emit()
    if (!this.dispatchIsolationIntent()) void this.writeNow()
  }

  /**
   * [B4-A 回炉三 A] 操作层 history 命令的预 flush 准备（本体在预写/结算协作件——
   * run/release 单层入链契约与 rawStartEdit 快照语义不变）。
   */
  flushPendingRaw(start?: TextPreflightStart): RawPreflush {
    return this.preflushSettle.flushPendingRaw(this.preflushHost, start)
  }

  /** [回炉 B1] 命令准入同步段捕获（本体在预写/结算协作件——快照单源装配）。 */
  capturePreflightStart(): TextPreflightStart {
    return this.preflushSettle.capturePreflightStart(this.preflushHost)
  }

  /** 文本 undo/redo：完整动作成功=true（排队不并发——同 target 逐个执行） */
  undo(): Promise<boolean> {
    const start = this.capturePreflightStart()
    return this.queue('undo', captureTextHistoryCommandContext('undo', (direction) => this.ports.captureHistoryContext?.(direction), this.editSeq), start)
  }

  redo(): Promise<boolean> {
    const start = this.capturePreflightStart()
    return this.queue('redo', captureTextHistoryCommandContext('redo', (direction) => this.ports.captureHistoryContext?.(direction), this.editSeq), start)
  }

  /** 外部值采用（load/合并/操作层恢复旧文）：不开历史单元不清 redo；
   *  persisted=false=该值尚未落库（合并产物）——基线未知 */
  syncExternal(value: string, persisted = true): void {
    this.machine.reset()
    this.value = value
    this.lastSaved = persisted ? value : null
    this.state = persisted ? 'clean' : 'dirty'
    this.emit()
  }

  /** 卸载草稿重挂载恢复（注册表携带）：failed=显失败可重试；否则 dirty+重排计时 */
  restore(value: string, failed: boolean): void {
    this.restored = true
    this.machine.reset()
    this.value = value
    this.state = failed ? 'failed' : 'dirty'
    if (!failed) this.machine.schedule()
    this.emit()
  }

  /** 结构事件冻结：丢弃打开单元并取消计时；有未落库值时进入 failed。返回需保留的本地值。 */
  freezeForStructure(): string | null {
    this.machine.reset()
    if (this.value === this.lastSaved) return null
    this.state = 'failed'
    this.emit()
    return this.value
  }

  private onRegistry(e: TextTargetEvent): void {
    if (e.generation !== this.generation) {
      this.generation = e.generation
      // 已闭合的延后单元属旧分支，一并丢弃
      this.deferredCommits = []
      if (e.value !== undefined && this.preflushSettle.rawRebasePending(this.editSeq)) {
        // [回炉三 A] 操作层恢复旧文而命令起步后已有新输入（新输入属新分支，文本层 R5
        // 「命令起步后显示值未变才采纳反向值」同构——§2.5 #16b）：打开单元基线改指恢复
        // 值、显示值保留，落库调度不丢
        this.machine.rebase(e.value)
        this.rebaseOntoRestored(e.value)
        this.emit()
        return
      }
      // 操作层恢复旧文：旧文本 past/future 已清——在途打开单元同属旧分支，一并丢弃
      this.machine.reset()
      if (e.value !== undefined) {
        this.syncExternal(e.value)
        return
      }
    }
    this.emit()
  }

  /** [回炉三 A] 操作层恢复旧文而窗内已有新输入：已落库基线改指恢复值，显示值（新输入）
   *  保留。无在途写=dirty 并保证空闲计时在排（落库调度不丢）；在途写承载落库（saving 不变） */
  private rebaseOntoRestored(restored: string): void {
    this.lastSaved = restored
    if (this.value === restored) this.state = 'clean'
    else if (this.inflight === null) {
      this.state = 'dirty'
      if (!this.disposed && !this.machine.armed()) this.machine.schedule()
    }
  }

  private emit(): void {
    if (!this.disposed) this.ports.onChange()
  }

  /** 立即派发写（空闲/blur/flush 共用）：已落库→零写；在途→重排空闲不并发。
   *  [L3b-r3] round=写入轮次起点（flush 传入；空闲/blur 缺省）——经 ports.persist
   *  第四参透传，缺省时保持原三参调用形状。 */
  private writeNow(bypassStructureConflict?: boolean, round?: WriteRound): Promise<TextSaveState> {
    const value = this.value
    if (!this.needsWrite()) return Promise.resolve(this.state)
    if (this.inflight !== null) {
      this.machine.schedule()
      return this.inflight
    }
    // [回炉 R5] history 命令（文本层/操作层）在途且其预 flush 对象=当前值：不叠发
    // 普通写——它入链后排在命令任务之后，会在反向写之后落库并覆盖反向值；该值由预
    // flush 落库，命令任务兑现后按 lastSaved 判零写
    const held = this.equalWriteHeld(value)
    if (held !== null) {
      this.machine.schedule()
      return held.then(() => this.state)
    }
    this.state = 'saving'
    this.emit()
    const context = ordinaryTextHistoryContext(this.target, value, this.editSeq, this.deferredCommits)
    const persisting = round === undefined
      ? this.ports.persist(value, context, bypassStructureConflict)
      : this.ports.persist(value, context, bypassStructureConflict, round)
    const flight = persisting.then(
      (ok) => this.settleWrite(value, ok),
      () => this.settleWrite(value, false)
    )
    this.inflight = flight
    const release = (): void => {
      if (this.inflight === flight) this.inflight = null
    }
    void flight.then(release, release)
    return flight
  }

  /** 写回执结算（settleTextWrite 单源包装——本体在预写/结算协作件）。 */
  private settleWrite(value: string, ok: boolean): TextSaveState {
    return this.preflushSettle.settleWrite(this.preflushHost, value, ok)
  }

  /** 在途 history 命令（文本层/操作层）或 W4 意图任务的预 flush/冻结对象=当前值时
   *  返回其兑现句柄；无命中=null（三类句柄优先序原样：意图→文本层→操作层） */
  private equalWriteHeld(value: string): Promise<unknown> | null {
    const blurHeld = this.preflushSettle.blurHeldFor(value)
    if (blurHeld !== null) return blurHeld
    if (this.historyFlight !== null && this.historyPending === value) return this.historyFlight
    return this.preflushSettle.rawHeldFor(value)
  }

  private queue(direction: 'undo' | 'redo', commandContext?: TextHistoryCommandContext, start?: TextPreflightStart): Promise<boolean> {
    // W12-E2 02b：唯一路由——historyTail 成/败两支均 sharedStep（仅旧私有 step 的
    // 死引用已删；预写/结算协作件与晚输入重基、失败不移栈、重挂语义原样）
    const next = this.historyTail.then(
      () => this.sharedStep(direction, commandContext, start),
      () => this.sharedStep(direction, commandContext, start)
    )
    this.historyTail = next.catch(() => false)
    return next
  }

  private async sharedStep(direction: 'undo' | 'redo', commandContext?: TextHistoryCommandContext, start?: TextPreflightStart): Promise<boolean> {
    if (quitWriteBlocked() || tabWriteBlocked(this.target.paperId)) return false
    this.machine.close()
    // [R2-B1] 命令基线：入队后无新输入（修订未进）=执行时值（前驱已确认端态）；
    // 已有新输入=入队刻值——排队期输入不冒充基线
    const base = start !== undefined && start.editSeqAtStart !== this.editSeq ? start.valueAtStart : this.value
    const generationAtStart = this.generation
    // pendingAtStart 是命令起步内容端态（[回炉 B1] 取准入刻快照；无快照时退轮到时
    // 状态），为后续补裸预写提供确证证据。
    const pendingAtStart = start !== undefined ? start.pendingValue : (this.needsWrite() ? this.value : null)
    const { pending, run } = captureTextPreflush(this.preflushSettle.preflushInput(this.preflushHost, commandContext, start))
    this.historyPending = pending
    this.historyBusy = true
    try {
      const sharedFlight = runSharedTextHistory({
        target: this.target, direction, generationAtStart,
        isGenerationCurrent: () => this.generation === generationAtStart,
        preflush: (_selected, context) => run(context),
        reverseWrite: (expected: string, context?: TextHistoryCommandContext) => this.ports.historyWriteRaw(expected, context),
        barePrefill: (value: string, context: TextHistoryCommandContext) => this.ports.persistRaw(value, context, start?.ticket ?? undefined),
        commandContext,
        valueAtStart: base,
        pendingAtStart,
        pendingCommits: () => this.deferredCommits
      })
      const selectedBeforeFlight = readerTextHistoryRegistry
        .lookup<SharedTextUnitChanges>(readerTextHistoryScope(this.target))
        ?.peek(direction)
      this.historyPendingBase = selectedBeforeFlight?.unitId ?? null
      this.historyFlight = sharedFlight.then((outcome) => outcome.status === 'applied')
      const outcome = await sharedFlight
      if (outcome.status !== 'applied') return false
      const expected = outcome.echo.value
      const deferred = this.deferredCommits
      this.deferredCommits = []
      this.ports.onUserEdit?.()
      this.lastSaved = expected
      // [R3-B1-ABA、F-WINNOTE-01] 采纳时再比起步修订，覆盖排队及等待写回执期间的同字回改。
      // §2:42 同字新修订不清 P、正文不回退；无快照（start=undefined）保持原等值条件。
      const hasNewInput = start !== undefined && start.editSeqAtStart !== this.editSeq
      if (this.value === base && !hasNewInput) {
        this.value = expected
        this.ports.mirror?.(expected, this.target, true)
        this.state = 'saved'
      } else {
        if (deferred.length === 0) this.machine.rebase(expected)
        this.state = 'dirty'
        if (!this.disposed && !this.machine.armed()) this.machine.schedule()
      }
      if (this.disposed) return true
      this.emit()
      return true
    } finally {
      this.historyBusy = false
      this.historyPendingBase = null
      this.historyPending = null
      this.historyFlight = null
      const leftover = this.deferredCommits
      this.deferredCommits = []
      pushTextCommits(this.target, leftover)
      this.emit()
    }
  }
}

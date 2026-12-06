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
import {
  buildTextPreflushInput,
  captureTextPreflush,
  enqueueTextHistoryTask,
  peekTextCommand,
  type TextPreflightStart,
  type TextPreflushInput
} from './reader-text-history-task'
import { currentReaderHistoryBackend } from '../../../shared/history/reader-history-backend'
import { runSharedTextHistory } from './reader-text-run'
import {
  captureTextHistoryCommandContext,
  ordinaryTextHistoryContext
} from './reader-text-ordinary-context'
import { settleTextWrite } from './reader-text-write-settle'
import type { RawPreflush, RawWriteStartTicket, TextControllerPorts, TextFlushOptions, TextSaveState, TextView, TextHistoryCommandContext } from './reader-text-controller-model'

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
  /** [回炉三 A] 操作层 history 命令在途时的预 flush 对象与兑现句柄（语义同上两字段；
   *  分字段持有——跨层交错时两层命令各持各的抑制） */
  private rawPending: string | null = null
  private rawFlight: Promise<void> | null = null
  /** [W4 隔离] blur/closeout 意图在途冻结面：意图任务承担落库期间，同值普通写
   *  不叠发（writeNow 等值抑制），回执经 settleBlurIntent 推进账面 */
  private blurHeld: { value: string; flight: Promise<unknown> } | null = null
  /** [回炉三 A] 用户输入序号（edit 递增；外部值采用/反向值采纳不计）与操作层命令起步
   *  时的序号——恢复旧文时判「命令起步后是否有新输入」（值不等会误判：文本层采纳
   *  反向值同样改值） */
  private editSeq = 0
  private rawStartEdit = 0
  private readonly machine: TextUnitMachine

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
          const allocated = currentReaderHistoryBackend() === 'off'
            ? undefined
            : allocateSharedTextUnit(this.target)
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
  }

  /** 已知落库值（null=当前显示值来源未落库） */
  persistedValue(): string | null {
    return this.lastSaved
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

  /** 用户输入（prev=当前显示值；opts.paste=粘贴独立单元） */
  edit(next: string, opts?: { paste?: boolean }): void {
    // [F-VISFB-64·门二 P0-1] closing 冻结期用户输入拒绝（值入口）
    if (quitWriteBlocked()) return
    // [B4-A R2 审查 3] 目标 tab 关闭在途（§2.5 #1「非 closing」）：拒绝——值/单元/U 不动
    if (tabWriteBlocked(this.target.paperId)) return
    const prev = this.value
    if (next === prev) return
    this.machine.input(prev, next, opts)
    this.value = next
    this.editSeq += 1
    // [B4-A R2 §2.5 #1] 新读者文本输入：立即 U=1（不等单元提交）
    this.ports.onUserEdit?.()
    this.ports.mirror?.(next, this.target, false)
    this.state = next === this.lastSaved ? 'clean' : 'dirty'
    this.emit()
  }

  compositionStart(): void {
    this.machine.compositionStart(this.value)
  }

  compositionEnd(): void {
    this.machine.compositionEnd(this.value)
  }

  /** 控制器当前编辑代际（W4 意图判废比对——快照换代/宿主恢复推进后旧意图判废） */
  currentGeneration(): number {
    return this.generation
  }

  /** [W4 隔离] blur/closeout 意图登记：同值普通写抑制至 flight 兑现；无在途写
   *  且有待存值时进入 saving（B8 blur 立存同刻语义）。 */
  holdBlurIntent(value: string, flight: Promise<unknown>): void {
    this.blurHeld = { value, flight }
    if (this.inflight === null && value !== this.lastSaved) {
      this.state = 'saving'
      this.emit()
    }
    void flight.catch(() => undefined).then(() => {
      if (this.blurHeld?.flight === flight) this.blurHeld = null
    })
  }

  /** [W4 隔离] 意图任务回执结算（账面推进同 writeNow 回执——settleWrite 单源）。 */
  settleBlurIntent(value: string, ok: boolean): void {
    this.settleWrite(value, ok)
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
   *  finalize 传 retryFailed=false；其他收口不传，保持失败后的原有自动重试。 */
  async flush(options?: TextFlushOptions): Promise<TextSaveState> {
    this.machine.close()
    this.emit()
    const inflight = this.inflight
    // [B6 返工 5b] 只有 finalize 等待在途写时，失败回执就是本句柄终态；不在同一次
    // flush 内自动重试。其他收口维持原语义，失败后仍待写则立即重试。
    if (inflight !== null) {
      const settled = await inflight.catch(() => 'failed' as const)
      if (settled === 'failed' && options?.retryFailed === false) return this.state
    }
    if (this.value !== this.lastSaved) return this.writeNow(options?.bypassStructureConflict)
    return this.state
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
   * [B4-A 回炉三 A] 操作层 history 命令的预 flush 准备——命令起步时同步调用（值捕获
   * 时点与文本层 history 命令同口径）：提交打开单元并捕获此刻的待写值/在途普通写。
   * 返回体由调用方在链任务体内直调 run()（单层入链契约——不自行入链）、命令终结时
   * 调用 release()；在途期间与预 flush 对象同值的普通写不叠发（writeNow）。
   * [F-NOTESRAW-01] 宿主起步票据随本准备体传递到裸预写结算（不按派发时另取序号）；
   * [R2-B1] rawStartEdit 取入队刻修订（start 快照），非执行时 this.editSeq。
   */
  flushPendingRaw(start?: TextPreflightStart): RawPreflush {
    this.machine.close()
    this.emit()
    const { pending, run } = captureTextPreflush(this.preflushInput(undefined, start))
    let settle: () => void = () => undefined
    this.rawPending = pending
    // [R2-B1] rawStartEdit=入队刻修订（快照）——排队期新输入经 onRegistry 走保留分支
    this.rawStartEdit = start !== undefined ? start.editSeqAtStart : this.editSeq
    this.rawFlight = new Promise<void>((r) => {
      settle = r
    })
    return {
      run,
      release: (): void => {
        this.rawPending = null
        this.rawFlight = null
        settle()
      }
    }
  }

  /** [回炉 B1] 命令准入同步段捕获（交给 historyTail / opChains 之前一次取齐——同一刻的
   *  {G,S,r} 与待写/修订证据；每请求不可变、随链传递，轮到时只作已落定核对）。
   *  [R2-B1] 文本 undo/redo 与操作层 captureStart 共用本口（快照单源装配） */
  capturePreflightStart(): TextPreflightStart {
    return {
      ticket: this.preflightTicket(),
      // 裸写载荷证据：起步无在途且 value≠基线（在途已有普通写承载同值→载荷无——
      // 等值不叠发；其失败重试由 step 时点的空闲重排条件承接）
      pendingValue: this.value !== this.lastSaved && this.inflight === null ? this.value : null,
      inflight: this.inflight,
      editSeqAtStart: this.editSeq,
      valueAtStart: this.value
    }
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
      if (e.value !== undefined && this.rawFlight !== null && this.editSeq !== this.rawStartEdit) {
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

  /** 立即派发写（空闲/blur/flush 共用）：已落库→零写；在途→重排空闲不并发 */
  private writeNow(bypassStructureConflict?: boolean): Promise<TextSaveState> {
    const value = this.value
    if (value === this.lastSaved) return Promise.resolve(this.state)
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
    const flight = this.ports.persist(value, context, bypassStructureConflict).then(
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

  private settleWrite(value: string, ok: boolean): TextSaveState {
    const settled = settleTextWrite(
      {
        currentValue: this.value,
        lastSaved: this.lastSaved,
        disposed: this.disposed,
        machine: this.machine
      },
      value,
      ok
    )
    this.lastSaved = settled.lastSaved
    this.state = settled.state
    this.emit()
    return settled.state
  }

  /** 在途 history 命令（文本层/操作层）或 W4 意图任务的预 flush/冻结对象=当前值时
   *  返回其兑现句柄；无命中=null */
  private equalWriteHeld(value: string): Promise<unknown> | null {
    if (this.blurHeld !== null && this.blurHeld.value === value) return this.blurHeld.flight
    if (this.historyFlight !== null && this.historyPending === value) return this.historyFlight
    return this.rawFlight !== null && this.rawPending === value ? this.rawFlight : null
  }

  /** [F-NOTESRAW-01] 命令起步同步段捕获宿主票据（{S,r} 同一刻；总评宿主注入，
   *  其他宿主=null） */
  private preflightTicket(): RawWriteStartTicket | null {
    return this.ports.captureRawWriteStart?.() ?? null
  }

  /** 预 flush 捕获的起步快照装配（[回炉 B1] 自控制器迁驻 history-task.buildTextPreflushInput
   *  ——读取仍在本同步段；修订/代际判据在装配刻冻结供失败回执判定） */
  private preflushInput(commandContext?: TextHistoryCommandContext, start?: TextPreflightStart): TextPreflushInput {
    return buildTextPreflushInput({
      inflight: this.inflight,
      value: this.value,
      lastSaved: this.lastSaved,
      start,
      reschedule: () => this.machine.schedule(),
      persistRaw: (value, runtimeContext, rawStart) => this.ports.persistRaw(value, runtimeContext, rawStart),
      commandContext,
      settle: (value, ok) => this.settleWrite(value, ok),
      failureGuard: () => ({ editSeq: this.editSeq, value: this.value }),
      cancelIdle: () => this.machine.cancelIdle()
    })
  }

  private queue(direction: 'undo' | 'redo', commandContext?: TextHistoryCommandContext, start?: TextPreflightStart): Promise<boolean> {
    const next = this.historyTail.then(
      () => currentReaderHistoryBackend() === 'off' ? this.step(direction, commandContext, start) : this.sharedStep(direction, commandContext, start),
      () => currentReaderHistoryBackend() === 'off' ? this.step(direction, commandContext, start) : this.sharedStep(direction, commandContext, start)
    )
    this.historyTail = next.catch(() => false)
    return next
  }

  private async step(direction: 'undo' | 'redo', commandContext?: TextHistoryCommandContext, start?: TextPreflightStart): Promise<boolean> {
    // 冻结期拒绝（栈与值不变）：全局 quit 门 + 目标 tab 关闭在途（入口与排队项
    // 起步各查一次——§2.5 #12）
    if (quitWriteBlocked() || tabWriteBlocked(this.target.paperId)) return false
    // §3：先关闭当前单元（提交——恰 push 一个 past 项、清一次 future）
    this.machine.close()
    const command = peekTextCommand(this.target, direction)
    if (command === null) {
      this.emit()
      return false
    }
    const expected = command.expected
    // 命令起步时的已提交值（栈顶项对应的现值——#16/#17 进 future/past 的 current）；
    // await 窗内的新输入不得改写它。[R2-B1] 基线=入队刻值；入队后无新输入（修订未进）
    // 时取执行时值（含前驱已确认端态采纳）——排队期输入不冒充基线（逆写成功不得
    // 采纳清除）
    const base = start !== undefined && start.editSeqAtStart !== this.editSeq ? start.valueAtStart : this.value
    // [R3-B1-ABA] 采纳判据与 base 同源：起步后已有新修订（含排队期同字回改 ABA）
    // 不采纳——§2:42 同字新修订不清 P、正文不回退；无快照（start=undefined）保持原等值条件
    const hasNewInput = start !== undefined && start.editSeqAtStart !== this.editSeq
    const generationAtStart = this.generation
    // [回炉 R5] 起步时的预 flush 捕获（captureTextPreflush——操作层 history 命令同口径）；
    // [回炉 B1] 起步快照随命令传递（载荷/序号/代际取准入刻，轮到时只核对已落定）
    const { pending, run } = captureTextPreflush(this.preflushInput(commandContext, start))
    this.historyPending = pending
    // history 步在途：其间的单元提交延后入栈（§4.3——history 写 → 后续单元提交）
    this.historyBusy = true
    try {
      const flight = enqueueTextHistoryTask({
        paperId: this.target.paperId,
        isGenerationCurrent: () => this.generation === generationAtStart,
        run,
        reverseWrite: (context) => this.ports.historyWriteRaw(expected, context),
        context: commandContext
      })
      this.historyFlight = flight
      if (!(await flight)) return false // 失败两栈不动
      // 成功才移栈（按条目身份）；在途窗内闭合的延后单元在移栈后重基入栈
      const deferred = this.deferredCommits
      this.deferredCommits = []
      command.settle(base, deferred.map((commit) => commit.before))
      // [B4-A R2 §2.5 #16/#17] 文本 undo/redo 成功=新编辑事件：U=1（清账只归
      // finalize——idle-flush 不动 U）
      this.ports.onUserEdit?.()
      this.lastSaved = expected // 反向写已落库
      if (this.value === base && !hasNewInput) {
        this.value = expected
        // [回炉 R5] 采纳镜像以已落库语义通知，且不随卸载跳过：宿主另持的草稿（总评
        // notes.store）须与已落库的反向值一致——卸载后重挂载读宿主草稿，不采纳则旧
        // 草稿被当作未落库编辑回写、覆盖反向值
        this.ports.mirror?.(expected, this.target, true)
        this.state = 'saved'
      } else {
        // 在途窗内新输入：显示值保留。无延后单元时打开单元基线改指反向值（有延后
        // 单元时其 before 已随 settle 重基，其后的打开单元沿链不变）；新值落库调度不丢
        if (deferred.length === 0) this.machine.rebase(expected)
        this.state = 'dirty'
        // 卸载后到达的回执不重挂计时（防幽灵写——settleWrite 同款守卫）
        if (!this.disposed && !this.machine.armed()) this.machine.schedule()
      }
      // 卸载后到达的回执：账面与宿主镜像照记，不再通知视图
      if (this.disposed) return true
      this.emit()
      return true
    } finally {
      this.historyBusy = false
      this.historyPending = null
      this.historyFlight = null
      // 命令未执行/失败路径：在途窗内闭合的单元按原 before 照常入栈（不重基——
      // 反向写未落库；新编辑不归因于失败的命令）
      const leftover = this.deferredCommits
      this.deferredCommits = []
      pushTextCommits(this.target, leftover)
      this.emit()
    }
  }

  private async sharedStep(direction: 'undo' | 'redo', commandContext?: TextHistoryCommandContext, start?: TextPreflightStart): Promise<boolean> {
    if (quitWriteBlocked() || tabWriteBlocked(this.target.paperId)) return false
    this.machine.close()
    // [R2-B1] 命令基线：入队后无新输入（修订未进）=执行时值（前驱已确认端态）；
    // 已有新输入=入队刻值——排队期输入不冒充基线
    const base = start !== undefined && start.editSeqAtStart !== this.editSeq ? start.valueAtStart : this.value
    // [R3-B1-ABA] 采纳判据与 base 同源：起步后已有新修订（含排队期同字回改 ABA）
    // 不采纳——§2:42 同字新修订不清 P、正文不回退；无快照（start=undefined）保持原等值条件
    const hasNewInput = start !== undefined && start.editSeqAtStart !== this.editSeq
    const generationAtStart = this.generation
    // pendingAtStart 是命令起步内容端态（[回炉 B1] 取准入刻快照；无快照时退轮到时
    // 状态），为后续补裸预写提供确证证据。
    const pendingAtStart = start !== undefined ? start.pendingValue : (this.value !== this.lastSaved ? this.value : null)
    const { pending, run } = captureTextPreflush(this.preflushInput(commandContext, start))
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

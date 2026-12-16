/**
 * reader-text-preflush-settle —— [W12-E2 01 批中性拆件] 预写/结算协作件。
 * 自 reader-text-controller 迁出：操作层 history 命令的预 flush 准备
 * （flushPendingRaw/起步票据/预 flush 装配）、写回执结算（settleTextWrite 的
 * 控制器侧单源包装）与 W4 blur/closeout 意图冻结面（holdBlurIntent/
 * settleBlurIntent）。行为与注释随迁原样。
 * 字段归属与队列身份不变：预写冻结字段（rawPending/rawFlight/rawStartEdit）与
 * 意图冻结字段（blurHeld）由协作件持有；值镜像/保存状态/文本层命令在途面
 * （inflight、historyPending/historyFlight、historyTail）仍归控制器——协作件经
 * host 面读写，run/release 单层入链契约与回调身份原样。
 */
import {
  buildTextPreflushInput,
  captureTextPreflush,
  type TextPreflightStart,
  type TextPreflushInput
} from './reader-text-history-task'
import { settleTextWrite } from './reader-text-write-settle'
import type { TextUnitMachine } from './reader-text-unit'
import type {
  RawPreflush,
  RawWriteStartTicket,
  TextControllerPorts,
  TextSaveState,
  TextHistoryCommandContext
} from './reader-text-controller-model'

/** 协作件视角的宿主面（reader-text-controller 实现；值镜像与账面单源仍在控制器）。 */
export interface TextPreflushSettleHost {
  readonly machine: TextUnitMachine
  readonly ports: TextControllerPorts
  /** 在途普通写句柄（writeNow 持有；null=无在途） */
  inflight(): Promise<TextSaveState> | null
  /** 卸载位（settleTextWrite 判据——卸载后回执仍记账不通知视图） */
  disposed(): boolean
  /** 用户输入序号（edit 递增；外部值采用/反向值采纳不计） */
  editSeq(): number
  getValue(): string
  getLastSaved(): string | null
  /** 结算落账：lastSaved/state 写回控制器（账面单源） */
  setBaseline(lastSaved: string | null, state: TextSaveState): void
  /** W4 意图登记时无在途写分支的 saving 抢先态 */
  setState(state: TextSaveState): void
  emit(): void
}

/** 只用于判定能否跳过预写。回执结算和离体交接仍读取真实的最后一次确认值。 */
function confirmedBaseline(host: TextPreflushSettleHost): string | null {
  return host.ports.needsVerification?.() === true ? null : host.getLastSaved()
}

export class TextPreflushSettleCoordinator {
  /** [回炉三 A] 操作层 history 命令在途时的预 flush 对象与兑现句柄（语义同
   *  控制器的文本层 historyPending/historyFlight；分字段持有——跨层交错时两层
   *  命令各持各的抑制） */
  private rawPending: string | null = null
  private rawFlight: Promise<void> | null = null
  private rawStartEdit = 0
  /** [W4 隔离] blur/closeout 意图在途冻结面：意图任务承担落库期间，同值普通写
   *  不叠发（writeNow 等值抑制），回执经 settleBlurIntent 推进账面 */
  private blurHeld: { value: string; flight: Promise<unknown> } | null = null

  /** [W4 隔离] blur/closeout 意图登记：同值普通写抑制至 flight 兑现；无在途写
   *  且有待存值时进入 saving（B8 blur 立存同刻语义）。 */
  holdBlurIntent(host: TextPreflushSettleHost, value: string, flight: Promise<unknown>): void {
    this.blurHeld = { value, flight }
    if (host.inflight() === null && value !== confirmedBaseline(host)) {
      host.setState('saving')
      host.emit()
    }
    void flight.catch(() => undefined).then(() => {
      if (this.blurHeld?.flight === flight) this.blurHeld = null
    })
  }

  /** [W4 隔离] 意图任务回执结算（账面推进同 writeNow 回执——settleWrite 单源）。 */
  settleBlurIntent(host: TextPreflushSettleHost, value: string, ok: boolean): void {
    this.settleWrite(host, value, ok)
  }

  /** equalWriteHeld 第一优先：blur/closeout 意图冻结对象=当前值时返回其兑现句柄。 */
  blurHeldFor(value: string): Promise<unknown> | null {
    return this.blurHeld !== null && this.blurHeld.value === value ? this.blurHeld.flight : null
  }

  /** equalWriteHeld 第三优先：操作层裸预写冻结对象=当前值时返回其兑现句柄。 */
  rawHeldFor(value: string): Promise<unknown> | null {
    return this.rawFlight !== null && this.rawPending === value ? this.rawFlight : null
  }

  /** onRegistry 恢复重基判据：裸预写在途且命令起步后已有新输入（editSeq 推进）。 */
  rawRebasePending(editSeq: number): boolean {
    return this.rawFlight !== null && editSeq !== this.rawStartEdit
  }

  /** 写回执结算（writeNow/settleBlurIntent/预 flush settle 共用单源）。 */
  settleWrite(host: TextPreflushSettleHost, value: string, ok: boolean): TextSaveState {
    const settled = settleTextWrite(
      {
        currentValue: host.getValue(),
        lastSaved: host.getLastSaved(),
        disposed: host.disposed(),
        machine: host.machine
      },
      value,
      ok
    )
    host.setBaseline(settled.lastSaved, settled.state)
    host.emit()
    return settled.state
  }

  /**
   * [B4-A 回炉三 A] 操作层 history 命令的预 flush 准备——命令起步时同步调用（值捕获
   * 时点与文本层 history 命令同口径）：提交打开单元并捕获此刻的待写值/在途普通写。
   * 返回体由调用方在链任务体内直调 run()（单层入链契约——不自行入链）、命令终结时
   * 调用 release()；在途期间与预 flush 对象同值的普通写不叠发（writeNow）。
   * [F-NOTESRAW-01] 宿主起步票据随本准备体传递到裸预写结算（不按派发时另取序号）；
   * [R2-B1] rawStartEdit 取入队刻修订（start 快照），非执行时 host.editSeq。
   */
  flushPendingRaw(host: TextPreflushSettleHost, start?: TextPreflightStart): RawPreflush {
    host.machine.close()
    host.emit()
    const { pending, run } = captureTextPreflush(this.preflushInput(host, undefined, start))
    let settle: () => void = () => undefined
    this.rawPending = pending
    // [R2-B1] rawStartEdit=入队刻修订（快照）——排队期新输入经 onRegistry 走保留分支
    this.rawStartEdit = start !== undefined ? start.editSeqAtStart : host.editSeq()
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
  capturePreflightStart(host: TextPreflushSettleHost): TextPreflightStart {
    return {
      ticket: this.preflightTicket(host),
      // 裸写载荷证据：起步无在途且 value≠基线（在途已有普通写承载同值→载荷无——
      // 等值不叠发；其失败重试由 step 时点的空闲重排条件承接）
      pendingValue: host.getValue() !== confirmedBaseline(host) && host.inflight() === null ? host.getValue() : null,
      inflight: host.inflight(),
      editSeqAtStart: host.editSeq(),
      valueAtStart: host.getValue()
    }
  }

  /** [F-NOTESRAW-01] 命令起步同步段捕获宿主票据（{S,r} 同一刻；总评宿主注入，
   *  其他宿主=null） */
  private preflightTicket(host: TextPreflushSettleHost): RawWriteStartTicket | null {
    return host.ports.captureRawWriteStart?.() ?? null
  }

  /** 预 flush 捕获的起步快照装配（[回炉 B1] 装配读数在本同步段完成；修订/代际判据
   *  在装配刻冻结供失败回执判定）。文本层 step/sharedStep 与操作层
   *  flushPendingRaw 共用（captureTextPreflush 输入单源）。 */
  preflushInput(host: TextPreflushSettleHost, commandContext?: TextHistoryCommandContext, start?: TextPreflightStart): TextPreflushInput {
    return buildTextPreflushInput({
      inflight: host.inflight(),
      value: host.getValue(),
      lastSaved: confirmedBaseline(host),
      start,
      reschedule: () => host.machine.schedule(),
      persistRaw: (value, runtimeContext, rawStart) => host.ports.persistRaw(value, runtimeContext, rawStart),
      commandContext,
      settle: (value, ok) => this.settleWrite(host, value, ok),
      failureGuard: () => ({ editSeq: host.editSeq(), value: host.getValue() }),
      cancelIdle: () => host.machine.cancelIdle()
    })
  }
}

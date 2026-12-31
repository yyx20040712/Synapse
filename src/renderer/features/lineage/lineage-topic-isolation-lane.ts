/**
 * W3 隔离课题历史的 per-graph 命令控制器。每幅图只保留一个结果未知请求；
 * 同意图沿 W2 形态复用原冻结对象，不同意图等待同图明确结算。
 * [W8/S2] 键盘形逆向 historyFromTop（prepared 已按冻结顶构造、错图归属判断在
 * prepare；owner/epoch 口径不变；W12-E1② 起 W3 无参受控入口已随专链退役）。
 * [W8 返工 F1] reconcileUnresolved：本图已派发未获终态意图的原号核账口（全局
 * 命令经可见图凭据门进入；离图不代发——凭据门在端口件，本件只认同图同代）。
 * [W8 返工 r2 R2-3] 核账口升级三态＋方向门：携带本次按键 direction，反向遇同
 * 上下文未决 entry 安全拒绝（裁定=复审 r1-focus 回执＋主控 r2），详见函数头注。
 * [W8 返工 r3] 同向优先对称核验（裁定=复审 r2-focus 回执＋主控 r3）：本 lane
 * 每图单 owner（unknownTopicCommand/flight 键空间一致且同一时刻至多一条未决意
 * 图），不存在同向候选被反向条目遮蔽的混合集合——「存在同向→领取/核账同向；
 * 仅当无同向且存在反向才拒绝」在本口退化为同向=领取（sameFlight）/核账
 * （retained）、反向=拒绝，行为不变（R2-3 三例与 r3 图域对称两例回归承载）。
 * 入口级快照窗由 global-history-command 的同步在途槽闭合（域无关共享入口）。
 * 准入/节点回显件迁 lineage-topic-node-echo（W8 返工 r1 拆件申报，注释随迁）。
 */
import {
  prepareTopicHistoryUnitReverse,
  submitPreparedTopicHistoryUnitReverse,
  type PreparedTopicHistoryUnitReverse
} from '../../shared/history/topic-history-client'
import { currentReaderHistoryWorkspaceId } from '../../shared/history/reader-history-backend'
import { showToast } from '../../shared/ui/toast-store'
import { notifyLineageHistorySettled } from './lineage-history-locate'
import { freezeTopicEdgeIntent, type TopicEdgeGesture } from './lineage-topic-edge-intent'
import { freezeTopicLineNamesIntent } from './lineage-topic-line-names-intent'
import type { TopicNoteGesture } from './lineage-topic-note-intent'
import { noteCommand } from './lineage-topic-note-run'
import { freezeTopicSlotRerouteIntent, type FrozenTopicSlotRerouteIntent, type SlotRerouteGesture } from './lineage-topic-slot-intent'
import { applyOptimisticReroute, slotRerouteIntentKey } from './lineage-topic-slot-run'
import { freezeTopicRemoveNodeIntent, type TopicRemoveNodeGesture } from './lineage-topic-remove-node-intent'
import { applyOptimisticRemove, removeNodeIntentKey } from './lineage-topic-remove-node-run'
import { createTopicForward } from './lineage-topic-forward'
import type { ForwardWrite } from './lineage-forward-state'
import { applyTopicReverseEcho } from './lineage-topic-reverse-echo'
import { admissionFor } from './lineage-topic-node-echo'
import { lineageTopicDrainGate } from './lineage-topic-drain-gate'
import type { LineageHistoryDirection } from '@shared/ipc/lineage-history.schemas'
import { historyWriteErrorSource, writeFailure, writeFailureCleared } from './lineage-write-failure'
import { reconcileAtTail } from './lineage-reconcile-tail'
import type { DrainOutcome } from './lineage-write-queue'
import type { ReconcileOutcome } from './lineage-write-conflicts'
import type { LineageSession, SessionPatch } from './lineage-session-registry'

export interface LineageTopicIsolationDeps {
  get(): LineageSession
  write(patch: SessionPatch): void
  isActive(): boolean
  alive(): boolean
  pageVisible(): boolean
  chainTask<T>(task: () => Promise<T>): Promise<T>
  drain(): Promise<DrainOutcome>
  /** [W9 返工 B2] 链尾和解端口（宿主=runReconcile 同 flush 尾单源）——复合执行体
   *  遇 conflictTouched/needsReload 时的既有链尾和解（reconcileAtTail 同型） */
  reconcile?(): Promise<ReconcileOutcome>
  settleIoPhase(): void
  /** [E2 回炉 r1-F2] residual 笔记意图执行终态回执（宿主单槽 deferred——语义与
   *  归属前提见 noteCommand 的 residual 分支；结构透传给笔记执行体） */
  setResidualNoteReceipt?(landed: boolean): void
}

export interface LineageTopicIsolationLane {
  noteHandoff(): Promise<boolean> | null
  awaitForwardWrite(): Promise<boolean>
  resolveForwardWrite(issue: ForwardWrite, discard: boolean): Promise<boolean>
  /** [W9④] 独立边编辑五子型正向入口（冻结→既有链位→owner 同槽；执行体在 intent 件）。 */
  edge(gesture: TopicEdgeGesture): boolean
  /** [W9⑤] 色行名整批正向入口（六行 after=手势值；before 在 freeze 按手势时会话冻结）。 */
  names(names: string[]): boolean
  /** [W9⑥] 悬浮笔记三子型正向入口（建/改正文坐标/删——冻结→既有链位→owner 同
   *  槽；接纳段在 intent 件 owner 检查后同步乐观投影+P2 动作引用认领；residual
   *  内部收口写免 pageVisible）。 */
  note(gesture: TopicNoteGesture): boolean
  /** [W9⑦] 拖放落位冻结（store 在 dragEnd 唤醒等待者之前同步调用——原 entry
   *  值；[W12-E2 02c] null=冻结形状不符（status 非 ready/被拖卡缺席/order≠成员集
   *  ——均可真实产生），调用方 store 据此终止零写，不落回 B8 settleEdit）。 */
  freezeReroute(gesture: SlotRerouteGesture): FrozenTopicSlotRerouteIntent | null
  /** [W9⑦] 冻结意图入链（内部 settle 写——免用户三闸与 pageVisible；owner/等
   *  前驱/接纳段在执行体）。 */
  reroute(intent: FrozenTopicSlotRerouteIntent): boolean
  /** [W9⑧] 删节点级联正向入口（真实节点菜单手势——冻结三集合→既有链位→owner
     *  同槽）。离页/busy/冻结形状不符=拒绝 false（[W12-E2 02c] 接纳/拒绝均结束
     *  ——不落回旧删除队列）。 */
  removeNode(gesture: TopicRemoveNodeGesture): boolean
  /** [W8/S2] 键盘形：prepared 已按冻结顶构造（归属门已过）；unknownTopicCommand/flight 仍为原图唯一 owner。 */
  historyFromTop(prepared: PreparedTopicHistoryUnitReverse, epochAtFreeze: number): Promise<boolean>
  /**
   * [W8 返工 F1→r2 R2-3] 本图已派发未获终态（请求号已分配、回执未知）逆向意图
   * 的三态分派口，携带本次按键 direction：同向=原号核账（running 在途经
   * sameFlight 领取同一执行）；反向=安全拒绝 false（零写零派发——幂等重发会执
   * 行未抵 main 的旧动作）。null=无此对象（含从未派发的保留意图——那走既有原
   * 号 cancel 路径，不在本口）或会话已不同图/同图新代（不代旧会话发写）。
   */
  reconcileUnresolved(direction: LineageHistoryDirection): Promise<boolean | null>
  /** [W11 片 U] 方向可执行态读面（只读零派发）：本会话已派发回执未知的逆向意图
   *  在场判据（同 reconcileUnresolved 口径）——工具栏按钮同向核账不双禁。 */
  hasUnresolved(direction: LineageHistoryDirection): boolean
}

type UnknownTopicCommand =
  | { kind: 'reverse'; key: string; prepared: PreparedTopicHistoryUnitReverse; epochAtFreeze?: number }

interface TopicCommandFlight {
  key: string
  running: Promise<boolean>
}

export function createLineageTopicIsolationLane(deps: LineageTopicIsolationDeps): LineageTopicIsolationLane {
  const { get, write } = deps
  let unknownTopicCommand: UnknownTopicCommand | null = null
  let topicCommandFlight: TopicCommandFlight | null = null
  const sameUnknown = (key: string): boolean => unknownTopicCommand?.key === key
  const sameFlight = (key: string): boolean => topicCommandFlight?.key === key
  const blocked = (key: string): boolean =>
    (unknownTopicCommand !== null && !sameUnknown(key)) ||
    (topicCommandFlight !== null && !sameFlight(key))
  // 正向与逆向共用每图准入，不复制五份未知请求与在途门面。逆向仍按方向领取。
  const forward = createTopicForward(deps, () => unknownTopicCommand !== null, () => topicCommandFlight?.running ?? null)

  /**
   * [W8/S2] 逆向共享执行核心（W12-E1② 起 W3 无参受控入口已退役——逆向统一经
   * historyFromTop 的冻结顶与原号核账重入两条路）；intentKey/flight/
   * unknownTopicCommand 键空间一致（[workspaceId,folderId,generation,direction]），
   * unknownTopicCommand/flight 仍为原图唯一 owner。retained 未知意图时
   * prepared/epochAtFreeze 都改用原捕获值——原号原载荷核账，不把重试当成对新顶的
   * 第二次操作；epoch 拦截仍只作用于从未派发者（W7b/R6）。
   */
  const runReverse = async (input: {
    direction: LineageHistoryDirection
    folderId: string
    generation: number
    /** 新意图的冻结 epoch（retained 未知时改用原意图捕获值）。 */
    epochAtFreeze: number
    /** 键盘形：已构造 prepared（归属判断在 prepare——domain+单项 scope+scopeId）。 */
    fromTop?: PreparedTopicHistoryUnitReverse
  }): Promise<boolean> => {
    const { direction, folderId, generation } = input
    const intentKey = JSON.stringify([
      currentReaderHistoryWorkspaceId(), folderId, generation, direction
    ])
    if (forward.busy() || blocked(intentKey)) return false
    if (sameFlight(intentKey)) return await topicCommandFlight!.running
    const retained = sameUnknown(intentKey) && unknownTopicCommand?.kind === 'reverse'
      ? unknownTopicCommand.prepared
      : null
    const epochAtFreeze = retained !== null && unknownTopicCommand?.kind === 'reverse'
      ? unknownTopicCommand.epochAtFreeze
      : input.epochAtFreeze

    const execute = async (): Promise<boolean> => {
      let prepared: { done: true; prepared: PreparedTopicHistoryUnitReverse } | { done: false }
      try {
        prepared = retained === null
          ? (input.fromTop !== undefined
              ? { done: true as const, prepared: input.fromTop }
              : await prepareTopicHistoryUnitReverse({
                  workspaceId: currentReaderHistoryWorkspaceId(),
                  domain: 'lineage', scopeId: folderId, direction,
                  // W7d：逆向信封 originInstance 为 strict 必填——lineage 携带图会
                  // 话身份过门（registry 计数为 number，身份以字符串过契约）；
                  // W7c：来源实例照旧必填（图恢复替换退役后无边界按它清除）
                  originInstance: String(generation)
                }))
          : { done: true as const, prepared: retained }
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error)
        write(writeFailure(message, historyWriteErrorSource(direction)))
        showToast(message, 'error')
        deps.settleIoPhase()
        return false
      }
      if (!prepared.done) return false

      try {
        return await deps.chainTask(async () => {
          const drained = await deps.drain()
          if (!drained.ok) return false
          // [W9 返工 B2] 图域冲突待重读门（图族单源=lineage-topic-drain-gate，
          // 逆向核心与正向执行体同门）：排空不放行——先经既有链尾和解，applied
          // 才可继续；未 applied=明确拒绝零派发（不吞不静默重试）。和解后的
          // 身份/epoch 复核由下方既有 admission/epoch 拦承担。
          if (!(await lineageTopicDrainGate(deps, drained, (message) => {
            write(writeFailure(message, historyWriteErrorSource(direction)))
            showToast(message, 'error')
          }))) return false
          // 真实 submit 前才登记 pending；drain 或切图拒绝不遗留旧栈顶。
          if (!admissionFor(deps, folderId, generation, true)) return false
          // W7b/R6 事务前准入＋W7 返工 F1：epoch 拦截只作用于**从未派发**的
          // 新意图（请求号在 submit 内才分配，跳过=零账目缺口；新意图捕获新
          // 代不受影响）。已派发回执未知的保留意图走同号同载荷核账（提交原
          // 号查终态并 ack/reclaim），捕获 epoch 只由回显段跳过旧 UI 上下文。
          const dispatched = retained !== null && retained.request !== undefined
          if (!dispatched && epochAtFreeze !== undefined && get().invalidationEpoch !== epochAtFreeze) return false
          if (unknownTopicCommand === null) {
            unknownTopicCommand = { kind: 'reverse', key: intentKey, prepared: prepared.prepared, epochAtFreeze }
          } else if (unknownTopicCommand.key !== intentKey) return false
          write({ saveStatus: 'saving' })
          const outcome = await submitPreparedTopicHistoryUnitReverse(prepared.prepared)
          unknownTopicCommand = null
          if (get().reverseUnknown) write({ reverseUnknown: false, ...writeFailureCleared() })
          if (!outcome.done || outcome.response.status !== 'committed') {
            if (!outcome.done) {
              const message = outcome.detail ?? outcome.reason
              write(writeFailure(message, historyWriteErrorSource(direction)))
              showToast(message, 'error')
            }
            return false
          }
          // 核账可能是原请求首次送达。跨结构代的旧回显不可用，提交前的读也不能
          // 证明最终图态。历史已结算，之后只重读原图，不再提交这次逆向操作。
          if (epochAtFreeze !== undefined && epochAtFreeze !== get().invalidationEpoch &&
              admissionFor(deps, folderId, generation, false)) {
            write({ needsReload: true })
            await reconcileAtTail(deps)
            return true
          }
          // 已派发结果按原图存活和同代准入；活动图变化不丢旧会话回显。
          // [W9⑧ 拆件申报] 回显按已验子型分派单源=lineage-topic-reverse-echo
          // （边族/色行名/悬浮笔记/拖放重排/删节点级联——逆向
          // bumpRevision=权威外部变化；同族无既裁定位面只结算不导航）。
          const echoed = applyTopicReverseEcho(deps, outcome.response.settledUnit, folderId, generation, outcome.response.committedVersion, epochAtFreeze, true)
          // [W8/S4] 合法回显完成后的提交后定位（资格与可见性核验在 locate 件——
          // 仅当前可见同图/代际/epoch/节点仍匹配；只结算不导航的场景静默跳过）。
          if (echoed) notifyLineageHistorySettled(outcome.response, generation, epochAtFreeze)
          return true
        }).then((applied) => {
          deps.settleIoPhase()
          return applied
        }).catch((error: unknown) => {
          write({ ...writeFailure(String(error), historyWriteErrorSource(direction)),
            reverseUnknown: unknownTopicCommand?.prepared.request !== undefined })
          showToast(String(error), 'error')
          deps.settleIoPhase()
          return false
        })
      } catch {
        return false
      }
    }
    const running = execute().finally(() => {
      if (topicCommandFlight?.key === intentKey) topicCommandFlight = null
    })
    topicCommandFlight = { key: intentKey, running }
    return await running
  }

  return {
    noteHandoff: forward.noteHandoff,
    awaitForwardWrite: forward.wait,
    resolveForwardWrite: forward.resolve,
    edge(gesture) {
      if (!deps.pageVisible()) return false
      const intent = freezeTopicEdgeIntent(gesture, get())
      // [W9④] 新 UUID 不参与画边手势去重；未知时只能显式重交原请求。
      const key = JSON.stringify(intent.payload.kind === 'edge-draw' ? { ...intent.payload, edgeId: null } : intent.payload)
      return forward.accept({ key, intent, action: 'structure' })
    },
    names(names) {
      if (!deps.pageVisible()) return false
      const intent = freezeTopicLineNamesIntent(names, get())
      return forward.accept({ key: JSON.stringify(intent.payload), intent, action: 'structure' })
    },
    note(gesture) {
      return forward.accept(noteCommand(deps, gesture))
    },
    // [W9⑦] dragEnd 唤醒等待者前从原 entry 冻结，重复 finish 的键只含手势身份。
    freezeReroute: (gesture) => freezeTopicSlotRerouteIntent(gesture, get()),
    reroute(intent) {
      return forward.accept({
        key: slotRerouteIntentKey(intent, get()), intent, action: 'structure', background: true,
        accept: () => applyOptimisticReroute(deps, intent)
      })
    },
    removeNode(gesture) {
      if (!deps.pageVisible()) return false
      const intent = freezeTopicRemoveNodeIntent(gesture, get())
      if (intent === null) return false
      return forward.accept({
        key: removeNodeIntentKey(intent, get()), intent, action: 'structure',
        accept: () => applyOptimisticRemove(deps, intent)
      })
    },

    async historyFromTop(prepared, epochAtFreeze) {
      const s = get()
      if (s.status !== 'ready') return false
      return runReverse({
        direction: prepared.direction, folderId: s.folderId, generation: s.sessionGeneration,
        epochAtFreeze, fromTop: prepared
      })
    },

    /**
     * [W8 返工 F1→r2 R2-3] 原号核账口＋方向门（裁定=复审 r1-focus 回执＋主控
     * r2）：只对「已派发（请求号已分配）且回执未知」的保留逆向意图重入
     * runReverse——retained 分支改用原捕获 prepared/epochAtFreeze（同号同载荷
     * 查终态并 ack/回显），不把重试当成对新顶的第二次操作。[R2-3] 同上下文未决
     * entry 按本次按键 direction 分两支：同向=重入核账（running 在途由
     * sameFlight 领取同一执行作等待者）；反向=安全拒绝 false（本次键零写、栈不
     * 动、不重发旧动作、不读 fresh top——renderer 隔离桥无只读 request query，
     * 原号核账实为幂等重发、会执行未抵 main 的动作）。从未派发的保留意图不在
     * 本口（其失效路径=W7b/R6 原号 cancel）；同图新代/非本图上下文一律 null（不
     * 代旧会话或另一图发写——可见图凭据门在端口件）。
     */
    async reconcileUnresolved(direction: LineageHistoryDirection) {
      if (unknownTopicCommand === null || unknownTopicCommand.kind !== 'reverse') return null
      if (unknownTopicCommand.prepared.request === undefined) return null
      const [workspaceId, folderId, generation, entryDirection] =
        JSON.parse(unknownTopicCommand.key) as [string, string, number, LineageHistoryDirection]
      if (workspaceId !== currentReaderHistoryWorkspaceId()) return null
      const s = get()
      if (s.folderId !== folderId || s.sessionGeneration !== generation) return null
      if (entryDirection !== direction) return false
      return runReverse({ direction: entryDirection, folderId, generation, epochAtFreeze: unknownTopicCommand.epochAtFreeze ?? s.invalidationEpoch })
    },

    /**
     * [W11 片 U] 方向可执行态读面（只读零派发）：本会话是否存在已派发回执未知
     * 的逆向意图（unknown 原号核账路径在场）。判据与 reconcileUnresolved 同口径
     * （同 workspace/同图/同代/同方向且请求号已分配）；工具栏按钮据此不把同向
     * 核账路径双禁。running 在途由入口级在途槽语义承接（同向并入/反向拒绝），
     * 不在本读面重复。
     */
    hasUnresolved(direction: LineageHistoryDirection): boolean {
      const retained = unknownTopicCommand
      if (retained === null || retained.kind !== 'reverse' || retained.prepared.request === undefined) return false
      const [workspaceId, folderId, generation, entryDirection] =
        JSON.parse(retained.key) as [string, string, number, LineageHistoryDirection]
      if (workspaceId !== currentReaderHistoryWorkspaceId() || entryDirection !== direction) return false
      const s = get()
      return s.folderId === folderId && s.sessionGeneration === generation
    }
  }
}

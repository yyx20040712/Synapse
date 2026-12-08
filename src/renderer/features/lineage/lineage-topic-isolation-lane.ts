/**
 * W3 隔离课题历史的 per-graph 命令控制器。每幅图只保留一个结果未知请求；
 * 同意图沿 W2 形态复用原冻结对象，不同意图等待同图明确结算。
 * [W8/S2] 键盘形逆向 historyFromTop 与 W3 history 共用 runReverse 核心
 * （prepared 已按冻结顶构造、错图归属判断在 prepare；owner/epoch 口径不变）。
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
  prepareTopicNodeMove,
  submitPreparedTopicHistoryUnitReverse,
  submitPreparedTopicNodeMove,
  topicHistoryIsolationActive,
  type FrozenTopicNodeMove,
  type PreparedTopicHistoryUnitReverse
} from '../../shared/history/topic-history-client'
import { currentReaderHistoryWorkspaceId } from '../../shared/history/reader-history-backend'
import { showToast } from '../../shared/ui/toast-store'
import { notifyLineageHistorySettled } from './lineage-history-locate'
import { applyTopicEdgeEcho } from './lineage-topic-edge-echo'
import {
  freezeTopicEdgeIntent,
  runTopicEdgeIntent,
  type FrozenTopicEdgeIntent,
  type TopicEdgeGesture,
  type TopicEdgeOwnerGate
} from './lineage-topic-edge-intent'
import {
  freezeTopicLineNamesIntent,
  runTopicLineNamesIntent,
  type FrozenTopicLineNamesIntent,
  type TopicLineNamesOwnerGate
} from './lineage-topic-line-names-intent'
import { applyTopicLineNamesEcho } from './lineage-topic-line-names-echo'
import { freezeTopicNoteIntent, type FrozenTopicNoteIntent, type TopicNoteGesture } from './lineage-topic-note-intent'
import { runTopicNoteIntent, type TopicNoteOwnerGate } from './lineage-topic-note-run'
import { applyTopicNoteEcho } from './lineage-topic-note-echo'
import {
  freezeTopicSlotRerouteIntent,
  type FrozenTopicSlotRerouteIntent,
  type SlotRerouteGesture
} from './lineage-topic-slot-intent'
import { runTopicSlotRerouteIntent, slotRerouteIntentKey, type TopicSlotRerouteOwnerGate } from './lineage-topic-slot-run'
import { applyTopicSlotRerouteEcho } from './lineage-topic-slot-echo'
import { admissionFor, applyTopicNodeEcho } from './lineage-topic-node-echo'
import type { LineageHistoryDirection } from '@shared/ipc/lineage-history.schemas'
import { historyWriteErrorSource, writeFailure } from './lineage-write-failure'
import type { DrainOutcome } from './lineage-write-queue'
import type { LineageSession, SessionPatch } from './lineage-session-registry'

export interface LineageTopicIsolationDeps {
  get(): LineageSession
  write(patch: SessionPatch): void
  isActive(): boolean
  alive(): boolean
  pageVisible(): boolean
  chainTask<T>(task: () => Promise<T>): Promise<T>
  drain(): Promise<DrainOutcome>
  settleIoPhase(): void
}

export interface LineageTopicIsolationLane {
  move(node: { id: string; x: number | null; y: number | null }, x: number, y: number): boolean
  /** [W9④] 独立边编辑五子型正向入口（冻结→既有链位→owner 同槽；执行体在 intent 件）。 */
  edge(gesture: TopicEdgeGesture): boolean
  /** [W9⑤] 色行名整批正向入口（六行 after=手势值；before 在 freeze 按手势时会话冻结）。 */
  names(names: string[]): boolean
  /** [W9⑥] 悬浮笔记三子型正向入口（建/改正文坐标/删——冻结→既有链位→owner 同
   *  槽；接纳段在 intent 件 owner 检查后同步乐观投影+P2 动作引用认领；residual
   *  内部收口写免 pageVisible）。 */
  note(gesture: TopicNoteGesture): boolean
  /** [W9⑦] 拖放落位冻结（store 在 dragEnd 唤醒等待者之前同步调用——原 entry
   *  值；null=隔离未装配/冻结形状不符，落回既有 B8 settleEdit 路径）。 */
  freezeReroute(gesture: SlotRerouteGesture): FrozenTopicSlotRerouteIntent | null
  /** [W9⑦] 冻结意图入链（内部 settle 写——免用户三闸与 pageVisible；owner/等
   *  前驱/接纳段在执行体）。 */
  reroute(intent: FrozenTopicSlotRerouteIntent): boolean
  history(direction: LineageHistoryDirection): Promise<boolean>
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
}

type UnknownTopicCommand =
  | { kind: 'move'; key: string; prepared: FrozenTopicNodeMove; epochAtFreeze?: number }
  | { kind: 'reverse'; key: string; prepared: PreparedTopicHistoryUnitReverse; epochAtFreeze?: number }
  | { kind: 'edge'; key: string; prepared: FrozenTopicEdgeIntent; epochAtFreeze?: number }
  | { kind: 'names'; key: string; prepared: FrozenTopicLineNamesIntent; epochAtFreeze?: number }
  | { kind: 'note'; key: string; prepared: FrozenTopicNoteIntent; epochAtFreeze?: number }
  | { kind: 'reroute'; key: string; prepared: FrozenTopicSlotRerouteIntent; epochAtFreeze?: number }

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
  // [W9④] 边意图 owner 门面：同图单 owner 槽（unknownTopicCommand/flight）与 move/
  // reverse 共用——本件不另造一套；执行体（链序/提交/回显）在 lineage-topic-edge-intent。
  const edgeOwner: TopicEdgeOwnerGate = {
    blocked,
    sameFlight,
    retainedPrepared: (key) =>
      unknownTopicCommand?.kind === 'edge' && unknownTopicCommand.key === key ? unknownTopicCommand.prepared : null,
    beginUnknown: (key, prepared, epochAtFreeze) => {
      if (unknownTopicCommand === null) {
        unknownTopicCommand = { kind: 'edge', key, prepared, epochAtFreeze }
        return true
      }
      return unknownTopicCommand.key === key
    },
    clearUnknown: () => { unknownTopicCommand = null },
    setFlight: (key, running) => { topicCommandFlight = { key, running } },
    clearFlight: (key) => { if (topicCommandFlight?.key === key) topicCommandFlight = null }
  }
  // [W9⑤] 色行名 owner 门面：同一 per-graph 单槽（unknownTopicCommand/flight）
  // 的类型视图——不另造一套槽位
  const namesOwner: TopicLineNamesOwnerGate = {
    blocked,
    sameFlight,
    retainedPrepared: (key) =>
      unknownTopicCommand?.kind === 'names' && unknownTopicCommand.key === key ? unknownTopicCommand.prepared : null,
    beginUnknown: (key, prepared, epochAtFreeze) => {
      if (unknownTopicCommand === null) {
        unknownTopicCommand = { kind: 'names', key, prepared, epochAtFreeze }
        return true
      }
      return unknownTopicCommand.key === key
    },
    clearUnknown: () => { unknownTopicCommand = null },
    setFlight: (key, running) => { topicCommandFlight = { key, running } },
    clearFlight: (key) => { if (topicCommandFlight?.key === key) topicCommandFlight = null }
  }
  // [W9⑥] 悬浮笔记 owner 门面：同一 per-graph 单槽的类型视图——不另造一套槽位
  const noteOwner: TopicNoteOwnerGate = {
    blocked,
    sameFlight,
    currentFlight: () => topicCommandFlight?.running ?? null,
    retainedPrepared: (key) =>
      unknownTopicCommand?.kind === 'note' && unknownTopicCommand.key === key ? unknownTopicCommand.prepared : null,
    beginUnknown: (key, prepared, epochAtFreeze) => {
      if (unknownTopicCommand === null) {
        unknownTopicCommand = { kind: 'note', key, prepared, epochAtFreeze }
        return true
      }
      return unknownTopicCommand.key === key
    },
    clearUnknown: () => { unknownTopicCommand = null },
    setFlight: (key, running) => { topicCommandFlight = { key, running } },
    clearFlight: (key) => { if (topicCommandFlight?.key === key) topicCommandFlight = null }
  }
  // [W9⑦] 拖放重排 owner 门面：同一 per-graph 单槽的类型视图——不另造一套槽位；
  // markSettled=同手势（dragId）终态门闩（lane.reroute 短路——重复 finish 零派发）
  let settledRerouteKey: string | null = null
  const rerouteOwner: TopicSlotRerouteOwnerGate = {
    blocked,
    sameFlight,
    currentFlight: () => topicCommandFlight?.running ?? null,
    retainedPrepared: (key) =>
      unknownTopicCommand?.kind === 'reroute' && unknownTopicCommand.key === key ? unknownTopicCommand.prepared : null,
    beginUnknown: (key, prepared, epochAtFreeze) => {
      if (unknownTopicCommand === null) {
        unknownTopicCommand = { kind: 'reroute', key, prepared, epochAtFreeze }
        return true
      }
      return unknownTopicCommand.key === key
    },
    clearUnknown: () => { unknownTopicCommand = null },
    markSettled: (key) => { settledRerouteKey = key },
    setFlight: (key, running) => { topicCommandFlight = { key, running } },
    clearFlight: (key) => { if (topicCommandFlight?.key === key) topicCommandFlight = null }
  }

  /**
   * [W8/S2] 逆向共享执行核心：W3 受控入口（history——prepare 自行 sync 取顶）与键盘
   * 入口（historyFromTop——prepared 已按冻结顶构造，不 restack/不另读）同走一条链；
   * intentKey/flight/unknownTopicCommand 键空间一致（[workspaceId,folderId,generation,
   * direction]），unknownTopicCommand/flight 仍为原图唯一 owner。retained 未知意图时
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
    if (blocked(intentKey)) return false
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
                  // W7c：同身份即恢复替换边界的清除匹配键（来源实例等值）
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
          if (!(await deps.drain()).ok) return false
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
          if (!outcome.done || outcome.response.status !== 'committed') {
            if (!outcome.done) {
              const message = outcome.detail ?? outcome.reason
              write(writeFailure(message, historyWriteErrorSource(direction)))
              showToast(message, 'error')
            }
            return false
          }
          // 已派发结果按原图存活和同代准入；活动图变化不丢旧会话回显。
          // [W9④/⑤/⑥] 回显按已验子型分派：node-move 走既有判读，边族走类型化边回
          // 显（删除后不选替代物——edge/remove 端态缺席），色行名走本件整组六行
          // 回显（无既裁定位面——色板关闭不为定位强行打开编辑器），悬浮笔记走
          // 类型化笔记回显（逆向 bumpRevision=权威外部变化；同族无既裁定位面——
          // 只结算，不选代理不开编辑框）。
          const echoed = applyTopicNodeEcho(deps, outcome.response.settledUnit, folderId, generation, outcome.response.committedVersion, epochAtFreeze) ||
            applyTopicEdgeEcho(deps, outcome.response.settledUnit, folderId, generation, outcome.response.committedVersion, epochAtFreeze) ||
            applyTopicLineNamesEcho(deps, outcome.response.settledUnit, folderId, generation, outcome.response.committedVersion, epochAtFreeze) ||
            applyTopicNoteEcho(deps, outcome.response.settledUnit, folderId, generation, outcome.response.committedVersion, epochAtFreeze, true) ||
            applyTopicSlotRerouteEcho(deps, outcome.response.settledUnit, folderId, generation, outcome.response.committedVersion, epochAtFreeze, true)
          // [W8/S4] 合法回显完成后的提交后定位（资格与可见性核验在 locate 件——
          // 仅当前可见同图/代际/epoch/节点仍匹配；只结算不导航的场景静默跳过）。
          if (echoed) notifyLineageHistorySettled(outcome.response, generation, epochAtFreeze)
          return true
        }).then((applied) => {
          deps.settleIoPhase()
          return applied
        }).catch((error: unknown) => {
          write(writeFailure(String(error), historyWriteErrorSource(direction)))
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
    /** [W9④] 独立边编辑五子型正向（手势原参→冻结→既有链位）。离页=拒绝（busy
     * 语义——接纳反馈不冒称落库成功，区别于 move 的静默丢弃）。 */
    edge(gesture: TopicEdgeGesture): boolean {
      if (!topicHistoryIsolationActive()) return false
      if (!deps.pageVisible()) return false
      return runTopicEdgeIntent({ deps, owner: edgeOwner, intent: freezeTopicEdgeIntent(gesture, get()) })
    },

    /** [W9⑤] 色行名整批正向（六行 after→冻结→既有链位）。离页=拒绝（busy 语义
     *  ——同 edge 薄壳：接纳反馈不冒称落库成功）。 */
    names(names: string[]): boolean {
      if (!topicHistoryIsolationActive()) return false
      if (!deps.pageVisible()) return false
      return runTopicLineNamesIntent({ deps, owner: namesOwner, intent: freezeTopicLineNamesIntent(names, get()) })
    },

    /** [W9⑥] 悬浮笔记三子型正向（手势原参→冻结→既有链位；接纳段在 intent 件
     *  owner 检查后同步乐观投影+P2 认领）。离页=user 手势=拒绝（busy——草稿由
     *  再水化保真）；residual 内部收口写免页门（quit/切工作区发生在页外）。 */
    note(gesture: TopicNoteGesture): boolean {
      if (!topicHistoryIsolationActive()) return false
      return runTopicNoteIntent({ deps, owner: noteOwner, gesture, intent: freezeTopicNoteIntent(gesture, get()) })
    },

    /** [W9⑦] 拖放落位冻结：从本会话（原 entry）数据同步冻结——隔离未装配=
     *  null（落回既有 B8）；形状不符=null（同④ removeEdge 缺行先例）。 */
    freezeReroute(gesture: SlotRerouteGesture): FrozenTopicSlotRerouteIntent | null {
      if (!topicHistoryIsolationActive()) return null
      return freezeTopicSlotRerouteIntent(gesture, get())
    },

    /** [W9⑦] 冻结意图入链（内部 settle 写）。同手势（dragId）终态门闩短路——
     *  重复 finish 零派发零写；连拖=不同 dragId 各自入链。 */
    reroute(intent: FrozenTopicSlotRerouteIntent): boolean {
      if (!topicHistoryIsolationActive()) return false
      const s = get()
      if (settledRerouteKey !== null && settledRerouteKey === slotRerouteIntentKey(intent, s)) return true
      return runTopicSlotRerouteIntent({ deps, owner: rerouteOwner, intent })
    },

    move(node, x, y) {
      if (!topicHistoryIsolationActive()) return false
      if (!deps.pageVisible()) return true
      // F-UNDOHIST-02：同代刷新可改变当前坐标；同目标重试仍复用完整冻结请求。
      const intentKey = JSON.stringify([
        currentReaderHistoryWorkspaceId(), get().folderId, get().sessionGeneration,
        node.id, x, y
      ])
      if (blocked(intentKey) || sameFlight(intentKey)) return true
      const retained = sameUnknown(intentKey) && unknownTopicCommand?.kind === 'move'
        ? unknownTopicCommand.prepared
        : null
      const generation = get().sessionGeneration
      const folderId = get().folderId
      // W7b/R6：意图冻结时捕获目标图结构失效代（真实派发紧前复核）。
      const epochAtFreeze = retained === null
        ? get().invalidationEpoch
        : (unknownTopicCommand?.kind === 'move' ? unknownTopicCommand.epochAtFreeze : undefined)
      // 坐标与 session 在入链前冻结；链入口同步占位，让现有 save 等待位移。
      // W7c/R3-补编：正向意图携带来源图会话身份（strict 必填——恢复替换边界据
      // 它等值匹配清除旧会话单元；身份入冻结对象，重试沿原冻结件不换身份）。
      const preparation = retained === null
        ? prepareTopicNodeMove({
            kind: 'node-move', workspaceId: currentReaderHistoryWorkspaceId(),
            folderId, nodeId: node.id,
            before: { x: node.x, y: node.y }, after: { x, y }
          }, String(generation))
        : Promise.resolve({ done: true as const, prepared: retained })

      const execute = async (): Promise<boolean> => {
        try {
          return await deps.chainTask(async () => {
            const prepared = await preparation
            if (!prepared.done) {
              write(writeFailure('课题历史会话已变化', 'save'))
              showToast('课题历史会话已变化', 'error')
              return false
            }
            if (!admissionFor(deps, folderId, generation, false)) return false
            if (!deps.pageVisible()) return false
            if (!(await deps.drain()).ok) return false
            if (!admissionFor(deps, folderId, generation, false)) return false
            if (!deps.pageVisible()) return false
            // W7b/R6 事务前准入＋W7 返工 F1：epoch 拦截只作用于**从未派发**的
            // 新意图（结构失效已推进→不派发不分配请求号，零写零账目缺口；新
            // 意图捕获新代不受影响）。已派发回执未知的保留意图走同号同载荷核
            // 账（重试=提交原号查终态并 ack/reclaim），捕获 epoch 只由回显段
            // 跳过旧 UI 上下文，不拦核账提交。
            const dispatched = retained !== null && retained.request !== undefined
            if (!dispatched && epochAtFreeze !== undefined && get().invalidationEpoch !== epochAtFreeze) return false
            if (unknownTopicCommand === null) {
              unknownTopicCommand = { kind: 'move', key: intentKey, prepared: prepared.prepared, epochAtFreeze }
            } else if (unknownTopicCommand.key !== intentKey) return false
            write({ saveStatus: 'saving' })
            const outcome = await submitPreparedTopicNodeMove(prepared.prepared)
            unknownTopicCommand = null
            if (!outcome.done) {
              const message = outcome.detail ?? outcome.reason
              write(writeFailure(message, 'save'))
              showToast(message, 'error')
              return false
            }
            if (outcome.response.status === 'committed') {
              applyTopicNodeEcho(deps, outcome.response.settledUnit, folderId, generation, outcome.response.committedVersion, epochAtFreeze)
            }
            return true
          }).then((applied) => {
            deps.settleIoPhase()
            return applied
          }).catch((error: unknown) => {
            write(writeFailure(String(error), 'save'))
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
      void running
      return true
    },

    async history(direction) {
      const s = get()
      if (!topicHistoryIsolationActive() || s.status !== 'ready') return false
      // W7b/R6：意图冻结时捕获目标图结构失效代（真实派发紧前复核与回显跳过）。
      return runReverse({
        direction, folderId: s.folderId, generation: s.sessionGeneration, epochAtFreeze: s.invalidationEpoch
      })
    },

    async historyFromTop(prepared, epochAtFreeze) {
      const s = get()
      if (!topicHistoryIsolationActive() || s.status !== 'ready') return false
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
    }
  }
}

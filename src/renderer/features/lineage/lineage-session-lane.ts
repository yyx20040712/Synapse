/**
 * [B4 L2 / 设计稿 §2.2/§2.3/§2.5 #3-#23/§6.2/§8.1/§9.2/§11.2] lineage-session-lane ——
 * 每 folder 一条串行写命令链（§2.2「lineage 每个 folder 一条串行写命令链」；L1 宿主
 * lineage.store 内联的单链按会话参数化迁出——store 降为活动投影薄壳）。
 *
 * ── 行为层 ──
 * - 组成：write-queue（暂存+串行链）/同步单元 recorder/13 编辑入口/history-unit/
 *   和解链任务/finalize/idle timer——全部读写绑定**发起时所属的 entry**（registry
 *   注入 write/read/isActive），不读活动投影：后台 flush 的回显只回写原会话。
 * - 链内序（§2.2/§6.2）：普通写 →（needsReload=1 时）和解 → history → 定稿清账。
 * - idle-flush timer：[回炉 W-D2a·T-B05/T-W02] 调度（timer 句柄/代际/arm/cancel/到期
 *   分发）外移=lineage-idle-scheduler（自本件外移，行为注释随代码迁驻该件头注）；本件
 *   装配并持有该调度件——编辑单元完成（非 no-op）与活动会话草稿变更沿重排，history/
 *   finalize/save/flushFirst 入链前取消（切图离场与 registry.cancelAllIdle 经导出的
 *   cancelIdle），会话消亡 dispose。
 * - IO 相位（[回炉 W-B2·R-B3] §2.4「有在途必须为 saving」）：runReconcile 与 inflight 同一
 *   写点发布 saving（原只写 inflight——和解读在途期停在 clean），退出统一收 F=0 相位
 *   （settleIoPhase：error 保留、否则按 Q）；reconcileNow 的相位收口沿用同一助手。
 *   [B5 设计稿 §6.1] 和解失败的来源由**发起命令显式传入** runReconcile(source)：history
 *   命令=history-undo／history-redo（经 history-unit 的 reconcile 端口），save／finalize／
 *   普通 flush／reconcileNow='save'——不持可变 currentSource、不靠 inflight 反推；finalize 的
 *   #10 记失败（含 remap 后写存活会话）恒 'save'。
 * - editUnit 闸（#3/#4）：同会话 saving 编辑锁（INV-94）+ quit/conflict
 *   冻结 + 未完成拖拽两态（§9.3）——拒绝零副作用。settle 域（settleEdit 的 body
 *   同步执行期）免这三道用户闸——同会话不并发由链内串行保证。
 *   闸的挂点来历（[回炉 W-D2a·T-B04] 恢复自 lineage.store HEAD 注释）：[F-VISFB-64] closing
 *   gate 挂点——lineage 用户操作在 enqueue 前经 editUnit 统一入口冻结（undo 逆写=用户动作
 *   同闸——设计 §④ 写源表；原统一入口名=beginUnit）；quit 收口 ②.5 fireLineageNoteCommit 经
 *   runQuitInternal 豁免域放行。[F-VISFB-65] recovery 门已随恢复副本退役删除（[Task 4 L]）；
 *   [F-VISFB-65 单元二] conflictWaitBlocked=modal 挂起期门（§7——flushing 守卫外的显式第二道位）。
 * - 内部 settle 写路径（[回炉 W-B2·R-B2] §9.3 落位数据写、§12.2「内部 flush 放行」）
 *   =settleEdit（见函数头注）。
 * - historyCommand（#12-#19）：no-op 判据→先提交草稿、取消 idle timer（§9.2
 *   「取消旧 idle timer」）→入链 flush-then-unit；finalize（#20-#23）：先取消 idle
 *   timer→drain→和解先行→定稿清账。和解先行遇和解被丢（读到达时应用判据不成立、
 *   位保留）：链在 drain 新 Q 后按当前 epoch 有界续拉（[回炉 W-B3·R-B7]
 *   lineage-reconcile-tail——#20c/#13c）——续拉成功才定稿／才执行 history-unit；续拉
 *   仍未应用＝不定稿／不执行、位保留；续拉前新写失败＝按预 flush 失败处置；孤儿会话
 *   停止。和解失败（#20b/#13b）不续拉——重试留给下一次命令。
 * - flushFirst（§2.5 #32/§8.1 步 2）：切换离场的 fire-and-forget 落库（不等回执；
 *   失败驻本会话 error）；save=IO 收口不定稿（退出握手/课题切换消费面）。
 * - reconcileNow（§2.6 #41/#34）：活动会话 IO clean 时入链单飞和解（F=reconcile）。
 * - 和解准入（[回炉 W-B1·R-B4/R-remap]）：runReconcile 起首复核会话身份——会话已
 *   不存活（删除/改键后的孤儿）不发 keyed 读；本链已 remap 落库则和解由
 *   存活会话承担（返回其落定 Promise——本链的 flush 尾/finalize 等待它，IO 收口
 *   语义不破、恰一次单飞）。finalize 的 #10 记失败在 remap 后写存活会话。
 *
 * ── 接口层 ── export function createSessionLane(deps): SessionLane
 *
 * ── 架构层 ── 纯编排件：会话读写经 deps 注入（registry 单一写路径）；不 import
 * lineage.store/registry（零环）。
 */
import { api, unwrap } from '../../api/client'
import type { LineageEditCommandKind, LineageHistoryDirection } from '@shared/ipc/lineage-history.schemas'
import type { WriteAction } from '@shared/models/lineage-edit'
import { quitWriteBlocked } from '../../app/quit-closing-gate'
import { showToast } from '../../shared/ui/toast-store'
import { conflictWaitBlocked } from './conflictResolution'
import { fireLineageNoteCommit, fireLineageNoteIdleCommit, hasNoteDraftIdleHandle, noteDraftPending } from './lineage-note-draft'
import { currentNoteWriteSource } from './lineage-note-draft-identity'
import { settledIoPhase } from './lineage-io-phase'
import { createWriteQueue, type WriteQueueDeps } from './lineage-write-queue'
import type { ReconcileOutcome } from './lineage-write-conflicts'
import { createSessionRecorder, type EditUnit, type SessionRecorderDeps } from './lineage-session-ops'
import { createEditCommands, type EditCommands } from './lineage-edit-commands'
import { createNoteOps, type NoteOps } from './lineage-note-ops'
import { createHistoryUnit } from './lineage-history-unit'
import { createSessionCloseout } from './lineage-session-closeout'
import { hasFailedForward, hasOutstandingForward, type ForwardWrite } from './lineage-forward-state'
import { createIdleScheduler } from './lineage-idle-scheduler'
import type { PreparedTopicHistoryUnitReverse } from '../../shared/history/topic-history-client'
import { createLineageTopicIsolationLane } from './lineage-topic-isolation-lane'
import type { FrozenTopicSlotRerouteIntent, SlotRerouteGesture } from './lineage-topic-slot-intent'
import { reanchorHistory, type EntityEcho } from './lineage-history-commands'
import type { LineageGraphIdentity } from './lineage-session-model'
import { writeFailure, type LineageWriteErrorSource } from './lineage-write-failure'
import type { LineageSession, SessionEntry, SessionPatch } from './lineage-session-registry'
import type { RemapSurvivor } from './lineage-session-remap'

export interface SessionLaneDeps {
  entry: SessionEntry
  /** 该会话的写入口（registry 单一写路径——孤儿 entry 只落物理账本） */
  write(patch: SessionPatch): void
  /** 活动会话（悬浮笔记草稿只属活动图） */
  isActive(): boolean
  /** 脉络页挂载边界（ViewHost 生命周期——隔离命令准入） */
  pageVisible(): boolean
  /** 未完成拖拽两态（§9.3——闸面） */
  dragPending(): boolean
  /** keyed 权威和解读（loader——#34/#35/#41/#43） */
  reconcile(): Promise<ReconcileOutcome>
  /** ghost 降级 remap 主图后的会话面收口（清该会话 focusSet） */
  clearFocus(): void
  /** [回炉 W-B1·R-remap] 本会话写链经 ghost remap 落入库（drain 成功收尾：队列空、写 IPC
   *  全部落地）→宿主执行终态迁移；返回存活会话句柄（和解落定＋写入口） */
  onRemapLanded?(to: string): RemapSurvivor | null
  /** 会话仍注册（删除后=false——#19 迟到回显判据） */
  alive(): boolean
}

/** [W5a-2] 只收口不清账体的结果（revisionAtEnd 供捕获修订比对）。 */
export interface LineageCloseoutOutcome {
  ok: boolean
  /** 失败原因：busy=入口守卫拒绝 / flush-failed=预 flush 失败 / conflict=CONFLICT 丢弃 / reconcile-not-applied=和解未应用 */
  reason?: 'busy' | 'flush-failed' | 'conflict' | 'reconcile-not-applied'
  revisionAtEnd: number
}

export interface SessionLane {
  noteHandoff(): Promise<boolean> | null
  awaitForwardWrite(): Promise<boolean>
  resolveForwardWrite(issue: ForwardWrite, discard: boolean): Promise<boolean>
  retryQueue(): void
  readonly commands: EditCommands
  readonly noteOps: NoteOps
  enqueue(action: WriteAction): void
  /** 同步编辑单元边界（gate 拒绝=false——零副作用） */
  editUnit(command: LineageEditCommandKind, body: (unit: EditUnit) => void): boolean
  /** [回炉 W-B2·R-B2] 内部 settle 写路径：落位数据写串行入本会话写链、不经用户编辑闸（见实现处头注）；
   *  Promise=是否应用（body 抛错=false）——调用方通常不等待，落库由出口紧随其后的 flush 承担 */
  settleEdit(body: () => void): Promise<boolean>
  /** [W9⑦] 拖放落位冻结（store 在 dragEnd 唤醒等待者之前同步调用；[W12-E2 02c]
   *  冻结形状不符=null——调用方 store 终止零写，不落回 B8 settleEdit 路径）。 */
  freezeReroute(gesture: SlotRerouteGesture): FrozenTopicSlotRerouteIntent | null
  /** [W9⑦] 冻结意图入链（内部 settle 写——免用户三闸；owner/等前驱/接纳段在执行体）。 */
  reroute(intent: FrozenTopicSlotRerouteIntent): boolean
  /** [回炉 W-B2·D-3] 草稿内容变更沿：活动会话重排 idle timer（草稿属活动图） */
  draftChanged(): void
  /**
   * [E2 回炉 r1-F2] 最近一次 residual 笔记意图的执行终态回执（null=本链无在途
   * residual 课题意图——B8 legacy 路径/早退，交接方按既有队列语义承接）。
   * Promise 结算=true=已落库或行已证实在场；false=终局拒绝/结果未知/拦截零提交。
   * 消费方=settleNoteDraftResidual（lane.save() 之后 await——课题链意图在链内
   * 串行，save 等到其落定，回执必已结算）。
   */
  residualNoteOutcome(): Promise<boolean> | null
  historyCommand(direction: LineageHistoryDirection): Promise<boolean>
  /** [W8/S2] 键盘形隔离逆向：错图前置门先于草稿提交/idle 取消（见实现处头注）。 */
  isolationHistoryFromTop(prepared: PreparedTopicHistoryUnitReverse, identity: LineageGraphIdentity): Promise<boolean>
  /** [W8 返工 F1→r2] 本图已派发未决逆向意图三态分派＋方向门（null=无未决；实现处头注）。 */
  isolationReconcileUnresolved(direction: LineageHistoryDirection): Promise<boolean | null>
  /** [W11 片 U] 本图已派发未决逆向意图读面（按钮态同向核账不双禁——只读零派发）。 */
  isolationHasUnresolved(direction: LineageHistoryDirection): boolean
  /** 显式保存（#20-#23）：true=已定稿 */
  finalize(): Promise<boolean>
  /** [W5a-2] 全局收口的只收口不清账体（drain+必要和解+冲突判据——见 lineage-closeout-port） */
  closeout(): Promise<LineageCloseoutOutcome>
  /** IO 收口（不定稿）——可等待 */
  save(): Promise<void>
  /** 切换离场 flush-first（fire-and-forget） */
  flushFirst(): void
  /** 活动会话立即单飞和解（#41/#34） */
  reconcileNow(): Promise<ReconcileOutcome>
  cancelIdle(): void
  /** 会话消亡：取消 idle timer（在途链任务自然落定到原 entry） */
  dispose(): void
}

type HostPatch<H> = Partial<H> | ((s: H) => Partial<H>)

export function createSessionLane(deps: SessionLaneDeps): SessionLane {
  const get = (): LineageSession => deps.entry.data
  const write = deps.write
  const hostSet =
    <H extends object>(patch: HostPatch<H>): void =>
      write(patch as unknown as SessionPatch)

  // ── idle-flush 调度（[回炉 W-D2a·T-B05/T-W02] 纯件=lineage-idle-scheduler：timer 句柄/代际/arm/cancel/到期
  //    分发驻该件，行为注释随代码迁驻其头注；本件注入会话读面、草稿注册族与本链 flush 入链口）──
  const idle = createIdleScheduler({
    read: get,
    isActive: deps.isActive,
    draftPending: () => !hasFailedForward(get()) && noteDraftPending(),
    commitDraft: fireLineageNoteIdleCommit,
    hasDraftIdleHandle: () => !hasFailedForward(get()) && hasNoteDraftIdleHandle(),
    flush: () => wq.flush()
  })

  /** [回炉 W-B2·R-B3] F=0 相位收口（在途任务自身的收尾处调用；链的 finally 清 F 之前/之后
   *  均可——结果只读 Q 与 error）：error 保留，否则按 Q 得 dirty|clean（§2.4「无在途不得停留在 saving」） */
  const settleIoPhase = (): void => {
    const next = settledIoPhase(get())
    if (get().saveStatus !== next) write({ saveStatus: next })
  }
  /** 本链 remap 落库后的存活会话句柄（drain 收尾时捕获——此后本链的和解读与之无关） */
  let remap: RemapSurvivor | null = null
  /** 和解链任务装配位（链内调用——读失败折叠 failed+error，位保留不定稿 #10c）；
   *  [B5 §6.1] source=发起命令的失败来源（和解失败按它记——由各调用点显式传入） */
  const runReconcile = async (source: Exclude<LineageWriteErrorSource, null>): Promise<ReconcileOutcome> => {
    if (remap !== null) return remap.settled // remap 已落库：和解由存活会话承担——本链等待其落定
    if (!deps.alive()) return 'dropped' // 孤儿会话：不再发 keyed 读（迟到响应本就按身份键丢弃）
    // [回炉 W-B2·R-B3] 与 inflight 同一写点发布 saving（§2.4「有在途必须为 saving」——原只写 inflight，
    // 和解读在途期相位停在 drain 收尾留下的 clean）；退出（成功/dropped/失败）统一收 F=0 相位
    write({ inflight: { kind: 'reconcile', epoch: get().invalidationEpoch }, saveStatus: 'saving' })
    try {
      return await deps.reconcile()
    } catch (e) {
      write(writeFailure(e instanceof Error ? e.message : String(e), source)) // 失败三字段同批写入（[B5 §6.1]）
      return 'failed'
    } finally {
      settleIoPhase()
    }
  }
  const wq = createWriteQueue({
    set: hostSet<WriteQueueDeps['set'] extends (patch: infer P) => void ? P : never>,
    get,
    onEcho: (echo: EntityEcho) => write((s) => ({
      ...reanchorHistory({ undoStack: s.undoStack, redoStack: s.redoStack }, echo),
      // 只有普通写的真实回显才计入 D1；不能用乐观置位或已加载的卡片代替。
      ...(s.unfinalized ? { savedOutsideHistory: true } : {})
    })),
    reconcile: () => runReconcile('save'), // 普通 flush 的链尾和解=save 来源（[B5 §6.1]）
    alive: deps.alive,
    onRemapMain: deps.clearFocus,
    onRemapLanded: (to) => {
      remap = deps.onRemapLanded?.(to) ?? null // [回炉 W-B1·R-remap] 终态迁移落位；句柄留给本链任务体其后段
    }
  })
  // [E2 回炉 r1-F2] residual 笔记交接的意图终态回执（单槽 deferred）：armed 于
  // isolatedNote 对 residual 接纳入链的同步点；settle 域调用方串行（quit/切工作区/
  // 切图各自 await 交接），单槽不承载并发多意图归属
  let pendingResidualNoteOutcome: Promise<boolean> | null = null
  let resolveResidualNoteOutcome: ((landed: boolean) => void) | null = null
  const armResidualNoteOutcome = (): void => {
    pendingResidualNoteOutcome = new Promise<boolean>((resolve) => { resolveResidualNoteOutcome = resolve })
  }
  const topicIsolation = createLineageTopicIsolationLane({
    get,
    write,
    isActive: deps.isActive,
    alive: deps.alive,
    pageVisible: deps.pageVisible,
    chainTask: wq.chain,
    drain: () => wq.drain(),
    reconcile: () => runReconcile('save'), // [W9 返工 B2] 复合执行体链尾和解=flush 尾同一端口
    settleIoPhase,
    // [E2 回炉 r1-F2] residual 笔记意图执行终态回执（单槽 deferred——归属前提见
    // TopicNoteLaneDeps.setResidualNoteReceipt；槽在 isolatedNote 接纳点武装）
    setResidualNoteReceipt: (landed) => { resolveResidualNoteOutcome?.(landed) }
  })
  const recorder = createSessionRecorder({ get, set: hostSet<Parameters<SessionRecorderDeps['set']>[0]> })
  const frozen = (): boolean => quitWriteBlocked() || conflictWaitBlocked()
  /** [回炉 W-B2·R-B2] 内部 settle 域标记：仅 settleEdit 的 body() 同步执行期间为真——其后的
   *  await 期间用户编辑照常受 saving 锁约束（标记不跨 await） */
  let settling = false
  const editUnit = (command: LineageEditCommandKind, body: (unit: EditUnit) => void): boolean => {
    if (hasFailedForward(get()) || (!settling && (get().flushing || deps.dragPending() || frozen()))) return false // settle 域免用户闸（链内串行已保证同会话不并发）
    const revision = get().editRevision
    recorder.runUnit(command, body)
    if (get().editRevision !== revision) idle.arm() // #3：编辑单元完成（非 no-op）→排 1.5s idle-flush
    return true
  }
  /**
   * [回炉 W-B2·R-B2] 内部 settle 写路径（设计稿 §9.3「落位数据写落原 folder」、§12.2 quit-gate
   * 行「内部 flush 放行」）：拖拽落位的数据写以普通任务类入本会话写链——串行于在途任务之后；
   * 任务体内置 settle 域后同步执行 body：body 仍经 editUnit→同一 recorder（历史项+队列写不另
   * 起一套），settle 域免 quit/conflict 冻结、拖拽两态与同会话 saving 锁三道用户闸
   * （原缺陷：quit closing 时落位被冻结门静默吞掉，退出握手仍按 clean 回执）。
   * - 不用 'flush' 任务类：写队列的让位早退会让并发的 save() 立即返回而不等本任务。
   * - 不自带 drain：落位写留在暂存（Q=1），落库由出口紧随其后的 flush（退出握手/页面切换的
   *   save()、folder 切换的 flushFirst）或 idle timer 承担；写失败=error+队首保留，由 IO 查态
   *   承接（不静默算 clean）。
   * - 不经 quitWriteBlocked——「豁免域=同步域、不跨 await」红线不动。
   * - body 抛错（节点已不在图——mustNode 在开单元之前，零副作用）→ toast 记录原因。
   * - 相位（§2.4）：链内 enqueue 在 F≠0 期把相位写成 dirty→同一同步块回落 saving；链清 F
   *   之后（landed 兑现晚于链 finally）收 F=0 相位——语义 no-op 的落位不产生单元时，链起步
   *   写入的 saving 不滞留。
   */
  const settleEdit = (body: () => void): Promise<boolean> => {
    const wasError = get().saveStatus === 'error' // 链起步把相位写成 saving——本任务不重试失败写，收尾时还原 error（调用时链空闲才可能为真：链忙时相位是 saving）
    const landed = wq.chain(async (): Promise<boolean> => {
      settling = true
      let applied = false
      try {
        body()
        applied = true
      } catch (e) {
        showToast(e instanceof Error ? e.message : String(e), 'error')
      } finally {
        settling = false
      }
      if (get().inflight !== null && get().saveStatus !== 'saving') write({ saveStatus: 'saving' })
      return applied
    })
    return landed.then((applied): boolean => {
      settleIoPhase()
      if (wasError) write({ saveStatus: 'error' })
      return applied
    })
  }
  /**
   * [W12-E2 02c] 恢复重放单元（计划行 111：recovery-replay 专走原 enqueue、不调
   * recorder）：body 只经原写队列 enqueue（lineage-write-queue 保乐观/队列/原动作
   * 身份——写必落地），本链补必要 dirty/修订（recorder 拆分面 runReplay：不入 undo
   * 栈、不清 redo、不动 staleHistory）并沿编辑单元同一面重排 idle timer。闸面同
   * editUnit（settle 域免用户闸；闸拒绝=false——静默拒=restore-ctl 长度
   * 守卫的既有承接面）。
   */
  const replayUnit = (body: () => void): boolean => {
    if (hasFailedForward(get()) || (!settling && (get().flushing || deps.dragPending() || frozen()))) return false
    const revision = get().editRevision
    recorder.runReplay(body)
    if (get().editRevision !== revision) idle.arm() // 必要面：队列前进→排 idle-flush（落库由正道承担）
    return true
  }
  const commands = createEditCommands({ get, enqueue: wq.enqueue, editUnit,
    // [W9④] 独立边编辑五子型路由（[W12-E2 02c] 唯一路由：接纳/拒绝均结束——闸
    // 拒绝=false，无缺桥 undefined 面；冻结在 lane.edge 薄壳完成，owner 槽=lane
    // 既有 per-graph 单槽）
    isolatedEdge(gesture) {
      if (get().flushing || deps.dragPending() || frozen()) return false
      return topicIsolation.edge(gesture)
    },
    // [W9⑤] 色行名整批路由（同上——六行 before 在 lane.names 薄壳按手势时会话冻结）
    isolatedLineTypeNames(names) {
      if (get().flushing || deps.dragPending() || frozen()) return false
      return topicIsolation.names(names)
    },
    // [W9⑧] 删节点级联路由（同上——三集合在 lane.removeNode 薄壳按手势时会话
    // 冻结——B8 removeNodeCascadeSets 同源；缺行 noop 在命令层，冻结不符=拒绝）
    isolatedRemoveNode(gesture) {
      if (get().flushing || deps.dragPending() || frozen()) return false
      return topicIsolation.removeNode(gesture)
    }
  })
  // [W9⑥] 悬浮笔记三子型路由（[W12-E2 02c] 唯一路由：user/residual 恒入课题链
  // ——拒绝=false；recovery-replay=replayUnit（只排原队列无入栈）；null 语境=
  // 低层直测既有 B8 单元路径保留。闸面同 editUnit：settle 域（残稿内部收口写）
  // 免用户闸——链内串行已保证同会话不并发；冻结在 intent 件完成，owner 槽=lane
  // 既有 per-graph 单槽）
  const noteOps = createNoteOps({ get, editUnit, enqueue: wq.enqueue,
    isolatedNote(gesture) {
      if (hasFailedForward(get()) || (!settling && (get().flushing || deps.dragPending() || frozen()))) return false
      const accepted = topicIsolation.note(gesture)
      // [E2 回炉 r1-F2] residual 交接：接纳入链即武装本帧意图终态回执——图正向链
      // 执行终态（落库/行在场=true；终局拒绝/结果未知/拦截零提交=false）经
      // setResidualNoteReceipt 结算，settleNoteDraftResidual 在 save() 后等待识别
      if (accepted && currentNoteWriteSource()?.source === 'residual') armResidualNoteOutcome()
      return accepted
    },
    replayUnit
  })
  const history = createHistoryUnit({
    set: hostSet<Parameters<Parameters<typeof createHistoryUnit>[0]['set']>[0]>,
    get,
    sessionGeneration: () => get().sessionGeneration,
    alive: deps.alive,
    drain: () => wq.drain(),
    reconcile: runReconcile,
    historyUnit: (req) => unwrap(api.lineage.historyUnit(req))
  })

  return {
    commands,
    noteOps,
    enqueue: wq.enqueue,
    editUnit,
    settleEdit,
    // [W9⑦] 拖放落位：冻结从本会话（原 entry）数据同步取值；入链=内部 settle 写
    // （免用户三闸——落位不随 quit/切图丢失，B8 settleEdit 同语义）
    freezeReroute: (gesture) => topicIsolation.freezeReroute(gesture),
    reroute: (intent) => topicIsolation.reroute(intent),
    async historyCommand(direction) {
      const s = get()
      // [F-VISFB-64] closing gate：undo 逆写=用户动作，入队前冻结（设计 §④）
      if (s.status !== 'ready' || hasOutstandingForward(s) || frozen() || deps.dragPending() || (direction === 'undo' ? s.undoStack : s.redoStack).length === 0) return false
      if (deps.isActive()) fireLineageNoteCommit() // #13：先提交悬浮笔记草稿
      idle.cancel() // §9.2：undo/redo 前 flush——取消旧 idle timer（命令接管写链）
      return wq.chain(() => history.run(direction))
    },
    /**
     * [W8/S2] 键盘形隔离逆向——错图前置门，不是提交后补救：唯一所属图判断
     * （domain+单项 scope+scopeId===本会话 folderId）与冻结身份复核（同名新代/
     * 读顶中切图/离页）全部先于 fireLineageNoteCommit/cancel idle——错图连草稿
     * 提交、drain 和 UI 保存态都不碰。prepared 已在 prepare 过归属判断（同一
     * 口径的会话侧复核）；epoch 交给 topicIsolation（只拦从未派发者，W7b/R6）。
     */
    async isolationHistoryFromTop(prepared, identity) {
      const s = get()
      if (s.status !== 'ready' || !deps.alive() || prepared.domain !== 'lineage' ||
          prepared.scopeId !== s.folderId || s.sessionGeneration !== identity.sessionGeneration ||
          !deps.isActive() || !deps.pageVisible() || frozen() || deps.dragPending()) return false
      fireLineageNoteCommit() // 活动会话已确认——先提交悬浮笔记草稿（§9.2 同 isolationHistory）
      idle.cancel()
      return topicIsolation.historyFromTop(prepared, identity.invalidationEpoch)
    },
    /** [W8 返工 F1→r2] 原号核账薄转发＋方向门（核账=原意图结算提取，受理副作用随原意图已执行；同图同代/未派发分界与方向裁定见 topicIsolation 及端口件）。 */
    async isolationReconcileUnresolved(direction: LineageHistoryDirection) {
      return topicIsolation.reconcileUnresolved(direction)
    },
    /** [W11 片 U] 未决逆向意图读面薄转发（判据同口径——topicIsolation.hasUnresolved）。 */
    isolationHasUnresolved(direction: LineageHistoryDirection) {
      return topicIsolation.hasUnresolved(direction)
    },
    ...createSessionCloseout({
      get, write, chainTask: wq.chain, alive: deps.alive, isActive: deps.isActive,
      blocked: () => frozen() || deps.dragPending(), cancelIdle: idle.cancel,
      drain: wq.drain, reconcile: () => runReconcile('save'),
      awaitForwardWrite: topicIsolation.awaitForwardWrite,
      // [B5 §6.1] remap 后将冲突落在存活会话，不回填已离场的原图。
      writeConflict: (message) => (remap === null ? write : remap.write)(writeFailure(message, 'save'))
    }),
    noteHandoff: topicIsolation.noteHandoff,
    awaitForwardWrite: topicIsolation.awaitForwardWrite,
    resolveForwardWrite(issue, discard) {
      if (frozen() || deps.dragPending() || get().flushing || !deps.alive()) return Promise.resolve(false)
      idle.cancel()
      return topicIsolation.resolveForwardWrite(issue, discard)
    },
    retryQueue() {
      if (frozen() || deps.dragPending() || get().flushing || hasOutstandingForward(get())) return
      idle.cancel()
      void wq.flush()
    },
    async save() {
      idle.cancel()
      await wq.flush()
    },
    flushFirst() {
      idle.cancel()
      void wq.flush().catch(() => undefined)
    },
    reconcileNow() {
      // [B5 §7.2/§12 E08——主控裁决 A 案 2026-11-25] 自动和解（#41 结构事件触发）不重试失败写：入口相位为
      // error（Q0/F0 的 history 零写失败／和解读失败／finalize 的 CONFLICT 尾）时，和解**未失败**的收尾还原
      // error——runReconcile 起手的 saving 会覆盖它，否则告警与其内的 stale 丢弃出口随一次自动和解消失
      // （§6.1 清除行只列「普通写成功、history 成功」，自动和解成功不在其内）。settleEdit 的 wasError 同型；
      // 还原只写相位、不触 message/source。和解自身失败由 runReconcile 落自己的 save 源＋新 message，不还原。
      const wasError = get().saveStatus === 'error'
      return wq.chain(async () => {
        const outcome = get().needsReload ? await runReconcile('save') : 'dropped' // 在途回执已清位=无再读必要（显式和解入口=save 来源）
        settleIoPhase() // 相位收口（含早退径；[回炉 W-B2·R-B3] 与 runReconcile 的退出收口共用同一助手）
        if (wasError && outcome !== 'failed') write({ saveStatus: 'error' })
        return outcome
      })
    },
    cancelIdle: idle.cancel,
    draftChanged: () => {
      if (deps.isActive() && !hasFailedForward(get())) idle.arm()
    },
    residualNoteOutcome: () => pendingResidualNoteOutcome, // [E2 回炉 r1-F2] 单槽回执读面
    dispose: idle.dispose
  }
}

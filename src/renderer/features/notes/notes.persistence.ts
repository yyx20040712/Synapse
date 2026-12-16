/**
 * [B4-A R1 §11.1] notes.persistence —— 笔记写派发适配与收口（自 notes.store 拆出
 * 2026-11-23；参数化 notes 写适配与在途回显，不复制第二草稿态）。
 *
 * ── 行为层 ──
 * - 保存派发单口（防抖到期/saveNow 点击/persistNow/flush 重试/收口链共用）：
 *   载荷=派发时经 ports 读取的草稿闭包快照；派发即清 saveFailed（error+点击→
 *   saving 格）。[B4-A R1 §2.2] 写体经 per-tab lane 入链——与同 tab 批注文本写、
 *   操作层 undo/redo 反向写共用一条串行链（同篇在途写不再并发；单层入链契约：
 *   写体内不再入链）。
 * - [B4-A 回炉 R5] 裸写体（不自行入链——reader 文本控制器把 history 命令做成
 *   复合链任务，任务体内直调；再入链=循环等待）：writeDraftRaw=写传入的起步待写
 *   正文 S（命令的预 flush）；[F-NOTESRAW-01] 结算凭据=调用方传入的命令起步票据
 *   （rawStart——同一刻的 S 与宿主序号 r；票据缺席回退派发快照），权威代际门=起步
 *   代际（排队期零裸写、回执期不结算），**不再用执行时的序号/代际冒充起步**；
 *   writeValueRaw=写指定内容（文本 undo/redo 反向值——不是 store 草稿），成功结算
 *   按内容经 ports.onSettledContent 回喂、失败结算归宿主（错误态置不置位取决于有
 *   无待写草稿——notes.store.historyWriteNow）。
 *   两者**不入在途表**：表按「最新一笔」语义供 persistNow/收口面等待，裸写在链上先于
 *   其后入链的普通写落定——记入会使早记录、晚落定的普通写出表（收口面丢失等待）；
 *   裸写自身由调用方的链位承载（收口面的 laneDrain 等它落定）。
 * - [F-NOTESRAW-01] 同代因果基线：本件确认的物理回显行按篇记账（lastEchoRow）；
 *   普通写在本件某笔回显之后才轮到执行时（派发早于回显），expected 取该已因果确认
 *   的回显行——不重读服务器、不把权威读当回显（权威读不入此账）；代际门与严格
 *   条件写不变。
 * - 在途回显（inflight Map 本件持有）：同篇并发在途记最新一笔；早到笔 settle
 *   时若 map 已指向新笔则不删（flush 语义按最新在途收敛）。
 * - 结果经 ports 回喂（onSettled/onFailed）——编辑序号守卫（editSeq）与草稿
 *   镜像归宿主 store（ports 捕获上下文），本件不持第二份草稿态。
 * - 永不 reject：api 失败经 onFailed 承接；派发结果=「本次写成功与否+本次写入
 *   的草稿内容」（persistNow 据此回报「当前草稿是否已在库」）。
 * - 收口面（flush/flushAll/flushNow/flushAllNow——自 store 迁驻，语句语义零变）：
 *   flush=卸载面收口（在途完成后 pending 立即落盘/error 立即重试一次/普遍
 *   dirty no-op——timer 通道承接）；flushAll=遍历 pending 快照逐篇串行；flushNow=
 *   flush 后仍 pending 即立存（防抖 timer 不承接关 tab/退出面）；flushAllNow=
 *   逐篇 flushNow+纯在途面兜底等待。
 *
 * ── 接口层 ──
 * - export interface NotesDispatchCtx / NotesDispatchResult / NotesPersistPorts
 * - export function createNotesPersistence(ports): { dispatch/writeDraftRaw/
 *   writeValueRaw/inflightOf/inflightIds }
 * - export function createNotesCloseout(deps): NotesCloseout
 *
 * ── 架构层 ──
 * - notes 域内部件；只 import api/client、shared 模型与 renderer/shared 的
 *   tab-write-lane（分层单向不破；不 import reader 域件）。
 */
import { api, unwrap } from '../../api/client'
import { enqueueTabTask } from '../../shared/tab-write-lane'
import type { Note } from '@shared/models/note'
import { noteAuthorityWriteBlocked, noteWriteExpectation, recordNoteAuthorityEcho } from './notes-authority'
import { beginNoteTopicIntent, writeNoteViaTopic } from './notes-topic-write'
import { currentReaderAuthorityEpoch, currentReaderHistoryWorkspaceId } from '../../shared/history/reader-history-backend'
import type { HistoryScope } from '../../shared/history/history-types'
import type { RawWriteStartTicket, TextHistoryCommandContext } from '../../shared/history/text-history-command-context'
import { recordTextOrdinaryEcho, recordTextReverseEcho } from '../../shared/history/text-history-echo'

/** 派发上下文（宿主在派发时捕获的快照——编辑序号守卫判定输入） */
export interface NotesDispatchCtx {
  seqAtDispatch: number
  /** 命令起步捕获的权威代际；迟到回执若代际已变不得结算界面 */
  authorityEpochAtDispatch?: number
  /** 本次命令对应的内容快照代序（普通保存=编辑序号） */
  contentGeneration?: number
  /** [F-NOTESRAW-01] 命令起步票据（裸预写结算凭据——宿主序号与写入内容双确认；
   *  普通写缺席=按 seqAtDispatch 结算） */
  rawStart?: RawWriteStartTicket
  /** reader 文本 prepare 绑定的完整 scope；缺席=无 unit 台账回显。 */
  historyScope?: HistoryScope
  selectedUnitId?: string
  unitIds?: readonly { unitId: string; afterText: string }[]
}

/** 一次派发的落库结果：ok=本次写成功；content=本次写入的草稿内容 */
export interface NotesDispatchResult {
  ok: boolean
  content: string
  /** 成功时的真实 Note 回显；失败恒 null。 */
  row: Note | null
  /** 物理写实际覆盖的 unit 身份（精确 afterText 匹配）。 */
  echoUnits: readonly { unitId: string }[]
}

export interface NotesPersistPorts {
  /** 派发载荷读取（返回 undefined=草稿条目不存在→零写） */
  readPayload(paperId: string): { contentMd: string } | undefined
  /** 派发时刻快照（editSeq 编辑序号——普通写结算比对输入；裸写被 rawStart 覆盖） */
  captureCtx(paperId: string): NotesDispatchCtx
  /** 派发即清 saveFailed（error+点击→saving 格） */
  onDispatch(paperId: string): void
  /** 保存成功回喂（宿主按代际守卫清/保 pending 镜像；[F-NOTESRAW-01] ctx.rawStart
   *  在场=裸预写——按起步凭据结算而非派发序号） */
  onSettled(paperId: string, saved: Note, ctx: NotesDispatchCtx): void
  /** 保存失败回喂（saving 复位+saveFailed 置位；savedAt 不推进；过期回执由宿主
   *  按 ctx.authorityEpochAtDispatch 分流，不污染新态） */
  onFailed(paperId: string, ctx: NotesDispatchCtx): void
  /** [回炉 B2] 过期回执落定：仅复位 in-flight 旗标（saving=false），不记错误/
   *  savedAt/P——防 in-flight 卡 true；新在途接管时不得调用 */
  onStaleSettled?(paperId: string, ctx: NotesDispatchCtx): void
  /** [B4-A 回炉 R5] 反向写成功回喂（库值=content；不经编辑序号守卫——content≠
   *  store 草稿时草稿尚未落库）：草稿仍=content→按已落库清未保存标记；草稿≠content
   *  （history 在途窗内的新输入，或控制器尚未采纳的旧值）→草稿保未保存标记 */
  onSettledContent(paperId: string, saved: Note, content: string): void
}

export function createNotesPersistence(ports: NotesPersistPorts): {
  /** 保存派发（返回在途 promise——flush 等待用；永不 reject） */
  dispatch(paperId: string, historyContext?: TextHistoryCommandContext): Promise<NotesDispatchResult>
  /** [回炉 R5] 裸写传入的起步待写正文（控制器链任务体内直调——不自行入链；不入在途
   *  表；永不 reject）；[F-NOTESRAW-01] rawStart=命令起步票据（结算/代际门按起步凭据；
   *  [回炉 B2] 入场先按凭据复核代际/写门——过期零副作用：不 onDispatch 不 onFailed，
   *  新态 saving/saveFailed 不被旧命令翻转） */
  writeDraftRaw(paperId: string, content: string, commandContext?: TextHistoryCommandContext, rawStart?: RawWriteStartTicket): Promise<NotesDispatchResult>
  /** [回炉 R5] 裸写指定内容——文本 undo/redo 反向值（同上；永不 reject） */
  writeValueRaw(paperId: string, content: string, commandContext?: TextHistoryCommandContext): Promise<NotesDispatchResult>
  /** 在途句柄读取（无在途=undefined） */
  inflightOf(paperId: string): Promise<NotesDispatchResult> | undefined
  /** 在途 id 快照（flushAllNow 纯在途面兜底遍历用） */
  inflightIds(): string[]
} {
  /** [F-UIRES-03 B3] 每篇在途保存 promise（flush 等待在途完成的依据）。
   *  同篇并发在途时记最新一笔；早到笔 settle 时若 map 已指向新笔则不删 */
  const inflight = new Map<string, Promise<NotesDispatchResult>>()
  /** [F-NOTESRAW-01] 各篇最近一次经本件确认的物理回显行（只记本件写路径的成功回显；
   *  权威读不入账）——同代排队后继的因果基线 */
  const lastEchoRow = new Map<string, Note>()

  /** 链任务写体（per-tab lane 内执行）：结果经 ports 回喂，永不 reject */
  async function write(
    paperId: string,
    content: string,
    ctx: NotesDispatchCtx,
    expected: ReturnType<typeof noteWriteExpectation>
  ): Promise<NotesDispatchResult> {
    // 换代判废门（IPC 前）：reader 档携 expected、裸写携起步票据（off 档亦受起步
    // 代际约束——排队期判废零裸写）；普通 off 写无票据无 expected，沿既有零门
    if (
      (expected !== undefined || ctx.rawStart !== undefined) &&
      (currentReaderAuthorityEpoch() !== ctx.authorityEpochAtDispatch || noteAuthorityWriteBlocked(paperId))
    ) {
      ports.onFailed(paperId, ctx)
      return { ok: false, content, row: null, echoUnits: [] }
    }
    try {
      // W9①：普通落库经 W1 paper-note-save（W12-E2 02b 裁决⑤——选档器删除，
      // 普通/预写只走 writeNoteViaTopic；同值/缺行空文 noop 折叠为 no_change；
      // null=缺行空文零业务写确认——保后来 P、不调真写回调、不捏造 Note/时戳，
      // 见 notes-topic-write）。expected 常构造（无 undefined 逃逸）。
      const saved = await writeNoteViaTopic({ workspaceId: expected.workspaceId, paperId, content, expectedRow: expected.row })
      if (saved === null) { ports.onStaleSettled?.(paperId, ctx); return { ok: true, content, row: null, echoUnits: [] } }
      if (currentReaderAuthorityEpoch() !== ctx.authorityEpochAtDispatch) {
        // [回炉 B2] 过期回执：错误/P/savedAt/视图不动（in-flight 复位在本笔落定钩子）
        ports.onFailed(paperId, ctx)
        return { ok: false, content, row: null, echoUnits: [] }
      }
      recordNoteAuthorityEcho(saved, 'ordinary')
      lastEchoRow.set(paperId, saved)
      if (
        ctx.historyScope !== undefined &&
        ctx.selectedUnitId !== undefined &&
        ctx.unitIds !== undefined
      ) {
        recordTextOrdinaryEcho(ctx.historyScope, ctx.unitIds, saved, content)
      }
      ports.onSettled(paperId, saved, ctx)
      return {
        ok: true,
        content,
        row: saved,
        echoUnits: ctx.unitIds
          ?.filter((unit) => unit.afterText === content)
          .map(({ unitId }) => ({ unitId })) ?? []
      }
    } catch {
      ports.onFailed(paperId, ctx)
      return { ok: false, content, row: null, echoUnits: [] }
    }
  }

  function dispatch(paperId: string, historyContext?: TextHistoryCommandContext): Promise<NotesDispatchResult> {
    const draft = ports.readPayload(paperId)
    if (draft === undefined) {
      return Promise.resolve({ ok: true, content: '', row: null, echoUnits: [] })
    }
    const captured = ports.captureCtx(paperId)
    const ctx: NotesDispatchCtx = {
      ...captured,
      authorityEpochAtDispatch: currentReaderAuthorityEpoch(),
      contentGeneration: captured.seqAtDispatch,
      ...historyContext
    }
    ports.onDispatch(paperId)
    const expected = noteWriteExpectation(paperId)
    // [F-NOTESRAW-01] 派发时刻的因果回显行：执行时若已被本件更新的物理回显推进
    // （本笔排队在某命令回显之后），expected 取该已因果确认的回显行——普通写基线
    // 随 lane 序因果推进，不重读服务器、不把权威读当回显
    const echoAtDispatch = lastEchoRow.get(paperId)
    // W9①：派发段登记篇级收口句柄（同步段）——verdict 随链任务终态落权威记录
    // W12-E2 02b（裁决⑤）：意图登记恒在（与 settle 成对，零选档）
    const intent = beginNoteTopicIntent({ workspaceId: currentReaderHistoryWorkspaceId(), paperId, content: draft.contentMd })
    const flight = enqueueTabTask(paperId, () => {
      const confirmed = lastEchoRow.get(paperId)
      const effective = expected === undefined || confirmed === undefined || confirmed === echoAtDispatch
        ? expected
        : { ...expected, row: confirmed }
      return write(paperId, draft.contentMd, ctx, effective)
    }).then(
      (result) => { intent?.settle(result.ok); return result },
      (error: unknown) => { intent?.settle(false); throw error }
    )
    inflight.set(paperId, flight)
    const release = (): void => {
      // 同篇并发在途时只清自己（map 已指向新笔则保留——flush 按最新在途收敛）
      if (inflight.get(paperId) === flight) inflight.delete(paperId)
    }
    void flight.then((result) => {
      release()
      // [回炉 B2] 过期回执落定且无其余在途：仅复位 in-flight 旗标（不记错误/savedAt/P）
      if (!result.ok && currentReaderAuthorityEpoch() !== ctx.authorityEpochAtDispatch && inflight.get(paperId) === undefined) {
        ports.onStaleSettled?.(paperId, ctx)
      }
    }, release)
    return flight
  }

  /** [F-NOTESRAW-01] 裸写传入的起步待写正文（不入在途表——头注）；无草稿条目=零写。
   *  结算凭据=起步票据（rawStart）——宿主序号 r 与权威代际都取命令起步刻，排队期
   *  判废零裸写、回执期判废不结算；票据缺席回退派发快照（兼容旧调用面）。
   *  [回炉 B2] 入场即按凭据复核代际/写门：过期零副作用（不 onDispatch 不 onFailed） */
  function writeDraftRaw(paperId: string, content: string, commandContext?: TextHistoryCommandContext, rawStart?: RawWriteStartTicket): Promise<NotesDispatchResult> {
    if (rawStart !== undefined && (currentReaderAuthorityEpoch() !== rawStart.authorityEpochAtStart || noteAuthorityWriteBlocked(paperId))) {
      return Promise.resolve({ ok: false, content, row: null, echoUnits: [] })
    }
    const captured = ports.captureCtx(paperId)
    const ctx: NotesDispatchCtx = {
      ...captured,
      authorityEpochAtDispatch: rawStart?.authorityEpochAtStart ?? currentReaderAuthorityEpoch(),
      contentGeneration: captured.seqAtDispatch,
      rawStart,
      ...commandContext
    }
    ports.onDispatch(paperId)
    // W12-E2 02b：expected 常构造（命令上下文携带因果基线行；无命令上下文取
    // 派发时点基线——无 undefined 逃逸，write 只走 writeNoteViaTopic）
    const expected = commandContext === undefined
      ? noteWriteExpectation(paperId)
      : {
          workspaceId: commandContext.workspaceId,
          paperId,
          row: commandContext.expectedRow as Note | null
        }
    const flight = write(paperId, content, ctx, expected)
    // [回炉 B2] 裸写过期回执落定且无其余在途：仅复位 in-flight 旗标（不入在途表——
    // 普通后继接管时不复位）
    void flight.then((result) => {
      if (!result.ok && currentReaderAuthorityEpoch() !== ctx.authorityEpochAtDispatch && inflight.get(paperId) === undefined) {
        ports.onStaleSettled?.(paperId, ctx)
      }
    }, () => undefined)
    return flight
  }

  /** 裸写指定内容——文本 undo/redo 反向值（不入在途表——头注）。失败不经 onFailed：
   *  无待写草稿的反向写不得置错误态（重试须有物可写），结算归宿主 historyWriteNow */
  async function writeValueRaw(paperId: string, content: string, commandContext?: TextHistoryCommandContext): Promise<NotesDispatchResult> {
    ports.onDispatch(paperId)
    const captured = ports.captureCtx(paperId)
    const authorityEpoch = commandContext?.authorityEpochAtStart ?? currentReaderAuthorityEpoch()
    const expected = commandContext === undefined
      ? noteWriteExpectation(paperId)
      : {
          workspaceId: commandContext.workspaceId,
          paperId,
          row: commandContext.expectedRow as Note | null
        }
    const ctx: NotesDispatchCtx = {
      ...captured,
      authorityEpochAtDispatch: authorityEpoch,
      contentGeneration: captured.seqAtDispatch
    }
    try {
      const saved = await unwrap(api.notes.save({
        paperId,
        contentMd: content,
        expected
      }))
      if (currentReaderAuthorityEpoch() !== authorityEpoch) {
        ports.onFailed(paperId, ctx)
        return { ok: false, content, row: null, echoUnits: [] }
      }
      if (
        commandContext?.historyScope !== undefined &&
        commandContext.selectedUnitId !== undefined
      ) {
        recordTextReverseEcho(
          commandContext.historyScope,
          commandContext.selectedUnitId,
          commandContext.direction,
          saved
        )
      }
      recordNoteAuthorityEcho(saved, commandContext?.direction ?? 'ordinary')
      lastEchoRow.set(paperId, saved)
      ports.onSettledContent(paperId, saved, content)
      return {
        ok: true,
        content,
        row: saved,
        echoUnits: commandContext?.selectedUnitId === undefined ? [] : [{ unitId: commandContext.selectedUnitId }]
      }
    } catch {
      return { ok: false, content, row: null, echoUnits: [] }
    }
  }

  return {
    dispatch,
    writeDraftRaw,
    writeValueRaw,
    inflightOf: (paperId) => inflight.get(paperId),
    inflightIds: () => [...inflight.keys()]
  }
}

export interface NotesCloseout {
  flush(paperId: string): Promise<void>
  flushAll(): Promise<void>
  flushNow(paperId: string, options?: { bypassStructureConflict?: boolean }): Promise<void>
  flushAllNow(): Promise<void>
}

/** 收口面依赖（宿主 store 注入——草稿/元数据归宿主，本件不持第二份） */
export interface NotesCloseoutDeps {
  inflightOf(paperId: string): Promise<NotesDispatchResult> | undefined
  inflightIds(): string[]
  /** 未保存编辑的文献 id 快照（遍历期变异安全） */
  pendingIds(): string[]
  hasPending(paperId: string): boolean
  /** 读取草稿失败标记（条目缺席=undefined） */
  readFailed(paperId: string): boolean | undefined
  /** 结构冲突时自动收口零写；显式保存经 bypassStructureConflict 入口重试 */
  structureConflict(paperId: string): boolean
  clearTimer(paperId: string): void
  dispatch(paperId: string): Promise<NotesDispatchResult>
  /** 立存核心（首载门控命中=null） */
  dispatchNow(paperId: string, options?: { bypassStructureConflict?: boolean }): Promise<NotesDispatchResult | null>
}

export function createNotesCloseout(deps: NotesCloseoutDeps): NotesCloseout {
  async function flush(paperId: string): Promise<void> {
    if (deps.structureConflict(paperId)) return
    // 三路：①pending∧saving 在途——等在途完成（成功侧已启新防抖/失败侧落 error）；
    // ②pending∧error——立即重试落盘一次；③普遍 dirty（防抖在排）——no-op，既有
    // timer 通道承接（模块级 timer 不随组件卸载清除）。等待期间若已有新在途接管
    // （并发防抖撞上）则让位——其载荷即最新合并态
    const hadFlight = deps.inflightOf(paperId)
    if (hadFlight !== undefined) {
      await hadFlight
      if (deps.inflightOf(paperId) !== undefined) return
    if (deps.structureConflict(paperId)) return
    }
    if (!deps.hasPending(paperId)) return
    if (hadFlight === undefined && !deps.readFailed(paperId)) return
    deps.clearTimer(paperId)
    await deps.dispatch(paperId)
  }

  async function flushNow(paperId: string, options?: { bypassStructureConflict?: boolean }): Promise<void> {
    // flush（在途收敛+error 重试+clean no-op）后仍 pending 即立存（防抖 timer
    // 通道不承接关 tab/退出面——收口后 renderer 可能即亡）。flush 让位的新在途
    // 等待到 settle 再判。gated：门控 no-op→pending 残留，由收口方呈现。
    await flush(paperId)
    let flight = deps.inflightOf(paperId)
    while (flight !== undefined) {
      await flight
      flight = deps.inflightOf(paperId)
    }
    if (!deps.hasPending(paperId) || (!options?.bypassStructureConflict && deps.structureConflict(paperId))) return
    await deps.dispatchNow(paperId, options)
  }

  return {
    flush,
    async flushAll(): Promise<void> {
      // 遍历 pending 快照逐篇串行（快照防遍历中变异——不用 Promise.all 并发派发）
      for (const paperId of deps.pendingIds()) {
        await flush(paperId)
      }
    },
    flushNow,
    async flushAllNow(): Promise<void> {
      // pending 快照逐篇串行 flushNow；[回炉 W-2] 纯在途面兜底：pendingEdit 无键
      // 而在途的写（冗余 saveNow 在途）同样等待 settle（快照重取
      // 循环：settle 期新接管的在途次轮兜住；退出面无用户输入，有界收敛）
      for (const paperId of deps.pendingIds()) {
        await flushNow(paperId)
      }
      let inflightIds = deps.inflightIds()
      while (inflightIds.length > 0) {
        await Promise.all(inflightIds.map((id) => deps.inflightOf(id)!))
        inflightIds = deps.inflightIds()
      }
    }
  }
}

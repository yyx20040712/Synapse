/**
 * [F-SLIMB4A-01 拆件；B4-A R1 §11.1/回炉 R5] notes.write-host —— 笔记写宿主 ports
 * （自 notes.store 拆出 2026-11-25；§11.1「notes.store 只留草稿/load/合并/pending
 * 镜像；派发与收口迁出」——写派发的宿主侧装配与端口驻本件，行为零变=重构保真锚：
 * notes.store/notes-store-b3/notes-persistence-lane 全量零改即绿）。
 *
 * ── 行为层（自 notes.store 原样迁驻——语句零改；各动作语义=notes.store 头注与
 *   NotesStore 接口注释，本件不重述）──
 * - 持久化适配器装配：createNotesPersistence 的 ports（载荷读取/派发快照/派发、
 *   成功、失败与反向写成功的草稿回喂）。
 * - dispatchSaveNow：立存核心（无闸）——saveNow/persistNow 与 flushNow 收口链共用。
 *   [L3b-r3] 可选写入轮次起点：等待在途之后、实际派发前由 persistence.dispatch
 *   复查本轮失败（严格轮内已失败的篇不再派发）。
 * - persistNow/persistNowRaw/historyWriteNow/adoptPersisted：reader 文本控制器的
 *   立存/裸写/已落库值采纳端口（经 notes.store 同名 action 暴露）；persistNow 第四参
 *   =写入轮次起点（挂载句柄沿 TextFlushOptions 传入）。
 *
 * ── 接口层 ──
 * - export interface NotesWriteHostDeps / NotesWriteHost
 * - export function createNotesWriteHost(deps): NotesWriteHost
 *
 * ── 架构层 ──
 * - notes 域内部件；运行时 import 限 notes 域部件（authority/写请求/reconcile/
 *   persistence）与 shared/history 面，不 import 组件与 reader 域件；对 notes.store
 *   仅 type-only import（零运行时环）。宿主草稿态与编辑元数据（模块级 Map/Set
 *   ——ADR-0008 五结构不坍缩，声明仍在 notes.store）归宿主闭包；[SA2] 待写集合与
 *   触碰记录的写权收回 store——本件经 deps 只收 changePending 单口与 hasPending
 *   只读查询；loadedOnce/lastEditedAt/loadFailed/editSeq 仍按引用注入，本件不持
 *   第二份（notes.persistence 同约）。
 */
import { noteAuthority, noteAuthorityAtCurrentEpoch, noteAuthorityWriteBlocked, noteHistoryCommandContext, recordNoteAuthorityEcho } from './notes-authority'
import { noteSaveAwaitingVerify } from './notes-topic-request'
import { dispatchNoteTextReconcile } from './notes-topic-reconcile'
import { installNoteReverseEchoPort, settleDetachedNoteResidual } from '../../shared/history/note-topic-ports'
import { currentReaderAuthorityEpoch } from '../../shared/history/reader-history-backend'
import { createNotesPersistence, type NotesDispatchCtx, type NotesDispatchResult } from './notes.persistence'
import { normalizeTextRawWriteResult, type RawWriteStartTicket, type TextHistoryCommandContext } from '../../shared/history/text-history-command-context'
import type { TextRawWriteResult } from '../../shared/history/text-history-command-context'
import type { WriteRound } from '../../shared/history/write-round'
import type { Note } from '@shared/models/note'
import type { NoteDraftPatch, NotesStore, PendingChange } from './notes.store'

/** 写宿主消费的宿主 store 切片（宿主 store 的子集——薄壳注入零耦合） */
type WriteHostStoreSlice = Pick<NotesStore, 'noteByPaper' | 'saveSoon'>

/** 写宿主 deps（宿主 notes.store 闭包装配——草稿/元数据归宿主，本件不持第二份） */
export interface NotesWriteHostDeps {
  /** 宿主 store 读面（派发载荷读取/回执比对/saveSoon 续排） */
  get(): WriteHostStoreSlice
  /** 草稿条目写入（宿主闭包；pending 由宿主从待写集合投影） */
  setDraft(paperId: string, patch: NoteDraftPatch): void
  /** [SA2] 待写资格唯一变更单口（宿主闭包；本件不持可写集合） */
  changePending(paperId: string, action: PendingChange, patch: NoteDraftPatch): void
  /** 待写集合只读查询 */
  hasPending(paperId: string): boolean
  /** 编辑已落库清账（宿主闭包：清未保存标记与触碰记录并落 savedAt） */
  markSaved(paperId: string, savedAt: string): void
  clearTimer(paperId: string): void
  /** 编辑元数据（模块级 Map/Set——宿主声明、按引用注入；语义见 notes.store 头注） */
  editSeq: Map<string, number>
  loadedOnce: Set<string>
  lastEditedAt: Map<string, number>
  /** [F-NOTESRAW-01] 最新加载失败的篇（成功读清除——命令准入读数依据） */
  loadFailed: Set<string>
}

/** 写宿主面：持久化适配器＋立存核心＋文本控制器端口（四 action 原样挂入宿主 store——签名取 NotesStore，类型不双写） */
export interface NotesWriteHost extends Pick<NotesStore, 'persistNow' | 'persistNowRaw' | 'historyWriteNow' | 'adoptPersisted'> {
  /** 保存派发适配器（派发/裸写/在途读面——notes.persistence 单口） */
  persistence: ReturnType<typeof createNotesPersistence>
  /** 立存核心（无闸；首载门控命中=null）；round=写入轮次起点（缺席=默认复查） */
  dispatchSaveNow(paperId: string, options?: { bypassStructureConflict?: boolean; historyContext?: TextHistoryCommandContext; round?: WriteRound }): Promise<NotesDispatchResult | null>
  /** 总评反向命令的起步上下文（reader 档；off=undefined） */
  historyCommandContext(paperId: string, direction: 'undo' | 'redo'): TextHistoryCommandContext | undefined
  /** [F-NOTESRAW-01] 命令准入读数：ready=首载已落地（含合法 null）且最新加载未失败。
   *  entry 存在/savedAt 非空/await load 兑现都不是 ready 证明 */
  notesRawReady(paperId: string): boolean
  /** [F-NOTESRAW-01] 命令起步快照捕获（命令准入的同步段一次调用）：返回同一刻的
   *  待写正文与宿主编辑序号；null=未就绪。捕获时本地输入已回到已确认基线而 P 尚在
   *  （同 G、无在途前驱、无相符未决原件、权威行确已等于草稿）则按已落库回显清该
   *  修订的 P（不推进 savedAt、不清 U、后续 idle/收口不再发等值写）；未决原件在场
   *  时保留 P，由既有写口先核实原件 */
  captureRawWriteStart(paperId: string): RawWriteStartTicket | null
}

export function createNotesWriteHost(deps: NotesWriteHostDeps): NotesWriteHost {
  const { get, setDraft, changePending, hasPending, markSaved, clearTimer, editSeq, loadedOnce, lastEditedAt, loadFailed } = deps

  // [B4-A R1 §11.1] 保存派发单口驻 notes.persistence.ts——本闭包即 ports 装配点
  // [回炉 B5] 本件裸写在途记账（captureRawWriteStart 等值清排除可能改写基线的
  // 裸写前驱——普通在途经 persistence.inflightOf 排除）
  const rawInflight = new Map<string, Promise<TextRawWriteResult>>()
  // W9①：W8 逆向对 Note 的回显口（组合端口装配时一次安装）——权威基线按方向
  // 重锚（物理写成功回显是历史端态唯一更新点的同型）；新草稿在场只更新基线不
  // 覆盖输入，无草稿条目或显示值已同文零行为
  installNoteReverseEchoPort((note, direction) => {
    recordNoteAuthorityEcho(note, direction)
    const entry = get().noteByPaper[note.paperId]
    if (entry !== undefined && entry.pending !== true && entry.contentMd !== note.contentMd) {
      adoptPersisted(note.paperId, note.contentMd)
    }
  })
  // 等值确认只清本修订的待写记录，不生成保存时间（清账经宿主 changePending 单口）
  const clearPending = (paperId: string, patch?: NoteDraftPatch): void => {
    changePending(paperId, 'clear', { ...patch, saving: false, saveFailed: false })
  }
  // 已落库值采纳（控制器采纳/回显口共用——不按新编辑打点）
  const adoptPersisted = (paperId: string, contentMd: string): void => clearPending(paperId, { contentMd })
  const persistence = createNotesPersistence({
    readPayload: (paperId) => {
      const draft = get().noteByPaper[paperId]
      return draft === undefined ? undefined : { contentMd: draft.contentMd }
    },
    captureCtx: (paperId) => ({
      // 派发快照：本次保存对应的编辑序号（派发后若又有 edit，序号前进）
      seqAtDispatch: editSeq.get(paperId) ?? 0
    }),
    onDispatch: (paperId) => {
      setDraft(paperId, { saving: true, saveFailed: false })
    },
    onEmptyConfirmed: (paperId, ctx) => {
      // V02a：同样的空文也可能是后来的输入。预写以命令起步时的序号和正文为准。
      const draft = get().noteByPaper[paperId]
      const seq = ctx.rawStart?.seqAtStart ?? ctx.seqAtDispatch
      if (draft?.contentMd === '' && (ctx.rawStart === undefined || ctx.rawStart.content === '') &&
          (editSeq.get(paperId) ?? 0) === seq) {
        clearPending(paperId, { structureConflict: false })
        if (ctx.rawStart === undefined) settleDetachedNoteResidual(paperId, '')
        return
      }
      setDraft(paperId, { saving: false })
      if (draft && draft.contentMd !== '' && (!ctx.rawStart || !persistence.inflightOf(paperId))) {
        get().saveSoon(paperId)
      }
    },
    onSettled: (paperId, saved, ctx: NotesDispatchCtx) => {
      // [F-NOTESRAW-01] 裸预写按命令起步凭据结算：宿主序号与实际写入内容双确认
      // （同字新修订不清——C3/ABA）；新输入保留 P，但已有后继普通写不再生成重复
      // timer 写（inflight 在链上承载；无后继才启新防抖收尾未落库值）
      if (ctx.rawStart !== undefined) {
        const draft = get().noteByPaper[paperId]
        if ((editSeq.get(paperId) ?? 0) === ctx.rawStart.seqAtStart && draft?.contentMd === ctx.rawStart.content) {
          markSaved(paperId, saved.updatedAt)
          return
        }
        // 等待窗内的新输入/后稿：不改待写资格，pending 由集合投影保持
        setDraft(paperId, { saving: false, savedAt: saved.updatedAt })
        if (draft !== undefined && draft.contentMd !== ctx.rawStart.content && persistence.inflightOf(paperId) === undefined) {
          get().saveSoon(paperId)
        }
        return
      }
      // 编辑已落库：清"未保存编辑"标记与触碰记录——仅当派发后无新编辑（编辑
      // 序号未前进）；有新编辑则不清（仍受合并保护，由重排的防抖收尾）
      if ((editSeq.get(paperId) ?? 0) === ctx.seqAtDispatch) {
        // 与待写集合同点同条件清账（markSaved→changePending('clear')）：草稿自此
        // 等于服务器基线
        markSaved(paperId, saved.updatedAt)
        // [L3b-r3] 面板不在场时登记的总评卸载残留随本修订的确认落库结算（等值才
        // 清）。有新编辑的分支、前驱回显（onSettledPrior）、失败与核实未知都不
        // 结算——旧回执不清后续修订的残留
        settleDetachedNoteResidual(paperId, saved.contentMd)
      } else {
        // 派发后又有新编辑：待写集合保留（edit 已记账），pending 由集合投影保持
        setDraft(paperId, { saving: false, savedAt: saved.updatedAt })
        // [B3 消费时点一] pending 合并态转 dirty：启新防抖 T（复刻 load 补存
        // 语义——新输入无论组件在否都由新周期收尾；flush 在途等待后可提前兑现）
        get().saveSoon(paperId)
      }
    },
    onFailed: (paperId, ctx) => {
      if (ctx.authorityEpochAtDispatch !== currentReaderAuthorityEpoch()) return
      // 失败不推进 savedAt、pending 保留（未保存态延续）；[B3] saveFailed 置位
      setDraft(paperId, { saving: false, saveFailed: true })
    },
    // [回炉 B2] 过期回执：仅复位 in-flight 旗标（不记错误/savedAt/P）
    onStaleSettled: (paperId) => {
      setDraft(paperId, { saving: false })
    },
    // [L3b-r3] 已结算前驱的回显：后继写已在途——草稿仍含后继编辑时只保未保存
    // 标记（不启防抖——落库由后继写的 onSettled/onFailed 承接）
    onSettledPrior: (paperId, saved) => {
      setDraft(paperId, { savedAt: saved.updatedAt })
    },
    // [B4-A 回炉 R5] 反向写成功（库值=content）：草稿仍=content→已落库；草稿≠content
    // （history 在途窗内的新输入，或控制器尚未采纳的旧值）→草稿未落库，置未保存标记
    // （不启防抖——由控制器的落库调度承接；采纳经 adoptPersisted 落定）
    onSettledContent: (paperId, saved, content) => {
      if (get().noteByPaper[paperId]?.contentMd === content) {
        markSaved(paperId, saved.updatedAt)
        return
      }
      // 反向写后仍有差异：经宿主 changePending 记账（待写集合+触碰 contentMd）
      changePending(paperId, 'different-after-reverse', { saving: false, savedAt: saved.updatedAt })
    }
  })

  // [F-VISFB-64·回炉 B1] 立存核心（无闸）：saveNow/persistNow 与 flushNow 收口链
  // 共用（首载门控+清防抖+同步派发）；闸只挂用户入口。门控命中=null
  // [L3b-r3] round=写入轮次起点：本轮复查在 persistence.dispatch 派发前（等待在途之后）
  const dispatchSaveNow = (
    paperId: string,
    options?: { bypassStructureConflict?: boolean; historyContext?: TextHistoryCommandContext; round?: WriteRound }
  ): Promise<NotesDispatchResult | null> => {
    if (!loadedOnce.has(paperId) && lastEditedAt.has(paperId)) return Promise.resolve(null)
    if (noteAuthorityWriteBlocked(paperId)) return Promise.resolve(null)
    clearTimer(paperId)
    return persistence.dispatch(paperId, options?.historyContext, options?.round)
  }

  return {
    persistence,
    dispatchSaveNow,
    historyCommandContext: noteHistoryCommandContext,

    notesRawReady(paperId) {
      return loadedOnce.has(paperId) && !loadFailed.has(paperId)
    },

    captureRawWriteStart(paperId) {
      // [F-NOTESRAW-01] 首载未落地或最新加载失败=null（成功读含合法 null 才恢复准入）
      if (!loadedOnce.has(paperId) || loadFailed.has(paperId)) return null
      // 输入已回到已确认基线而 P 尚在：[回炉 B5] 仅当当前 G 的权威行确已等于草稿
      // （权威行带代际——旧 G 行不参与）且读中/失败写门未封锁、无普通/裸写在途前驱
      // （可能改写基线）、无相符未决原件（未决时权威行可能滞后于库内已提交值，
      // 保留 P 让既有写口先核实原号）时，按已落库回显清该修订的 P（不推进
      // savedAt；后一轮 idle/收口不再发等值写）
      const draft = get().noteByPaper[paperId]
      if (
        draft !== undefined &&
        hasPending(paperId) &&
        !noteAuthorityWriteBlocked(paperId) &&
        rawInflight.has(paperId) === false &&
        persistence.inflightOf(paperId) === undefined &&
        !noteSaveAwaitingVerify(paperId)
      ) {
        const authority = noteAuthorityAtCurrentEpoch(paperId)
        if (authority !== null && authority.contentMd === draft.contentMd) {
          clearPending(paperId)
        }
      }
      // 同一刻捕获 {S,r,G}——命令准入的同步段一次取齐，随链任务传递
      return {
        content: get().noteByPaper[paperId]?.contentMd ?? '',
        seqAtStart: editSeq.get(paperId) ?? 0,
        authorityEpochAtStart: currentReaderAuthorityEpoch(),
        preflushRow: persistence.capturePreflushRow(paperId)
      }
    },

    // [L3b-r3] round=写入轮次起点（第四参）：等待在途之后才到派发，本轮失败复查在
    // dispatchSaveNow→persistence.dispatch 的派发前
    async persistNow(paperId, historyContext, bypassStructureConflict, round) {
      const authorityEpoch = currentReaderAuthorityEpoch()
      let flight = persistence.inflightOf(paperId)
      while (flight !== undefined) {
        await flight
        flight = persistence.inflightOf(paperId)
      }
      if (authorityEpoch !== currentReaderAuthorityEpoch() || noteAuthorityWriteBlocked(paperId)) return false
      if (!bypassStructureConflict && get().noteByPaper[paperId]?.structureConflict === true) return false
      const draft = get().noteByPaper[paperId]
      // 无草稿条目/无未保存编辑=当前草稿已在库，零写
      if (draft === undefined || !hasPending(paperId)) return true
      const result = await dispatchSaveNow(paperId, { historyContext, round })
      // true 的充要条件：本次写成功 且 写入内容=当前草稿（派发后又有新编辑则 false）
      return result !== null && result.ok && get().noteByPaper[paperId]?.contentMd === result.content
    },

    async persistNowRaw(paperId, content, commandContext?, rawStart?: RawWriteStartTicket) {
      // 首载门控同 persistNow（服务器基线未知不抢存）；在途等待不需要——调用方
      // （控制器链任务）在链上已排在本篇全部已入链写之后
      if (!loadedOnce.has(paperId) && lastEditedAt.has(paperId)) return false
      const draft = get().noteByPaper[paperId]
      if (draft === undefined || !hasPending(paperId)) {
        return { ok: true, row: noteAuthority(paperId), echoUnits: [] }
      }
      clearTimer(paperId)
      // [F-NOTESRAW-01] 起步票据随本次裸写传递（结算按起步凭据，不按派发时另取序号）；
      // [回炉 B5] 在途记账供等值清排除裸写前驱
      const rawFlight = persistence.writeDraftRaw(paperId, content, commandContext, rawStart)
      rawInflight.set(paperId, rawFlight)
      const releaseRaw = (): void => {
        if (rawInflight.get(paperId) === rawFlight) rawInflight.delete(paperId)
      }
      void rawFlight.then(releaseRaw, releaseRaw)
      const result = await rawFlight
      // 预 flush 只判起步快照是否落库；等待窗内的新输入留在 pending，不改判本次预写失败。
      return { ok: result.ok, row: result.row, echoUnits: result.echoUnits }
    },

    async historyWriteNow(paperId, value, commandContext?: TextHistoryCommandContext) {
      if (noteAuthorityWriteBlocked(paperId) || get().noteByPaper[paperId]?.structureConflict === true) return false
      if (!loadedOnce.has(paperId) && lastEditedAt.has(paperId)) return { ok: false, row: null }
      clearTimer(paperId)
      const result = await persistence.writeValueRaw(paperId, value, commandContext)
      // W9①：局部逆写成功后派发总评目标的局部文本和解（零 SQL 写，协调器栈内
      // 结算——目标寻址=reversedFrom 命中的关联后值；失败保留现状待下次再核）
      const normalized = normalizeTextRawWriteResult(result)
      const reversedFrom = commandContext?.unitIds?.find((unit) => unit.unitId === commandContext.selectedUnitId)?.afterText
      if (normalized.ok && normalized.row !== null && commandContext !== undefined && reversedFrom !== undefined) {
        const settlement = dispatchNoteTextReconcile({
          paperId,
          direction: commandContext.direction,
          reversedFrom,
          actualEndRow: normalized.row as Note
        })
        if (settlement !== undefined) return { ok: true, row: result.row, reconciliation: settlement }
      }
      // 失败：草稿与未保存标记不动（反向值不本地应用）。有待写草稿（在途窗内新输入）
      // 才置错误态——错误态的重试（定稿/关闭预 flush）须有物可写；无待写时置位=重试
      // 恒 no-op，失败改由宿主 toast 呈现
      if (!result.ok) setDraft(paperId, { saving: false, saveFailed: hasPending(paperId) })
      return result.ok ? { ok: true, row: result.row } : { ok: false, row: null }
    },

    adoptPersisted
  }
}

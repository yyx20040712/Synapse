/**
 * [SR-NOTE-02] notes.store —— 笔记编辑状态（工单：done / weak）
 *
 * ── 行为层 ──
 * - { noteByPaper: Record<string, { contentMd; saving; savedAt; pending; saveFailed }> }
 *   （pending=未落库编辑镜像——面板据此区分待写与正常落定；saveFailed=
 *   最近一次保存失败——四态钮 error 态单源；[A2 F-CONTRACTA-01] title 停用，
 *   编辑域=contentMd 单字段）
 * - load：unwrap(api.notes.get) 重建草稿；请求序号 stale-guard 丢弃晚到旧响应
 *   （含旧失败）。落地不变量：本地有未保存编辑（pendingEdit）→ 一律字段级合并
 *   （碰过的字段保草稿、未碰的取服务器、savedAt 取服务器——时间先后不参与），
 *   打首载标记（合并产物的自动补存被结构门拦下——只留显式定稿收口，裁决⑥/
 *   W12-E2 02b；[flw-C 2026-12-13] 注释按实际被 K 拦下的行为更正，勿据旧文恢复
 *   自动补存）；无未保存编辑 → 整版落地+首载标记（失败不打）
 * - edit：经 changePending 单口记账（待写集合/触碰字段）并一次发布草稿；模块级
 *   打点编辑时刻与序号
 * - saveSoon：防抖 IDLE_FLUSH_MS（[B4-A R1] @shared/constants 单源——批注文本
 *   与总评共用 1.5s）只存最新内容；首载落地前挂起（服务器基线未知不抢存）
 * - saveSoon/saveNow/persistNow 保存成功仅在派发后无新编辑（编辑序号守卫）时清
 *   未保存标记与触碰记录；失败不推进 savedAt、pending 保留（INV-04）
 * - [B4-A R1] persistNow：立存并回报终态（reader 文本控制器 persist 端口——
 *   总评单元 1.5s 空闲/blur/flush 的落库通道）；true=当前草稿已在库
 * - [B4-A 回炉 R5] 文本 undo/redo 的两笔写经裸写体（控制器把 history 命令做成
 *   复合链任务，任务体内直调——不自行入链）：persistNowRaw=命令预 flush（写命令
 *   起步捕获的传入 S——非「写当前草稿」；等待窗内新输入不改写本次载荷）；
 *   [F-NOTESRAW-01] rawStart=命令起步快照票据（宿主在命令准入同步段捕获的
 *   同一刻 {S,r,G}，随链任务传递）——裸预写结算按起步凭据（宿主序号＋写入内容双
 *   确认），不按派发时另取的序号清账；过期回执不结算不入新态；historyWriteNow=反向写（写指定值，**不写进
 *   草稿**——history 在途窗内的新输入显示值保留，§2.5 #16b；结算按内容：草稿≠已写
 *   值→草稿保未保存标记，由控制器落库调度承接）。反向值进草稿只经 adoptPersisted
 *   （控制器采纳已落库反向值时的镜像——不打新编辑点）；反向写失败=草稿与未保存
 *   标记不动（反向值不本地应用，失败两栈不动），有待写草稿才置 saveFailed
 * - [F-NOTESRAW-01] 命令准入窄端口：notesRawReady=首载已落地（含合法 null）且最新
 *   加载未失败；notesRawCommandBlocked=本篇挂载总评有待写且未就绪（操作层命令入队
 *   前查、排队项起步复核）；captureRawWriteStart=命令起步快照捕获（未就绪=null）
 * - saveNow：点击立即落盘（closing gate 用户入口）；flushAll/flushNow/
 *   flushAllNow：收口面（实现驻 notes.persistence）；状态机补格（四态钮后端，
 *   INV-106）：派发即清 saveFailed、成功且无新编辑→clean、成功但有新编辑→
 *   pending 合并态+启新防抖 T、失败→saveFailed
 *   [L3b-r3] flush/flushAll/flushNow/flushAllNow 与 persistNow 的可选末参=写入
 *   轮次起点（renderer/shared/history/write-round）：课题定稿与本篇显式保存取
 *   严格轮起点传入，轮内实际写失败的篇不再派发；未传的直接收口调用在收口入口
 *   取默认轮（非严格），退出/卸载/关页/切换的重试语义不变。未决原请求（已发出、
 *   终态未核实）经 noteSaveAwaitingVerify 只读呈现。
 * - 弃改收口（discardPendingEdit/discardAllPendingEdits）已退役：课题切换改
 *   「先全量 flush 成功再切换」、关闭失败不再有确认放弃径（B4 设计 §2.5 #38/
 *   §10.2/§13.2），弃改代际守卫随之删除；在途回调只余编辑序号守卫（editSeq）
 * - resetEditStateForTests：测试隔离锚（生产代码不调用）
 * - 错误契约：load 属动作型（失败上抛由组件 toast）；保存失败 saving 复位且
 *   savedAt 不推进，下次 edit→saveSoon 自然重试
 *
 * ── 接口层 ──
 * - export const useNotesStore: UseBoundStore<NotesStore>
 *
 * ── 架构层 ──
 * - 只 import api/client 与 shared 模型；禁止 import 组件
 * - 防抖句柄按 paperId 分键（闭包，不进 state）；编辑元数据为模块级 Map/Set
 *   （不进 state 亦不入 NoteDraft 契约——五模块分布式状态机=ADR-0008 裁决
 *   不坍缩）；条目随会话内触碰过的文献线性增长（KB 量级，接受不驱逐）；
 *   待写集合与触碰记录的增删只经本闭包 changePending（[SA2] 唯一变更入口，
 *   draft.pending 发布时从集合投影）；写派发与收口面驻 notes.persistence.ts
 *   （写体经 per-tab lane 串行）；写派发的宿主侧装配（ports/立存核心）与文本
 *   控制器立存/裸写端口驻 notes.write-host.ts（[F-SLIMB4A-01 拆件]——经 deps
 *   注入草稿发布口/变更单口/只读查询，本件仍为集合的唯一持有方）
 *
 * ── 生命周期层 ── / ── 文化层 ──
 * - 测试：tests/unit/renderer/notes.store.test.ts（已锁定，api 桩 + fake timers）
 */
import { create } from 'zustand'
import { api, unwrap } from '../../api/client'
import type { Note } from '@shared/models/note'
import { IDLE_FLUSH_MS } from '@shared/constants'
import { quitWriteBlocked } from '../../app/quit-closing-gate'
import { createNotesCloseout, type NotesCloseout } from './notes.persistence'
import { createNotesWriteHost } from './notes.write-host'
import { noteAuthorityReading, noteAuthorityWriteBlocked, recordNoteAuthority, recordNoteAuthorityAbsence } from './notes-authority'
import { noteSaveAwaitingVerify } from './notes-topic-request'
import { currentReaderAuthorityEpoch } from '../../shared/history/reader-history-backend'
import type { WriteRound } from '../../shared/history/write-round'
import type { RawWriteStartTicket, TextHistoryCommandContext, TextRawWriteResult } from '../../shared/history/text-history-command-context'

/** [SA2] 待写资格的真实转换类别（唯一变更入口见闭包 changePending） */
export type PendingChange = 'edit' | 'different-after-reverse' | 'clear'

export interface NoteDraft {
  contentMd: string
  saving: boolean
  savedAt: string | null
  /** 草稿含未落库编辑（面板"未保存"显示依据）：不由调用方逐点写镜像——发布时由
   *  store 闭包从模块级 pendingEdit 统一投影（唯一变更入口=changePending）：
   *  edit/反向写后仍有差异置 true / save 成功且无新编辑清 false / 合并落地保 true /
   *  整版落地置 false */
  pending: boolean
  /** [F-UIRES-03 B3] 最近一次保存失败（error 态判定入 store——四态钮/重试单源）：
   *  save 失败置 true / 派发即清 / edit 清 / 整版落地清 / 合并落地恒置 true（冲突态，
   *  自动补存被结构门拦下——裁决⑥） */
  saveFailed: boolean
  /** 结构权威读与本地未落库草稿冲突；只显式保存或关闭收口清写门 */
  structureConflict?: boolean
}

/** 草稿补丁：pending 不由调用方提供——发布时从待写集合投影（[SA2] 单一变更入口） */
export type NoteDraftPatch = Omit<Partial<NoteDraft>, 'pending'>

export interface NotesStore extends NotesCloseout {
  noteByPaper: Record<string, NoteDraft>
  /** [flw-C 2026-12-13 先读后写] 按篇读结果投影（loadedOnce/loadFailed 的响应式
   *  镜像——只通知现有事实，不加第二套编辑账；ADR-0008 现状注记登记）：true=本篇
   *  最新读成功（普通含合法 null 或权威接管）；false=最新普通读失败；缺=未读过。
   *  成功与草稿同一次 set 发布；失败/无草稿条目也发布（不造空 noteByPaper）；
   *  发起重试不清；失效请求不通知。读投影真值单源仍是 notesRawReady */
  noteReadOkByPaper: Record<string, boolean>
  /** [flw-C 2026-12-13 先读后写] 权威读无基线未决投影（notes-authoritative-load
   *  发布）：reading=权威读进行中（更新读接管）；failed=权威读失败；released=
   *  同代释放但未取到 notes。读成功结算或普通读发起接管时清除。面板只在未解决
   *  且无更新读接管时据此给重读入口（released 不当读成功） */
  noteAuthorityUnsettledByPaper: Record<string, 'reading' | 'failed' | 'released'>
  load(paperId: string): Promise<void>
  edit(paperId: string, patch: { contentMd?: string }): void
  saveSoon(paperId: string): void
  /** 结构事件起步清本篇既有 idle timer；草稿与编辑元数据不动。 */
  pauseAutosaveForAuthorityRead(paperId: string): void
  /** [F-UIRES-03 B3] 点击立即落盘；返回 Promise<void>（可等待面——门控命中=已决议空 promise） */
  saveNow(paperId: string): Promise<void>
  /** [B4-A R1] 立存并回报终态（reader 文本控制器 persist 端口）：true=当前草稿已在库。
   *  [L3b-r3] 第四参=写入轮次起点（挂载句柄经 TextFlushOptions 传入；批注宿主缺省） */
  persistNow(paperId: string, historyContext?: TextHistoryCommandContext, bypassStructureConflict?: boolean, round?: WriteRound): Promise<boolean>
  /** [B4-A 回炉 R5] 立存裸写（控制器 history 复合任务体内直调——不自行入链）：
   *  写传入的起步待写正文 S（命令预 flush；非「写当前草稿」——等待窗内新输入不改写
   *  本次载荷）；true=该值已在库；首载门控命中=false。[F-NOTESRAW-01] rawStart=
   *  命令起步快照票据（结算按起步凭据——宿主序号＋写入内容双确认，非派发时另取序号） */
  persistNowRaw(paperId: string, content: string, commandContext?: TextHistoryCommandContext, rawStart?: RawWriteStartTicket): Promise<TextRawWriteResult>
  /** [B4-A 回炉 R5] 文本 undo/redo 反向写裸体（控制器链任务体内直调——不自行入
   *  链）：把 value 写入库，true=该值已在库；反向值不写进草稿（窗内新输入保留） */
  historyWriteNow(paperId: string, value: string, commandContext?: TextHistoryCommandContext): Promise<TextRawWriteResult>
  /** reader 档总评反向命令的起步上下文；off=undefined */
  historyCommandContext(paperId: string, direction: 'undo' | 'redo'): TextHistoryCommandContext | undefined
  /** [B4-A 回炉 R5] 已落库值采纳（控制器采纳 undo/redo 成功的反向值）：草稿置为
   *  该值并清未保存标记；不按新编辑打点 */
  adoptPersisted(paperId: string, contentMd: string): void
  /** [F-NOTESRAW-01] 命令准入读数：ready=首载已落地（含合法 null）且最新加载未失败；
   *  markAuthoritativeLoaded 为另一合法入口。entry 存在/savedAt 非空/await load 兑现
   *  都不是 ready 证明 */
  notesRawReady(paperId: string): boolean
  /** [F-NOTESRAW-01] 操作层命令准入：本篇挂载总评有待写且未就绪=true（他篇操作/
   *  本篇 clean=false 不封锁）；操作命令入队前查、排队项起步复核 */
  notesRawCommandBlocked(paperId: string): boolean
  /** [F-NOTESRAW-01] 命令起步快照捕获（命令准入的同步段一次调用，同一刻 {S,r,G}）；
   *  null=未就绪。语义详见 notes.write-host.captureRawWriteStart */
  captureRawWriteStart(paperId: string): RawWriteStartTicket | null
  /** [L3b-r3] 该篇总评有未决原请求（已发出、两次未取得终态，待原号核实）——收口
   *  失败归因与末次检查的只读面（本篇在此之后的保存先核实原件，不另取号） */
  noteSaveAwaitingVerify(paperId: string): boolean
  /** 测试隔离锚（生产代码不调用——tab-write-lane resetTabLanes 同型）：清全部篇的
   *  防抖计时与编辑元数据（pendingEdit/touchedFields/lastEditedAt/editSeq）并清空
   *  条目。loadedOnce 不清（首载门控打卡跨用例保持——与既有清理口径一致） */
  markAuthoritativeLoaded(paperId: string): void
  resetEditStateForTests(): void
}

const EMPTY_DRAFT: NoteDraft = { contentMd: '', saving: false, savedAt: null, pending: false, saveFailed: false }

// 模块级编辑元数据（ADR-0008 五模块分布式状态机，不坍缩；[SA2] pendingEdit/
// touchedFields 增删只经本闭包 changePending，resetEditStateForTests 仍整体清理）：
// lastEditedAt=最近 edit 时刻（saveSoon 首载门控仅取存在性）；
// touchedFields=用户已触碰字段（edit 打点/save 成功与整版落地清/合并保留）；
// loadedOnce=已落地过服务器基线的文献（load 成功打点——首载完成前挂起自动保存）；
// pendingEdit=本地存在未保存编辑的文献（edit 打点/save 成功且无新编辑清、失败不清
//   ——load 落地时「有则字段级合并、无则整版」的判定）；
// editSeq=编辑序号（edit 自增——save 回调比对派发快照：派发后又有新编辑则不清
//   未保存标记，新编辑由重排的防抖收尾）
const lastEditedAt = new Map<string, number>()
const touchedFields = new Map<string, { contentMd?: boolean }>()
const loadedOnce = new Set<string>()
const pendingEdit = new Set<string>()
const editSeq = new Map<string, number>()
// [F-NOTESRAW-01] 最新加载失败的篇（本篇非迟到失败打点、成功读清除——命令准入读数）
const loadFailed = new Set<string>()

export const useNotesStore = create<NotesStore>()((set, get) => {
  // 每篇文献一个防抖句柄；换文献互不干扰
  const timers: Record<string, ReturnType<typeof setTimeout>> = {}

  // 请求序号按 paper 隔离：任一篇新读不淘汰其他 paper 的在途响应。
  const loadSeq = new Map<string, number>()

  const clearTimer = (paperId: string): void => {
    const t = timers[paperId]
    if (t !== undefined) {
      clearTimeout(t)
      delete timers[paperId]
    }
  }

  const draftOf = (paperId: string): NoteDraft => get().noteByPaper[paperId] ?? EMPTY_DRAFT

  // 待写集合只读查询（投影、load/命令准入与 closeout/写宿主装配共用；集合快照
  // 仍按 pendingIds 展开取）
  const hasPending = (paperId: string): boolean => pendingEdit.has(paperId)

  // [flw-C] readOk=同时发布按篇读结果投影（成功读投影与草稿同一次可观察更新一致）；
  // pending 从待写集合投影（见 changePending）
  const setDraft = (paperId: string, patch: NoteDraftPatch, readOk?: boolean): void => {
    const patchSet: { noteByPaper: Record<string, NoteDraft>; noteReadOkByPaper?: Record<string, boolean> } = {
      noteByPaper: {
        ...get().noteByPaper,
        [paperId]: { ...draftOf(paperId), ...patch, pending: hasPending(paperId) }
      }
    }
    if (readOk !== undefined) patchSet.noteReadOkByPaper = { ...get().noteReadOkByPaper, [paperId]: readOk }
    set(patchSet)
  }

  // [SA2] 待写资格唯一变更入口：写宿主经本函数请求变更；收口面只查 hasPending 与
  // pendingIds 快照，不收变更口。集合侧记账后经 setDraft 一次发布；patch 其余字段
  // 由原分支显式提供，不统一清失败或读冲突；只更新基线/时间/在途/冲突标记的入口不取得变更资格
  const changePending = (paperId: string, action: PendingChange, patch: NoteDraftPatch, readOk?: boolean): void => {
    if (action === 'clear') {
      pendingEdit.delete(paperId)
      touchedFields.delete(paperId)
    } else {
      pendingEdit.add(paperId)
      const touched = touchedFields.get(paperId) ?? {}
      if (action === 'different-after-reverse' || patch.contentMd !== undefined) touched.contentMd = true
      touchedFields.set(paperId, touched)
    }
    setDraft(paperId, patch, readOk)
  }

  // 编辑已落库：清「未保存编辑」标记与触碰记录（草稿自此等于服务器基线）
  const markSaved = (paperId: string, savedAt: string): void => {
    changePending(paperId, 'clear', { saving: false, savedAt, structureConflict: false })
  }

  // [F-SLIMB4A-01 拆件] 保存派发单口的 ports 装配、立存核心与文本控制器立存/裸写端口
  // 迁驻 notes.write-host.ts；[SA2] 可写集合不注入——只注发布口/变更单口/只读查询
  const writeHost = createNotesWriteHost({
    get,
    setDraft,
    changePending,
    hasPending,
    markSaved,
    clearTimer,
    editSeq,
    loadedOnce,
    lastEditedAt,
    loadFailed
  })

  // 收口面（flush/flushAll/flushNow/flushAllNow）实现驻 notes.persistence——
  // 本闭包装配依赖（在途句柄/草稿失败标记/pending 快照/立存核心）
  const closeout = createNotesCloseout({
    inflightOf: (paperId) => writeHost.persistence.inflightOf(paperId),
    inflightIds: () => writeHost.persistence.inflightIds(),
    pendingIds: () => [...pendingEdit],
    hasPending,
    readFailed: (paperId) => get().noteByPaper[paperId]?.saveFailed,
    structureConflict: (paperId) => noteAuthorityWriteBlocked(paperId) || get().noteByPaper[paperId]?.structureConflict === true,
    clearTimer,
    dispatch: (paperId, round) => writeHost.persistence.dispatch(paperId, undefined, round),
    dispatchNow: (paperId, options, round) =>
      writeHost.dispatchSaveNow(paperId, round === undefined ? options : { ...options, round })
  })

  return {
    noteByPaper: {},
    noteReadOkByPaper: {},
    noteAuthorityUnsettledByPaper: {},

    async load(paperId) {
      // 本篇权威请求承担本次读取，不排入可能迟到的普通读。
      if (noteAuthorityReading(paperId)) return
      // 动作型：失败上抛由组件 toast；null 笔记合法（空草稿起步）
      const seq = (loadSeq.get(paperId) ?? 0) + 1
      loadSeq.set(paperId, seq)
      // [flw-C] 普通读发起即接管未决读（重读入口隐藏——未解决不再呈现）；
      // 权威读中请求已被上方 return 拒绝，不构成接管
      const unsettled = get().noteAuthorityUnsettledByPaper
      if (unsettled[paperId] !== undefined) {
        const nextUnsettled = { ...unsettled }
        delete nextUnsettled[paperId]
        set({ noteAuthorityUnsettledByPaper: nextUnsettled })
      }
      const authorityEpoch = currentReaderAuthorityEpoch()
      try {
        const note = await unwrap(api.notes.get({ paperId }))
        // 旧响应晚到：丢弃，不覆盖新结果/编辑中的草稿（不通知成功——失效请求不发读投影）
        if (seq !== loadSeq.get(paperId) || authorityEpoch !== currentReaderAuthorityEpoch() || noteAuthorityReading(paperId)) return
        // [F-NOTESRAW-01] 成功读（含合法 null）清除加载失败标记——命令准入恢复
        loadFailed.delete(paperId)
        if (note !== null) recordNoteAuthority(note)
        else recordNoteAuthorityAbsence(paperId)
        const serverContent = note?.contentMd ?? ''
        const serverSavedAt = note?.updatedAt ?? null
        // 不变量：本地有未保存编辑（含保存失败）→ 字段级合并（头注）
        if (hasPending(paperId)) {
          const draft = get().noteByPaper[paperId] ?? EMPTY_DRAFT
          const touched = touchedFields.get(paperId)
          // W12-E2 02b（裁决⑥）：合并后 saveFailed、structureConflict 直取现行
          // 非 off 语义（恒真）——不创造首载例外
          const conflicted = true
          // [flw-C] 首载打卡先于发布：成功读投影（true）与草稿同一次可观察更新落位
          // ——通知时 notesRawReady 已为真（失败清除在上方）
          loadedOnce.add(paperId)
          setDraft(paperId, {
            contentMd: touched?.contentMd ? draft.contentMd : serverContent,
            saving: false,
            savedAt: serverSavedAt,
            // 合并产物仍是未落库的用户内容（补存尚未派发/落库）——集合与触碰记录
            // 原样保留，pending 由集合投影保持 true；面板不得仅凭 savedAt 更新撤下
            // 待写提示
            // [B3] 合并落地重建失败态：恒置 conflicted（true），旧态不延续；自动
            // 补存被结构门拦下（裁决⑥），只留显式保存收口
            saveFailed: conflicted,
            structureConflict: conflicted ? true : undefined
          }, true)
          // 触碰记录不清（合并产物仍未落库——作废点在 save 成功回调）
          // [flw-C 2026-12-13 更正注释] 合并后 structureConflict 恒真（裁决⑥）——
          // 本 saveSoon 调用实际被结构门拦下，不再产生自动补存；挂起编辑只经显式
          // 保存（saveNow/定稿）落库。保留「先打 loadedOnce 再调用」的顺序（首载
          // 门控语义不变——若门未拦也不得抢在基线打卡前派发）。
          get().saveSoon(paperId)
          return
        }
        // [flw-C] 首载打卡先于发布：成功读投影与草稿同一次可观察更新落位
        loadedOnce.add(paperId)
        // 整版落地（无未保存编辑）：清"已触碰字段"（回到同步态语义；集合本无本篇，
        // clear 幂等）
        changePending(paperId, 'clear', {
          contentMd: serverContent,
          saving: false,
          savedAt: serverSavedAt,
          saveFailed: false
        }, true)
      } catch (e) {
        // 旧请求与权威读取期间请求的失败都按迟到丢弃（不通知——失效请求不发读投影）
        if (seq !== loadSeq.get(paperId) || authorityEpoch !== currentReaderAuthorityEpoch() || noteAuthorityReading(paperId)) return
        // [F-NOTESRAW-01] 非迟到加载失败打点——成功重试读（只读）才恢复命令准入
        loadFailed.add(paperId)
        // [flw-C] 失败也通知（无草稿条目同样发布——不造空 noteByPaper）；发起重试
        // 不清 F（上方不触碰），最新实读成功才翻转
        set({ noteReadOkByPaper: { ...get().noteReadOkByPaper, [paperId]: false } })
        throw e
      }
    },

    edit(paperId, patch) {
      // [F-VISFB-64] closing gate：冻结期用户输入拒绝（quit 收口补存经豁免域放行）
      if (quitWriteBlocked()) return
      // 编辑元数据打点（模块级，不入 NoteDraft 契约——各 Map 头注）；集合与触碰
      // 经 changePending 记账
      lastEditedAt.set(paperId, Date.now())
      editSeq.set(paperId, (editSeq.get(paperId) ?? 0) + 1)
      // [B3 格8] error+输入→dirty：清 saveFailed（缓冲并入 dirty 编辑态）
      changePending(paperId, 'edit', { ...patch, saveFailed: false })
    },

    saveSoon(paperId) {
      // 首载完成前挂起保存（服务器基线未知——用户输入由 load 合并保护；load 失败
      // 不打卡；[flw-C 更正] 合并落地后结构门恒真，自动补存不再发生——挂起编辑
      // 只经显式保存收口，裁决⑥）；结构冲突时自动保存禁写，只留显式保存入口。
      if (!loadedOnce.has(paperId) && lastEditedAt.has(paperId)) return
      if (noteAuthorityWriteBlocked(paperId) || get().noteByPaper[paperId]?.structureConflict === true) return
      clearTimer(paperId)
      const authorityEpoch = currentReaderAuthorityEpoch()
      timers[paperId] = setTimeout(() => {
        delete timers[paperId]
        if (authorityEpoch !== currentReaderAuthorityEpoch() || noteAuthorityWriteBlocked(paperId) || get().noteByPaper[paperId]?.structureConflict === true) return
        void writeHost.persistence.dispatch(paperId)
      }, IDLE_FLUSH_MS)
    },

    pauseAutosaveForAuthorityRead(paperId) {
      clearTimer(paperId)
    },

    saveNow(paperId) {
      // [F-VISFB-64·回炉 B1] closing gate：saveNow=用户命令入口；收口链走
      // dispatchSaveNow 核心（闸点收窄到命令入口——异步链深处禁依赖豁免域）
      if (quitWriteBlocked()) return Promise.resolve()
      return writeHost.dispatchSaveNow(paperId, { bypassStructureConflict: true }).then(() => undefined)
    },

    persistNow: async (paperId, historyContext, bypassStructureConflict, round) => {
      // 只有显式定稿可用已经取得的权威基线重试结构冲突。
      if (noteAuthorityWriteBlocked(paperId) || (!bypassStructureConflict && get().noteByPaper[paperId]?.structureConflict === true)) return false
      return writeHost.persistNow(paperId, historyContext, bypassStructureConflict, round)
    },
    persistNowRaw: async (paperId, content, commandContext, rawStart) => {
      // 裸预写也是自动口；冲突保留本地草稿，不把导入值提前逆写。
      if (noteAuthorityWriteBlocked(paperId) || get().noteByPaper[paperId]?.structureConflict === true) return false
      return writeHost.persistNowRaw(paperId, content, commandContext, rawStart)
    },
    historyWriteNow: writeHost.historyWriteNow,
    historyCommandContext: writeHost.historyCommandContext,
    adoptPersisted: writeHost.adoptPersisted,
    notesRawReady: (paperId) => writeHost.notesRawReady(paperId),
    notesRawCommandBlocked: (paperId) => hasPending(paperId) && !writeHost.notesRawReady(paperId),
    captureRawWriteStart: (paperId) => writeHost.captureRawWriteStart(paperId),
    noteSaveAwaitingVerify,

    flush: closeout.flush,
    flushAll: closeout.flushAll,
    flushNow: closeout.flushNow,
    flushAllNow: closeout.flushAllNow,

    markAuthoritativeLoaded(paperId) {
      loadedOnce.add(paperId)
      // [F-NOTESRAW-01] 权威读取成功=成功读：恢复命令准入（另一合法入口）
      loadFailed.delete(paperId)
      // [flw-C] 权威接管结算=读成功：发布读投影并清未决（同一次可观察更新）
      const unsettled = get().noteAuthorityUnsettledByPaper
      const nextUnsettled = { ...unsettled }
      delete nextUnsettled[paperId]
      set({
        noteReadOkByPaper: { ...get().noteReadOkByPaper, [paperId]: true },
        noteAuthorityUnsettledByPaper: nextUnsettled
      })
    },

    resetEditStateForTests() {
      // 遍历键快照（clearTimer 删键）
      for (const paperId of Object.keys(timers)) clearTimer(paperId)
      pendingEdit.clear()
      touchedFields.clear()
      lastEditedAt.clear()
      editSeq.clear()
      loadFailed.clear()
      set({ noteByPaper: {}, noteReadOkByPaper: {}, noteAuthorityUnsettledByPaper: {} })
    }
  }
})

export type { Note }

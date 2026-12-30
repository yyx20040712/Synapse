// b3: P7-H
/**
 * [F-VISFB-62] useNoteEditSession —— 悬浮笔记编辑会话 hook（[回炉 W-B2·D-3] 自
 * LineageFloatingNotes 迁出：组件 250 行红线——「提交与关闭解耦」使编辑会话逻辑增行，按本
 * 组件布线 hook 化先例〔useNoteCreateMenu/useNoteDraftRestoreCtl〕拆件；迁入段的注释随代码）。
 *
 * ── 行为面 ──
 * - 恰一编辑会话：editingId/draft 展示态；edit 持有实时身份（S7②：closeEdit 守卫读 ref——
 *   迟到旧闭包 blur 不清新会话）；draftRef 现值 ref（idle 提交句柄经注册族取用）；order=z 序
 *   （末位=DOM 末位=最后交互在上）；layerRef=笔记层（确认后编辑器的 textarea 聚焦查询面）。
 * - 创建确认后编辑态：在途/失败只读；同链 clean 且 F/forwardWrite 已清时，创建记录
 *   在结算同步段局部 flushSync 开框并跳过普通 focus/caret effect，再由原 consume
 *   一次性 focus({preventScroll:true})；甲→乙交接同走原写链等待，失败或用户移焦不打开乙。
 * - submitDraft＝正文提交（不含会话关闭）：他径已删、既有正文未变（包括空文）均零写。
 *   仅新建未定稿的空白或主动清空原文时回收（removeFloatingNote，61 已锁 undo 族），否则更新。结果分
 *   accepted（允许关闭）与 applied（真实产生编辑单元）；真写被闸拒时 accepted=false。
 * - closeEdit＝会话收口单点（R2④ id 守卫读 edit 现值〔S7②〕）：守卫→submitDraft→
 *   accepted 才清会话态；未接纳保会话与 D。守卫＝[F-VISFB-64·轮2] closing gate（冻结期提交会话整体拒绝——保会话+pending；
 *   ②.5 收口经同步豁免域放行）。
 * - commitActiveEdit＝打断收口共用（R2③：React 不对已卸载节点派发 onBlur——切走丢稿靠本主动
 *   收口而非 blur 兜底〔d1 定谳〕）；commitRef 现值包装（native 监听闭包跨渲染取最新）。
 * - commitDraftKeepOpen（[回炉 W-B2·D-3] §2.5 #5「提交单元」，用户裁决＝甲）：idle 到期的提交
 *   入口——守卫同 closeEdit；空稿不提交（空笔记回收仍由 blur 承接）；提交后不清 editingId/
 *   draft（不关编辑器、不夺焦点——提交与关闭解耦）。idleCommitRef 现值包装供注册族
 *   （useNoteDraftBridge 第 5 注入）取用。
 * - keepOpen（[回炉 W-B2·D-3] 任务书 (b)「提交后随之而来的 saving 窗不得卸载已打开的
 *   textarea」）：idle 提交产生编辑单元时置位，saving 窗结束复位——这一段 saving 窗内已开
 *   编辑会话的 textarea 不让位（组件按 keepOpen 判在场）。由其他写触发的 saving 窗保持 R4
 *   「saving 让位」（textarea 卸载、草稿驻组件态、saving 结束回挂——既有合约 T4/T5）——
 *   输入法合成期除外（[回炉 W-B4·R1]，见下条）。
 *   [B5 设计稿 §8.1／F-KEEPOPN-01／INV-190] 提交与置位进**同一 flushSync**：原实现先
 *   submitDraft 再 setKeepOpen(true)，两者落在不同 React 提交（真机先提交「saving=true 且
 *   keepOpen=false」的一帧——textarea 卸载后重挂、失焦；jsdom 的 act 合批掩盖了该缺陷）。
 *   现于 commitDraftKeepOpen 内同步 flush：store 的 editRevision/queue 变化与 keepOpen=true
 *   同一次提交落地。本处只同步 idle scheduler 的非 render 回调，不把全局 store 写改成
 *   flushSync；创建结算的局部开框 flush 独立见上。submitDraft 未产生编辑单元则不置位。
 *   keepOpen 窗内 textarea 在场＝可失焦：closeEdit 在本会话 IO 在途（flushing）时不收口——
 *   此刻提交会被同会话 saving 锁静默拒，先清会话态会丢掉窗内续写的正文；保会话+pending，由
 *   idle 到期（重排）或链落定后的下一次 blur/打断收口承接。
 * - 输入法合成（[回炉 W-B4·R1] 用户裁决 2026-11-24：悬浮笔记 idle 提交对齐阅读器文本单元
 *   〔reader-text-unit「组词期不收口」〕——合成期不提交、compositionend 后重新计时 1.5s，
 *   片段不进编辑单元、不写库）：
 *   · 状态＝composeBase（compositionstart 时刻的草稿＝组词前值；null＝非合成期）驻本会话；
 *     composing＝composeBase!==null；settledText（提交安全文本）＝合成期取组词前值、否则取
 *     draft——草稿快照的唯一读点（组件把它传给 useNoteDraftBridge：片段不改快照，
 *     idle 重排不由片段触发）。
 *   · commitDraftKeepOpen 在合成期返回 false（不读草稿、不提交）——lane 的 idle 到期按既有
 *     「提交被拒＝重排」承接；合成结束后由草稿变更沿重新计时。
 *   · 复位点四条：compositionend；非合成输入（onChange 且 nativeEvent.isComposing===false
 *     ——compositionend 漏发的自愈，isComposing 为 undefined 时不动）；closeEdit 入口（blur
 *     与全部打断收口——id 守卫之后、flushing 早退之前）；编辑器节点不在场（组件判定——
 *     textarea 卸载后浏览器已终止合成，React 不对已卸载节点派发事件）。
 *   · 合成期 saving 窗 textarea 不让位（组件判据 ∨ composing——卸载会打断合成）；合成结束
 *     即恢复 R4 让位。合成期的 blur／打断收口／离开页面仍提交 draft 实际值（既有语义）。
 *   · 合成期收口（blur 与打断收口，都经 closeEdit）：提交的是 draft 实际值，快照却还按组词
 *     前值驻留——清会话态之前先把快照对齐到提交值。useNoteDraftBridge 的页内内存残稿再挂效应以
 *     「正文＝快照 text」甄别「本帧刚收口」，不对齐会把它当成未收口残留、以组词前值复活编辑器。
 *   · 与阅读器的差异：不在 compositionend 切历史项——仍到下一次提交（idle 到期或收口）才成
 *     一个编辑单元，一次停顿内的多次组词合并为一步撤销。
 *
 * ── 接口层 ── export function useNoteEditSession(contentRef): NoteEditSession
 *
 * ── 架构层 ── 零 store 新面（useLineageStore.getState() 单口）；本件只管编辑会话态与提交，
 * 交互门（IO 在途及未决命令）由组件判定。对草稿注册族（lineage-note-draft）只有一处写入
 * ——合成期收口帧的快照对齐（setNoteDraftSnapshot）；该件不静态 import 本件，无环。
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MutableRefObject, type RefObject } from 'react'
import { noteEditIdentity, registerNoteEditor, type NoteEditIdentity } from './lineage-note-navigation'
import { observeNavigationInput } from '../../shared/navigation-input'
// [B5 §8.1] flushSync 自 react-dom 导出（React 18 API——LineageStaleHistoryDrop 的 createPortal 同源先例）
import { flushSync } from 'react-dom'
import type { FloatingNote } from '@shared/models/lineage'
import { useLineageStore } from './lineage.store'
import { lineageIoInFlight } from './lineage-session-model'
import { quitWriteBlocked } from '../../app/quit-closing-gate'
import { setNoteDraftSnapshot } from './lineage-note-draft'
import { runWithNoteWriteSource } from './lineage-note-draft-identity'
import { clampToContent, NOTE_H, NOTE_W } from './lineage-note-geom'
import { useNoteCreateFocus, type NoteCreateFocusCtl } from './use-note-create-focus'
import { noteNewInteractionBlocked, useNoteWriteHandoff, type NoteEditTarget } from './use-note-write-handoff'
import type { Span } from '../../shared/note-formula'
import { toTextareaSpan } from '../../shared/note-formula-edit'

export interface NoteEditSession {
  /** 渲染序=z 序 */
  order: string[]
  raise(id: string): void
  editingId: string | null
  /** [F-NOTEFOCUS-01] 经复焦许可失效边界的包装（收口/切目标/内存残稿再挂注入同一失效边界） */
  setEditingId(id: string | null): void
  draft: string
  setDraft(text: string): void
  inputDraft(text: string): void
  layerRef: MutableRefObject<HTMLDivElement | null>
  /** 创建（打断收口在先〔R2③〕；右键点 own 坐标+钳制；拒绝域=不进编辑态） */
  createNoteAt(ownPt: { x: number; y: number }): void
  /** 开新会话（R2② 本笔记编辑态内 pointerdown 不重置 draft；R2③ 先收口旧会话）。
   *  [F-NOTECLICK-01] 返回=确实从展示态开了本笔记（已是本笔记编辑态则 false）——
   *  供首按手势只在真实开编辑时接纳待消费按下（use-note-open-press） */
  beginEdit(n: FloatingNote, inner?: Span): boolean
  /** 会话收口单点（true=已关闭或无需写；false=未接纳，调用方必须保 D） */
  closeEdit(id: string, value: string): boolean
  /** 打断收口共用（无活动会话=true；显式未接纳=false） */
  commitActiveEdit(): boolean
  /** 收口句柄现值包装（native 监听/注册族取用；false 阻止 fire 清 D） */
  commitRef: RefObject<() => boolean>
  /** [回炉 W-B2·D-3] idle 提交句柄现值包装（注册族取用） */
  idleCommitRef: RefObject<() => boolean>
  /** [回炉 W-B2·D-3] 自身 idle 提交随之而来的 saving 窗在场标记（见头注 keepOpen） */
  keepOpen: boolean
  /** [回炉 W-B4·R1] 输入法合成期标记（compositionstart 起到复位点止——见头注「输入法合成」） */
  composing: boolean
  /** [回炉 W-B4·R1] 提交安全文本——草稿快照的唯一读点：合成期＝组词前值，其余＝draft */
  settledText: string
  /** [回炉 W-B4·R1] 合成开始（textarea compositionstart）：记组词前值 */
  composeStart(): void
  /** [回炉 W-B4·R1] 合成状态复位（compositionend／非合成输入自愈／closeEdit 入口／编辑器不在场共用） */
  resetCompose(): void
  /** [F-NOTEFOCUS-01] 创建写复焦许可接线面（唯一 focusIntent 驻地——组件只接
   *  textarea ref 与 blur 前置判别；状态机/取消矩阵见 use-note-create-focus 头注） */
  createFocus: NoteCreateFocusCtl
}

/** 提交守卫（closeEdit 与 idle 提交共用，会话 id 现值由调用方比对）：closing gate */
const submitAllowed = (): boolean => !quitWriteBlocked()

interface NoteSubmitResult {
  /** 是否允许关闭会话：同值/死亡 id=true，真实写被拒=false。 */
  accepted: boolean
  /** 是否真实产生编辑单元：idle keepOpen 只认这一位。 */
  applied: boolean
}

export function useNoteEditSession(contentRef: RefObject<HTMLDivElement | null>): NoteEditSession {
  const [order, setOrder] = useState<string[]>([])
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const layerRef = useRef<HTMLDivElement | null>(null)
  // [回炉 W-B2·D-3] 草稿现值 ref（idle 提交由注册族句柄触发——取最新会话的草稿）
  const draftRef = useRef('')
  draftRef.current = draft
  // [S7②/R14] 迟到的 blur 不清新会话。只有开框和收口能换身份；切夹时同步重绘
  // 可能仍读到旧的 editingId，不能在 render 中将它写回交接、失焦与 idle 共用的身份。
  const edit = useRef<NoteEditIdentity | null>(null)
  const inputDraft = (text: string): void => {
    if (edit.current) edit.current.inputRevision++
    setDraft(text)
  }

  // [F-NOTEFOCUS-01] 创建写复焦许可 hook（唯一 focusIntent 驻地；layerRef 供消费点
  // 的当前重挂节点查询）+ 编辑 id 变更统一失效边界（createNoteAt 认领同 id=无变更）
  const createFocus = useNoteCreateFocus(layerRef)
  const focusOnOpen = useRef<'end' | Span | null>(null)
  const openConfirmed = useCallback(({ noteId, text, inner }: NoteEditTarget): void => {
    edit.current = noteEditIdentity(noteId)
    focusOnOpen.current = inner ? toTextareaSpan(text, inner) : 'end'
    createFocus.onEditingIdChanged(noteId)
    setEditingId(noteId)
    setDraft(text)
  }, [createFocus])
  /** 创建结算同步段专用开框器：只局部同步 editingId/draft，普通 focus/caret effect 由
   *  focusOnOpen=null 跳过；随后 createFocus.consume 对本记录的真实节点一次性复焦。 */
  const openCreated = useCallback((id: string): void => {
    edit.current = noteEditIdentity(id, true)
    focusOnOpen.current = null
    createFocus.onEditingIdChanged(id)
    flushSync(() => {
      setEditingId(id)
      setDraft('')
    })
  }, [createFocus])
  const handoff = useNoteWriteHandoff(openConfirmed)
  const setEditingIdBounded = useCallback((id: string | null): void => {
    edit.current = id === null ? null : noteEditIdentity(id)
    handoff.cancel()
    focusOnOpen.current = id === null ? null : 'end'
    createFocus.onEditingIdChanged(id)
    setEditingId(id)
  }, [createFocus, handoff.cancel])

  // 甲→乙编辑态打开后聚焦（effect 时点挂载已落位）；创建开框器跳过这里，由 consume 复焦
  useEffect(() => {
    if (editingId === null) return
    const ta = layerRef.current?.querySelector<HTMLTextAreaElement>(
      `.tl-note[data-note-id="${editingId}"] textarea`
    )
    const focus = focusOnOpen.current
    focusOnOpen.current = null
    if (!ta || !focus) return // 创建结算由 consume 决定是否复焦；仅开框不抢焦
    ta.focus()
    // [F-NOTECLICK-01] 普通首按 caret=内容末尾：单击重开的首按壳体 mousedown 默认动作被消费
    // （preventDefault），原生 caret 放置不再发生，focus() 缺省 caret=0 会让直接键入打到
    // 开头——主动放末尾承接「续写」语义。只有本次点选公式才改用已核实的内串范围。
    if (focus === 'end') ta.setSelectionRange(ta.value.length, ta.value.length)
    else ta.setSelectionRange(focus.start, focus.end)
  }, [editingId])

  const raise = (id: string): void => {
    setOrder((prev) => (prev[prev.length - 1] === id ? prev : [...prev.filter((x) => x !== id), id]))
  }

  /** 创建（打断收口在先〔R2③〕；右键点 own 坐标+钳制；拒绝域=不进编辑态）。
   *  [G1 INV-201 R1] 菜单接纳回调把原动作、写链记录与同步开框器绑定；创建不再进入
   *  甲→乙交接器，成功后由创建记录在同一结算同步段开框并复焦。 */
  const createNoteAt = (ownPt: { x: number; y: number }): void => {
    if (noteNewInteractionBlocked(useLineageStore.getState())) return
    if (!commitActiveEdit()) return
    const before = useLineageStore.getState().floatingNotes.length
    const p = clampToContent(contentRef, ownPt, NOTE_W, NOTE_H)
    // [W9⑥] 菜单创建=用户创建来源语境（隔离接纳段乐观投影——after.length 据此判
    // 接纳；recovery-replay 再挂建新笔记的 createNewNote 不经此处）
    runWithNoteWriteSource({ source: 'user' }, () => useLineageStore.getState().addFloatingNote(
      p.x, p.y, '', (id, action) => createFocus.acceptCreation(id, action, openCreated)
    ))
    const after = useLineageStore.getState().floatingNotes
    if (after.length === before) return
    const created = after[after.length - 1]!
    raise(created.id)
    // 创建确认前只显示原位置只读行；失败/中止/异回显不开框，重试不接纳旧记录。
  }

  /** 开新会话（R2② 本笔记编辑态内 pointerdown 不重置 draft；R2③ 先收口旧会话）；
   *  [F-NOTECLICK-01] 返回=确实从展示态开了本笔记（见接口注释） */
  const beginEdit = (n: FloatingNote, inner?: Span): boolean => {
    if (edit.current?.noteId === n.id || quitWriteBlocked()) return false
    const before = useLineageStore.getState()
    if (before.flushing || noteNewInteractionBlocked(before)) return false
    if (!commitActiveEdit()) return false
    // [G1] 甲→乙不是同步换稿：甲若产生写，等待本链真实成功；失败或等待中
    // 用户已移焦/另起意图均不打开乙。无写时 request 同步打开，原首按语义不变。
    return handoff.request({ noteId: n.id, text: n.content, inner })
  }

  // [回炉 W-B2·D-3] 自身 idle 提交后的 saving 窗：已开编辑会话不让位（任务书 (b)）；窗结束即复位
  const [keepOpen, setKeepOpen] = useState(false)
  const saving = useLineageStore(lineageIoInFlight)
  useEffect(() => {
    if (!saving) setKeepOpen(false)
  }, [saving])

  // [回炉 W-B4·R1] 输入法合成状态（驻编辑会话）：composeBase=compositionstart 时刻的草稿（组词前值）；
  // null=非合成期。只由 composeStart／resetCompose 两个写点迁移。composingRef 现值 ref 供 idle 提交
  // 守卫（计时器到期在 React 渲染之外触发——与 draftRef 同一渲染赋值，守卫读到的标记与草稿恒属同一次渲染）
  const [composeBase, setComposeBase] = useState<string | null>(null)
  const composing = composeBase !== null
  const composingRef = useRef(false)
  composingRef.current = composing
  /** [回炉 W-B4·R1] 合成开始：记组词前值。取 draftRef 现值——合成事件的状态更新可能晚于紧随其后的
   *  首个 input 落地（React 对 composition 事件按连续事件优先级调度），组词前值须在处理器内取定，
   *  不能到渲染期再读（那时草稿可能已是片段） */
  const composeStart = useCallback((): void => {
    composingRef.current = true
    setComposeBase(draftRef.current)
  }, [])
  /** [回炉 W-B4·R1] 合成状态复位（四个复位点共用——见头注「输入法合成」） */
  const resetCompose = useCallback((): void => {
    composingRef.current = false
    setComposeBase(null)
  }, [])
  useEffect(() => observeNavigationInput(() => composingRef.current ? 'composing' : 'ready'), [])
  /** [回炉 W-B4·R1] 提交安全文本（草稿快照的唯一读点）：合成期（composeBase 非空）=组词前值——片段不进
   *  快照与编辑单元；其余=草稿现值 */
  const settledText = composeBase ?? draft

  /** 正文提交：accepted 回答能否关闭，applied 回答是否产生编辑单元。
   *  同值零写与死亡 id 是正常关闭；真实变更被门拒必须显式回报未接纳。 */
  const submitDraft = (id: string, value: string): NoteSubmitResult => {
    const store = useLineageStore.getState()
    // 失败/逆向未知只读门不由迟到 blur/idle 绕过；显式核账或重试是唯一出口。
    if (noteNewInteractionBlocked(store)) return { accepted: false, applied: false }
    const n = store.floatingNotes.find((f) => f.id === id)
    if (n === undefined) return { accepted: true, applied: false }
    const discardBlank = value === '' && edit.current?.discardBlank
    if (value === n.content && !discardBlank) return { accepted: true, applied: false }
    const revision = store.editRevision
    // [W9⑥] 编辑会话提交=用户编辑来源语境（closeEdit/idle 提交共用；隔离接纳段
    // 同步乐观投影——editRevision 随接纳前进，不以回执回填修订而谎报未接纳丢稿）
    runWithNoteWriteSource({ source: 'user' }, () => {
      if (value === '') store.removeFloatingNote(id)
      else store.updateFloatingNote(id, { content: value })
    })
    const applied = useLineageStore.getState().editRevision !== revision
    return { accepted: applied, applied }
  }

  const endEdit = (): void => {
    // 发布范围时 setFolder 会再次调用旧收口句柄，不能等下一帧才撤销它的写入资格。
    setEditingIdBounded(null)
    setDraft('')
  }
  /** 会话收口单点（R2④ id 守卫读 edit 现值〔S7②〕：迟到旧闭包 blur
   *  不清新会话；同值和空白回收均由 submitDraft 判定，不按失焦与否分流）。
   *  [F-VISFB-64·轮2] closing gate：冻结期提交会话整体拒绝（保会话+pending）；②.5 收口经同步豁免域放行。 */
  const closeEdit = (id: string, value: string): boolean => {
    if (edit.current?.noteId !== id) return false
    // [回炉 W-B4·R1 / 复审 review4 阻断修复] blur 时合成必已结束或即将结束：先复位合成状态，且早于全部
    // 早退（closing 门拒与 flushing 早退）——被拒而不收口的 blur 同样终止合成，复位放任一早退
    // 之后都会让标记滞留（门冻结期 idle 提交一直被拒，解冻后真稿永不提交）。位于 id 守卫之后：迟到旧闭包
    // blur 不得复位新会话进行中的合成。合成标记先取到局部量——resetCompose 的更新到下一次渲染才落到现值 ref
    const composingAtClose = composingRef.current
    resetCompose()
    // [F-VISFB-64·轮2] closing gate：冻结期提交会话整体拒绝（保会话+pending）
    if (!submitAllowed()) return false
    // [回炉 W-B2·D-3] 本会话 IO 在途（flushing）：blur 不收口——提交会被同会话 saving 锁静默拒，
    // 先清会话态会丢窗内续写的正文（见头注 keepOpen）；保会话+pending 待链落定后收口
    if (useLineageStore.getState().flushing) return false
    // [回炉 W-B4·R1] 合成期收口：快照此前按组词前值驻留（片段不进快照），而这里提交的是 draft 实际值
    // ——清会话态之前先把快照对齐到提交值。本帧的内存残稿再挂效应（useNoteDraftBridge）以「正文＝快照
    // text」甄别「本帧刚收口」与「未收口残留」；不对齐则已提交的收口被误判为残留，以组词前值复活编辑器
    if (composingAtClose) setNoteDraftSnapshot({ noteId: id, text: value })
    const result = submitDraft(id, value)
    if (!result.accepted) return false // 真写未接纳：会话、正文和 D 全部保留
    endEdit()
    return true
  }

  /** 打断收口共用（React 不对已卸载节点派发 onBlur——切走丢稿靠本主动收口
   *  而非 blur 兜底〔d1 定谳〕） */
  const commitActiveEdit = (): boolean => {
    const active = edit.current
    if (!active) return true
    return closeEdit(active.noteId, draftRef.current)
  }
  useLayoutEffect(() => registerNoteEditor({
    edit: () => edit.current,
    finish: () => !composingRef.current && commitActiveEdit()
  }))
  // [R2③] 打断收口 ref（native 监听闭包跨渲染取最新会话收口函数）
  const commitRef = useRef<() => boolean>(() => true)
  commitRef.current = commitActiveEdit

  /** [回炉 W-B2·D-3] idle 提交：提交正文但不关编辑器（不夺焦点）。空稿不提交——空笔记回收
   *  仍由 blur 承接；守卫同 closeEdit（closing 冻结期不提交——调用方重排待解冻）；
   *  [回炉 W-B4·R1] 输入法合成期不提交（见头注「输入法合成」） */
  const commitDraftKeepOpen = (): boolean => {
    const id = edit.current?.noteId
    if (id === undefined || !submitAllowed()) return false
    // [回炉 W-B4·R1] 输入法合成期不提交：片段不是定案文本，不落库——返回 false，lane 的 idle 到期按既有
    // 「提交被拒＝重排」承接；compositionend 后草稿变更沿重新计时，到期提交终值
    if (composingRef.current) return false
    const value = draftRef.current
    if (value === '') return false
    // [B5 设计稿 §8.1／F-KEEPOPN-01] 提交与 keepOpen 置位进同一 flushSync（见头注 keepOpen）：
    // 同一次 React 同步提交落地——不先提交「saving=true 且 keepOpen=false」的一帧而卸载 textarea。
    // 本回调由 idle 计时器到期触发（非 render/effect）；applied=false（未产生编辑单元）不置位
    let applied = false
    flushSync(() => {
      applied = submitDraft(id, value).applied
      if (applied) setKeepOpen(true) // 随之而来的 saving 窗不卸载 textarea
    })
    return applied
  }
  const idleCommitRef = useRef<() => boolean>(() => false)
  idleCommitRef.current = commitDraftKeepOpen

  return {
    order, raise, editingId, setEditingId: setEditingIdBounded, draft, setDraft, inputDraft, layerRef, createNoteAt, beginEdit, closeEdit, commitActiveEdit,
    commitRef, idleCommitRef, keepOpen, composing, settledText, composeStart, resetCompose, createFocus
  }
}

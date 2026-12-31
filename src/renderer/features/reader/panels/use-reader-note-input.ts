/**
 * [flw-C 2026-12-13 先读后写] use-reader-note-input —— 总评输入门（reader 本域 hook）。
 *
 * ── 行为层 ──
 * - 首读未就绪（readReady=false）不接受新输入：textarea readOnly（可聚焦不可编辑、
 *   可选取复制）；onChange/粘贴标志/组词起止共用一套许可。渲染值=面板传入的读
 *   投影；事件当下经 checkAdmission 复核当前篇真值——未准入一律丢弃（不调
 *   draft.applyEdit/markPaste/handleCompositionStart：不置 U、修订、历史，不造
 *   store 待写；只读期不让 applyEdit 先置 U 再靠 store 拒）。
 * - [E1] 原生输入经 readNoteInput 单源读取，与程序化字符串共用 handleInput 双形
 *   入参（同一准入与收稿）；同组原生还原（historyUndo＋明确非组词＋值已接收）
 *   结束时同步复用该组 compositionend 收尾，下一次普通输入重新准入。
 * - 已合法开始的组词许可仅跟随原篇、原挂载的这一组：组词中准入变化不中途切
 *   readOnly/disabled（compositionActive 供面板冻结控件态）、不移焦、不用外部
 *   回填复位受控值；结束后按最终正文和当时准入收敛——无实际输入才采用读回的
 *   原文，有实际输入保本地终值与待写。
 * - store→控制器外部值同步（草稿被 load/合并改写≠控制器值即采用，零历史项跟随；
 *   pending=未落库——基线未知）与输入控件态推导（disabled/readOnly——普通读失败
 *   有稿只读复制、无稿禁用；组词中冻结）自 ReaderNotesPanel 迁入：外部值仅当组词
 *   属于当前篇时延后（[B1 回炉 2026-12-13] 旧篇残留组词不得延后新篇正文同步），
 *   延后账绑定组身份、只由同组结束时消费（[B1-r2 回炉 2026-12-13] 组被替换/作废
 *   即失效——旧篇延后值不得经他篇新组转写）；不借复用 DOM 把许可带到下一篇
 *   （换篇即失组——旧篇迟到 input/paste/compositionend 一律丢弃，不查新篇准入、
 *   不转发控制器）。
 *
 * ── 接口层 ──
 * - export function useReaderNoteInput(args: ReaderNoteInputArgs): ReaderNoteInputGate
 *
 * ── 架构层 ──
 * - 不 import notes（读投影由面板传入——跨域接线点仍=ReaderNotesPanel，check-quality
 *   白名单不变）；命令层准入（Ctrl+S/Z/Y 与操作层入队前查）不在此处——沿用
 *   notesRawReady 原端口（F-NOTESRAW-01），本 hook 只管文本输入面。
 */
import { useLayoutEffect, useRef, useState } from 'react'
import type { NoteInput } from '../../../shared/note-input'
import type { AnnotationDraft } from '../interact/use-annotation-draft'

export interface ReaderNoteInputArgs {
  /** 当前篇（null=无编辑目标——事件一律丢弃） */
  paperId: string | null
  /** 读投影渲染值（面板自 notes 读镜像传入）：true=本篇最新读成功（含合法 null） */
  readReady: boolean
  /** 事件当下准入复核（面板注入 notesRawReady 真值探针——按当前篇取） */
  checkAdmission(): boolean
  /** 面板本地动作型失败（普通读失败——沿用原 disabled 语义的输入面） */
  loadFailed: boolean
  /** 本篇有可见稿（失败时可只读复制——非 disabled） */
  hasVisibleDraft: boolean
  draft: AnnotationDraft
  /** store 草稿值（未读篇=undefined——不同步） */
  externalValue: string | undefined
  /** store 草稿 pending（true=合并产物未落库——基线未知） */
  externalPending: boolean
}

export interface ReaderNoteInputGate {
  /** 本挂载、本篇组词进行中——面板冻结受控值与重读入口交互到结束 */
  compositionActive: boolean
  /** textarea disabled（普通读失败且无可见稿；组词中恒 false） */
  inputDisabled: boolean
  /** textarea readOnly（无准入且非 disabled；组词中恒 false） */
  inputReadOnly: boolean
  /** onChange 准入应用（未准入丢弃）。[E1] 入参=程序化字符串（公式插入直改）或
   *  readNoteInput 读取的原生输入——同一函数收稿，原生还原同组经判定收尾 */
  handleInput(input: string | NoteInput): void
  /** paste 事件打标（未准入丢弃——不暂存粘贴判据） */
  handlePaste(): void
  handleCompositionStart(): void
  handleCompositionEnd(): void
}

/** 组词组（许可仅跟随原篇、原挂载——对象身份即组令牌） */
interface CompositionGroup {
  paperId: string
  /** 组词中有无实际输入（结束收敛判据） */
  hadInput: boolean
}

export function useReaderNoteInput(args: ReaderNoteInputArgs): ReaderNoteInputGate {
  const { paperId } = args
  // 组词组记录：许可仅跟随原篇、原挂载
  const composingRef = useRef<CompositionGroup | null>(null)
  const [composingPaper, setComposingPaper] = useState<string | null>(null)
  // 组词中延后的外部值（只记最近一次——读投影取最新事实；[B1-r2 回炉 2026-12-13]
  // 绑定延后当时的组对象——只由同组 compositionend 消费，组被替换/作废即失效）
  const pendingExternalRef = useRef<{ group: CompositionGroup; value: string; persisted: boolean } | null>(null)
  const argsRef = useRef(args)
  argsRef.current = args

  /** 组词组在本篇是否在途（换篇即失组——许可不跨篇） */
  const groupActiveOn = (a: ReaderNoteInputArgs): boolean => {
    const group = composingRef.current
    return group !== null && group.paperId === a.paperId
  }

  /** 他篇残留组词在途（[B1 回炉 2026-12-13]）：换篇即失组——旧组许可不得作用于
   *  本篇；迟到尾事件不可归属（旧组词尾更新还是本篇新输入无法区分），一律丢弃，
   *  直至该组以 compositionend 收场 */
  const staleGroupActive = (a: ReaderNoteInputArgs): boolean => {
    const group = composingRef.current
    return group !== null && group.paperId !== a.paperId
  }

  // store→控制器：草稿被 load/合并改写（store 值≠控制器值）即采用为外部值
  // （零历史项跟随；pending=未落库——基线未知）。组词中延后仅当组词属于当前篇
  // （[B1 回炉] 旧篇残留组词不得延后新篇正文同步——否则 B 首读正文被扣进延后账、
  // 随旧篇迟到 compositionend 一并丢失）；延后不回填复位受控值（machine.reset 不
  // 发生在组词中）——结束时按实际输入重新核准（compositionEnd）
  useLayoutEffect(() => {
    const a = argsRef.current
    const group = composingRef.current
    if (a.externalValue === undefined) return
    if (group !== null && group.paperId === a.paperId) {
      pendingExternalRef.current = { group, value: a.externalValue, persisted: !a.externalPending }
      return
    }
    if (a.externalValue !== a.draft.comment) a.draft.syncExternal(a.externalValue, !a.externalPending)
  }, [args.externalValue, args.externalPending])

  /** 最早公共准入（input/paste 两入口共用）。[B1 回炉] 旧篇迟到事件一律丢弃：
   *  不查新篇准入、不转发控制器（写入即跨篇串稿）；组词组的许可跟随原组（组词
   *  中准入变化不切断本组——groupActiveOn 短路 checkAdmission）。 */
  const canInput = (a: ReaderNoteInputArgs): boolean =>
    a.paperId !== null && !staleGroupActive(a) && (groupActiveOn(a) || a.checkAdmission())

  const handlePaste = (): void => {
    if (!canInput(argsRef.current)) return
    argsRef.current.draft.markPaste()
  }

  const handleCompositionStart = (): void => {
    const a = argsRef.current
    if (a.paperId === null) return
    // 未准入：不开始组词（不暂存组词许可、不占机器组词态）
    if (!a.checkAdmission()) return
    // [B1-r2] 新组开始即作废旧延后账：旧组被本组替换，其账不得由本组消费
    pendingExternalRef.current = null
    composingRef.current = { paperId: a.paperId, hadInput: false }
    setComposingPaper(a.paperId)
    a.draft.handleCompositionStart()
  }

  const handleCompositionEnd = (): void => {
    const a = argsRef.current
    const group = composingRef.current
    // 无本挂载组词记录（未准入起笔/他篇残留）：不转发现控制器
    if (group === null) return
    composingRef.current = null
    setComposingPaper(null)
    if (group.paperId !== a.paperId) {
      // [B1 回炉] 旧篇尾事件不写新篇：组就地作废（换篇即失组）；延后账只可能记
      // 旧篇值（延后以 groupActiveOn 为前提）——清账且不经新篇控制器转发；不触碰
      // 属于新篇的值（新篇外部值不经延后账，见 useLayoutEffect）
      pendingExternalRef.current = null
      return
    }
    a.draft.handleCompositionEnd()
    // 延期的外部同步重新核准：只消费绑定本组的账（[B1-r2] ext.group===group——
    // 组被替换/作废后的残账不得经本组转写他篇值）；无实际输入才采用读回原文，
    // 有实际输入保本地终值与待写
    const ext = pendingExternalRef.current
    pendingExternalRef.current = null
    if (ext !== null && ext.group === group && !group.hadInput && ext.value !== a.draft.comment) {
      a.draft.syncExternal(ext.value, ext.persisted)
    }
  }

  // [E1] 程序化与原生输入经同一准入与收稿：未准入一律丢弃（不调 draft）；组内
  // 实际输入同一处标组（paste 不算——handlePaste 不标 hadInput）。typeof 分流：
  // 字符串=程序化直改（公式插入），NoteInput=原生输入——同组经原控制器判定需
  // 结束时确认仍是捕获的同组，再复用该组 compositionend 收尾（解除冻结、消费
  // 延后账）。下一次普通输入不借旧组许可（收尾后 groupActiveOn=false，走
  // checkAdmission）
  const handleInput = (input: string | NoteInput): void => {
    const a = argsRef.current
    if (!canInput(a)) return
    const group = composingRef.current
    if (group !== null && group.paperId === a.paperId) group.hadInput = true
    if (typeof input === 'string') {
      a.draft.applyEdit(input)
    } else if (a.draft.applyNativeEdit(input) && group !== null && composingRef.current === group) {
      handleCompositionEnd()
    }
  }

  // [flw-C] 输入控件态：无准入只读（可聚焦选取复制）；普通读失败沿用原 disabled
  // 语义——有稿只读复制、无稿禁用；组词进行中冻结（许可跟随本组，结束后收敛）
  const freezeForComposition = composingPaper !== null && composingPaper === paperId
  const inputDisabled = !freezeForComposition && args.loadFailed && !args.hasVisibleDraft
  const inputReadOnly = !freezeForComposition && !inputDisabled && !args.readReady

  return {
    compositionActive: freezeForComposition,
    inputDisabled,
    inputReadOnly,
    handleInput,
    handlePaste,
    handleCompositionStart,
    handleCompositionEnd
  }
}

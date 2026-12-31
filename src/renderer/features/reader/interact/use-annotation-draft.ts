/**
 * [F-A11] useAnnotationDraft（[B4-A R1] 共享化） —— 共享文本草稿控制器 hook（批注 comment
 * 与总评 contentMd 共用；设计稿 §3/§4.1 文本值层的 React 薄适配）。
 *
 * 状态机与写编排全在 reader-text-controller（纯内核）：单元边界驻
 * reader-text-unit（IME/1.5s/空白/粘贴）、值栈驻 reader-text-history（target 级
 * 注册表——跨视图驻留）、写串行驻 per-tab lane。本件只做：控制器按 target 键
 * 创建/销毁、视图镜像（comment/saveState/canUndo/canRedo）、粘贴打标、
 * 注册表挂载绑定（句柄键=草稿注册表键）。
 *
 * ── 宿主适配契约 ──
 * - onAutosave(value, key)：普通写通道（单元/blur/flush），返回 true=该值已在库。
 *   写体自身经 per-tab lane 入链（单层入链契约——tab-write-lane 头注）。
 * - attempt（末位可选参数，[F-CLOSERETRY-01]）：本次写绑定的重试身份——仅批注 comment
 *   宿主且 tab 有实例时在场，透传给写体两端（离体重试时写体据其在 IPC 前/回执前核对）。
 * - round（第六参，[L3b-r3]）：写入轮次起点——收口句柄经 TextFlushOptions 传入，
 *   第五参仍为 attempt；仅总评宿主消费（同轮失败后不再派发），批注宿主缺省。
 * - onAutosaveRaw(value, key)/onHistoryWriteRaw(value, key)：裸写体（[B4-A 回炉 R5]
 *   history 命令的预 flush/反向写）——控制器在自己的链任务体内直调，不自行入链。
 *   必选：缺省回落到自入链的 onAutosave 会在链任务体内再次入链（循环等待）。
 * - mirror：宿主另持草稿态时的写回通道（总评——notes.store 草稿镜像）；
 *   persisted 标志语义同 TextControllerPorts.mirror。
 * - syncExternal：宿主草稿被 load/合并改写时采用外部值（零历史项跟随）。
 */
import { folderTransitionBlocked } from '../../../app/folder-command-state'
import { useLayoutEffect, useRef, useState } from 'react'
import { observeNavigationInput } from '../../../shared/navigation-input'
import type { NoteInput } from '../../../shared/note-input'
import type { Annotation } from '@shared/models/annotation'
import {
  beginDraftWriteAttempt,
  markDraftEdited,
  settleDraftWriteAttempt,
  type AnnotationDraftKey,
  type DetachedDraftWrite,
  type DraftWriteAttempt
} from './annotation-draft-retry'
import { COMMENT_SAVE_PENDING, hasPendingCommentSave } from './annotation-comment-receipt'
import { notifyDraftIo } from './draft-io-state'
import { useTextDraftRegistryBinding } from './use-text-draft-registry-binding'
import {
  TextController,
  type RawWriteStartTicket,
  type TextHistoryCommandContext,
  type TextSaveState,
  type TextFlushOptions,
  type TextView,
  type TextRawWriteResult
} from '../state/reader-text-controller'
import { textTargetId, type TextTargetKey } from '../state/reader-text-history'
import { useReaderStore } from '../state/reader.store'
import type { WriteRound } from '../../../shared/history/write-round'

export type SaveState = TextSaveState

export interface AnnotationDraft {
  comment: string
  saveState: SaveState
  verificationText?: string
  canUndo: boolean
  canRedo: boolean
  applyEdit(next: string): void
  /** [E1] 原生输入入口（readNoteInput 单源——真实 InputEvent）：同一闭包接
   *  pasteRef；返回=本次应结束原组（不表示写入）。程序化插入走 applyEdit(string)。 */
  applyNativeEdit(input: NoteInput): boolean
  /** 粘贴判据打标（paste 事件同源——下一个 onChange 按粘贴独立单元处理） */
  markPaste(): void
  /** 文本 undo/redo（异步：关闭单元→链任务〔预 flush→反向写〕→成功移栈）；true=完整动作成功 */
  undoEdit(): Promise<boolean>
  redoEdit(): Promise<boolean>
  handleCompositionStart(): void
  handleCompositionEnd(): void
  /** blur：同步关闭当前单元并立存（§3 blur 行）；关页失败待决时不重试该篇失败的总评（INV-50）。 */
  handleBlur(): void
  /** 外部值同步（宿主草稿被 load/合并改写——不开历史单元不清 redo）；
   *  persisted=false=该值尚未落库（合并产物） */
  syncExternal(value: string, persisted?: boolean): void
  /** 收口面可等待立存：闭合单元→等在途→立即派发写；返回终态（兑现≠已落库）。
   *  finalize 句柄传 retryFailed=false；无参调用保持原自动重试语义。 */
  flush(options?: TextFlushOptions): Promise<SaveState>
}

export interface TextDraftOptions {
  /** V02a：回到空文的总评仍须核实，不能只凭控件与初始值相同跳过交稿。 */
  emptyNotePending?(paperId: string): boolean
  /** 单元提交/空闲/blur 的写通道（返回 true=落库成功）；key=写目标（换篇安全）。
   *  [L3b-r3] 第六参 round=写入轮次起点（收口句柄经 TextFlushOptions 传入；第五参
   *  仍为 attempt） */
  onAutosave(comment: string, key: TextTargetKey, historyContext?: TextHistoryCommandContext, bypassStructureConflict?: boolean, attempt?: DraftWriteAttempt, round?: WriteRound): Promise<boolean>
  /** [B4-A 回炉 R5] 落库裸写体（控制器 history 命令的预 flush——链任务体内直调，
   *  不自行入链）；必选（回落到自入链的 onAutosave=链任务体内再入链，循环等待）。
   *  [F-NOTESRAW-01] rawStart=命令起步宿主票据（结算按起步凭据） */
  onAutosaveRaw(comment: string, key: TextTargetKey, context?: TextHistoryCommandContext, attempt?: DraftWriteAttempt, rawStart?: RawWriteStartTicket): Promise<TextRawWriteResult>
  /** [F-NOTESRAW-01] 命令起步快照捕获（总评宿主注入——notes.store 窄端口；缺省=null） */
  captureRawWriteStart?(paperId: string): RawWriteStartTicket | null
  /** [F-NOTESRAW-01] 操作层命令准入（notes.store 窄端口：本篇挂载总评有待写且未就绪
   *  =false；缺省=true——默认兼容其他宿主） */
  notesRawCommandAdmission?(paperId: string): boolean
  /** [B4-A 回炉 R5] 文本 undo/redo 反向写裸体（控制器链任务体内直调，不自行入链；
   *  缺省=onAutosaveRaw——批注经 popups 注入免会话污染的裸通道） */
  onHistoryWriteRaw?(comment: string, key: TextTargetKey, context?: TextHistoryCommandContext): Promise<TextRawWriteResult>
  /** 命令起步捕获宿主上下文（总评传 note expected；批注可缺席） */
  captureHistoryContext?(key: TextTargetKey, direction: 'undo' | 'redo'): TextHistoryCommandContext | undefined
  /** [W4 隔离] blur/closeout 因果边界（仅隔离档 comment 宿主注入）：宿主冻结结束
   *  值、登记收口句柄并入篇链意图任务；settle 由 hook 注入（账面推进与 writeNow
   *  回执同源）。返回 flight=意图任务结果 promise（登记等值抑制）；void=无意图。
   *  [F-CLOSERETRY-01 回炉 B1] attempt=意图实际派发时绑定的重试身份（总评宿主/
   *  无实例 tab=undefined）——blur/closeout 首写与 idle 写同一身份通道 */
  onBlurIntent?(args: {
    value: string
    generation: number
    isGenerationCurrent(): boolean
    settle(ok: boolean): void
    attempt?: DraftWriteAttempt
  }): Promise<TextRawWriteResult> | void
  /** [W4 隔离] 卸载经同一收口边界立存未落库值（带目标身份的宿主持有收口）；
   *  常规构建保持 false=closeoutOnUnmount 行为不变 */
  isolationCloseoutOnUnmount?: boolean
  /** 显示值采用镜像（宿主另持草稿态时同步写回——总评 notes.store）；写通道
   *  一律按 key（本控制器 target）寻址——宿主不读渲染帧闭包的篇 id：换 target
   *  后离场篇的收口写仍落原篇。persisted=false=用户新输入（未落库草稿）；
   *  persisted=true=控制器采纳已落库的反向值（宿主按已落库值采纳） */
  mirror?(value: string, key: TextTargetKey, persisted: boolean): void
  /** 编辑会话终止通知（blur 与卸载——批注：结束操作层编辑合并会话，§4.2） */
  onSessionEnd?(key: TextTargetKey): void
  /** 卸载即收口（总评 true——离场关闭单元并无在途写时 fire flush；批注缺省 false） */
  closeoutOnUnmount?: boolean
  /** [F-CLOSERETRY-01] 离体重试绑定（仅批注 comment 宿主注入）：固定目标行与固定写端
   *  （批注现有 flush 写端）在挂载刻冻结——已卸载的失败草稿由关闭重试经该写端落库；
   *  缺省（总评宿主）=不建重试身份 */
  detachedRetry?: { target: Annotation; write: DetachedDraftWrite }
  /** 初值是否已落库（false=宿主草稿含未落库编辑——基线未知，待写；缺省 true） */
  initialPersisted?: boolean
}

/** 草稿注册表键（句柄/草稿表同键）：批注=annotation.id（切目标/删除链按 id 寻址）；总评=note:<paperId> */
function textDraftRegistryKey(target: TextTargetKey): string {
  return target.kind === 'annotation-comment' ? target.annotationId : `note:${target.paperId}`
}

function sameView(a: TextView, b: TextView): boolean {
  return (
    a.comment === b.comment &&
    a.saveState === b.saveState &&
    a.canUndo === b.canUndo &&
    a.canRedo === b.canRedo
  )
}

const EMPTY_VIEW: TextView = { comment: '', saveState: 'clean', canUndo: false, canRedo: false }

/**
 * 共享文本草稿控制器 hook。target=null=无编辑目标（空态规约：不建控制器、不注册
 * 句柄，返回空视图）；换 target 键=换控制器（旧控制器随注册表绑定 effect 清理）。
 */
export function useAnnotationDraft(target: TextTargetKey | null, initial: string, opts: TextDraftOptions): AnnotationDraft {
  const key = target === null ? '' : textTargetId(target)
  const needsVerification = (): boolean => {
    if (target?.kind !== 'annotation-comment') return false
    const instance = useReaderStore.getState().tabs?.[target.paperId]?.instanceId
    return instance !== undefined && hasPendingCommentSave(target.paperId, target.annotationId, instance)
  }
  const optsRef = useRef(opts)
  optsRef.current = opts
  const pasteRef = useRef(false)
  const holderRef = useRef<{ key: string; ctl: TextController } | null>(null)
  /** [F-CLOSERETRY-01] 本挂载的重试身份（绑定居 onBound 落位；卸载回 null——迟到回执无身份） */
  const retryKeyRef = useRef<AnnotationDraftKey | null>(null)
  const [view, setView] = useState<{ key: string; value: TextView } | null>(null)

  // 空 target：释放控制器引用（旧控制器随注册表绑定 effect 清理销毁）
  if (target === null) holderRef.current = null
  // 控制器按 target 键创建（同键复用——实例驻 ref；换键随注册表绑定 effect 清理旧控制器）
  if (target !== null && (holderRef.current === null || holderRef.current.key !== key)) {
    const emptyNotePending = (): boolean =>
      target.kind === 'paper-note' && optsRef.current.emptyNotePending?.(target.paperId) === true
    // 交稿与预写都需核实空稿；它不是批注原号未决，不改变注册表的失败恢复和提示。
    const ctl: TextController = new TextController(target, initial, {
      needsVerification: () => needsVerification() || emptyNotePending(),
      // [回炉 W-C·笔记草稿残留清除] 写通道出口：宿主回报 true=该值已在库（上方宿主适配契约）→清掉本目标
      // 在草稿注册表里的卸载残留条目（等值才清）。入表面是共享绑定 useTextDraftRegistryBinding（写在途时
      // 卸载即入表），离场后的写全部经这两个端口发出——在此清除对批注、总评两宿主一并成立（批注宿主在
      // 自己的写任务里已清一次，此处为幂等重复）。原缺陷：清除调用只在批注 comment 写路径，总评（笔记
      // 正文）写在途时离开阅读器→条目在写落库后仍留在表里→课题切换 prepare 判脏静默取消、退出被判有
      // 未保存修改（B4-A 遗留；B4-B 的 A2 e2e 发现）
      persist: async (v, historyContext, bypassStructureConflict, round) => {
        // [F-CLOSERETRY-01] 派发时绑定原身份与所写值；回执经身份结算（等值清随之——身份已被
        // 重挂替换的迟到回执不清新身份的条目；写体已先报真实原因时此处兜底不覆盖）
        const attempt = beginDraftWriteAttempt(retryKeyRef.current, v)
        // [L3b-r3] 起点在场才传第六参——无起点的写保持原五参调用形状
        const saved = round === undefined
          ? await optsRef.current.onAutosave(v, ctl.target, historyContext, bypassStructureConflict, attempt)
          : await optsRef.current.onAutosave(v, ctl.target, historyContext, bypassStructureConflict, attempt, round)
        // 同字后稿仍待写时，不让旧空稿的回执按正文等值清除后稿残留。
        if (v !== '' || !emptyNotePending()) settleDraftWriteAttempt(attempt, saved, v, textDraftRegistryKey(ctl.target))
        return saved
      },
      persistRaw: async (v, context, rawStart) => {
        const attempt = beginDraftWriteAttempt(retryKeyRef.current, v)
        const written = await optsRef.current.onAutosaveRaw(v, ctl.target, context, attempt, rawStart)
        if (v !== '' || !emptyNotePending()) {
          settleDraftWriteAttempt(attempt, typeof written === 'boolean' ? written : written.ok, v, textDraftRegistryKey(ctl.target))
        }
        return written
      },
      historyWriteRaw: (v, context) => {
        const o = optsRef.current
        return (o.onHistoryWriteRaw ?? o.onAutosaveRaw)(v, ctl.target, context)
      },
      captureHistoryContext: (direction) => optsRef.current.captureHistoryContext?.(ctl.target, direction),
      // [F-NOTESRAW-01] 命令起步同步段捕获宿主票据（总评宿主；批注缺省=null）
      captureRawWriteStart: () => optsRef.current.captureRawWriteStart?.(ctl.target.paperId) ?? null,
      blurIntent: (value, generation) => {
        const o = optsRef.current
        if (o.onBlurIntent === undefined) return false
        // [F-CLOSERETRY-01 回炉 B1] 隔离意图实际派发时绑定当前 K：blur/closeout 首写
        // 与 idle 写同一身份通道（失败卸载后可寻址）；attempt 随意图经宿主
        // isolationBlurIntent 进 dispatchCommentSave（复用原请求号与篇链/收口），
        // 结算沿写体回报，flight 兑现后此处兜底（写体已报真实原因时不覆盖）
        const attempt = beginDraftWriteAttempt(retryKeyRef.current, value)
        const flight = o.onBlurIntent({
          value,
          generation,
          isGenerationCurrent: () => ctl.currentGeneration() === generation,
          settle: (ok) => ctl.settleBlurIntent(value, ok),
          attempt
        })
        if (flight !== undefined) {
          void flight.then(
            (result) => settleDraftWriteAttempt(attempt, typeof result === 'boolean' ? result : result.ok, value, textDraftRegistryKey(ctl.target)),
            () => settleDraftWriteAttempt(attempt, false, value, textDraftRegistryKey(ctl.target))
          ).catch(() => undefined)
          ctl.holdBlurIntent(value, flight)
        }
        return true
      },
      mirror: (v, key, persisted) => optsRef.current.mirror?.(v, key, persisted),
      onSessionEnd: () => optsRef.current.onSessionEnd?.(ctl.target),
      // [B4-A R2 §2.5 #1/#16-#17] 文本输入/undo-redo 成功→该 tab U 置位
      // （批注 comment 与总评 contentMd 两 target 同一写点——宿主零接线差异）
      onUserEdit: () => {
        const key = retryKeyRef.current
        if (ctl.target.kind === 'annotation-comment' && key?.annotationId === ctl.target.annotationId) markDraftEdited(key)
        useReaderStore.getState().markTabUnfinalized(ctl.target.paperId)
      },
      // [Task 8 / A] 保存态不在任何 store：状态变更后发布只读通知（文件夹写投影据此重读）
      onChange: () => {
        notifyDraftIo(ctl.target.paperId)
        setView((prev) => {
          const next = ctl.view()
          return prev !== null && prev.key === key && sameView(prev.value, next) ? prev : { key, value: next }
        })
      }
    })
    if (opts.initialPersisted === false) ctl.syncExternal(initial, false)
    holderRef.current = { key, ctl }
  }
  // 空 target 不取控制器
  const ctl = holderRef.current !== null && target !== null ? holderRef.current.ctl : null
  const registryKey = target !== null && ctl !== null ? textDraftRegistryKey(target) : null
  useLayoutEffect(() => {
    if (ctl) return observeNavigationInput(() => ctl.navigationState())
    return undefined
  }, [ctl])

  // [F-VISFB-12] 挂载期注册表交互（恢复 H1/句柄 H5/卸载注册 R1——绑定居 use-text-draft-registry-binding）
  // [F-CLOSERETRY-01] 批注 comment 宿主的重试身份绑定（总评宿主缺省）：目标行与写端取挂载刻的
  // opts（绑定 effect 只跑挂载刻的 deps——不读换目标后的 optsRef.current）
  const detachedRetry = opts.detachedRetry
  useTextDraftRegistryBinding({
    id: registryKey,
    initial,
    attach: () => ctl?.attach(),
    getComment: () => ctl?.view().comment ?? '',
    getLastSaved: () => ctl?.persistedValue() ?? null,
    needsVerification,
    getState: () => ctl?.view().saveState ?? 'clean',
    applyRestore: (value, failed) => ctl?.restore(value, failed),
    wasRestored: () => ctl?.wasRestored() ?? false,
    flush: (options) => ctl?.flush(options) ?? Promise.resolve('clean'),
    dispose: () => ctl?.dispose(),
    closeout: () => ctl?.closeout(),
    closeoutOnUnmount: opts.closeoutOnUnmount === true,
    // [W4 隔离] 带目标身份的宿主卸载收口（仅隔离档启用）：未落库值经同一收口
    // 边界立存并登记篇级等待表；常规构建行为零变化
    isolationCloseoutOnUnmount: opts.isolationCloseoutOnUnmount === true,
    // [B4-A 回炉三 A] 操作层 history 命令的预 flush 准备（批注/总评两宿主同一注册点）；
    // registryKey≠null ⇔ ctl 在场（绑定 effect 内 id≠null 才注册）。
    // [F-NOTESRAW-01] admission=只读准入（有待写且宿主未就绪=false）；
    // [回炉 B1] captureStart=入队前起步捕获（[R2-B1] 快照单源=ctl.capturePreflightStart
    // ——票据＋待写证据＋入队刻修订/显示值同刻取齐）
    rawPreflush: () => ({
      paperId: ctl!.target.paperId,
      prepare: (start) => ctl!.flushPendingRaw(start),
      admission: () => optsRef.current.notesRawCommandAdmission?.(ctl!.target.paperId) ?? true,
      captureStart: () => ctl!.capturePreflightStart(),
      // [Task 8 / A] 只读保存态读点（文件夹写投影；view() 同一快照，不另持状态）
      saveState: () => ctl!.view().saveState
    }),
    freezeStructure: () => ctl?.freezeForStructure() ?? null,
    retry: detachedRetry === undefined ? undefined : {
      target: detachedRetry.target,
      write: detachedRetry.write,
      tabInstanceId: () => useReaderStore.getState().tabs?.[detachedRetry.target.paperId]?.instanceId,
      onBound: (key) => {
        retryKeyRef.current = key
      }
    }
  })
  // 换 target 键后视图态随新键落位（控制器首帧视图入 state）
  useLayoutEffect(() => {
    setView({ key, value: ctl?.view() ?? EMPTY_VIEW })
  }, [key, ctl])

  const current = view !== null && view.key === key ? view.value : (ctl?.view() ?? EMPTY_VIEW)

  // [E1] 普通与原生输入共用的收稿前置：消费一次粘贴判据（paste 事件同源）并做
  // 文件夹过渡期准入——过渡期仅本控制器组词中放行；null=拒绝（判据已消费不重放）
  const consumePaste = (): boolean | null => {
    const paste = pasteRef.current
    pasteRef.current = false
    if (!folderTransitionBlocked() || ctl?.navigationState() === 'composing') return paste
    return null
  }

  return {
    comment: current.comment,
    saveState: current.saveState,
    verificationText: current.saveState === 'failed' && needsVerification() ? COMMENT_SAVE_PENDING : undefined,
    canUndo: current.canUndo,
    canRedo: current.canRedo,
    applyEdit: (next) => {
      const paste = consumePaste()
      if (paste !== null) ctl?.edit(next, { paste })
    },
    applyNativeEdit: (input) => {
      const paste = consumePaste()
      if (paste === null) return false
      return ctl?.acceptNativeInput(input, paste) ?? false
    },
    markPaste: () => {
      if (folderTransitionBlocked()) return
      pasteRef.current = true
      // 粘贴事件与其 input 同任务派发；宏任务后复位——空粘贴不误判下一次真实输入
      window.setTimeout(() => {
        pasteRef.current = false
      }, 0)
    },
    undoEdit: () => folderTransitionBlocked() ? Promise.resolve(false) : ctl?.undo() ?? Promise.resolve(false),
    redoEdit: () => folderTransitionBlocked() ? Promise.resolve(false) : ctl?.redo() ?? Promise.resolve(false),
    handleCompositionStart: () => { if (!folderTransitionBlocked()) ctl?.compositionStart() },
    handleCompositionEnd: () => ctl?.compositionEnd(),
    handleBlur: () => {
      // 关页已闭合文本单元。按失焦当下的状态判断，焦点转移不能代替用户选择重试。
      if (
        ctl?.target.kind === 'paper-note' &&
        useReaderStore.getState().tabs?.[ctl.target.paperId]?.closing?.phase === 'error' &&
        ctl.view().saveState === 'failed'
      ) return
      ctl?.blur()
    },
    syncExternal: (value, persisted) => ctl?.syncExternal(value, persisted),
    flush: (options) => ctl?.flush(options) ?? Promise.resolve('clean')
  }
}

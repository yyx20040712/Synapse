/**
 * [F-VISFB-15] annotation-popups-actions（[B4-A R1] lane 化） —— 弹层 busy 族动作域 hook。
 *
 * ── 行为层（B4-A R1：写经 per-tab lane 串行链——§4.3「busy 等待、值复判与删除
 *   补偿迁移到链任务结果，不另建第二条直接 API 写路」）──
 * - autosaveComment（文本单元写）/deleteAnnotation：liveness
 *   预判→**单次入链**→链任务内运行时复判（排队期间目标已删→判废零写；值已由
 *   前序写落库→lastPersisted+store 现值双证短路返回 true）。busy=链任务体置位/
 *   复位（旧 busyFlightRef 等待窗由 lane 排队替代——W-A 正/反向与 busy-1/2/A6/R2
 *   观测终态不变）。单层入链契约：autosaveComment 由文本控制器在链外调用
 *   （timer/blur/flush 普通写），自身入链一次。
 * - [B4-A 回炉 R5] 裸写体 autosaveCommentRaw/writeCommentRaw（文本 undo/redo 的
 *   预 flush/反向写）：**不自行入链**——控制器把 history 命令做成复合链任务（起步
 *   即入链占位），任务体内直调本件裸写体；任务体内再入链=循环等待。反向写沿
 *   touch（免会话：不新建操作项——既有语义不变）；操作层 history 命令的预 flush 同体
 *   直调 autosaveCommentRaw（[回炉三 A]）。[回炉三 B] 反向写失败不置 tab IO 错误旗标
 *   （反向值不本地应用=无未落库修改；置位即定稿恒失败、关闭重试恒 no-op），专用文案 toast 可见。
 * - 操作层记账（§4.2 合并会话）：文本单元写与手动保存成功→recordCommentEdit
 *   （同标注会话已开只推进 after，否则建 comment-edit：before=本次写前 store
 *   现值）；文本反向写→touchCommentEditAfter（不新建操作项）。会话随 blur/
 *   编辑目标切换终止（endEditSession——其后新输入开新操作项）。
 * - editRevision 语义（§2.2「每次用户新编辑/undo/redo 同步递增」）：只认用户编辑
 *   动作——文本输入由控制器 onUserEdit 在输入刻置 U（#1）、删除成功=操作单元提交
 *   （#2）。文本写的落库回显是既有编辑的入库，不递增 revision：否则「批注输入后
 *   不等空闲直接显式保存」必被自身写回推进 revision，finalize 永远清不了灰点。
 * - 迟到回显寻址（§2.5 #19）：update/remove 写标注归属的原 tab（store 按
 *   paperId/标注 id 寻址），不读 activeId——await 窗内切 tab 时回执仍归原篇。
 * - 冻结门（deleteAnnotation 用户命令入口）：全局 quit 门 + 目标 tab
 *   关闭在途门（tab-closing-gate，§2.5 #2「命令通过 gate」）；autosave/raw 不闸
 *   （单元/收口驱动，非用户命令入口）。
 * - 删除：成功即该标注文本 target 代际失效（§4.2）+push delete 项。删除失败
 *   补偿（③）与墓碑/代际守卫原样保留。
 * - [F-CLOSERETRY-01] 重试身份随写（writeTask 末位可选 attempt）：挂载期普通写/裸预写
 *   派发时绑定原 K 与所写值，按原回显回报结果（W3 等值清随身份——不清被重挂替换的
 *   新条目）；已卸载失败草稿的关闭重试经本件 autosaveComment→篇链→writeTask 同一写体
 *   落库：离体重试写不切换在挂编辑器的 busy、以冻结基线作 expected，并在 IPC 前/回执
 *   前核对身份（失效=零写/零迟到回显，回报具体原因）。无新写路/IPC/busy 队列。
 * - [F-VISFB-12] W1 零写/W2 迟到判废/W3 等值清/TABS-03 两写面语句零变。
 *
 * ── 接口层 ──
 * - export function useAnnotationPopupActions(args): AnnotationPopupActions
 *   （autosaveComment/autosaveCommentRaw/writeCommentRaw/
 *   deleteAnnotation/endEditSession）
 */
import { useRef } from 'react'
import { api, unwrap, ApiClientError } from '../../../api/client'
import { showToast } from '../../../shared/ui/Toast'
import { enqueueTabTask } from '../../../shared/tab-write-lane'
import {
  endCommentEditSession,
  pushUndo,
  recordCommentEdit,
  touchCommentEditAfter
} from '../state/annotation-undo'
import { invalidateAnnotationText } from '../state/reader-history-commands'
import { annotationWriteExpectation } from '../state/annotation-write-expected'
import { currentReaderAuthorityEpoch, currentReaderHistoryBackend, currentReaderHistoryWorkspaceId } from '../../../shared/history/reader-history-backend'
import {
  normalizeTextRawWriteResult,
  type TextHistoryCommandContext,
  type TextRawWriteResult
} from '../../../shared/history/text-history-command-context'
import { useReaderStore } from '../state/reader.store'
import {
  annotationWriteGen,
  discardAnnotationDraft,
  isAnnotationWriteLive,
  markAnnotationDeleted,
  saveAnnotationDraft,
  takeAnnotationDraft
} from './annotation-draft-registry'
import { detachedWriteVoided, settleDraftWriteAttempt, type DraftWriteAttempt } from './annotation-draft-retry'
import {
  abandonCommentCloseout,
  commentIsolationWriteActive,
  dispatchCommentSave,
  dispatchCommentTextReconcile,
  submitCommentSaveRaw,
  type CommentIntentArgs
} from './annotation-comment-isolation'
import { quitWriteBlocked } from '../../../app/quit-closing-gate'
import { tabWriteBlocked } from '../state/tab-closing-gate'
import type { Annotation } from '@shared/models/annotation'
import { recordTextOrdinaryEcho } from '../../../shared/history/text-history-echo'

const UPDATE_FAILED = '标注保存失败'
/** [B4-A 回炉三 B] 文本 undo/redo 反向写失败（总评宿主 ReaderNotesPanel 同形文案） */
const REVERSE_WRITE_FAILED = '标注保存失败，撤销/重做未生效'
const DELETE_FAILED = '标注删除失败'
const DELETE_CONFIRM = '删除这条标注？'

/** busy 族动作（AnnotationPopups JSX 接线消费） */
export interface AnnotationPopupActions {
  /** 文本单元写（控制器 persist 端口——timer/blur/flush 在链外调用，本件入链一次）。
   *  attempt=[F-CLOSERETRY-01] 本次写的重试身份（关闭重试的离体写经本端入同一篇链） */
  autosaveComment(a: Annotation, comment: string, context?: TextHistoryCommandContext, attempt?: DraftWriteAttempt): Promise<boolean>
  /** [B4-A 回炉 R5] 文本单元写裸体（控制器 persistRaw 端口——history 命令的预
   *  flush）：仅供控制器链任务体内直调，不自行入链（单层入链契约） */
  autosaveCommentRaw(a: Annotation, comment: string, context?: TextHistoryCommandContext, attempt?: DraftWriteAttempt): Promise<TextRawWriteResult>
  /** [B4-A 回炉 R5] 文本 undo/redo 反向写裸体（控制器 historyWriteRaw 端口）：仅供
   *  控制器链任务体内直调，不自行入链；免会话——不新建操作项 */
  writeCommentRaw(a: Annotation, comment: string, context?: TextHistoryCommandContext): Promise<TextRawWriteResult>
  deleteAnnotation(a: Annotation): void
  /** undo/redo 起步捕获当前语义端态；历史 scope/unit 由共享链补齐 */
  commentHistoryContext(a: Annotation, direction: 'undo' | 'redo'): TextHistoryCommandContext
  /** [W4 隔离] blur/closeout 因果边界入口；常规构建不消费（AnnotationEditor 仅隔离档透传） */
  isolationBlurIntent(
    a: Annotation,
    intent: { value: string; isGenerationCurrent(): boolean; settle(ok: boolean): void }
  ): Promise<TextRawWriteResult>
  /** 终止批注编辑合并会话（编辑器 blur——其后新输入开新操作项） */
  endEditSession(paperId: string): void
}

/** 文本写记账方式：session=建/推进合并会话条目；touch=仅推进最近一条的 after */
type WriteTrack = 'session' | 'raw' | 'touch'

export function useAnnotationPopupActions(args: {
  busy: boolean
  setBusy: (v: boolean) => void
  closeEditing: () => void
  closeMenu: () => void
  onChanged: () => void
}): AnnotationPopupActions {
  const { busy, setBusy, closeEditing, closeMenu, onChanged } = args

  // 最近一次成功落盘面（链任务运行时值复判第一证——undo 第二写源在场）
  const lastPersistedRef = useRef<{ id: string; comment: string } | null>(null)

  /** store 现值（undo 链=弹层族外第二写源——查无=不命中走真实写链） */
  function storeAnnotationComment(a: Annotation): string | null {
    const annotations = useReaderStore.getState().tabs?.[a.paperId]?.annotations
    return annotations?.find((x) => x.id === a.id)?.comment ?? null
  }

  /** 本次写前的标注现值（comment-edit 的 before——同标注多会话各取各的基线） */
  function beforeSnapshot(a: Annotation): Annotation {
    return { ...a, comment: storeAnnotationComment(a) ?? a.comment }
  }

  /** reader 反向写必须携带确证历史端态；off 保留旧 undefined 端口兼容。 */
  function reverseExpectedRow(
    a: Annotation,
    context?: TextHistoryCommandContext
  ): { ok: boolean; row: Annotation | null } {
    if (currentReaderHistoryBackend() === 'off') return { ok: true, row: null }
    const row = context?.expectedRow
    if (
      context === undefined ||
      context.workspaceId !== currentReaderHistoryWorkspaceId() ||
      context.authorityEpochAtStart !== currentReaderAuthorityEpoch() ||
      typeof row !== 'object' ||
      row === null ||
      (row as Annotation).id !== a.id ||
      (row as Annotation).paperId !== a.paperId
    ) return { ok: false, row: null }
    return { ok: true, row: row as Annotation }
  }

  /** 等值短路必须核对同一受保护端态；updatedAt 是独立刷新字段。 */
  function sameProtectedAnnotation(expected: Annotation, current: Annotation | null): boolean {
    if (current === null) return false
    const strip = (row: Annotation): Omit<Annotation, 'updatedAt'> => {
      const { updatedAt: _updatedAt, ...rest } = row
      void _updatedAt
      return rest
    }
    return JSON.stringify(strip(expected)) === JSON.stringify(strip(current))
  }

  /** reader 裸预写只接受命令起步透传的 bound expected；无历史 scope 的 off/op 旧路保持实时基线。 */
  function rawExpectedRow(a: Annotation, context?: TextHistoryCommandContext): { ok: boolean; row: Annotation | null } {
    if (currentReaderHistoryBackend() === 'off' || context?.historyScope === undefined) {
      return { ok: true, row: null }
    }
    const row = context.expectedRow
    if (
      typeof row !== 'object' ||
      row === null ||
      (row as Annotation).id !== a.id ||
      (row as Annotation).paperId !== a.paperId
    ) return { ok: false, row: null }
    return { ok: true, row: row as Annotation }
  }

  /** off 档保持旧 boolean；reader 档裸写回执必须携带真实 Annotation 行。 */
  function writeResult(ok: boolean, row: Annotation | null = null): TextRawWriteResult {
    return currentReaderHistoryBackend() === 'off' ? ok : { ok, row }
  }

  /** 链任务写体（save/autosave/raw 共用）：运行时复判存活+值，真实结果返回。
   *  [F-CLOSERETRY-01] attempt=本次写的重试身份：离体重试写（attempt.detached）不切换在挂
   *  编辑器的 busy，IPC 前/回执前核对身份并以冻结基线作 expected；挂载期写的身份只用于
   *  按身份回报结果 */
  async function writeTask(
    a: Annotation,
    comment: string,
    gen: number,
    track: WriteTrack,
    context?: TextHistoryCommandContext,
    attempt?: DraftWriteAttempt
  ): Promise<TextRawWriteResult> {
    const detached = attempt?.detached === true
    if (!detached) setBusy(true)
    try {
      // 运行时复判存活：排队期间目标已删（墓碑/代际变）→判废零写；
      // 离体重试在 IPC 前同样核对身份（失效=零写，回报具体原因）
      if (detachedWriteVoided(attempt) || !isAnnotationWriteLive(a.id, gen)) return writeResult(false)
      const reverse = track === 'touch'
      const protectedRow = reverse ? reverseExpectedRow(a, context) : { ok: true, row: null as Annotation | null }
      if (!protectedRow.ok) {
        if (reverse) showToast(REVERSE_WRITE_FAILED, 'error')
        return writeResult(false)
      }
      // 值复判（链任务运行时——排队期间前序写可能已落同值）：lastPersisted 命中
      // **AND** store 现值等值（双证）→真实结果=已落库，true 零冗余重写
      // [F-CLOSERETRY-01] 离体重试的首证跨实例：同对象前序写（另一弹层实例/收口）已回显
      // → store 现值即落库证据，不再叠发同值写
      const sameValueInStore = storeAnnotationComment(a) === comment
      const persisted = lastPersistedRef.current
      if (sameValueInStore && (detached || (persisted !== null && persisted.id === a.id && persisted.comment === comment))) {
        const echoRow = useReaderStore.getState().tabs?.[a.paperId]?.annotations?.find((item) => item.id === a.id) ?? null
        if (reverse && currentReaderHistoryBackend() !== 'off' && !sameProtectedAnnotation(protectedRow.row as Annotation, echoRow)) {
          showToast(REVERSE_WRITE_FAILED, 'error')
          return writeResult(false)
        }
        if (track !== 'touch' && context?.historyScope !== undefined && context.unitIds !== undefined) {
          recordTextOrdinaryEcho(context.historyScope, context.unitIds, echoRow, comment)
        }
        return writeResult(true, echoRow)
      }
      const next: Annotation = { ...a, comment, updatedAt: new Date().toISOString() }
      // 写前快照须先于 store 回写取（comment-edit 的 before=本次写前的标注现值）
      // 离体重试用冻结基线作 expected（不在重试时无条件采纳新权威行）；其余=写前快照
      const before = attempt?.expectedRow ?? beforeSnapshot(a)
      const rawBound = track === 'raw' ? rawExpectedRow(a, context) : { ok: true, row: null as Annotation | null }
      if (!rawBound.ok) return writeResult(false)
      const expectedRow = reverse
        ? protectedRow.row
        : rawBound.row ?? before
      const saved = await unwrap(api.reader.updateAnnotation({
        annotation: next,
        expected: annotationWriteExpectation(a.paperId, a.id, expectedRow as Annotation | null)
      }))
      // W2：迟到写判废——删除发起后代际已变，零 store 同步零记账（防复活）。
      // [F-CLOSERETRY-01] 回执作用于 store/历史/草稿前同样核对离体重试身份（目标缺席/
      // 实例换代/被重挂替换）：已派发不声称可撤回，禁止迟到回显/记账/清账
      if (detachedWriteVoided(attempt) || !isAnnotationWriteLive(a.id, gen)) return writeResult(false)
      // 回显写标注归属的原 tab（不读 activeId——§2.5 #19；store 按 paperId 寻址）
      useReaderStore.getState().updateAnnotation(saved)
      const coveredUnits = track === 'touch'
        ? []
        : context?.unitIds?.filter((unit) => unit.afterText === comment) ?? []
      if (track !== 'touch' && context?.historyScope !== undefined) {
        recordTextOrdinaryEcho(context.historyScope, coveredUnits, saved, comment)
      }
      if (track !== 'touch') {
        // comment-edit 条目随落库建立/推进；U/revision 已在输入刻置位（控制器
        // onUserEdit），写回不递增 revision。[W4 隔离] 隔离档对 comment 目标停用
        // B8 操作层记账（W1 单元单源，操作层零新增）
        if (!commentIsolationWriteActive()) {
          recordCommentEdit(a.paperId, before, saved, context?.operationUnitId)
        }
      } else if (!commentIsolationWriteActive()) {
        touchCommentEditAfter(a.paperId, a.id, saved, context?.operationUnitId)
      }
      // W3：成功等值清注册表条目（后台立存落库后不留过期恢复面）；随写身份在场时按身份清
      settleDraftWriteAttempt(attempt, true, comment, a.id)
      useReaderStore.getState().clearTabDirty(a.paperId)
      lastPersistedRef.current = { id: a.id, comment }
      return track === 'touch'
        ? writeResult(true, saved)
        : currentReaderHistoryBackend() === 'off'
          ? writeResult(true, saved)
          : { ok: true, row: saved, echoUnits: coveredUnits.map((unit) => ({ unitId: unit.unitId })) }
    } catch (e) {
      // 保存失败：tab IO 错误旗标置位（TABS-03 两写面之一）。反向写（touch）失败不置位：
      // 反向值不本地应用、无未落库修改可重试（notes.store.historyWriteNow「有待写才置」同义）
      if (track !== 'touch') useReaderStore.getState().markTabDirty(a.paperId)
      // [F-CLOSERETRY-01] 原异常的可显示原因回报重试身份（关闭错误态用；裸失败=领域兜底）
      const reason = e instanceof ApiClientError ? e.message : UPDATE_FAILED
      showToast(track === 'touch' ? REVERSE_WRITE_FAILED : reason, 'error')
      attempt?.report({ ok: false, reason })
      return writeResult(false)
    } finally {
      if (!detached) setBusy(false)
    }
  }

  /** [W4 隔离] blur/closeout 因果边界入口（AnnotationPopups 注入）：冻结结束值、
   *  登记收口句柄并入篇链意图任务；控制器账面由 settle 回执推进。
   *  [F-CLOSERETRY-01 回炉 B1] attempt=意图派发时绑定的重试身份，随意图进收口
   *  （复用原请求号与篇链位置；真实结果沿写体回报该身份）。 */
  function isolationBlurIntent(
    a: Annotation,
    intent: { value: string; isGenerationCurrent(): boolean; settle(ok: boolean): void; attempt?: DraftWriteAttempt }
  ): Promise<TextRawWriteResult> {
    const args: CommentIntentArgs = {
      annotation: a,
      comment: intent.value,
      isGenerationCurrent: intent.isGenerationCurrent,
      settle: intent.settle,
      attempt: intent.attempt
    }
    return dispatchCommentSave(args)
  }

  /** 文本单元写：链任务+运行时复判，不收层不 onChanged。[W4 隔离] 隔离档全部
   *  自动保存路径走 W1 正向命令（意图收口句柄承载篇链位置——含 1.5s 空闲）。 */
  function autosaveComment(
    a: Annotation,
    comment: string,
    context?: TextHistoryCommandContext,
    attempt?: DraftWriteAttempt
  ): Promise<boolean> {
    if (commentIsolationWriteActive()) {
      // [W4 隔离] 沿原 dispatchCommentSave 收口（不包第二层篇链）；离体重试身份随收口端核对
      return dispatchCommentSave({ annotation: a, comment, historyContext: context, attempt }).then(
        (result) => normalizeTextRawWriteResult(result).ok,
        () => false
      )
    }
    const gen = annotationWriteGen(a.id)
    if (!isAnnotationWriteLive(a.id, gen)) return Promise.resolve(false)
    return enqueueTabTask(a.paperId, async () => normalizeTextRawWriteResult(await writeTask(a, comment, gen, 'session', context, attempt)).ok)
  }

  /** 文本单元写裸体（控制器 history 复合任务体内直调——[回炉 R5]）：运行时复判同上。
   *  [W4 隔离] 预 flush run 走 W1 正向命令（请求号在裸写调用刻分配，不自行入链）。 */
  function autosaveCommentRaw(
    a: Annotation,
    comment: string,
    context?: TextHistoryCommandContext,
    attempt?: DraftWriteAttempt
  ): Promise<TextRawWriteResult> {
    if (commentIsolationWriteActive()) {
      return submitCommentSaveRaw({ annotation: a, comment, historyContext: context, attempt })
    }
    const gen = annotationWriteGen(a.id)
    if (!isAnnotationWriteLive(a.id, gen)) return Promise.resolve(false)
    return writeTask(a, comment, gen, 'raw', context, attempt)
  }

  /** 文本反向写裸体（undo/redo 通道——控制器 history 复合任务体内直调，[回炉 R5]）：
   *  落库；该标注最近一条 comment-edit 仅推进 after。[W4 隔离] 逆写沿严格整行条
   *  件写落库后派发局部文本和解（协调器栈内结算，零新增全局正向记录）。 */
  function writeCommentRaw(
    a: Annotation,
    comment: string,
    context?: TextHistoryCommandContext
  ): Promise<TextRawWriteResult> {
    if (commentIsolationWriteActive()) {
      const gen = annotationWriteGen(a.id)
      if (!isAnnotationWriteLive(a.id, gen)) return Promise.resolve(false)
      return writeTask(a, comment, gen, 'touch', context).then((result) => {
        const normalized = normalizeTextRawWriteResult(result)
        const selectedAfter = context?.unitIds?.find((unit) => unit.unitId === context.selectedUnitId)?.afterText
        if (normalized.ok && normalized.row !== null && context !== undefined && selectedAfter !== undefined) {
          dispatchCommentTextReconcile({
            annotationId: a.id,
            paperId: a.paperId,
            direction: context.direction,
            reversedFrom: selectedAfter,
            actualEndRow: normalized.row as Annotation
          })
        }
        return result
      })
    }
    const gen = annotationWriteGen(a.id)
    if (!isAnnotationWriteLive(a.id, gen)) return Promise.resolve(false)
    return writeTask(a, comment, gen, 'touch', context)
  }

  /** 删除：confirm 确认 → 链任务 → store 同步 → 收起（菜单/编辑器一并）。 */
  async function deleteAnnotation(a: Annotation): Promise<void> {
    if (quitWriteBlocked() || tabWriteBlocked(a.paperId)) return
    if (busy || !window.confirm(DELETE_CONFIRM)) return
    // ③出表前快照：api 失败分支回填恢复面（编辑器挂载期草稿在控制器自持→null 零回填面）
    const snapshot = takeAnnotationDraft(a.id)
    // delete 项载荷=删除前的标注现值（含本编辑会话已落库的批注——undo 重建不丢）；
    // 须先于 store 移除取（移除后 store 现值查无，会回退到挂载时的陈旧对象）
    const deleted = beforeSnapshot(a)
    // 删除发起即收口：草稿出注册表+写代际自增（此后到达的在途写判废）；
    // [W4] 隔离档同步清除修订终态记录（显式放弃释放高亮前置）
    discardAnnotationDraft(a.id)
    if (commentIsolationWriteActive()) abandonCommentCloseout(a.id)
    await enqueueTabTask(a.paperId, async () => {
      setBusy(true)
      try {
        await unwrap(api.reader.deleteAnnotation({
          annotationId: a.id,
          expected: annotationWriteExpectation(a.paperId, a.id, deleted)
        }))
        // R7：删除成功打墓碑——save 拒入/take 恒 null/写全判废
        markAnnotationDeleted(a.id)
        // 删除回显写标注归属的原 tab（不读 activeId——§2.5 #19；store 按 id 定位）
        useReaderStore.getState().removeAnnotation(a.id)
        pushUndo(a.paperId, { kind: 'delete', annotation: deleted })
        // [B4-A R2 §2.5 #2] 操作单元成功提交（delete）=新编辑事件：U=1
        useReaderStore.getState().markTabUnfinalized(a.paperId)
        // 删除使该标注文本 target 代际失效（§4.2——旧文本 past/future 不再可撤）
        invalidateAnnotationText(a.paperId, a.id)
        useReaderStore.getState().clearTabDirty(a.paperId)
        closeEditing()
        closeMenu()
        onChanged()
      } catch (e) {
        // ③删除失败补偿：快照回填（仅墓碑未打路径——恢复面不丢）
        if (snapshot !== null) {
          saveAnnotationDraft(a.id, snapshot.comment, snapshot.failed)
        }
        useReaderStore.getState().markTabDirty(a.paperId)
        showToast(e instanceof ApiClientError ? e.message : DELETE_FAILED, 'error')
      } finally {
        setBusy(false)
      }
    })
  }

  return {
    commentHistoryContext(a, direction) {
      return {
        direction,
        authorityEpochAtStart: currentReaderAuthorityEpoch(),
        workspaceId: currentReaderHistoryWorkspaceId(),
        expectedRow: beforeSnapshot(a),
        contentGeneration: 0
      }
    },
    autosaveComment,
    autosaveCommentRaw,
    writeCommentRaw,
    deleteAnnotation,
    isolationBlurIntent,
    endEditSession: endCommentEditSession
  }
}

/**
 * AnnotationEditor —— 标注批注编辑弹层（AnnotationLayer 的交互子件，纯展示）。
 *
 * 数据与副作用全在 AnnotationLayer/AnnotationPopups：本件上交删除/取消；
 * busy 期间动作禁点防重复提交。
 * 弹层挂载在页根内、文本层之上（z 高于划选工具条），按命中矩形的左下沿定位；
 * key 由父级按 annotation.id 传（换条编辑必经卸载重挂，comment 状态不串）。
 *
 * [F-A11] 草稿逻辑（[B4-A R1]）（单元边界/值栈/写链）驻 use-annotation-draft 域
 *   hook（React 薄适配）→reader-text-controller 内核；本件只做接线。
 * [B4-A R1 §11.1 拆件] 父件 ≤140：输入域拆 AnnotationEditorTextarea.tsx
 *   （keydown 守卫族+ctrl+s 接管）、动作行拆 AnnotationEditorActions.tsx（工具行
 *   纯接线）；本件留容器/定位/取消收层判定（requestCancel）与草稿 hook 接线。
 * [F-VISFB-12] 取消/Escape 先 flush（H2/H3/H4）：clean/saved 无待存与 busy
 *   在途手动写承接两路同步收层（零跳变）；dirty/failed/saving 路径 await
 *   draft.flush 立存后按终态收层判定（写挂起期间不收层；终态 failed=不收层
 *   ——停留编辑器呈现保存失败态，重试=保存钮/二次 Escape 再 flush，逃生径=
 *   删除钮/切目标 fire-first 注册表承接；卸载注册承接面=组件真卸载〔切目标/
 *   路由〕时的 failed 条目兜底——删除链先清册〔discard 出表+墓碑拒注册〕，
 *   不经此兜底）。UI 反馈不阻塞面=写经 onAutosave
 *   （AnnotationPopups）置 busy 全钮禁用。
 *   [F-CLOSERETRY-01] 上述 flush 分支是用户重试入口：目标 tab 关闭在途/退出冻结期
 *   过闸拒绝（零写不收层）；已卸载失败草稿的重试由关闭流程经固定写端
 *   （retryWrite→挂载绑定）内部执行，本件只接线。
 */
import { useEffect, useRef } from 'react'
import type { Annotation, AnnotationRect } from '@shared/models/annotation'
import { useAnnotationDraft } from '../interact/use-annotation-draft'
import type { AnnotationFormulaTarget } from '../../../shared/note-formula'
import { saveAnnotationDraft } from '../interact/annotation-draft-registry'
import { AnnotationEditorTextarea } from './AnnotationEditorTextarea'
import { AnnotationEditorActions } from './AnnotationEditorActions'
import { currentReaderAuthorityEpoch } from '../../../shared/history/reader-history-backend'
import type { TextHistoryCommandContext, TextRawWriteResult } from '../../../shared/history/text-history-command-context'
import type { TextTargetKey } from '../state/reader-text-history'
import type { DraftWriteAttempt } from '../interact/annotation-draft-retry'
import { tabWriteBlocked } from '../state/tab-closing-gate'
import { quitWriteBlocked } from '../../../app/quit-closing-gate'

export function AnnotationEditor(props: {
  annotation: Annotation
  formulaTarget?: AnnotationFormulaTarget
  rect: AnnotationRect
  busy: boolean
  onCancel(): void
  onDelete(): void
  /** 落库写通道（单元/blur/flush 的普通写——写体自入链）；attempt=[F-CLOSERETRY-01]
   *  本次写的重试身份（随写透传写体两端；TextDraftOptions 的 bypass 参数由本件
   *  内层接线丢弃——批注宿主沿旧状不消费） */
  onAutosave(comment: string, key: TextTargetKey, context?: TextHistoryCommandContext, attempt?: DraftWriteAttempt): Promise<boolean>
  /** [B4-A 回炉 R5] 落库裸写体（history 命令预 flush）；契约=TextDraftOptions.onAutosaveRaw；
   *  attempt 同上 */
  onAutosaveRaw(comment: string, key: TextTargetKey, context?: TextHistoryCommandContext, attempt?: DraftWriteAttempt): Promise<TextRawWriteResult>
  /** [B4-A 回炉 R5] 文本 undo/redo 反向写裸体（缺省=onAutosaveRaw）；契约见 TextDraftOptions */
  onHistoryWriteRaw?(comment: string, key: TextTargetKey, context?: TextHistoryCommandContext): Promise<TextRawWriteResult>
  /** 命令起步捕获宿主现态；scope/unitId/run 由控制器历史链统一补齐 */
  captureHistoryContext?(direction: 'undo' | 'redo'): TextHistoryCommandContext | undefined
  /** 编辑会话终止通知（blur 与卸载——popups 据此结束操作层编辑合并会话） */
  onSessionEnd?(): void
  /** [W4 隔离] blur/closeout 因果边界（仅隔离档由 AnnotationPopups 注入）：
   *  同步段冻结结束值→收口句柄→篇链意图任务；缺省=旧 writeNow 路径。
   *  [F-CLOSERETRY-01 回炉 B1] attempt=意图派发时绑定的重试身份（随意图透传） */
  onBlurIntent?(intent: {
    value: string
    isGenerationCurrent(): boolean
    settle(ok: boolean): void
    attempt?: DraftWriteAttempt
  }): Promise<TextRawWriteResult> | void
  /** [W4 隔离] 卸载经同一收口边界立存未落库值（带目标身份的宿主）；缺省 false */
  isolationCloseout?: boolean
  /** [F-CLOSERETRY-01] 固定目标写端：已卸载失败草稿的关闭重试经批注现有 flush 写端
   *  落库（挂载刻随绑定冻结——不读换目标后的 props）；缺省=不建重试身份 */
  retryWrite?(comment: string, attempt: DraftWriteAttempt): Promise<boolean>
}): JSX.Element {
  const { annotation, rect, busy, onCancel, onDelete, onAutosave, onAutosaveRaw } = props
  const historyWrite = props.onHistoryWriteRaw
  const legacyAutosave = onAutosave as (
    comment: string,
    key?: TextTargetKey,
    context?: TextHistoryCommandContext,
    attempt?: DraftWriteAttempt
  ) => Promise<boolean>
  const legacyAutosaveRaw = onAutosaveRaw as (
    comment: string,
    key?: TextTargetKey,
    context?: TextHistoryCommandContext,
    attempt?: DraftWriteAttempt
  ) => Promise<TextRawWriteResult>
  const hostRef = useRef<HTMLDivElement | null>(null)
  const draft = useAnnotationDraft(
    { paperId: annotation.paperId, kind: 'annotation-comment', annotationId: annotation.id },
    annotation.comment,
    {
      // [F-CLOSERETRY-01] 末位 attempt=本次写的重试身份：在场时随写透传固定写端；缺席
      //  （无身份宿主）保持旧调用形状（裸 onAutosave(comment) 锚不动）
      onAutosave: (comment, key, context, _bypass, attempt) => attempt === undefined
        ? (context === undefined ? legacyAutosave(comment) : legacyAutosave(comment, key, context))
        : legacyAutosave(comment, key, context, attempt),
      onAutosaveRaw: (comment, key, context, attempt) => attempt === undefined
        ? (context === undefined ? legacyAutosaveRaw(comment) : legacyAutosaveRaw(comment, key, context))
        : legacyAutosaveRaw(comment, key, context, attempt),
      captureHistoryContext: (_key, direction) => props.captureHistoryContext?.(direction),
      onHistoryWriteRaw: historyWrite
        ? (comment, key, context) => historyWrite(comment, key, context)
        : undefined,
      onBlurIntent: props.onBlurIntent,
      isolationCloseoutOnUnmount: props.isolationCloseout === true,
      onSessionEnd: props.onSessionEnd,
      // [F-CLOSERETRY-01] 固定目标行=挂载刻的 annotation；写端=AnnotationPopups 注入
      detachedRetry: props.retryWrite === undefined ? undefined : { target: annotation, write: props.retryWrite }
    }
  )
  const { comment, saveState } = draft
  const authorityEpoch = currentReaderAuthorityEpoch()
  const adoptedEpoch = useRef(authorityEpoch)

  /**
   * 权威沿后的 clean 编辑器采用最新行；dirty/saving/failed 保留本地冲突草稿。
   * 键重挂是新实例的初值路径；同实例保留时由本 effect 兜住生产事件。
   */
  useEffect(() => {
    if (adoptedEpoch.current === authorityEpoch) return
    adoptedEpoch.current = authorityEpoch
    if (saveState === 'clean' || saveState === 'saved') {
      draft.syncExternal(annotation.comment, true)
    }
  }, [authorityEpoch, annotation.comment, draft, saveState])

  /**
   * [F-VISFB-12] 取消先 flush（H2/H3/H4）：无待存（clean/saved——含值已回退
   * lastSaved）或 busy（在途手动保存/删除承接，卸载注册面兜底）→同步收层
   * （零跳变，锁定 Escape 同步锚）；有待存→await flush 立存后再收层。
   * [回炉轮 1 B-2] busy 分支显式入注册表（failed=false）；failed 终态不收层
   * （INV-141 实质查态——flush fulfilled≠已落库）。
   */
  function requestCancel(): void {
    if (busy || saveState === 'clean' || saveState === 'saved') {
      if (busy && comment !== annotation.comment) {
        saveAnnotationDraft(annotation.id, comment, false)
      }
      onCancel()
      return
    }
    // [F-CLOSERETRY-01] 用户重试入口过闸：目标 tab 关闭在途/退出冻结期拒绝发起 flush
    // （零写不收层）——对话框的重试决策不是绕过 gate 的用户写 API，关闭流程内部的
    // 离体重试不经本入口；「留下」解冻后本入口恢复
    if (tabWriteBlocked(annotation.paperId) || quitWriteBlocked()) return
    void draft.flush().then((finalState) => {
      if (finalState === 'failed') {
        // failed=不收层：停留编辑器呈现保存失败态；二次 Escape=再 flush 重试
        return
      }
      onCancel()
    })
  }

  return (
    <div
      data-testid="annotation-editor"
      data-authority-epoch={authorityEpoch}
      data-save-state={draft.verificationText ? 'unknown' : saveState}
      ref={hostRef}
      onPointerDown={(e) => {
        // F-RDR-02 D6：点击弹层空白处重聚焦输入框（preventDefault 抑制默认聚焦；
        // 仅主键；目标非 textarea 自身/非按钮才抢焦点——原文随迁）
        if (e.button !== 0) {
          return
        }
        const t = e.target as HTMLElement
        const ta = hostRef.current?.querySelector('textarea') ?? null
        if (t !== ta && t.closest('button') === null) {
          e.preventDefault()
          ta?.focus()
        }
      }}
      className="absolute z-(--z-anchor-pop) flex w-72 flex-col gap-2 rounded border p-2 text-xs"
      style={{
        // 左沿贴命中矩形并夹取，避免右侧溢出页根
        left: `${Math.min(rect.x * 100, 55)}%`,
        top: `calc(${(rect.y + rect.h) * 100}% + 6px)`,
        background: 'var(--panel)',
        borderColor: 'var(--border)',
        boxShadow: 'var(--shadow-pop-md)'
      }}
    >
      <p className="line-clamp-2" style={{ color: 'var(--text-dim)' }}>
        {annotation.quoteText}
      </p>
      <AnnotationEditorTextarea
        value={comment}
        formulaTarget={props.formulaTarget?.annotationId === annotation.id ? props.formulaTarget : undefined}
        onValueChange={draft.applyEdit}
        onNativeInput={draft.applyNativeEdit}
        onCompositionStart={draft.handleCompositionStart}
        onCompositionEnd={draft.handleCompositionEnd}
        onCancel={requestCancel}
        onUndo={() => void draft.undoEdit()}
        onRedo={() => void draft.redoEdit()}
        onPasteMark={draft.markPaste}
        onBlur={draft.handleBlur}
      />
      <AnnotationEditorActions
        saveState={saveState}
        verificationText={draft.verificationText}
        busy={busy}
        canUndo={draft.canUndo}
        canRedo={draft.canRedo}
        onUndo={() => void draft.undoEdit()}
        onRedo={() => void draft.redoEdit()}
        onDelete={onDelete}
        onCancel={requestCancel}
      />
    </div>
  )
}

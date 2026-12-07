// b3: P7-H
/**
 * [F-NOTEFOCUS-01] useNoteCreateFocus —— 创建写复焦许可 hook（P2 提交②；由
 * useNoteEditSession 持有，LineageFloatingNotes 只接线 textarea ref 与 blur 前置）。
 * 不变量单源=INV-201（docs/invariants.md）；判别定案=B6 §5.1。至多一条
 * focusIntent={noteId,requestSeq,focusReason:'create-write'}，只在菜单创建动作接纳回调
 * 置位（拒绝/异常/回滚零接纳）；复焦=重挂节点在结算回执 result.then(settle,settle) 同步段
 * focus 恰一次（P2-0 探针：React 重挂微任务已先行）；消费/取消/失败都回 Ø、不下轮补做、
 * 失败重试不新增意图；清 K 序号不归零，跨挂载另比宿主令牌。状态机 Ø/Q/W/A 与六类取消
 * 判别（C1 主动移焦/C2 预期 saving 卸载保留/C3 目标失效/C4 切图·代际·冻结上升沿/C5
 * 编辑 id·模式·父卸载/C6 滚动保留）逐格落点见本件行注；旧回执按动作引用/链实例/宿主
 * 身份过滤，永不清新 K，不查第一个 textarea，不碰草稿，只清许可与退订、决不以清许可
 * 代替提交/清草稿。
 */
import { useCallback, useEffect, useMemo, useRef, type MutableRefObject } from 'react'
import type { WriteAction } from '@shared/recovery/schemas'
import { useLineageStore } from './lineage.store'
import { useLineageViewStore } from './lineage-view.store'
import { subscribeNoteCreateFact, type NoteCreateFact } from './note-create-write-receipt'
import { quitUserCommandFrozen } from '../../app/quit-closing-gate'
import { subscribeQuitFreezeChanged } from '../../shared/command-freeze-events'
import { recoveryBlocked, subscribeRecoveryState } from './recoveryScheduler'

type FocusStage = 'Q' | 'W' | 'A'

/** 唯一意图（K）——三态共用同一条，不按阶段复制 */
interface ArmedIntent {
  noteId: string
  seq: number
  action: WriteAction
  stage: FocusStage
  chainId: number | null // W/A 阶段关联的链实例 id（结算事实按它匹配）
  folderId: string
  sessionGeneration: number
  hostToken: number
}

let hostSeq = 0 // 宿主令牌（每次 hook 挂载递增——跨挂载另比）
/** 容器外可聚焦控件（C1 外移证明）；body/html 与无 tabindex 元素不构成证明 */
const FOCUSABLE = 'textarea, input, select, button, a[href], area[href], iframe, [tabindex]'
const isExternalFocusable = (el: Element, container: Element | null): boolean => {
  if (container !== null && container.contains(el)) return false // 同容器不算外移
  if (el === document.body || el === document.documentElement) return false
  return el.matches(FOCUSABLE)
}

/** 接线面：acceptCreation=addFloatingNote 可选接纳回调（仅菜单创建路径——见
 *  lineage-note-ops）；onEditingIdChanged=编辑 id 变更统一失效边界（收口/切目标/
 *  恢复注入共用——C5/C3）；editorRef=textarea 稳定 callback ref（记录重挂对象）；
 *  beforeEditorBlur=onBlur 前置 C1 判别（真正 blur 仍由调用面走 closeEdit）；
 *  armedSnapshot=当前许可快照（Ø=null；诊断/测试观察面——不承载行为） */
export interface NoteCreateFocusCtl {
  acceptCreation(id: string, action: WriteAction): void
  onEditingIdChanged(id: string | null): void
  editorRef(node: HTMLTextAreaElement | null): void
  beforeEditorBlur(noteId: string, related: EventTarget | null): void
  armedSnapshot(): { noteId: string; seq: number; stage: FocusStage } | null
}

export function useNoteCreateFocus(layerRef: MutableRefObject<HTMLDivElement | null>): NoteCreateFocusCtl {
  const armed = useRef<ArmedIntent | null>(null)
  const seqRef = useRef(0)
  const hostTokenRef = useRef(++hostSeq)
  const editorNode = useRef<HTMLTextAreaElement | null>(null)
  const unsubsRef = useRef<Array<() => void>>([])

  const teardown = useCallback((): void => {
    for (const unsub of unsubsRef.current) unsub()
    unsubsRef.current = []
    editorNode.current = null
  }, [])
  /** 清许可并退订（取消/失败/消费共用——只清许可，不清草稿不代提交） */
  const cancel = useCallback((): void => {
    if (armed.current === null) return
    armed.current = null
    teardown()
  }, [teardown])

  // C1 卸载窗：textarea 已让位（无 blur 可发）时新 focusin 到容器外可聚焦控件=主动移焦
  const onDocFocusIn = useCallback((e: FocusEvent): void => {
    const cur = armed.current
    if (cur === null) return
    const t = e.target
    if (!(t instanceof Element)) return
    if (isExternalFocusable(t, document.querySelector(`.tl-note[data-note-id="${cur.noteId}"]`))) cancel()
  }, [cancel])

  /** 结算交付（A→Ø）：消费前摘除本票（清 K+退订——focusin 重入与本方法不再进入），
   *  随后复焦前最后核对，全部通过才对当前重挂节点 focus 恰一次。节点先于摘除取定
   *  （teardown 清 editorNode 记录） */
  const consume = useCallback((): void => {
    const cur = armed.current
    if (cur === null || cur.stage !== 'A') return
    const node = editorNode.current
    armed.current = null
    teardown()
    const s = useLineageStore.getState()
    const v = useLineageViewStore.getState()
    if (s.folderId !== cur.folderId || s.sessionGeneration !== cur.sessionGeneration) return // C4 切图/换代
    if (!s.floatingNotes.some((n) => n.id === cur.noteId)) return // C3 目标行（回收/删除后不重开）
    if (v.mode !== 'edit' || v.tool !== 'select') return // C5 模式/工具退场
    if (quitUserCommandFrozen() || recoveryBlocked()) return // C4 冻结（用户持续冻结——不看写门豁免）
    const live = layerRef.current?.querySelector<HTMLTextAreaElement>(`.tl-note[data-note-id="${cur.noteId}"] textarea`) ?? null
    if (node === null || node !== live || !node.isConnected) return // 节点不合法亦清（不下轮补做）
    const active = document.activeElement
    if (active === node) return // 已在本节点（IME/keepOpen 未卸载）：不二次夺焦，K 已清
    if (active instanceof Element && isExternalFocusable(active, node.closest('.tl-note'))) return // C1 结算前已外移：不抢
    node.focus({ preventScroll: true })
  }, [layerRef, teardown])

  const onFact = useCallback(
    (fact: NoteCreateFact): void => {
      const cur = armed.current
      if (cur === null) return
      if (fact.type === 'chain-settled') {
        // [P2 返工 B1] Q 先于链匹配判（Q 态 chainId 未关联）：aborted=系统型失败停队——创建未派发随本链中止→清，失败重试不新增恢复焦点意图（计划 §3 真前驱中止格）；clean=本轮未覆盖创建不可代结算——K 保留待后续 drain-start
        if (cur.stage === 'Q') return fact.settled === 'aborted' ? cancel() : undefined
        if (cur.chainId !== fact.chainId) return // 非本链结算：不动 K
        if (cur.stage === 'A') consume() // 守卫全真→focus 恰一次→Ø
        else cancel() // W：该尝试结束无本笔成功凭据——清
      }
      if (fact.action !== cur.action) return // 非本动作引用/旧序号/孤儿回执：不动 K
      if (fact.type === 'drain-start') {
        if (cur.stage === 'Q') {
          cur.stage = 'W' // 同批前驱不充当目标回执——起步幂等
          cur.chainId = fact.chainId
        }
      } else if (fact.type === 'success') {
        if (cur.stage === 'Q') return // 不承认未派发成功
        if (fact.savedId !== undefined && fact.savedId !== cur.noteId) cancel() // C3 回显 id 异于请求
        else cur.stage = 'A' // 等同一链结算交付（行回填≠可聚焦，F 非空仍不抢焦）
      } else cancel() // superseded/failure/conflict-discard/ghost-remap：失效原地清
    },
    [cancel, consume]
  )

  const arm = useCallback(
    (noteId: string, action: WriteAction): void => {
      cancel() // 旧意图先撤（同一条 K——只有新创建确被接纳才替换）
      const s = useLineageStore.getState()
      armed.current = {
        noteId,
        seq: ++seqRef.current, // 单调递增不归零；跨挂载另比宿主令牌
        action,
        stage: 'Q',
        chainId: null,
        folderId: s.folderId,
        sessionGeneration: s.sessionGeneration,
        hostToken: hostTokenRef.current
      }
      // 武装观察（接收纳回调同一同步段——首个 React commit 前无 textarea，不误判卸载）
      unsubsRef.current.push(subscribeNoteCreateFact(onFact))
      unsubsRef.current.push(subscribeQuitFreezeChanged((v) => void (v && cancel()))) // C4 上升沿
      unsubsRef.current.push(subscribeRecoveryState(() => void (recoveryBlocked() && cancel()))) // C4 上升沿
      unsubsRef.current.push(useLineageViewStore.subscribe(() => {
        const v = useLineageViewStore.getState()
        if (v.mode !== 'edit' || v.tool !== 'select') cancel() // C5 模式/工具退场
      }))
      unsubsRef.current.push(useLineageStore.subscribe(() => {
        const cur = armed.current
        if (cur === null) return
        const s2 = useLineageStore.getState()
        if (s2.folderId !== cur.folderId || s2.sessionGeneration !== cur.sessionGeneration) cancel() // C4
        else if (!s2.floatingNotes.some((n) => n.id === cur.noteId)) cancel() // C3 行消失（删除/空稿回收）
      }))
      unsubsRef.current.push(() => document.removeEventListener('focusin', onDocFocusIn, true))
      document.addEventListener('focusin', onDocFocusIn, true) // C1 卸载窗
    },
    [cancel, onFact]
  )

  // 接纳回调：认领本地编辑身份（调用面紧随的 raise/setEditingId/setDraft 同步段落位）
  // 再武装观察；拒绝域不进入本回调（lineage-note-ops 三参调用不获得许可）
  const acceptCreation = useCallback((id: string, action: WriteAction): void => void arm(id, action), [arm])
  const onEditingIdChanged = useCallback((id: string | null): void => {
    const cur = armed.current
    if (cur === null || id === cur.noteId) return // 认领流程置位同 id=无变更
    cancel() // 收口/切目标/恢复注入——同一失效边界
  }, [cancel])
  const editorRef = useCallback((node: HTMLTextAreaElement | null): void => {
    editorNode.current = node // 稳定 callback ref：记录重挂对象
  }, [])
  const armedSnapshot = useCallback((): { noteId: string; seq: number; stage: FocusStage } | null => {
    const cur = armed.current
    return cur === null ? null : { noteId: cur.noteId, seq: cur.seq, stage: cur.stage }
  }, [])

  const beforeEditorBlur = useCallback(
    (noteId: string, related: EventTarget | null): void => {
      const cur = armed.current
      if (cur === null || cur.noteId !== noteId) return // 迟到旧节点 blur 不接手
      const container = document.querySelector(`.tl-note[data-note-id="${noteId}"]`)
      // C1：relatedTarget 与紧随 activeElement 各自独立判别后取或（W1 返工——B6 §5.1
      // 双判据逻辑或：组合格 relatedTarget=body+activeElement=外控件同样取消）；
      // null/body/容器内/不可聚焦不构成证明；真正 blur 仍由调用面走 closeEdit（门序不改）
      if ((related instanceof Element && isExternalFocusable(related, container)) ||
        (document.activeElement instanceof Element && isExternalFocusable(document.activeElement, container))) cancel()
    },
    [cancel]
  )

  useEffect(() => cancel, [cancel]) // 父卸载=C5：许可与订阅随 hook 消亡

  return useMemo(
    () => ({ acceptCreation, onEditingIdChanged, editorRef, beforeEditorBlur, armedSnapshot }),
    [acceptCreation, onEditingIdChanged, editorRef, beforeEditorBlur, armedSnapshot]
  )
}

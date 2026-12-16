// b3: P7-H
/**
 * [F-NOTEFOCUS-01] useNoteCreateFocus —— 创建写复焦许可 hook（由 useNoteEditSession
 * 持有，LineageFloatingNotes 只接线 textarea ref 与 blur 前置）。不变量单源=INV-201。
 * 至多一条 K={noteId,requestSeq,focusReason:'create-write'}，只在菜单创建动作同步
 * 接纳回调置位（拒绝/异常/回滚零接纳）。状态机 Ø/Q/W/A：Q→同动作派发 W→同动作同链
 * 且回显同 id 成功 A→同链 clean、F 与 forwardWrite 已清、行与图/代/epoch 有效才交付。
 * 菜单路径在交付同步段调用原 K 绑定的开框回调，随后 consume 复核同记录、当前节点
 * 与门，先摘票再 focus({preventScroll:true}) 恰一次；无回调的直接 hook 路径仍同步消费
 * 已挂节点，缺节点即清，不等下轮、不补焦。外控件、模式/工具退场、冻结上升沿只不可逆
 * 撤焦并降级为仅开框；空白与滚动不撤。失败、中止、异回显、删除、换图换代、切目标、
 * 父卸载清整条，重试不重新接纳。开框异常只清原记录，不误清回调内可能登记的新票。
 * 旧事实总线、动作引用/链实例/宿主身份过滤与序号不归零合约不变；不碰写链和草稿，
 * 不查第一个 textarea，决不以清许可代替提交或清草稿。
 */
import { useCallback, useEffect, useMemo, useRef, type MutableRefObject } from 'react'
import type { WriteAction } from '@shared/models/lineage-edit'
import { useLineageStore } from './lineage.store'
import { useLineageViewStore } from './lineage-view.store'
import { subscribeNoteCreateFact, type NoteCreateFact } from './note-create-write-receipt'
import { quitUserCommandFrozen } from '../../app/quit-closing-gate'
import { subscribeQuitFreezeChanged } from '../../shared/command-freeze-events'

type FocusStage = 'Q' | 'W' | 'A'
type OpenCreatedEditor = (id: string) => void

/** 唯一记录（K）——三态共用同一条，开框回调与写链身份不另存副本。 */
interface ArmedIntent {
  noteId: string
  seq: number
  action: WriteAction
  stage: FocusStage
  chainId: number | null // W/A 阶段关联的链实例 id（结算事实按它匹配）
  folderId: string
  sessionGeneration: number
  epoch: number
  hostToken: number
  focusEligible: boolean // 外移/模式/冻结只把他改成 false；记录仍负责成功开框
  open: OpenCreatedEditor | null // 菜单创建绑定；直接 hook 不绑开框器
}

let hostSeq = 0 // 宿主令牌（每次 hook 挂载递增——跨挂载另比）
/** 容器外可聚焦控件（外移证明）；body/html 与无 tabindex 元素不构成证明 */
const FOCUSABLE = 'textarea, input, select, button, a[href], area[href], iframe, [tabindex]'
const isExternalFocusable = (el: Element, container: Element | null): boolean => {
  if (container !== null && container.contains(el)) return false // 同容器不算外移
  if (el === document.body || el === document.documentElement) return false
  return el.matches(FOCUSABLE)
}

/** 接线面：acceptCreation=addFloatingNote 可选接纳回调（仅菜单创建路径绑定同步
 *  开框器）；onEditingIdChanged=编辑 id 变更统一失效边界；editorRef=textarea 稳定
 *  callback ref；beforeEditorBlur=onBlur 前置外移判别；armedSnapshot=当前焦点许可
 *  快照（Ø或仅开框=null；诊断/测试观察面——不承载行为）。 */
export interface NoteCreateFocusCtl {
  acceptCreation(id: string, action: WriteAction, open?: OpenCreatedEditor): void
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
  /** 清整条记录并退订；只清创建观察，不清草稿、不代提交。 */
  const cancel = useCallback((): void => {
    if (armed.current === null) return
    armed.current = null
    teardown()
  }, [teardown])
  const cancelRecord = useCallback((expected: ArmedIntent): void => {
    if (armed.current === expected) cancel()
  }, [cancel])
  /** 仅开框降级不可逆：保留动作、链和开框回调，焦点资格与观察快照撤销。 */
  const revokeFocus = useCallback((): void => {
    const cur = armed.current
    if (cur !== null) cur.focusEligible = false
  }, [])

  // textarea 让位窗内，容器外可聚焦控件得焦只撤焦，不取消成功后的开框。
  const onDocFocusIn = useCallback((e: FocusEvent): void => {
    const cur = armed.current
    if (cur === null) return
    const t = e.target
    if (!(t instanceof Element)) return
    if (isExternalFocusable(t, document.querySelector(`.tl-note[data-note-id="${cur.noteId}"]`))) revokeFocus()
  }, [revokeFocus])

  /** A→Ø：复核同一记录后先摘票，再对当前节点复焦；任何守卫失败都不下轮补做。 */
  const consume = useCallback((cur: ArmedIntent): void => {
    if (armed.current !== cur || cur.stage !== 'A') return
    const node = editorNode.current
    armed.current = null
    teardown()
    if (!cur.focusEligible) return // 仅开框：记录交付完毕，焦点资格不复活
    const s = useLineageStore.getState()
    const v = useLineageViewStore.getState()
    if (s.flushing || s.forwardWrite !== null) return // F/待命令必须已清
    if (s.folderId !== cur.folderId || s.sessionGeneration !== cur.sessionGeneration ||
      s.invalidationEpoch !== cur.epoch) return
    if (!s.floatingNotes.some((n) => n.id === cur.noteId)) return
    if (v.mode !== 'edit' || v.tool !== 'select') return
    if (quitUserCommandFrozen()) return
    const live = layerRef.current?.querySelector<HTMLTextAreaElement>(`.tl-note[data-note-id="${cur.noteId}"] textarea`) ?? null
    if (node === null || node !== live || !node.isConnected) return // 缺节点即清
    const active = document.activeElement
    if (active === node) return // 已在本节点：不二次夺焦，K 已清
    if (active instanceof Element && isExternalFocusable(active, node.closest('.tl-note'))) return
    node.focus({ preventScroll: true })
  }, [layerRef, teardown])

  /** 结算同步段交付：菜单路径先局部同步开框，再让原 consume 摘票复焦。 */
  const deliver = useCallback((cur: ArmedIntent): void => {
    const s = useLineageStore.getState()
    if (s.flushing || s.forwardWrite !== null || s.folderId !== cur.folderId ||
      s.sessionGeneration !== cur.sessionGeneration || s.invalidationEpoch !== cur.epoch ||
      !s.floatingNotes.some((n) => n.id === cur.noteId)) {
      cancelRecord(cur)
      return
    }
    if (cur.open !== null) {
      try {
        cur.open(cur.noteId)
      } catch (error) {
        cancelRecord(cur) // 只清原记录；若回调已登记新票，identity 守卫不碰新票
        throw error
      }
    }
    consume(cur)
  }, [cancelRecord, consume])

  const onFact = useCallback((fact: NoteCreateFact): void => {
    const cur = armed.current
    if (cur === null) return
    if (fact.type === 'chain-settled') {
      // Q 尚未关联链：前驱 aborted 使本创建无法派发，清整条；clean 继续等本动作。
      if (cur.stage === 'Q') {
        if (fact.settled === 'aborted') cancelRecord(cur)
        return
      }
      if (cur.chainId !== fact.chainId) return
      if (cur.stage !== 'A' || fact.settled !== 'clean') {
        cancelRecord(cur)
        return
      }
      deliver(cur)
      return
    }
    if (fact.action !== cur.action) return // 非本动作引用/旧序号/孤儿回执不动 K
    if (cur.stage !== 'Q' && cur.chainId !== fact.chainId) return // W/A 只认同链事实
    if (fact.type === 'drain-start') {
      if (cur.stage === 'Q') {
        cur.stage = 'W'
        cur.chainId = fact.chainId
      }
    } else if (fact.type === 'success') {
      if (cur.stage === 'Q') return // 不承认未派发成功
      if (fact.savedId !== cur.noteId) cancelRecord(cur) // 回显必须证明同 id
      else cur.stage = 'A' // 等同一链 clean 且 F/forwardWrite 清空后交付
    } else {
      cancelRecord(cur) // superseded/failure/conflict-discard/ghost-remap
    }
  }, [cancelRecord, deliver])

  const arm = useCallback((noteId: string, action: WriteAction, open: OpenCreatedEditor | null): void => {
    cancel() // 只有新创建确被同步接纳才替换旧记录
    const s = useLineageStore.getState()
    armed.current = {
      noteId,
      seq: ++seqRef.current,
      action,
      stage: 'Q',
      chainId: null,
      folderId: s.folderId,
      sessionGeneration: s.sessionGeneration,
      epoch: s.invalidationEpoch,
      hostToken: hostTokenRef.current,
      focusEligible: true,
      open
    }
    unsubsRef.current.push(subscribeNoteCreateFact(onFact))
    unsubsRef.current.push(subscribeQuitFreezeChanged((v) => void (v && revokeFocus())))
    unsubsRef.current.push(useLineageViewStore.subscribe(() => {
      const v = useLineageViewStore.getState()
      if (v.mode !== 'edit' || v.tool !== 'select') revokeFocus()
    }))
    unsubsRef.current.push(useLineageStore.subscribe(() => {
      const cur = armed.current
      if (cur === null) return
      const current = useLineageStore.getState()
      if (current.folderId !== cur.folderId || current.sessionGeneration !== cur.sessionGeneration ||
        current.invalidationEpoch !== cur.epoch) cancel()
      else if (!current.floatingNotes.some((n) => n.id === cur.noteId)) cancel()
    }))
    unsubsRef.current.push(() => document.removeEventListener('focusin', onDocFocusIn, true))
    document.addEventListener('focusin', onDocFocusIn, true)
  }, [cancel, onDocFocusIn, onFact, revokeFocus])

  const acceptCreation = useCallback((id: string, action: WriteAction, open?: OpenCreatedEditor): void => {
    arm(id, action, open ?? null)
  }, [arm])
  const onEditingIdChanged = useCallback((id: string | null): void => {
    const cur = armed.current
    if (cur === null || id === cur.noteId) return
    cancel() // 收口/切目标/内存残稿再挂注入清整条；仅开框也不能改投他笔记
  }, [cancel])
  const editorRef = useCallback((node: HTMLTextAreaElement | null): void => {
    editorNode.current = node
  }, [])
  const armedSnapshot = useCallback((): { noteId: string; seq: number; stage: FocusStage } | null => {
    const cur = armed.current
    return cur === null || !cur.focusEligible ? null : { noteId: cur.noteId, seq: cur.seq, stage: cur.stage }
  }, [])

  const beforeEditorBlur = useCallback((noteId: string, related: EventTarget | null): void => {
    const cur = armed.current
    if (cur === null || cur.noteId !== noteId) return
    const container = document.querySelector(`.tl-note[data-note-id="${noteId}"]`)
    // relatedTarget 与紧随 activeElement 独立判别取或；body/空白/容器内不撤焦。
    if ((related instanceof Element && isExternalFocusable(related, container)) ||
      (document.activeElement instanceof Element && isExternalFocusable(document.activeElement, container))) revokeFocus()
  }, [revokeFocus])

  useEffect(() => cancel, [cancel]) // 父卸载清整条

  return useMemo(
    () => ({ acceptCreation, onEditingIdChanged, editorRef, beforeEditorBlur, armedSnapshot }),
    [acceptCreation, onEditingIdChanged, editorRef, beforeEditorBlur, armedSnapshot]
  )
}

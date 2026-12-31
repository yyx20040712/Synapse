/**
 * [G1] 悬浮笔记写链的 UI 门与一次性交接意图。
 *
 * 状态×事件：无在途→立即打开；本笔 pending→等待 store.awaitForwardWrite()；
 * 成功且图/代/epoch、目标行和用户意图仍有效→打开目标；失败、换图、新意图或
 * 卸载→不打开。甲→乙遇外移焦点或冻结取消交接；[UI02] 线型只选样式，换线型或保持
 * 已选线型不取消交接（原「/工具」判据退役）。创建不走本交接器，其写成功
 * 后的同步开框与一次性复焦由原创建记录承接。自身 idle 在途续写与 IME 不经过
 * 本交接器，仍由原编辑器 keepOpen/composing 例外承载。本件不轮询、不自行重试，
 * 也不另建写队列。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ForwardWrite } from './lineage-forward-state'
import { hasFailedForward } from './lineage-forward-state'
import type { LineageStore } from './lineage-session-model'
import { useLineageStore } from './lineage.store'
import { quitWriteBlocked } from '../../app/quit-closing-gate'
import { subscribeQuitFreezeChanged } from '../../shared/command-freeze-events'
import type { Span } from '../../shared/note-formula'

export const noteForwardWrite = (s: LineageStore): ForwardWrite | null => s.forwardWrite

/** 创建、编辑、删除和拖动等新手势的共同组件门；已有编辑会话不在此清稿。 */
export const noteNewInteractionBlocked = (s: LineageStore): boolean =>
  s.forwardWrite !== null || s.reverseUnknown

export const noteForwardFailed = (write: ForwardWrite | null): boolean =>
  hasFailedForward({ forwardWrite: write })

export interface NoteEditTarget {
  noteId: string
  text: string
  inner?: Span
}

interface OpenRequest extends NoteEditTarget {
  folderId: string
  sessionGeneration: number
  epoch: number
}

export interface NoteWriteHandoff {
  /** true=已打开或已登记等待；false=失败门或目标缺席导致未接纳。 */
  request(target: NoteEditTarget): boolean
  cancel(): void
  pending: boolean
}

// 选区只对点选时的原串有效，同一条笔记在交接期间也可能已被重读。
function matchesTarget(s: LineageStore, target: NoteEditTarget): boolean {
  return s.floatingNotes.some(n => n.id === target.noteId && n.content === target.text)
}

export function useNoteWriteHandoff(open: (target: NoteEditTarget) => void): NoteWriteHandoff {
  const requestRef = useRef<OpenRequest | null>(null)
  const [pending, setPending] = useState(false)

  const cancel = useCallback((): void => {
    requestRef.current = null
    setPending(false)
  }, [])

  const request = useCallback((target: NoteEditTarget): boolean => {
    const s = useLineageStore.getState()
    const write = noteForwardWrite(s)
    if (s.reverseUnknown || noteForwardFailed(write) || !matchesTarget(s, target)) return false
    if (!s.flushing && write === null) {
      requestRef.current = null
      open(target)
      return true
    }
    const req: OpenRequest = {
      ...target, folderId: s.folderId,
      sessionGeneration: s.sessionGeneration, epoch: s.invalidationEpoch
    }
    requestRef.current = req
    setPending(true)
    void s.awaitForwardWrite().then((ok) => {
      if (requestRef.current !== req) return
      requestRef.current = null
      setPending(false)
      const current = useLineageStore.getState()
      if (!ok || noteNewInteractionBlocked(current) || quitWriteBlocked()) return
      if (current.folderId !== req.folderId || current.sessionGeneration !== req.sessionGeneration ||
        current.invalidationEpoch !== req.epoch || !matchesTarget(current, req)) return
      open(req)
    }, () => {
      if (requestRef.current === req) cancel()
    })
    return true
  }, [cancel, open])

  useEffect(() => {
    if (!pending) return
    const req = requestRef.current
    if (req === null) return
    const onFocusIn = (event: FocusEvent): void => {
      const target = event.target
      if (!(target instanceof Element)) return
      if (target.closest('.tl-note')?.getAttribute('data-note-id') === req.noteId) return
      if (!target.matches('textarea, input, select, button, a[href], [tabindex]')) return
      // 甲→乙交接遇主动外移即整个意图失效；创建不经过本监听。
      cancel()
    }
    const offFocus = (): void => document.removeEventListener('focusin', onFocusIn, true)
    document.addEventListener('focusin', onFocusIn, true)
    const offStore = useLineageStore.subscribe((s) => {
      if (s.folderId !== req.folderId || s.sessionGeneration !== req.sessionGeneration ||
        s.invalidationEpoch !== req.epoch) cancel() // 离开沿即取消；A→B→A 也不能由迟到回执重开
    })
    const offQuit = subscribeQuitFreezeChanged((frozen) => {
      if (frozen) cancel()
    })
    return () => { offFocus(); offStore(); offQuit() }
  }, [cancel, pending])
  useEffect(() => cancel, [cancel])

  return { request, cancel, pending }
}

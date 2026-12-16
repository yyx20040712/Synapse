/**
 * [G1] 悬浮笔记写链的 UI 门与一次性交接意图。
 *
 * 状态×事件：无在途→立即打开；本笔 pending→等待 store.awaitForwardWrite()；
 * 成功且图/代/epoch、目标行和用户意图仍有效→打开目标；失败、换图、新意图或
 * 卸载→不打开。甲→乙遇外移焦点/模式/冻结取消交接；创建不走本交接器，其写成功
 * 后的同步开框与一次性复焦由原创建记录承接。自身 idle 在途续写与 IME 不经过
 * 本交接器，仍由原编辑器 keepOpen/composing 例外承载。本件不轮询、不自行重试，
 * 也不另建写队列。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ForwardWrite } from './lineage-forward-state'
import { hasFailedForward } from './lineage-forward-state'
import type { LineageStore } from './lineage-session-model'
import { useLineageStore } from './lineage.store'
import { useLineageViewStore } from './lineage-view.store'
import { quitWriteBlocked } from '../../app/quit-closing-gate'
import { subscribeQuitFreezeChanged } from '../../shared/command-freeze-events'

export const noteForwardWrite = (s: LineageStore): ForwardWrite | null => s.forwardWrite

/** 创建、编辑、删除和拖动等新手势的共同组件门；已有编辑会话不在此清稿。 */
export const noteNewInteractionBlocked = (s: LineageStore): boolean =>
  s.forwardWrite !== null || s.reverseUnknown

export const noteForwardFailed = (write: ForwardWrite | null): boolean =>
  hasFailedForward({ forwardWrite: write })

interface OpenRequest {
  noteId: string
  text?: string
  seq: number
  folderId: string
  sessionGeneration: number
  epoch: number
}

export interface NoteWriteHandoff {
  /** true=已打开或已登记等待；false=失败门或目标缺席导致未接纳。 */
  request(noteId: string, text?: string): boolean
  cancel(): void
  pending: boolean
}

export function useNoteWriteHandoff(open: (noteId: string, text: string) => void): NoteWriteHandoff {
  const seq = useRef(0)
  const requestRef = useRef<OpenRequest | null>(null)
  const [pending, setPending] = useState(false)

  const cancel = useCallback((): void => {
    seq.current += 1
    requestRef.current = null
    setPending(false)
  }, [])

  const request = useCallback((noteId: string, text?: string): boolean => {
    const s = useLineageStore.getState()
    const write = noteForwardWrite(s)
    if (s.reverseUnknown || noteForwardFailed(write)) return false
    const req: OpenRequest = {
      noteId, text, seq: ++seq.current, folderId: s.folderId,
      sessionGeneration: s.sessionGeneration, epoch: s.invalidationEpoch
    }
    requestRef.current = req
    if (!s.flushing && write === null) {
      const row = s.floatingNotes.find((n) => n.id === noteId)
      if (row === undefined) {
        requestRef.current = null
        return false
      }
      requestRef.current = null
      open(noteId, text ?? row.content)
      return true
    }
    setPending(true)
    void s.awaitForwardWrite().then((ok) => {
      if (requestRef.current !== req || seq.current !== req.seq) return
      requestRef.current = null
      setPending(false)
      const current = useLineageStore.getState()
      const view = useLineageViewStore.getState()
      if (!ok || noteForwardWrite(current) !== null) return
      if (quitWriteBlocked()) return
      if (current.folderId !== req.folderId || current.sessionGeneration !== req.sessionGeneration ||
        current.invalidationEpoch !== req.epoch) return
      if (view.mode !== 'edit' || view.tool !== 'select') return
      const row = current.floatingNotes.find((n) => n.id === req.noteId)
      if (row === undefined) return
      open(req.noteId, req.text ?? row.content)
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
    const offView = useLineageViewStore.subscribe((v) => {
      if (v.mode !== 'edit' || v.tool !== 'select') cancel()
    })
    const offQuit = subscribeQuitFreezeChanged((frozen) => {
      if (frozen) cancel()
    })
    return () => { offFocus(); offStore(); offView(); offQuit() }
  }, [cancel, pending])
  useEffect(() => cancel, [cancel])

  return { request, cancel, pending }
}

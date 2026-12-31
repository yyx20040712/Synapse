/**
 * [F-FOLDERFLOW-01 RW6.4] 只持有一次点选，不持有草稿。图侧先等原导航核准，
 * 再绑定实际签；本篇直接复用 locateAnchor 的进入判定。失效只撤销本次选择。
 */
import { create } from 'zustand'
import { currentReaderAuthorityEpoch } from '../../../shared/history/reader-history-backend'
import { splitFormula } from '../../../shared/note-formula'
import type { OpenPaperRequest } from '../../../shared/open-paper-bus'
import { useReaderStore } from '../state/reader.store'
import type { LocateResult } from './anchor-locate'

type Target = NonNullable<OpenPaperRequest['formulaTarget']>
interface Choice {
  request: OpenPaperRequest
  target: Target
  current(): boolean
  onReady?(): void
  cancel(): void
}

let pending: Choice | null = null
const useReady = create<{ choice: Choice | null }>(() => ({ choice: null }))

export function cancelFormulaEntry(): void {
  pending?.cancel()
}

/** 核准前只观察后续操作，不开签、不改变面板或输入焦点。 */
export function prepareFormulaEntry(request: OpenPaperRequest): Choice | null {
  cancelFormulaEntry()
  const { paperId, formulaTarget: target, anchor } = request
  if (!target) return null
  const epoch = currentReaderAuthorityEpoch()
  const tab = () => useReaderStore.getState().tabs[paperId]
  if (target.kind === 'annotation' && (tab()?.selectionMode || anchor?.annotationId !== target.annotationId)) return null
  if (!splitFormula(target.source).some(part => part.kind !== 'text' &&
    part.inner.start === target.inner.start && part.inner.end === target.inner.end)) return null

  const controller = new AbortController()
  const options = { capture: true, signal: controller.signal }
  const choice: Choice = {
    request, target,
    current: () => pending === choice && currentReaderAuthorityEpoch() === epoch &&
      !(target.kind === 'annotation' && tab()?.selectionMode),
    cancel: () => {
      if (pending !== choice) return
      pending = null
      controller.abort()
      if (useReady.getState().choice === choice) useReady.setState({ choice: null })
    }
  }
  pending = choice
  window.addEventListener('pointerdown', choice.cancel, options)
  window.addEventListener('beforeinput', choice.cancel, options)
  window.addEventListener('keydown', event => {
    if (!['Control', 'Alt', 'Shift', 'Meta'].includes(event.key)) choice.cancel()
  }, options)
  // 快速切走再返回、删后重建或进出选择模式，不能只在异步返回时检查最后一帧。
  const off = useReaderStore.subscribe(() => {
    if (!choice.current()) choice.cancel()
    else if (tab()?.status === 'ready') choice.onReady?.()
  })
  controller.signal.addEventListener('abort', off)
  return choice
}

/** 图侧只接受已核准的原请求；批注的精确定位与普通回查走同一服务。 */
export function openFormulaEntry(
  request: OpenPaperRequest, locate: () => Promise<LocateResult>, approved?: () => boolean
): Promise<LocateResult> | undefined {
  const choice = pending
  if (!choice || choice.request !== request) return
  const { paperId, anchor } = request
  const { target, cancel } = choice
  const instance = useReaderStore.getState().tabs[paperId]?.instanceId
  const original = choice.current
  choice.current = () => {
    const state = useReaderStore.getState()
    const tab = state.tabs[paperId]
    if (!original() || (approved && !approved()) || !instance || tab?.instanceId !== instance ||
      state.activeId !== paperId || (tab.closing?.phase ?? 'none') !== 'none') return false
    if (tab.status !== 'ready') return tab.status === 'loading'
    if (target.kind === 'paper-note') return true
    return tab.annotations.some(a => a.paperId === paperId && a.id === target.annotationId &&
      a.page === anchor?.anchorPage && a.comment === target.source)
  }
  if (!choice.current()) { cancel(); return }

  if (target.kind === 'paper-note') {
    // 总评没有原文锚。不要用空锚重置原阅读页，也不能把定位结果 paper 当作已就绪。
    choice.onReady = () => {
      delete choice.onReady
      const state = useReaderStore.getState()
      state.setResearchOpen(true)
      state.setResearchTab('notes')
      if (choice.current()) useReady.setState({ choice })
    }
    if (useReaderStore.getState().tabs[paperId]?.status === 'ready') choice.onReady()
    return
  }
  return locate().then(result => {
    if (result === 'exact' && choice.current()) useReady.setState({ choice })
    else cancel()
    return result
  }, error => {
    cancel()
    throw error
  })
}

/** 只通知目标页的原标注层或本篇总评。挂载后按当前请求领取一次。 */
export function useFormulaEntry(kind: Target['kind'], page?: number): Choice | null {
  return useReady(s => s.choice?.target.kind === kind && s.choice.request.anchor?.anchorPage === page ? s.choice : null)
}

export function takeFormulaEntry(choice: Choice): boolean {
  const current = choice.current() && useReady.getState().choice === choice
  choice.cancel()
  return current
}

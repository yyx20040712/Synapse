/**
 * [F-FOLDERFLOW-01] 本次运行的活动夹由主进程核实。库、图、阅读器只消费已公布的范围。
 * 选择、目录通知和删夹回执串行处理；核实期间收到的点击只保留最后一次，
 * 包括点回原夹。中间回包只作为下一笔的来源，不公布、不查列表、不广播。
 */
import { useReaderStore } from '../features/reader/state/reader.store'
import { ApiClientError } from '../api/client'
import { canUseLibraryRows, useLibraryStore } from '../features/library/library.store'
import { useWorkspaceStore } from '../features/workspaces/workspace.store'
import { subscribeQuitFreezeChanged } from '../shared/command-freeze-events'
import { resolveActiveFolderContext, selectActiveFolderContext } from '../shared/folder-context-client'
import { composingInput } from '../shared/navigation-input'
import { requestOpenLibrary } from '../shared/open-library-bus'
import { requestOpenLineage } from '../shared/open-lineage-bus'
import { showToast } from '../shared/ui/toast-store'
import { dismissFolderNotice, showFolderNotice } from './FolderNavigationNotice'
import { canStartNavigation, checkDeparture, hasPendingNavigationWork } from './folder-work'
import { quitUserCommandFrozen } from './quit-closing-gate'
import { topicFinalizeBusy, topicFinalizeCredential } from './topic-finalize/finalize-coordinator'
import { currentNoteEdit, finishNoteBeforeSwitch } from '../features/lineage/lineage-note-navigation'
import { isWorkspaceSwitchPreparing } from './workspace-switch'
import type { FolderContext } from '@shared/history/folder-context'

/** 首核失败需用户重试。已有清单的刷新不再发起另一笔首核。 */
async function verifyInitial(): Promise<void> {
  const workspaceId = useWorkspaceStore.getState().currentId
  if (!workspaceId) return
  const lib = useLibraryStore.getState()
  lib.beginContextVerify()
  try {
    const ctx = await resolveActiveFolderContext(workspaceId)
    if (!useWorkspaceStore.getState().bindVerifiedWorkspace(ctx)) {
      lib.failContextVerify('当前课题已变化，请重新核实文件夹')
      return
    }
    // 先注入历史课题身份，再由库页首次挂载读取。
    lib.installActiveContext(ctx)
  } catch (error) {
    lib.failContextVerify(error instanceof ApiClientError ? error.message : '活动夹核实失败')
  }
}

export async function ensureActiveFolderVerified(): Promise<void> {
  if (useLibraryStore.getState().ctxState === 'idle') await verifyInitial()
}

export async function retryActiveFolderVerify(): Promise<void> {
  if (useLibraryStore.getState().ctxState === 'error') await verifyInitial()
}

type Destination =
  | { kind: 'row' | 'lineage' }
  | { kind: 'picker'; reselect(): void }
  | { kind: 'library'; paperId: string | null }

export type NavigationResult = 'entered' | 'cancelled' | 'blocked' | 'failed' | 'missing'
export interface PaperNavigation {
  kind: 'paper'
  targetFolderId: string
  paperId: string
  valid(): boolean
  enter(context: FolderContext, current: () => boolean): void
  quietMissing?: boolean
}

type Selection = PaperNavigation | (Destination & { targetFolderId: string })
interface Request {
  id: number
  intent: Selection
  finish(result: NavigationResult): void
}
interface SelectionRun {
  next: Request | null
  recheck: boolean
  // 离页只取消尚未交付的意图和广播；已经送达的选择仍按主进程实值结算。
  libraryVisible: boolean
  done: Promise<void>
}

let running: SelectionRun | null = null
let sequence = 0
let switchingWorkspace = false

export function canLeaveEditor(): boolean {
  if (!composingInput()) return true
  showToast('请先完成输入法组词，再切换页面', 'info')
  return false
}

export function currentNavigationId(): number { return sequence }
export function workspaceNavigationPending(): boolean { return switchingWorkspace }
export function setWorkspaceNavigationPending(value: boolean): void {
  switchingWorkspace = value
  if (value) cancelFolderNavigation()
}

export function cancelFolderNavigation(nextView?: 'library' | 'other'): void {
  sequence++
  dismissFolderNotice()
  if (!running) return
  running.next?.finish('cancelled')
  running.next = null
  if (nextView) running.libraryVisible = nextView === 'library'
}

export function waitForFolderSelection(): Promise<void> | undefined { return running?.done }

function commandsFrozen(): boolean {
  return quitUserCommandFrozen() || switchingWorkspace || isWorkspaceSwitchPreparing() || topicFinalizeBusy()
}

function stillRequested(request: Request): boolean {
  return request.id === sequence && !commandsFrozen() &&
    (request.intent.kind !== 'paper' || request.intent.valid())
}

function start(ctx: FolderContext, next: Request | null): void {
  const run: SelectionRun = {
    next, recheck: next === null,
    libraryVisible: !next || next.intent.kind === 'row' || next.intent.kind === 'lineage',
    done: Promise.resolve()
  }
  running = run
  const off = subscribeQuitFreezeChanged((frozen) => {
    if (frozen) cancelFolderNavigation()
  })
  if (!next) useLibraryStore.getState().setSelectPending(ctx.folderId)
  run.done = drain(run, ctx, off)
}

/** D1 只读等待不废弃来源列表。只有真正要交换范围时才锁住旧页面的业务操作。 */
async function drain(run: SelectionRun, source: FolderContext, off: () => void): Promise<void> {
  let ctx = source
  let effect: Request | null = null
  const lib = useLibraryStore.getState()
  try {
    while (run.recheck || run.next) {
      if (run.recheck) {
        run.recheck = false
        const checked = await resolveActiveFolderContext(source.workspaceId)
        // 结构回退不能继承原夹的进图或篇定位。夹没变也不证明篇没移动。
        if (checked.folderId !== ctx.folderId || checked.folderEpoch !== ctx.folderEpoch ||
            effect?.intent.kind === 'paper' || effect?.intent.kind === 'library') {
          effect?.finish('cancelled')
          effect = null
        }
        ctx = checked
        continue
      }
      const request: Request | null = run.next
      run.next = null
      effect?.finish('cancelled')
      effect = null
      if (!request) continue
      if (!stillRequested(request)) { request.finish('cancelled'); continue }
      if (!canLeaveEditor()) { request.finish('blocked'); continue }
      const { intent } = request
      const targetFolderId = intent.targetFolderId
      const paperId = intent.kind === 'library' || intent.kind === 'paper' ? intent.paperId : null
      const target = { targetFolderId, ...(paperId === null ? {} : { paperId }) }
      const crossing = targetFolderId !== ctx.folderId
      if (crossing) {
        const current = () => stillRequested(request) && !run.recheck
        const edit = currentNoteEdit()
        const result = await checkDeparture(ctx, target, current, intent.kind === 'picker')
        if (!current()) { request.finish('cancelled'); continue }
        if (result !== 'enter') { request.finish(result); continue }
        // 先在来源图处理仍挂载的编辑器。回收空稿会产生新写，不能沿用查询前的净值。
        try {
          if (hasPendingNavigationWork() || !finishNoteBeforeSwitch(ctx, edit, topicFinalizeCredential())) {
            showFolderNotice(ctx.folderId, true, intent.kind === 'picker')
            request.finish('blocked')
            continue
          }
        } catch {
          showToast('无法结束悬浮笔记编辑，请在原图核实后重试', 'error')
          request.finish('failed')
          continue
        }
        if (useLibraryStore.getState().pendingFolderId === null) lib.setSelectPending(targetFolderId)
      }
      if (crossing || paperId !== null) {
        try {
          ctx = await selectActiveFolderContext({ kind: 'select', expected: ctx, ...target })
        } catch (error) {
          // 异夹回执不明只核现值，不重发。只读核篇的失败不废弃原夹的加载。
          const missing = error instanceof ApiClientError && error.code === 'NOT_FOUND' &&
            intent.kind === 'paper' && intent.quietMissing && !crossing
          if (!missing && request.id === sequence) {
            showToast(error instanceof ApiClientError ? error.message :
              crossing ? '切换结果未确认，正在核实当前文件夹' : '无法核实文献所属文件夹，请重试', 'error')
          }
          if (crossing) run.recheck = true
          request.finish(missing ? 'missing' : 'failed')
          continue
        }
      }
      effect = request
    }
  } catch (error) {
    effect?.finish('failed')
    run.next?.finish('failed')
    lib.flagContextError(error instanceof ApiClientError ? error.message : '当前文件夹核实失败，请重试')
    return
  } finally {
    off()
    running = null
  }

  if (effect && (!stillRequested(effect) || !canLeaveEditor())) {
    effect.finish('cancelled')
    effect = null
  }
  const intent = effect?.intent
  // 同步订阅者在解除等待时就要读到最终范围、偏移和选中；回库只由挂载读一次。
  if (useLibraryStore.getState().pendingFolderId !== null || intent?.kind === 'library' || ctx !== source) {
    if (ctx.folderId !== source.folderId) useReaderStore.getState().suspendForeignLoads(ctx.folderId)
    lib.installActiveContext(ctx, intent?.kind === 'library' ? intent.paperId : undefined)
    const needsLoad = lib.takeDeferredLoad()
    if (needsLoad && run.libraryVisible && intent?.kind !== 'library') void lib.load()
  }
  if (!effect || !intent) return
  if (!stillRequested(effect)) { effect.finish('cancelled'); return }
  if (intent.kind === 'library') requestOpenLibrary()
  if (intent.kind === 'lineage') requestOpenLineage()
  if (intent.kind === 'paper') {
    const id = effect.id
    const entered = useLibraryStore.getState().ctx
    intent.enter(ctx, () => id === sequence && useLibraryStore.getState().ctx === entered && !quitUserCommandFrozen())
  }
  effect.finish('entered')
}

/** 选夹、右键、图选择器和侧板回库沿用同一请求入口。 */
export function requestFolderSelection(targetFolderId: string, destination: Destination = { kind: 'row' }): void {
  void requestFolderNavigation({ ...destination, targetFolderId })
}

/** 行点击和键盘选中先核篇。失效行不可用旧 ID 重新打开详情。 */
export function requestLibrarySelection(paperId: string): void {
  const { ctx, papers: rows } = useLibraryStore.getState()
  if (!ctx || !rows.some((row) => row.id === paperId && row.folderId === ctx.folderId)) return
  void requestFolderNavigation({
    kind: 'paper', targetFolderId: ctx.folderId, paperId,
    valid: () => {
      const state = useLibraryStore.getState()
      return state.ctx === ctx && state.papers === rows && canUseLibraryRows(state)
    },
    enter: () => useLibraryStore.getState().selectPaper(paperId)
  })
}

export function requestFolderNavigation(intent: Selection): Promise<NavigationResult> {
  const st = useLibraryStore.getState()
  const ctx = st.ctx
  if (!ctx || st.ctxState !== 'ready' || st.ctxError !== null || switchingWorkspace ||
      isWorkspaceSwitchPreparing() || !canStartNavigation()) return Promise.resolve('blocked')
  const id = ++sequence
  dismissFolderNotice()
  if (!running && intent.targetFolderId === ctx.folderId && intent.kind !== 'library' && intent.kind !== 'paper') {
    if (intent.kind === 'picker') intent.reselect()
    else st.reselectCurrentFolder()
    if (intent.kind === 'lineage') requestOpenLineage()
    return Promise.resolve('entered')
  }
  return new Promise((finish) => {
    const request = { id, intent, finish }
    if (!running) start(ctx, request)
    else {
      running.next?.finish('cancelled')
      running.next = request
    }
  })
}

/** 目录快照和通知不是删除证明。只重核实库，不按原删除目标抢回选择。 */
export function requestActiveFolderRecheck(): void {
  const { ctx, ctxState } = useLibraryStore.getState()
  if (!ctx || ctxState !== 'ready' || !useWorkspaceStore.getState().currentId) return
  if (running) running.recheck = true
  else start(ctx, null)
}

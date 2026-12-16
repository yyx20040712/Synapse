/** 图的局部定稿与课题收口共用一次排空和权威和解。
 * [W5a-2] 课题路径只收口，不清本地 redo/U，清账权属于全局成功边界。
 * [B4-B #20a–c] 和解被丢时沿当前 epoch 有界续拉，续拉中的 CONFLICT 同样算失败。 */
import { isLineageBusy } from './lineage-session-model'
import { reconcileAtTail } from './lineage-reconcile-tail'
import type { LineageSession, SessionPatch } from './lineage-session-registry'
import type { DrainOutcome } from './lineage-write-queue'
import type { ReconcileOutcome } from './lineage-write-conflicts'
import type { LineageCloseoutOutcome, SessionLane } from './lineage-session-lane'
import { fireLineageNoteCommit } from './lineage-note-draft'
import { hasOutstandingForward } from './lineage-forward-state'

interface CloseoutDeps {
  get(): LineageSession
  write(patch: SessionPatch): void
  writeConflict(message: string): void
  alive(): boolean
  isActive(): boolean
  blocked(): boolean
  cancelIdle(): void
  chainTask<T>(task: () => Promise<T>): Promise<T>
  drain(): Promise<DrainOutcome>
  reconcile(): Promise<ReconcileOutcome>
  awaitForwardWrite(): Promise<boolean>
}

export function createSessionCloseout(deps: CloseoutDeps): Pick<SessionLane, 'finalize' | 'closeout'> {
  const { get, write } = deps
  const blocked = (): LineageCloseoutOutcome => ({ ok: false, reason: 'busy', revisionAtEnd: get().editRevision })

  async function drainAndReconcile(local: boolean): Promise<LineageCloseoutOutcome> {
    const revision = get().editRevision
    if (hasOutstandingForward(get())) return blocked()
    const drained = await deps.drain()
    if (!drained.ok) return { ok: false, reason: 'flush-failed', revisionAtEnd: get().editRevision }
    const tail = get().needsReload ? await reconcileAtTail(deps) : null
    if (tail && tail.outcome !== 'applied') {
      return { ok: false, reason: 'reconcile-not-applied', revisionAtEnd: get().editRevision }
    }
    if (drained.conflictTouched || tail?.followed?.conflictTouched) {
      if (local) deps.writeConflict(tail?.followed?.conflictMessage ?? drained.conflictMessage ?? '')
      return { ok: false, reason: 'conflict', revisionAtEnd: get().editRevision }
    }
    if (hasOutstandingForward(get())) return blocked()
    if (local) {
      // [回炉 W-B3·R-D1] 只清 redo 方向的过期标记；新修订不跟旧定稿清 U。
      write({
        inflight: { kind: 'flush' }, redoStack: [],
        ...(get().staleHistory?.direction === 'redo' ? { staleHistory: null } : {}),
        ...(get().editRevision === revision ? { unfinalized: false } : {})
      })
    }
    return { ok: true, revisionAtEnd: get().editRevision }
  }

  const settle = async (local: boolean): Promise<LineageCloseoutOutcome> => {
    deps.cancelIdle()
    // 等本人结果，不把结构恢复成功当成本次写成功；不得在链内等待后排任务。
    if (hasOutstandingForward(get()) && !(await deps.awaitForwardWrite())) {
      return { ok: false, reason: 'flush-failed', revisionAtEnd: get().editRevision }
    }
    return deps.chainTask(() => drainAndReconcile(local))
  }

  return {
    async finalize() {
      const s = get()
      if (s.status !== 'ready' || deps.blocked() || isLineageBusy(s.inflight)) return false
      if (deps.isActive()) fireLineageNoteCommit()
      return (await settle(true)).ok
    },
    async closeout() {
      const s = get()
      // 未载入且无待办才可跳过；普通写在途等待，历史命令或冻结期拒绝。
      if (s.status !== 'ready') {
        return s.queue.length > 0 || s.inflight !== null || s.needsReload || hasOutstandingForward(s)
          ? blocked() : { ok: true, revisionAtEnd: s.editRevision }
      }
      if (deps.blocked() || s.inflight?.kind === 'history') return blocked()
      return settle(false)
    }
  }
}

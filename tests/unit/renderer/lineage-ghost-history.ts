import { assembleTopicHistoryCapability } from '../../../src/main/composition/topic-history-assembly'
import type { DataLayerContainer } from '../../../src/main/data-layer.container'
import type { TopicHistoryIsolationApi } from '../../../src/shared/history/topic-isolation-surface'
import type { Repos } from '../../../src/main/db/repos'
import { useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { lineageFolderReconcile } from '../../../src/renderer/features/lineage/lineage-folder-reconcile'

/** 一次 topic-history/submit 到达及其真实回执。 */
export interface SubmitCall { finalize: boolean; requestId: number; status: string | null; committedVersion: number | null }
type HistoryMethod = 'start' | 'submit' | 'snapshot' | 'acknowledge' | 'cancel'
type HistoryInvoke = <M extends HistoryMethod>(method: M, request?: unknown) => ReturnType<TopicHistoryIsolationApi[M]>
/** 课题历史的只读标量面，返回 [version, past, future, currentVersion]。 */
export interface History {
  resolveAfterDeletion(): Promise<void>
  /** 经 topic-history/start 记下课题代并返回初始标量。 */
  open(): Promise<number[]>
  /** 经 topic-history/snapshot 返回当前标量。 */
  scalars(): Promise<number[]>
}

/** C3 无 App 外壳。用生产范围服务选中将删夹，并在原稿处置完后按目录实况回退。 */
export function bindGhostHistory(
  repos: Repos, workspaceId: string, doom: string, submits: SubmitCall[],
  registrations: [string, (_event: unknown, ...args: unknown[]) => unknown][]
): History {
  // 课题历史：生产装配（两域 adapter、和解判定、关页边界服务齐全），IPC 注册进记录桩。
  const capability = assembleTopicHistoryCapability({ currentWorkspaceId: () => workspaceId, container: { repos, isAssembled: () => true } as unknown as DataLayerContainer })
  capability.attachCoordinator()
  capability.registerIpc()
  const registered = new Map(registrations)
  const invoke: HistoryInvoke = <M extends HistoryMethod>(method: M, request?: unknown): ReturnType<TopicHistoryIsolationApi[M]> => {
    const listener = registered.get(`topic-history/${method}`)
    if (listener === undefined) throw new Error(`课题历史 IPC 未注册：topic-history/${method}`)
    return listener({}, request) as unknown as ReturnType<TopicHistoryIsolationApi[M]>
  }
  let generation = ''
  const scalarsOf = (snapshot: { version: number; past: unknown[]; future: unknown[]; currentVersion: number }): number[] =>
    [snapshot.version, snapshot.past.length, snapshot.future.length, snapshot.currentVersion]
  const scope = capability.activeFolderScope
  const resolve = () => scope.handle({ kind: 'resolve', workspaceId })
  const history: History = {
    async resolveAfterDeletion() {
      useLibraryStore.getState().installActiveContext(await resolve())
      lineageFolderReconcile.onFoldersRefreshed(repos.folders.listWithCounts().map(f => f.id))
    },
    async open(): Promise<number[]> {
      const started = await invoke('start')
      if (!started.ok) throw new Error(`课题历史 start 失败：${started.error.code}`)
      generation = started.data.snapshot.generation
      const expected = await resolve()
      const selected = await scope.handle({ kind: 'select', expected, targetFolderId: doom })
      useLibraryStore.getState().installActiveContext(selected)
      return scalarsOf(started.data.snapshot)
    },
    async scalars(): Promise<number[]> {
      const snapshot = await invoke('snapshot', { generation })
      if (!snapshot.ok) throw new Error(`课题历史 snapshot 失败：${snapshot.error.code}`)
      return scalarsOf(snapshot.data)
    }
  }
  window.apiHistoryIsolation = {
    start: () => invoke('start'),
    submit: (request) => {
      const record: SubmitCall = { finalize: 'finalize' in request.request && request.request.finalize.kind === 'finalize-folder', requestId: request.request.requestId, status: null, committedVersion: null }
      submits.push(record)
      const flight = invoke('submit', request)
      void flight.then((result) => {
        record.status = result.ok ? result.data.status : `error:${result.error.code}`
        record.committedVersion = result.ok ? result.data.committedVersion ?? null : null
      }, () => { record.status = 'rejected' })
      return flight
    },
    snapshot: (request) => invoke('snapshot', request),
    acknowledge: (request) => invoke('acknowledge', request),
    cancel: (request) => invoke('cancel', request)
  }
  return history
}

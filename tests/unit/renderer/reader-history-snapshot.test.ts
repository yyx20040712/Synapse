// @vitest-environment jsdom
/**
 * Task 4 reader 快照三时点验收。双库为真实签名库，reader/main 服务直连；
 * 结构失效必须由导入服务提交后的 folders/lineage changed 订阅回调驱动。
 * [W12-E2 01 批中性拆件] 共享世界（api 桩/双库/服务/订阅桥/前后钩子）迁驻
 * reader-snapshot-world；notes 行为格迁 reader-history-snapshot-notes.test.ts。
 * 本件保留入口格与三时点低层逆写直测（断言逐字未改；P/回显扣句柄直赋位点
 * 改经世界件 setter，读面经活绑定零改动）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  authoritativeReaderRows,
  connectAndReconcile,
  importedSide,
  importWithBroadcast,
  ipcUpdates,
  isCommentEdit,
  KEEP,
  PK,
  reader,
  readerApi,
  resetWorldForTest,
  seedHistory,
  serviceCommits,
  setHoldAnnotationEcho,
  setPaperId,
  source,
  target,
  teardownWorldForTest,
  TOUCH,
  turns,
  WORKSPACE,
  P
} from './reader-snapshot-world'
import { annotationWriteGen, registerDraftFlush, unregisterDraftFlush } from '../../../src/renderer/features/reader/interact/annotation-draft-registry'
import { currentReaderAuthorityEpoch } from '../../../src/renderer/shared/history/reader-history-backend'
import { peekUndo } from '../../../src/renderer/features/reader/state/annotation-undo'
import { undoTabOperations } from '../../../src/renderer/features/reader/state/reader-history-commands'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { exportVol } from '../../utils/snapshot-lineage-sides'
import { DELIVERED_UNDO_ROLLOUT } from '../../../src/shared/undo-rollout'

// [W12 §5.2 入口格] App/读书回放/退出握手桥整 mock（窗口表面无关 UI 叶——组合根
// 装配序列仍为生产逐位）；entryProbe 记录 configure/render/replay 次序。
const entryProbe = vi.hoisted(() => ({ events: [] as string[] }))
vi.mock('../../../src/renderer/app/App', () => ({
  App: () => {
    entryProbe.events.push('render')
    return null
  }
}))
vi.mock('../../../src/renderer/features/reader/time/reading-time-setup', () => ({
  getReaderOutbox: () => ({
    replayOnStart: async () => {
      entryProbe.events.push('replay')
      return undefined
    }
  })
}))
vi.mock('../../../src/renderer/app/quit-flush-bridge', () => ({
  installQuitFlushBridge: () => () => {
    entryProbe.events.push('quit-bridge')
  }
}))

/** 完整七方法桥（入口组合根装配前提；未用方法触达即抛）。 */
function installEntryBridge(): void {
  window.apiHistoryIsolation = {
    start: async () => { throw new Error('本格不触 start') },
    submit: async () => { throw new Error('本格不触 submit') },
    snapshot: async () => { throw new Error('本格不触 snapshot') },
    acknowledge: async () => { throw new Error('本格不触 acknowledge') },
    cancel: async () => { throw new Error('本格不触 cancel') },
    scopeBoundary: async () => { throw new Error('本格不触 scopeBoundary') },
    onEvicted: () => () => undefined
  } as unknown as NonNullable<typeof window.apiHistoryIsolation>
}

/** 拦 URLSearchParams：统计 undoRollout 取档次数（E2 后恒零）。 */
function interceptUndoRolloutGets(): { undoRolloutGets: () => number } {
  let undoRolloutGets = 0
  const Original = window.URLSearchParams
  class SpyURLSearchParams extends Original {
    override get(name: string): string | null {
      if (name === 'undoRollout') undoRolloutGets += 1
      return super.get(name)
    }
  }
  vi.stubGlobal('URLSearchParams', SpyURLSearchParams)
  return { undoRolloutGets: () => undoRolloutGets }
}

beforeEach(() => {
  resetWorldForTest()
})

afterEach(() => {
  teardownWorldForTest()
})

describe('reader 快照三时点', () => {

  it('预写后逆写派发前导入：superseded(false)，零逆写，权威重读', async () => {
    setPaperId('p-reader-snapshot-preflight')
    importedSide('导入值')
    await seedHistory()
    await connectAndReconcile()
    let releasePreflush!: () => void
    const holdEcho = new Promise<void>((resolve) => { releasePreflush = () => resolve() })
    const rowAtPreflush = target.repos.annotations.findById(TOUCH)!
    registerDraftFlush(TOUCH, () => Promise.resolve('clean'), {
      paperId: P,
      prepare: () => ({
        pending: rowAtPreflush.comment,
        run: async () => {
          try {
            await reader.updateAnnotation({
              annotation: { ...rowAtPreflush, comment: '预写提交值' },
              expected: {
                workspaceId: WORKSPACE,
                paperId: P,
                annotationId: TOUCH,
                row: rowAtPreflush
              }
            })
          } catch {
            return false
          }
          await holdEcho
          return true
        },
        release: () => undefined
      })
    })
    const gen = annotationWriteGen(TOUCH)
    setHoldAnnotationEcho(holdEcho)
    const command = undoTabOperations(P)
    await vi.waitFor(() => expect(target.repos.annotations.findById(TOUCH)?.comment).toBe('预写提交值'))
    expect(currentReaderAuthorityEpoch()).toBe(0)
    importWithBroadcast(exportVol(source))
    await vi.waitFor(() => expect(currentReaderAuthorityEpoch()).toBeGreaterThan(0))
    await authoritativeReaderRows()
    releasePreflush()
    setHoldAnnotationEcho(null)
    const outcome = await command
    expect(outcome).toEqual({ done: false, reason: 'busy' })
    expect(target.repos.annotations.findById(TOUCH)?.comment).toBe('导入值')
    const top = peekUndo(P)
    expect(isCommentEdit(top) && top.before.id === TOUCH).toBe(true)
    await authoritativeReaderRows()
    expect(annotationWriteGen(TOUCH)).toBeGreaterThan(gen)
    unregisterDraftFlush(TOUCH)
    await expect(undoTabOperations(P)).resolves.toMatchObject({ done: false, reason: 'api-failed' })
    expect(target.repos.annotations.findById(TOUCH)?.comment).toBe('导入值')
    expect(ipcUpdates).toBe(1)
    setPaperId('p-reader-snapshot')
  })

  it('命令开始前导入：触及项 CONFLICT 零写，未触及项可撤', async () => {
    importedSide('导入值')
    await seedHistory()
    await connectAndReconcile()
    const volume = exportVol(source)
    const importResult = importWithBroadcast(volume)
    expect(importResult.stats).toMatchObject({ updated: 1, skippedStale: 0 })
    await authoritativeReaderRows()
    const epochBefore = currentReaderAuthorityEpoch()
    await expect(undoTabOperations(P)).resolves.toMatchObject({ done: false, reason: 'api-failed' })
    expect(currentReaderAuthorityEpoch()).toBe(epochBefore)
    expect(ipcUpdates).toBe(1)
    expect(serviceCommits).toBe(0)
    expect(target.repos.annotations.findById(TOUCH)?.comment).toBe('导入值')
    expect(peekUndo(P)).not.toBeNull()
    await expect(undoTabOperations(PK)).resolves.toMatchObject({
      done: true,
      apply: { type: 'upsert', annotation: expect.objectContaining({ id: KEEP, comment: '未触及撤销值' }) }
    })
    expect(ipcUpdates).toBe(2)
    expect(target.repos.annotations.findById(KEEP)?.comment).toBe('未触及撤销值')
  })

  it('main 提交后回显前导入：superseded(true)，陈旧回显不应用，再执行 CONFLICT', async () => {
    importedSide('导入值')
    await seedHistory()
    await connectAndReconcile()
    let releaseWrite!: () => void
    setHoldAnnotationEcho(new Promise<void>((resolve) => { releaseWrite = resolve }))
    const command = undoTabOperations(P)
    await turns(8)
    expect(ipcUpdates).toBe(1)
    await vi.waitFor(() => {
      expect(readerApi.updateAnnotation).toHaveBeenCalledTimes(1)
      expect(target.repos.annotations.findById(TOUCH)?.comment).toBe('撤销目标')
    })
    importWithBroadcast(exportVol(source))
    await authoritativeReaderRows()
    releaseWrite()
    const outcome = await command
    expect(outcome).toEqual({ done: false, reason: 'busy' })
    expect(useReaderStore.getState().tabs[P]?.annotations.find((a) => a.id === TOUCH)?.comment).toBe('导入值')
    expect(ipcUpdates).toBe(1)
    const top = peekUndo(P)
    expect(isCommentEdit(top) && top.before.id === TOUCH).toBe(true)
    await expect(undoTabOperations(P)).resolves.toMatchObject({ done: false, reason: 'api-failed' })
    expect(ipcUpdates).toBe(2)
    expect(serviceCommits).toBe(1)
    expect(target.repos.annotations.findById(TOUCH)?.comment).toBe('导入值')
  })
})

describe('[W12 §5.2] 入口组合根（真实 main.tsx——每格重置模块/挂 root/完整桥/隔离 App 回放退出副作用）', () => {
  beforeEach(() => {
    if (document.getElementById('root') === null) {
      const rootEl = document.createElement('div')
      rootEl.id = 'root'
      document.body.appendChild(rootEl)
    }
  })

  afterEach(() => {
    document.getElementById('root')?.remove()
    window.history.replaceState(null, '', '/')
  })

  it('无 query：同模块 backend 先置合法非交付值→真实 configure 恰一次在 render 前→终态与交付常量均 lineage→零 URL 取档', async () => {
    vi.resetModules()
    entryProbe.events.length = 0
    const backend = await import('../../../src/renderer/features/reader/state/reader-history-backend')
    backend.configureReaderHistoryBackend('reader') // 合法非交付值：reset 默认 lineage 不构成过关证据
    const realConfigure = backend.configureReaderHistoryBackend
    const configureCalls: string[] = []
    vi.spyOn(backend, 'configureReaderHistoryBackend').mockImplementation((value) => {
      configureCalls.push(String(value))
      entryProbe.events.push(`configure:${String(value)}`)
      return realConfigure(value)
    })
    const { undoRolloutGets } = interceptUndoRolloutGets()
    installEntryBridge()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await import('../../../src/renderer/main')
    expect(configureCalls).toEqual(['lineage']) // 真实 configure 恰一次
    await vi.waitFor(() => expect(entryProbe.events).toContain('render')) // render 经 React 调度异步落地
    expect(entryProbe.events.indexOf('configure:lineage')).toBeGreaterThanOrEqual(0)
    expect(entryProbe.events.indexOf('configure:lineage')).toBeLessThan(entryProbe.events.indexOf('render')) // 在 render 前
    expect(undoRolloutGets()).toBe(0) // 拦 URLSearchParams：取 undoRollout 次数为零
    expect(warn).toHaveBeenCalledTimes(0) // renderer 无档位诊断
    expect(backend.currentReaderHistoryBackend()).toBe('lineage') // 终态
    expect(DELIVERED_UNDO_ROLLOUT).toBe('lineage') // 交付常量
    const lifecycle = await import('../../../src/renderer/shared/history/topic-lifecycle-client')
    lifecycle.unbindTopicLifecycleEvictions()
    warn.mockRestore()
    vi.unstubAllGlobals()
  })

  it('非法哨值 query（undoRollout=off）：同格形态——零 URL 取档、零诊断、configure 恰一次 lineage（off 诊断锁在 shared 件）', async () => {
    vi.resetModules()
    entryProbe.events.length = 0
    window.history.replaceState(null, '', '/?undoRollout=off')
    const backend = await import('../../../src/renderer/features/reader/state/reader-history-backend')
    backend.configureReaderHistoryBackend('reader')
    const realConfigure = backend.configureReaderHistoryBackend
    const configureCalls: string[] = []
    vi.spyOn(backend, 'configureReaderHistoryBackend').mockImplementation((value) => {
      configureCalls.push(String(value))
      entryProbe.events.push(`configure:${String(value)}`)
      return realConfigure(value)
    })
    const { undoRolloutGets } = interceptUndoRolloutGets()
    installEntryBridge()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await import('../../../src/renderer/main')
    expect(configureCalls).toEqual(['lineage'])
    await vi.waitFor(() => expect(entryProbe.events).toContain('render'))
    expect(entryProbe.events.indexOf('configure:lineage')).toBeLessThan(entryProbe.events.indexOf('render'))
    expect(undoRolloutGets()).toBe(0)
    expect(warn).toHaveBeenCalledTimes(0)
    expect(backend.currentReaderHistoryBackend()).toBe('lineage')
    expect(DELIVERED_UNDO_ROLLOUT).toBe('lineage')
    const lifecycle = await import('../../../src/renderer/shared/history/topic-lifecycle-client')
    lifecycle.unbindTopicLifecycleEvictions()
    warn.mockRestore()
    vi.unstubAllGlobals()
    window.history.replaceState(null, '', '/')
  })
})

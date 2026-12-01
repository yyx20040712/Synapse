// @vitest-environment jsdom
/**
 * [F-UNDOHIST-02 W6c] prepareWorkspaceSwitch 隔离档（复审条件 C3/N2——既有
 * workspace-switch.test.ts 零改全绿作 B8 证词；隔离档新用例独立文件，文件级
 * vi.mock(isolation-build)=true＋桥桩＋backend=reader）。
 *
 * 锁面（计划 §4 验收 #6/#9）：isolation mock=true 下直调 prepareWorkspaceSwitch
 * →flush ①-⑥ 照常（notes 落库/lane save）而 useReaderStore.close 与
 * lineageRegistry.resetWorkspace 零调用（清史跳过——清史移到 switch 成功后由
 * afterSwitch 承接）；W5r1 互斥=真实 flight 在途（hooks.deferReaderTabFlush）
 * 拒并发返回 false（两档同一互斥——隔离档不得绕过）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import { makeApiStub } from '../../utils/api-client-mock'
import { makeAnnotation, makeTab } from '../../utils/factories'

const mocks = vi.hoisted(() => ({
  notesGet: vi.fn(),
  notesSave: vi.fn(),
  removeEdge: vi.fn()
}))
const stubApi = makeApiStub({
  notes: { get: mocks.notesGet, save: mocks.notesSave },
  lineage: { removeEdge: mocks.removeEdge }
})
void stubApi

import { prepareWorkspaceSwitch } from '../../../src/renderer/app/workspace-switch'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { clearStack, pushUndo, stackDepth } from '../../../src/renderer/features/reader/state/annotation-undo'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import {
  configureReaderHistoryBackend,
  setReaderHistoryWorkspaceId
} from '../../../src/renderer/shared/history/reader-history-backend'
import { resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { resetTopicFinalizeIntentsForTests } from '../../../src/renderer/shared/history/topic-finalize-intent-registry'
import {
  installW5FinalizeTestHooks,
  resetTopicFinalizeCoordinatorForTests,
  runTopicGlobalFinalize
} from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { topicHistoryResponseSchema, topicHistorySnapshotSchema } from '../../../src/shared/history/topic-isolation-surface'

const generation = 'w6-ws-switch-iso:1'
let bridgeVersion = 0

function installBridge(): void {
  bridgeVersion = 0
  const snapshotOf = (version: number) =>
    topicHistorySnapshotSchema.parse({
      status: 'active', generation, version, past: [], future: [],
      currentGeneration: generation, currentVersion: version
    })
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true as const, data: { workspaceId: 'default', snapshot: snapshotOf(bridgeVersion) } }),
    submit: async (req: { request: { requestId: number } }) => {
      bridgeVersion += 1
      return {
        ok: true as const,
        data: topicHistoryResponseSchema.parse({
          generation, requestId: req.request.requestId, status: 'committed', committedVersion: bridgeVersion,
          currentGeneration: generation, currentVersion: bridgeVersion
        })
      }
    },
    snapshot: async () => ({ ok: true as const, data: snapshotOf(bridgeVersion) }),
    acknowledge: async () => ({ ok: true as const, data: { ok: true } }),
    cancel: async () => ({ ok: true as const, data: { generation, requestId: 1, status: 'cancelled' as const, currentGeneration: generation, currentVersion: 0 } })
  } as unknown as NonNullable<typeof window.apiHistoryIsolation>
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.notesGet.mockReset()
  mocks.notesSave.mockReset()
  mocks.removeEdge.mockReset()
  mocks.removeEdge.mockResolvedValue({ ok: true, data: { ok: true } })
  useNotesStore.getState().resetEditStateForTests()
  for (const id of useReaderStore.getState().order) clearStack(id)
  resetTabLanes()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  useLineageStore.setState({
    nodes: [],
    edges: [],
    saveStatus: 'clean',
    queue: [],
    flushing: false,
    lastWriteError: null,
    undoStack: [],
    redoStack: []
  })
  resetTopicHistoryClientForTests()
  resetTopicFinalizeIntentsForTests()
  resetTopicFinalizeCoordinatorForTests()
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('default')
  installBridge()
  installW5FinalizeTestHooks()
})

afterEach(() => {
  resetTopicHistoryClientForTests()
  resetTopicFinalizeIntentsForTests()
  resetTopicFinalizeCoordinatorForTests()
  configureReaderHistoryBackend('off')
  delete window.apiHistoryIsolation
  delete (window as unknown as Record<string, unknown>).__synapseW5FinalizeTestHooks
})

describe('W6c 隔离档 prepare（验收 #6——F1 形态 A：清史跳过、flush 照常）', () => {
  it('直调 prepareWorkspaceSwitch：flushAllNow/挂载句柄 flush/lane save 照常被调；close 与 resetWorkspace 零调用；返回 true', async () => {
    // reader 面真实在途证据：tab+U+未定稿标记（清史若执行会全部归零——零调用则原样保留）
    const anno = makeAnnotation('批注')
    useReaderStore.setState({
      tabs: { 'p-iso': makeTab('p-iso', { annotations: [anno] }) },
      order: ['p-iso'],
      activeId: 'p-iso'
    })
    useReaderStore.getState().markTabUnfinalized('p-iso')
    pushUndo('p-iso', { kind: 'create', annotation: anno })
    // notes 待写→prepare 的 flushAllNow 真实落库（成功格证据——notesSave 携最新值）
    mocks.notesGet.mockResolvedValueOnce({
      ok: true as const,
      data: { id: 'n-p-iso', paperId: 'p-iso', contentMd: '基线', createdAt: 't0', updatedAt: 't1' }
    })
    await useNotesStore.getState().load('p-iso')
    useNotesStore.getState().edit('p-iso', { contentMd: '隔离档切换前最新值' })
    mocks.notesSave.mockResolvedValueOnce({
      ok: true as const,
      data: { id: 'n-p-iso', paperId: 'p-iso', contentMd: '隔离档切换前最新值', createdAt: 't0', updatedAt: 't1' }
    })
    // lineage 实际待写→lane save 正道执行
    useLineageStore.setState({ saveStatus: 'dirty', queue: [{ kind: 'remove-edge', id: 'e-iso' }] })
    const saveSpy = vi.spyOn(lineageRegistry.lane('__main__'), 'save')
    await expect(prepareWorkspaceSwitch()).resolves.toBe(true)
    // 有 reader tab 在场时 notes 严查写携 expected 条件载荷（W-P2 既有语义）
    // ——断言面=flush 落库携最新值（objectContaining）
    expect(mocks.notesSave).toHaveBeenCalledWith(
      expect.objectContaining({ paperId: 'p-iso', contentMd: '隔离档切换前最新值' })
    )
    expect(saveSpy).toHaveBeenCalledTimes(1)
    saveSpy.mockRestore()
    // 清史两行零调用（状态级证明——close/resetWorkspace 若执行则 tab/U/registry 全清）
    expect(useReaderStore.getState().order, 'close 零调用——reader tabs 保留').toEqual(['p-iso'])
    expect(stackDepth('p-iso'), 'U 保留（清史跳过）').toBe(1)
    expect(lineageRegistry.sessions().length, 'resetWorkspace 零调用——registry 会话保留').toBeGreaterThanOrEqual(1)
  })
})

describe('W6c W5r1 互斥（验收 #9——N5 修正口径：隔离档真实 flight）', () => {
  it('topicFinalizeBusy 真实在途（deferReaderTabFlush）：prepareWorkspaceSwitch 返回 false（拒并发）→release 后可重试', async () => {
    useReaderStore.setState((s) => ({
      tabs: { ...s.tabs, 'p-mutex': makeTab('p-mutex', { instanceId: 'i1', editRevision: 0, unfinalized: true } as never) },
      order: [...s.order, 'p-mutex'],
      activeId: 'p-mutex'
    }))
    const hooks = (window as unknown as { __synapseW5FinalizeTestHooks?: { deferReaderTabFlush(id: string): { release(): void } } }).__synapseW5FinalizeTestHooks
    const gate = hooks!.deferReaderTabFlush('p-mutex')
    const flight = runTopicGlobalFinalize()
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    // flight 在途：切换准备拒并发（零 flush 副作用——notes 待写原样）
    mocks.notesGet.mockResolvedValueOnce({
      ok: true as const,
      data: { id: 'n-mutex', paperId: 'p-mutex', contentMd: '基线', createdAt: 't0', updatedAt: 't1' }
    })
    await expect(prepareWorkspaceSwitch()).resolves.toBe(false)
    expect(mocks.notesGet, '拒并发=零 flush 副作用').not.toHaveBeenCalled()
    gate.release()
    expect((await flight).outcome).toBe('success')
    // flight 释放后重试：prepare 照常走（IO 全净→true）
    await expect(prepareWorkspaceSwitch()).resolves.toBe(true)
  })
})

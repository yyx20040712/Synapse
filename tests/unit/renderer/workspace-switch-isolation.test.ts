// @vitest-environment jsdom
/**
 * [F-UNDOHIST-02 W6c] prepareWorkspaceSwitch 隔离档（复审条件 C3/N2——既有
 * workspace-switch.test.ts 零改全绿作 B8 证词；隔离档新用例独立文件，文件级
 * vi.mock(isolation-build)=true＋桥桩＋backend=reader）。
 *
 * 锁面（计划 §4 验收 #6/#9）：isolation mock=true 下直调 prepareWorkspaceSwitch
 * →flush ①-⑥ 照常（notes 落库/lane save）而 useReaderStore.close 与
 * lineageRegistry.resetWorkspace 零调用（清史跳过——清史移到 switch 成功后由
 * afterSwitch 承接）；W5r1 互斥=真实 flight 在途（[W11-T] 真实写 IO 扣交付——w11-t-finalize-io）
 * 拒并发返回 false（两档同一互斥——隔离档不得绕过）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import { makeApiStub } from '../../utils/api-client-mock'
import { makeAnnotation, makeTab } from '../../utils/factories'
import { installFixtureFolder } from '../../utils/renderer-fixture-folder'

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
import { installNoteTopicBridge } from '../../../src/renderer/shared/history/note-topic-ports'
import { resetTopicFinalizeIntentsForTests } from '../../../src/renderer/shared/history/topic-finalize-intent-registry'
import {
  resetTopicFinalizeCoordinatorForTests,
  runTopicGlobalFinalize
} from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import {
  closeFinalizeIoWorlds,
  installCommentWriteGate,
  setupFinalizeIoWorld,
  startRealCommentWrite,
  waitForCommentWriteHeld
} from '../../utils/w11-t-finalize-io'
import { topicHistoryResponseSchema, topicHistorySnapshotSchema } from '../../../src/shared/history/topic-isolation-surface'

const generation = 'w6-ws-switch-iso:1'
let bridgeVersion = 0
/** [W9① 观察面] W1 paper-note-save 冻结载荷捕获（真实落库证据单源）。 */
interface NoteForwardCapture {
  paperId: string
  contentMd: string
  expectedRow: unknown
}
let noteForwards: NoteForwardCapture[] = []

function installBridge(): void {
  bridgeVersion = 0
  noteForwards = []
  const snapshotOf = (version: number) =>
    topicHistorySnapshotSchema.parse({
      status: 'active', generation, version, past: [], future: [],
      currentGeneration: generation, currentVersion: version
    })
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true as const, data: { workspaceId: 'default', acknowledgedRequestId: 0, snapshot: snapshotOf(bridgeVersion) } }),
    submit: async (req: { request: { requestId: number; unit?: { unitId: string; command: string; forward?: Record<string, unknown> } } }) => {
      bridgeVersion += 1
      // [W9① 主控裁决：观察/注入点迁移] 总评落库走 W1 paper-note-save——桥按
      // 真实 coordinator 合约回 committed＋settledUnit（回显行=载荷 after 同源），
      // 冻结载荷捕获为「真实落库证据」断言单源；其余命令维持通用 committed。
      const unit = req.request.unit
      if (unit?.command === 'paper-note-save') {
        const forward = unit.forward as { workspaceId: string; paperId: string; contentMd: string; expectedRow: unknown }
        noteForwards.push({ paperId: forward.paperId, contentMd: forward.contentMd, expectedRow: forward.expectedRow })
        const baseline = forward.expectedRow as { id: string; createdAt: string } | null
        const echo = {
          id: baseline?.id ?? 'n-p-iso',
          paperId: forward.paperId,
          contentMd: forward.contentMd,
          createdAt: baseline?.createdAt ?? 't0',
          updatedAt: 't2'
        }
        const restore = (expected: unknown, row: unknown) => ({
          kind: 'paper-note-restore', workspaceId: forward.workspaceId, paperId: forward.paperId,
          noteId: echo.id, expected, row
        })
        const undoRow = baseline ?? { ...echo, contentMd: '' }
        return {
          ok: true as const,
          data: topicHistoryResponseSchema.parse({
            generation, requestId: req.request.requestId, status: 'committed', committedVersion: bridgeVersion,
            currentGeneration: generation, currentVersion: bridgeVersion,
            settledUnit: {
              unitId: unit.unitId, domain: 'reader', scopeId: [forward.paperId], command: 'paper-note-save',
              forward: { kind: 'paper-note-save', workspaceId: forward.workspaceId, paperId: forward.paperId, before: baseline, after: echo },
              inverse: { undo: restore(echo, undoRow), redo: restore(undoRow, echo) }
            }
          })
        }
      }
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
  // [W9①] reader→notes 组合端口装桥（originInstance 来源——生产同表面）
  installNoteTopicBridge({ tabInstanceIdOf: (paperId) => useReaderStore.getState().tabs[paperId]?.instanceId })
})

afterEach(() => {
  closeFinalizeIoWorlds()
  resetTopicHistoryClientForTests()
  resetTopicFinalizeIntentsForTests()
  resetTopicFinalizeCoordinatorForTests()
  configureReaderHistoryBackend('off')
  delete window.apiHistoryIsolation
})

describe('W6c 隔离档 prepare（验收 #6——F1 形态 A：清史跳过、flush 照常）', () => {
  it('直调 prepareWorkspaceSwitch：flushAllNow/挂载句柄 flush/lane save 照常被调；close 与 resetWorkspace 零调用；返回 true', async () => {
    installFixtureFolder('default', generation, '__main__')
    // reader 面真实在途证据：tab+U+未定稿标记（清史若执行会全部归零——零调用则原样保留）
    const anno = makeAnnotation('批注')
    useReaderStore.setState({
      tabs: { 'p-iso': makeTab('p-iso', { annotations: [anno], instanceId: 'i1' }) },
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
    // lineage 实际待写→lane save 正道执行
    useLineageStore.setState({ saveStatus: 'dirty', queue: [{ kind: 'remove-edge', id: 'e-iso' }] })
    const saveSpy = vi.spyOn(lineageRegistry.lane('__main__'), 'save')
    await expect(prepareWorkspaceSwitch()).resolves.toBe(true)
    // [W9①] 断言面=W1 冻结载荷携最新值＋严查 expected（基线整行）＋零降级
    expect(noteForwards).toEqual([
      {
        paperId: 'p-iso',
        contentMd: '隔离档切换前最新值',
        expectedRow: { id: 'n-p-iso', paperId: 'p-iso', contentMd: '基线', createdAt: 't0', updatedAt: 't1' }
      }
    ])
    expect(mocks.notesSave, '零降级：api.notes.save 零调用').not.toHaveBeenCalled()
    expect(saveSpy).toHaveBeenCalledTimes(1)
    saveSpy.mockRestore()
    // 清史两行零调用（状态级证明——close/resetWorkspace 若执行则 tab/U/registry 全清）
    expect(useReaderStore.getState().order, 'close 零调用——reader tabs 保留').toEqual(['p-iso'])
    expect(stackDepth('p-iso'), 'U 保留（清史跳过）').toBe(1)
    expect(lineageRegistry.sessions().length, 'resetWorkspace 零调用——registry 会话保留').toBeGreaterThanOrEqual(1)
  })
})

describe('W6c W5r1 互斥（验收 #9——N5 修正口径：隔离档真实 flight）', () => {
  it('topicFinalizeBusy 真实在途（真实写 IO 扣交付——[W11-T]）：prepareWorkspaceSwitch 返回 false（拒并发）→release 后可重试', async () => {
    // [W11-T 回炉 B1] 真实 coordinator＋SQLite 世界：写目标=真实库行种子，
    // 门扣在委托之前（release 后真实提交）
    const world = setupFinalizeIoWorld()
    world.seedCommentTarget('p-mutex', { instanceId: 'i1', editRevision: 0, unfinalized: true })
    const gate = installCommentWriteGate({ holdReply: true })
    startRealCommentWrite('p-mutex', '互斥门在途批注正文')
    await waitForCommentWriteHeld(gate)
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
    // 原样放回（委托/返回字节对比——无任何字段补写）
    expect(gate.returnedAsDelegated(), 'D 原样放回（字节对比）').toBe(true)
    // flight 释放后重试：prepare 照常走（IO 全净→true）
    await expect(prepareWorkspaceSwitch()).resolves.toBe(true)
  })
})

// @vitest-environment jsdom
/**
 * [F-UNDOHIST-02 W7b] 快照导入前置门·隔离档（真实 App 组合根 + 真实
 * SnapshotImportButton；文件级 vi.mock 一文件一档位，常规档矩阵在
 * w7-snapshot-gate-regular.test.tsx；挂载链桩=W7 返工 F8 共享夹具）。
 *
 * 锁面（W7b 计划「对话框前门」）：App.tsx 谓词复合「旧 B8 阻断条件 ||
 * topicSwitchGateVerdict()!=='pass'」——空课题豁免放行；凭证失配/两侧仅一侧
 * 非空→blocked；定稿 flight 在途→busy；B8 旧条件（U/quitDirty/篇链待写）
 * 在 W6 第零级 pass 时仍然拦；off 档门件短路照常导入。被拦=零
 * importFromFile（零文件对话框——INV-07 路径只在 main 侧系统框）、仅一次
 * 「请先定稿保存，再导入快照」；不自动定稿不重试。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import {
  clickImport,
  resetGateCommonEnv,
  settle,
  stubApi,
  teardownGateHost,
  toastSpy
} from './w7-snapshot-gate-fixture'

import { makeTab } from '../../utils/factories'
// [T6.4] 来源夹定稿起步读已核活动夹（currentRendererHistorySource）：凭证面各例
// 在宿主挂载前定稿，按本档已知会话代（resetGateCommonEnv 同值）显式安装主图夹
// ——真实组合根核实回同值不改写来源，凭证来源对象跨挂载保持同一。
import { installFixtureFolder, resetFixtureFolder } from '../../utils/renderer-fixture-folder'
import { MAIN_GRAPH_ID } from '../../../src/shared/models/lineage'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
import { enqueueTabTask, resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import {
  configureReaderHistoryBackend,
  setReaderHistoryWorkspaceId
} from '../../../src/renderer/shared/history/reader-history-backend'
import { topicHistoryResponseSchema, topicHistorySnapshotSchema } from '../../../src/shared/history/topic-isolation-surface'
import {
  ensureTopicHistorySession,
  resetTopicHistoryClientForTests
} from '../../../src/renderer/shared/history/topic-history-client'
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

const generation = 'w7b-gate:1'
let bridgeVersion = 0

function snapshotOf(version: number, pastUnitIds: string[] = []) {
  return topicHistorySnapshotSchema.parse({
    status: 'active', generation, version,
    past: pastUnitIds.map((unitId) => ({
      unitId, domain: 'reader', scopeId: ['p-any'], command: 'annotation-create',
      forward: { kind: 'annotation-create', workspaceId: 'default', paperId: 'p-any', input: {} },
      inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
    })),
    future: [], currentGeneration: generation, currentVersion: version
  })
}

function installBridge(pastUnitIds: string[] = []): void {
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true as const, data: { workspaceId: 'default', acknowledgedRequestId: 0, snapshot: snapshotOf(bridgeVersion, pastUnitIds) } }),
    submit: async () => {
      bridgeVersion += 1
      return { ok: true as const, data: topicHistoryResponseSchema.parse({
        generation, requestId: 1, status: 'committed', committedVersion: bridgeVersion,
        currentGeneration: generation, currentVersion: bridgeVersion
      }) }
    },
    snapshot: async () => ({ ok: true as const, data: snapshotOf(bridgeVersion, pastUnitIds) }),
    acknowledge: async () => ({ ok: true as const, data: { ok: true } }),
    cancel: async () => ({ ok: true as const, data: { generation, requestId: 1, status: 'cancelled' as const, currentGeneration: generation, currentVersion: 0 } })
  } as unknown as NonNullable<typeof window.apiHistoryIsolation>
}

function seedReaderTab(paperId: string, unfinalized = false): void {
  // [T6.4] 签归来源夹：定稿只收口来源夹的参与者，种子签显式带主图夹 ID
  useReaderStore.setState((s) => ({
    tabs: { ...s.tabs, [paperId]: makeTab(paperId, { folderId: MAIN_GRAPH_ID, instanceId: 'i1', editRevision: 0, unfinalized } as never) },
    order: [...s.order, paperId],
    activeId: paperId
  }))
}

async function finalizeSuccessfully(): Promise<void> {
  const outcome = await runTopicGlobalFinalize()
  expect(outcome.outcome).toBe('success')
}

beforeEach(() => {
  // [T6.3-B] 宿主夹代显式固定为本档已知会话代（与 mock 桥 start 同源）
  resetGateCommonEnv(generation)
  bridgeVersion = 0
  resetTabLanes()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  useNotesStore.setState({ noteByPaper: {} })
  useNotesStore.getState().resetEditStateForTests()
  resetLineageSessionsForTests()
  resetTopicHistoryClientForTests()
  resetTopicFinalizeIntentsForTests()
  resetTopicFinalizeCoordinatorForTests()
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('default')
  installBridge()
  installFixtureFolder('default', generation)
})

afterEach(async () => {
  await teardownGateHost()
  closeFinalizeIoWorlds()
  resetFixtureFolder()
  resetLineageSessionsForTests()
  resetTabLanes()
  resetTopicHistoryClientForTests()
  resetTopicFinalizeIntentsForTests()
  resetTopicFinalizeCoordinatorForTests()
  configureReaderHistoryBackend('off')
  delete window.apiHistoryIsolation
})

describe('W7b 快照导入前置门·隔离档', () => {
  it('空课题豁免（第零级 pass）＋B8 全空：门放行，importFromFile 恰一次', async () => {
    await clickImport()
    expect(stubApi.snapshot.importFromFile).toHaveBeenCalledTimes(1)
    expect(toastSpy).not.toHaveBeenCalledWith('请先定稿保存，再导入快照', 'info')
    expect(toastSpy).toHaveBeenCalledWith('第 1 卷此前已导入，本次未重复应用', 'info')
  })

  it('凭证失配（参与者非空未定稿）：blocked——零 importFromFile、提示恰一次', async () => {
    seedReaderTab('p-gate')
    await clickImport()
    expect(stubApi.snapshot.importFromFile).not.toHaveBeenCalled()
    expect(toastSpy).toHaveBeenCalledTimes(1)
    expect(toastSpy).toHaveBeenCalledWith('请先定稿保存，再导入快照', 'info')
  })

  it('定稿 flight 在途（真实写 IO 扣交付——[W11-T] busy）：blocked 零导入；flight 完成后不自动重试', async () => {
    // [W11-T 回炉 B1] 真实 coordinator＋SQLite 世界：写目标=真实库行种子，
    // 门扣在委托之前（release 后真实提交）
    const world = setupFinalizeIoWorld()
    world.seedCommentTarget('p-busy', { instanceId: 'i1', editRevision: 0 })
    const gate = installCommentWriteGate({ holdReply: true })
    startRealCommentWrite('p-busy', '导入门在途批注正文')
    await waitForCommentWriteHeld(gate)
    const flight = runTopicGlobalFinalize()
    await settle(2)
    await clickImport()
    expect(stubApi.snapshot.importFromFile).not.toHaveBeenCalled()
    expect(toastSpy).toHaveBeenCalledWith('请先定稿保存，再导入快照', 'info')
    gate.release()
    expect((await flight).outcome).toBe('success')
    expect(stubApi.snapshot.importFromFile).not.toHaveBeenCalled()
    expect(gate.returnedAsDelegated(), 'D 原样放回（字节对比）').toBe(true)
  })

  it('凭证有效（真实定稿成功）：verdict pass 门放行，importFromFile 恰一次', async () => {
    seedReaderTab('p-ok')
    await finalizeSuccessfully()
    await clickImport()
    expect(stubApi.snapshot.importFromFile).toHaveBeenCalledTimes(1)
  })

  it('两侧仅一侧非空（W1 past 非零、其余参与者全空）：不豁免→blocked', async () => {
    await ensureTopicHistorySession()
    installBridge(['past-unit-1'])
    resetTopicHistoryClientForTests()
    await ensureTopicHistorySession()
    await clickImport()
    expect(stubApi.snapshot.importFromFile).not.toHaveBeenCalled()
    expect(toastSpy).toHaveBeenCalledWith('请先定稿保存，再导入快照', 'info')
  })

  it('B8 旧条件仍拦：U 角标（定稿成功后新编辑）——W6 第零级不豁免', async () => {
    seedReaderTab('p-u')
    await finalizeSuccessfully()
    useReaderStore.setState((s) => ({ tabs: { ...s.tabs, 'p-u': { ...s.tabs['p-u']!, unfinalized: true } as never } }))
    await clickImport()
    expect(stubApi.snapshot.importFromFile).not.toHaveBeenCalled()
    expect(toastSpy).toHaveBeenCalledWith('请先定稿保存，再导入快照', 'info')
  })

  it('B8 旧条件仍拦：篇链待写 laneDepth>0（凭证有效也拦）', async () => {
    seedReaderTab('p-lane')
    await finalizeSuccessfully()
    let releaseLane!: () => void
    void enqueueTabTask('p-lane', () => new Promise<boolean>((resolve) => { releaseLane = () => resolve(true) }))
    await settle(2)
    await clickImport()
    expect(stubApi.snapshot.importFromFile).not.toHaveBeenCalled()
    releaseLane()
    await settle()
  })

  it('[02d] backend off 不再短路：参与者非空缺凭证→blocked 零 import、原提示恰一次', async () => {
    seedReaderTab('p-off')
    configureReaderHistoryBackend('off')
    await clickImport()
    expect(stubApi.snapshot.importFromFile).not.toHaveBeenCalled()
    expect(toastSpy).toHaveBeenCalledWith('请先定稿保存，再导入快照', 'info')
  })
})

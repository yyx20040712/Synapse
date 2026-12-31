// @vitest-environment jsdom
/**
 * [F-STRUCTGATE-01] paper-move-gate·隔离档（真实 movePaperToFolder 直驱；
 * 文件级 vi.mock 一文件一档位——HISTORY_ISOLATION_BUILD mock true＋隔离桥，
 * 常规档矩阵在 paper-move-gate.test.ts；W5 flight/显式定稿代表布置=
 * w7-snapshot-gate-isolation 同型）。
 *
 * 锁面：隔离档 W6 verdict 参与移动门——第零级空课题豁免放行（不要求凭证）；
 * 定稿凭证失配/缺失=blocked、真实定稿 flight 在途=busy，两态都拦且提示一次
 * 「请先定稿保存，再移动文献」（不用切换文案、不自动重试）；凭证有效 pass；
 * B8 旧条件（U/篇链待写）盖过第零级豁免——豁免只豁免凭证面，不豁免 B8。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import { makeApiStub, toastSpy, toastStoreSpy } from '../../utils/api-client-mock'

const stubApi = makeApiStub({
  library: { list: vi.fn() },
  folders: { list: vi.fn() },
  papers: { moveFolder: vi.fn() },
  tags: { list: vi.fn() }
})

import { movePaperToFolder } from '../../../src/renderer/features/library/paper-move'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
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
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
import { makeTab } from '../../utils/factories'
// [T6.4] 来源夹定稿起步读已核活动夹（currentRendererHistorySource）：凭证面各例按
// 本档桥的课题与会话代显式安装主图夹（真实 IO 世界另按其真实代换装）。
import { installFixtureFolder, resetFixtureFolder } from '../../utils/renderer-fixture-folder'
import { MAIN_GRAPH_ID } from '../../../src/shared/models/lineage'
import {
  closeFinalizeIoWorlds,
  installCommentWriteGate,
  setupFinalizeIoWorld,
  startRealCommentWrite,
  waitForCommentWriteHeld
} from '../../utils/w11-t-finalize-io'

const MSG = '请先定稿保存，再移动文献'
const generation = 'sg01-gate:1'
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
  // [W11-T] instanceId=真实写身份（dispatchCommentSave 隔离档 fail-closed 必需——
  // 捕获/凭证向量同源），沿其余夹具 seedReaderTab 同型种子。
  // [T6.4] 签归来源夹：定稿只收口来源夹的参与者，种子签显式带主图夹 ID
  useReaderStore.setState({
    tabs: { [paperId]: makeTab(paperId, { folderId: MAIN_GRAPH_ID, instanceId: 'i1', unfinalized }) },
    order: [paperId],
    activeId: paperId
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  stubApi.library.list.mockResolvedValue({ ok: true, data: { items: [], total: 0 } })
  stubApi.folders.list.mockResolvedValue({ ok: true, data: [] })
  stubApi.tags.list.mockResolvedValue({ ok: true, data: [] })
  stubApi.papers.moveFolder.mockResolvedValue({ ok: true, data: { ok: true } })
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
  toastSpy.mockClear()
  toastStoreSpy.mockClear()
})

afterEach(async () => {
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

describe('F-STRUCTGATE-01 移动前置保存门·隔离档（W6 verdict 复合）', () => {
  it('空课题豁免（第零级 pass）＋B8 全空：门放行，moveFolder 恰一次', async () => {
    await movePaperToFolder('p-any', 'f-1')
    expect(stubApi.papers.moveFolder).toHaveBeenCalledTimes(1)
    expect(toastSpy).not.toHaveBeenCalledWith(MSG, 'info')
  })

  it('凭证失配（旁篇使参与者非空、无凭证）：blocked——零 moveFolder、提示恰一次', async () => {
    seedReaderTab('p-side-gate')
    await movePaperToFolder('p-any', 'f-1')
    expect(stubApi.papers.moveFolder).not.toHaveBeenCalled()
    expect(toastSpy).toHaveBeenCalledTimes(1)
    expect(toastSpy).toHaveBeenCalledWith(MSG, 'info')
    expect(toastStoreSpy, 'W6 切换文案不穿透').not.toHaveBeenCalled()
  })

  it('定稿 flight 在途（真实写 IO 扣交付——[W11-T]）：零移动；flight 完成后不自动续办', async () => {
    // [W11-T 回炉 B1] 真实 coordinator＋SQLite 世界：写目标=真实库行种子，
    // 门扣在委托之前（release 后真实提交）
    const world = setupFinalizeIoWorld()
    world.seedCommentTarget('p-busy', { instanceId: 'i1', editRevision: 0 })
    const gate = installCommentWriteGate({ holdReply: true })
    startRealCommentWrite('p-busy', '移动门在途批注正文')
    await waitForCommentWriteHeld(gate)
    const flight = runTopicGlobalFinalize()
    for (let i = 0; i < 4; i += 1) await Promise.resolve()
    await movePaperToFolder('p-any', 'f-1') // 移动未开篇：busy 由旁篇在途写互斥
    expect(stubApi.papers.moveFolder).not.toHaveBeenCalled()
    expect(toastSpy).toHaveBeenCalledWith(MSG, 'info')
    gate.release()
    expect((await flight).outcome).toBe('success')
    expect(stubApi.papers.moveFolder, 'busy 解除不自动移动').not.toHaveBeenCalled()
    expect(gate.returnedAsDelegated(), 'D 原样放回（字节对比）').toBe(true)
  })

  it('凭证有效（真实定稿成功）：verdict pass 门放行，moveFolder 恰一次（移动未开篇）', async () => {
    seedReaderTab('p-ok')
    const outcome = await runTopicGlobalFinalize()
    expect(outcome.outcome).toBe('success')
    await movePaperToFolder('p-any', 'f-1')
    expect(stubApi.papers.moveFolder).toHaveBeenCalledTimes(1)
  })

  it('B8 盖过豁免：定稿成功后旁篇新编辑 U——W6 第零级不豁免 B8', async () => {
    seedReaderTab('p-side-u')
    const outcome = await runTopicGlobalFinalize()
    expect(outcome.outcome).toBe('success')
    useReaderStore.setState((s) => ({ tabs: { ...s.tabs, 'p-side-u': { ...s.tabs['p-side-u']!, unfinalized: true } as never } }))
    await movePaperToFolder('p-any', 'f-1')
    expect(stubApi.papers.moveFolder).not.toHaveBeenCalled()
    expect(toastSpy).toHaveBeenCalledWith(MSG, 'info')
  })

  it('B8 盖过豁免：凭证有效但旁篇链待写 laneDepth>0——凭证有效也拦', async () => {
    seedReaderTab('p-lane')
    const outcome = await runTopicGlobalFinalize()
    expect(outcome.outcome).toBe('success')
    let releaseLane!: () => void
    void enqueueTabTask('p-lane', () => new Promise<boolean>((resolve) => { releaseLane = () => resolve(true) }))
    for (let i = 0; i < 4; i += 1) await Promise.resolve()
    await movePaperToFolder('p-any', 'f-1')
    expect(stubApi.papers.moveFolder).not.toHaveBeenCalled()
    releaseLane()
    for (let i = 0; i < 4; i += 1) await Promise.resolve()
  })

  it('隔离档空课题两侧仅 W1 past 非空：不豁免→blocked 零移动', async () => {
    await ensureTopicHistorySession()
    installBridge(['past-unit-1'])
    resetTopicHistoryClientForTests()
    await ensureTopicHistorySession()
    await movePaperToFolder('p-any', 'f-1')
    expect(stubApi.papers.moveFolder).not.toHaveBeenCalled()
    expect(toastSpy).toHaveBeenCalledWith(MSG, 'info')
  })
})

/**
 * [T6.3/V03a 同篇先关保护·隔离档] R13：真实显式定稿成功不代替关闭——签仍开
 * （非活动/关闭中/关闭失败）移动当篇一律零 moveFolder、签实例与 order/activeId
 * 不动、提示精确一次。非活动态的第二签在定稿前入参与者向量（凭证按 paperId
 * 对账捕获向量，定稿后新增签=实例换代、凭证失效，反例失真），定稿后仅切
 * activeId。上方 F-STRUCTGATE-01 各例的仍打开/待写篇均为旁篇，与本门互不遮盖。
 */
const CLOSE_FIRST = '请先关闭该文献，再移动'

describe('T6.3 同篇先关保护·隔离档（凭证有效＋签仍开）', () => {
  it.each([
    { name: '非活动签（他篇活动）', closing: null },
    { name: '关闭中签（flushing）', closing: { phase: 'flushing', error: null } as const },
    { name: '关闭失败签（error 相）', closing: { phase: 'error', error: '总评保存失败' } as const }
  ])('同篇先关·$name：真实定稿成功后移动当篇零移动、签实例/顺序/活动项不动', async ({ closing }) => {
    seedReaderTab('p-open')
    if (closing === null) {
      // 第二签定稿前入捕获向量，定稿后只切 activeId——当篇变非活动
      useReaderStore.setState((s) => ({
        tabs: { ...s.tabs, 'p-side': makeTab('p-side', { folderId: MAIN_GRAPH_ID, instanceId: 'i2', unfinalized: false }) },
        order: [...s.order, 'p-side']
      }))
    }
    const outcome = await runTopicGlobalFinalize()
    expect(outcome.outcome, '前置：显式定稿成功（真实凭证）').toBe('success')
    if (closing === null) {
      useReaderStore.setState({ activeId: 'p-side' })
    } else {
      useReaderStore.setState((s) => ({ tabs: { ...s.tabs, 'p-open': { ...s.tabs['p-open']!, closing } as never } }))
    }
    const before = useReaderStore.getState()
    const orderBefore = [...before.order]
    const tabBefore = before.tabs['p-open']
    await movePaperToFolder('p-open', 'f-1')
    expect(stubApi.papers.moveFolder, '签在场零移动（不代关、不排队）').not.toHaveBeenCalled()
    expect(toastSpy).toHaveBeenCalledTimes(1)
    expect(toastSpy, '先关篇提示精确').toHaveBeenCalledWith(CLOSE_FIRST, 'info')
    expect(useReaderStore.getState().order, 'order 不动').toEqual(orderBefore)
    expect(useReaderStore.getState().activeId, 'activeId 不动').toBe(before.activeId)
    expect(useReaderStore.getState().tabs['p-open'], '签实例零替换').toBe(tabBefore)
  })
})

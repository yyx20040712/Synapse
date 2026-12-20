// @vitest-environment jsdom
/**
 * [F-UNDOHIST-02 W6 切片 G] switch-gate 隔离档矩阵（复审条件 C1——本文件锁
 * HISTORY_ISOLATION_BUILD=true＋桥桩＋backend=reader 三要素；常规档矩阵在
 * switch-gate.test.ts，文件级 vi.mock 一文件一档位）。
 *
 * 锁面（计划 §1 验收）：无凭证→blocked；定稿 flight 在途→busy（真实 flight——
 * [W11-T] 真实写 IO 扣交付（w11-t-finalize-io），非 mock 注入）；凭证+向量匹配→pass；定稿成功后
 * 新编辑（editRevision 前进/实例换代/新增 tab/投影版本前进）→blocked；文案三常量逐字。
 *
 * 面划分（约束取舍）：topicSwitchGateVerdict 是结构写保留的保守判据
 * （structural-write-gate 消费）——凭证/实例/修订/投影版本/新增参与者/changed/
 * 双侧单侧/五类参与者全部只在结构面判定。真实导航不消费凭证与 changed：仅凭
 * 旧凭证、changed 或修订前进不等于真实导航有工作，其拦截面=真实入口按真实工作
 * 事实判定——本件「W6a 面（行）」「W6b 面（picker）」（真实本地待写前提）与
 * 「busy 优先于 blocked」（行/picker/进门三入口，零工作查询）承接原守卫的
 * 提示/豁免观察；真实入口的空豁免放行在 switch-gate.test.ts「空豁免」例，
 * 修订前进/灰点不拦在 folder-navigation-work.test.tsx「只读旧标签和单独灰点不拦
 * 导航，结构写仍受原保护」，凭证在手不自动放行有工作导航在
 * app-shell-workspace-flush.test.tsx 前段「旧凭证（真实定稿收口）后手注新在途
 * 仍拦」。W1 两侧的本件负例只锁豁免谓词的本地投影读面；主端历史事实（hasHistory/
 * hasRecoverableRemount——主端 past/可恢复资格）的真实覆盖在
 * folder-navigation-work.test.tsx「%s 单独在场就地取消，不修改查询、选中、历史或
 * 发选择」与 folder-verdict.test.ts 判定单元矩阵。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import { makeApiStub, toastStoreSpy } from '../../utils/api-client-mock'
makeApiStub({})
import { makeTab } from '../../utils/factories'

import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
import { setNoteDraftPending } from '../../../src/renderer/features/lineage/lineage-note-draft'
import { registerTopicFinalizeIntent } from '../../../src/renderer/shared/history/topic-finalize-intent-registry'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import {
  configureReaderHistoryBackend,
  setReaderHistoryWorkspaceId
} from '../../../src/renderer/shared/history/reader-history-backend'
import {
  topicHistoryResponseSchema,
  topicHistorySnapshotSchema
} from '../../../src/shared/history/topic-isolation-surface'
import type { TopicHistoryRequest } from '../../../src/shared/history/topic-contract'
import { fixtureSource } from '../../utils/history-folder-fixture'
// [T6.4] 来源夹定稿起步读已核活动夹（currentRendererHistorySource）：隔离档凭证
// 面各例按本档桥的课题与会话代显式安装主图夹（真实 IO 世界另按其真实代换装）。
import { installFixtureFolder, resetFixtureFolder } from '../../utils/renderer-fixture-folder'
import { MAIN_GRAPH_ID } from '../../../src/shared/models/lineage'
import {
  peekTopicHistorySession,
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
import {
  TOPIC_SWITCH_FINALIZE_BUSY,
  TOPIC_SWITCH_FINALIZE_REQUIRED,
  TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH,
  topicSwitchGateVerdict
} from '../../../src/renderer/app/topic-finalize/switch-gate'
import { cancelFolderNavigation, requestFolderNavigation } from '../../../src/renderer/app/folder-navigation'
import { blockWorkspaceEntry } from '../../../src/renderer/app/workspace-entry'
import { CLEAN_FOLDER_WORK } from './local-entry-fixture'
import { OTHER, SOURCE, setupEntryWorld } from './w6-entry-world'

const generation = 'w6-switch-gate:1'
let submittedRequests: Array<{ generation: string; request: TopicHistoryRequest }> = []
let bridgeVersion = 0

function snapshotOf(version: number) {
  return topicHistorySnapshotSchema.parse({
    status: 'active', generation, version, past: [], future: [],
    currentGeneration: generation, currentVersion: version
  })
}

function committedResponse(req: { request: TopicHistoryRequest }, committedVersion: number) {
  return topicHistoryResponseSchema.parse({
    generation, requestId: req.request.requestId, status: 'committed', committedVersion,
    currentGeneration: generation, currentVersion: committedVersion
  })
}

function installBridge(): void {
  bridgeVersion = 0
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true as const, data: { workspaceId: 'default', acknowledgedRequestId: 0, snapshot: snapshotOf(bridgeVersion) } }),
    submit: async (req: { generation: string; request: TopicHistoryRequest }) => {
      submittedRequests.push(req)
      bridgeVersion += 1
      return { ok: true as const, data: committedResponse(req, bridgeVersion) }
    },
    snapshot: async () => ({ ok: true as const, data: snapshotOf(bridgeVersion) }),
    acknowledge: async () => ({ ok: true as const, data: { ok: true } }),
    cancel: async () => ({ ok: true as const, data: { generation, requestId: 1, status: 'cancelled' as const, currentGeneration: generation, currentVersion: 0 } })
  } as unknown as NonNullable<typeof window.apiHistoryIsolation>
}

function seedReaderTab(paperId: string): void {
  // [T6.4] 签归来源夹：定稿只收口来源夹的参与者，种子签显式带主图夹 ID
  useReaderStore.setState((s) => ({
    tabs: { ...s.tabs, [paperId]: makeTab(paperId, { folderId: MAIN_GRAPH_ID, instanceId: 'i1', editRevision: 0, unfinalized: true } as never) },
    order: [...s.order, paperId],
    activeId: paperId
  }))
}

/** 真实定稿成功（建立凭证）——隔离档唯一凭证来源=runTopicGlobalFinalize 单飞 */
async function finalizeSuccessfully(): Promise<void> {
  const outcome = await runTopicGlobalFinalize()
  expect(outcome.outcome).toBe('success')
}

/**
 * [W11-T 回炉 B1] 真实 flight 在途（真实 coordinator＋SQLite 世界）：在 paperId
 * 上发起一笔真实批注 comment 写（真实库行种子——生产写链走真实世界桥），门扣在
 * 委托之前——release 后继续调真实 coordinator.submit（真实库事务时点）——
 * settleParticipants 停在该笔 IO 上（laneDrain 等待）。返回释放句柄；release 后
 * 真实提交落定、原结果原样放回、flight 落定。
 */
async function holdRealFlushWrite(paperId: string): Promise<{ release(): void; returnedAsDelegated(): boolean }> {
  const world = setupFinalizeIoWorld()
  world.seedCommentTarget(paperId, { instanceId: 'i1', editRevision: 0, unfinalized: true })
  const gate = installCommentWriteGate({ holdReply: true })
  startRealCommentWrite(paperId, 'W6 在途批注正文')
  await waitForCommentWriteHeld(gate)
  return { release: () => gate.release(), returnedAsDelegated: () => gate.returnedAsDelegated() }
}

beforeEach(() => {
  vi.clearAllMocks()
  submittedRequests = []
  resetTabLanes()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  useNotesStore.getState().resetEditStateForTests()
  resetLineageSessionsForTests()
  setNoteDraftPending(false)
  resetTopicHistoryClientForTests()
  resetTopicFinalizeIntentsForTests()
  resetTopicFinalizeCoordinatorForTests()
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('default')
  installBridge()
  installFixtureFolder('default', generation)
  toastStoreSpy.mockClear()
})

afterEach(() => {
  cancelFolderNavigation()
  closeFinalizeIoWorlds()
  resetFixtureFolder()
  resetLineageSessionsForTests()
  setNoteDraftPending(false)
  resetTopicHistoryClientForTests()
  resetTopicFinalizeIntentsForTests()
  resetTopicFinalizeCoordinatorForTests()
  configureReaderHistoryBackend('off')
  delete window.apiHistoryIsolation
})

describe('W6 隔离档 verdict 矩阵', () => {
  it('无凭证（隔离档 mock=true 但未定稿——课题有 reader tab 参与者非空）：verdict=blocked', () => {
    // 裁决 13：blocked 判定前提=课题有可定稿对象（空课题走第零级豁免直 pass）。
    // verdict=结构写保留的保守判据；无凭证不构成真实导航的工作——真实入口按真实
    // 工作事实判定（拦截与提示面见本件「W6a 面（行）」「W6b 面（picker）」
    // 「busy 优先于 blocked」），不因缺凭证拦截、也不因缺凭证放行有工作的导航。
    seedReaderTab('p-blk0')
    expect(topicSwitchGateVerdict()).toBe('blocked')
    expect(toastStoreSpy, 'verdict 纯谓词零 toast').not.toHaveBeenCalled()
  })

  it('定稿 flight 在途（真实写 IO 扣交付——[W11-T]）：verdict=busy', async () => {
    seedReaderTab('p-busy')
    const gate = await holdRealFlushWrite('p-busy')
    const flight = runTopicGlobalFinalize()
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    expect(topicSwitchGateVerdict()).toBe('busy')
    gate.release()
    expect((await flight).outcome).toBe('success')
    // 原样放回（委托/返回字节对比——无任何字段补写）
    expect(gate.returnedAsDelegated(), 'D 原样放回（字节对比）').toBe(true)
  })

  it('凭证+向量匹配（真实定稿成功）：verdict=pass、零 toast', async () => {
    seedReaderTab('p-ok')
    await finalizeSuccessfully()
    expect(topicSwitchGateVerdict()).toBe('pass')
    expect(toastStoreSpy).not.toHaveBeenCalled()
    // 凭证只在结构面生效：真实导航不消费凭证——凭证在手不自动放行有工作的导航，
    // 见 app-shell-workspace-flush.test.tsx 前段「旧凭证（真实定稿收口）后手注新在途仍拦」
  })

  it('定稿成功后 editRevision 前进（新编辑未定稿）：verdict=blocked', async () => {
    seedReaderTab('p-edit')
    await finalizeSuccessfully()
    useReaderStore.setState((s) => ({ tabs: { ...s.tabs, 'p-edit': { ...s.tabs['p-edit']!, editRevision: 1, unfinalized: true } as never } }))
    expect(topicSwitchGateVerdict()).toBe('blocked')
    // 修订前进只在结构面判拦；仅凭修订/灰点不拦真实导航——
    // folder-navigation-work.test.tsx「只读旧标签和单独灰点不拦导航，结构写仍受原保护」
  })

  it('定稿成功后实例换代（instanceId 变）：blocked', async () => {
    seedReaderTab('p-inst')
    await finalizeSuccessfully()
    useReaderStore.setState((s) => ({ tabs: { ...s.tabs, 'p-inst': { ...s.tabs['p-inst']!, instanceId: 'i2' } as never } }))
    expect(topicSwitchGateVerdict()).toBe('blocked')
  })

  it('定稿成功后新增 tab（捕获无此篇）：blocked', async () => {
    seedReaderTab('p-base')
    await finalizeSuccessfully()
    seedReaderTab('p-new')
    expect(topicSwitchGateVerdict()).toBe('blocked')
  })

  it('定稿成功后投影版本前进（后续 W1 正向提交经桥观察）：blocked', async () => {
    seedReaderTab('p-fwd')
    await finalizeSuccessfully()
    const bridge = window.apiHistoryIsolation!
    const forwardRequest: TopicHistoryRequest = {
      requestId: 2,
      // [T6.3-B] strict 顶层来源与实例按本件夹具固定（实例=i1、主图夹、代=generation）
      originInstance: 'i1',
      source: fixtureSource('default', generation, MAIN_GRAPH_ID),
      unit: {
        unitId: 'fwd-w6', domain: 'reader', scopeId: ['p-fwd'], command: 'annotation-create',
        forward: { kind: 'annotation-create', workspaceId: 'default', paperId: 'p-fwd', input: {} },
        inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
      }
    }
    const { observeAndRefresh, peekTopicHistorySession } = await import(
      '../../../src/renderer/shared/history/topic-history-client'
    )
    const session = peekTopicHistorySession()
    if (session === null) throw new Error('会话未绑定')
    const submitted = await bridge.submit({ generation, request: forwardRequest })
    if (!submitted.ok) throw new Error('正向提交失败')
    const response = topicHistoryResponseSchema.parse(submitted.data)
    await observeAndRefresh(session, response)
    expect(topicSwitchGateVerdict()).toBe('blocked')
  })
})

describe('W6 隔离档真实入口（工作前提=真实本地待写——已核 C 经 w6-entry-world 显式装配）', () => {
  it('W6a 面（行）：本地在途+异夹拒绝，REQUIRED 恰一次；同值行豁免零提示（零来源查询）', async () => {
    seedReaderTab('p-w6a')
    // 仅凭旧凭证不等于真实导航有工作——工作前提=真实本地待写
    // （tab dirty=pending-writes 单源待写面），隔离档「参与者非空」前提工作化保留
    useReaderStore.getState().markTabDirty('p-w6a')
    const { folderWork } = setupEntryWorld(CLEAN_FOLDER_WORK)
    expect(await requestFolderNavigation({ kind: 'row', targetFolderId: OTHER })).toBe('blocked')
    expect(folderWork, '本地在途即判：零来源查询').not.toHaveBeenCalled()
    expect(toastStoreSpy).toHaveBeenCalledTimes(1)
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED, 'info')
    expect(await requestFolderNavigation({ kind: 'row', targetFolderId: SOURCE })).toBe('entered')
    expect(toastStoreSpy, '同值豁免零新 toast（F3 豁免证词用隔离档用例）').toHaveBeenCalledTimes(1)
  })

  it('W6b 面（picker）：本地在途+异图拒绝，GRAPH 文案恰一次（与 W6a 逐字有别）；同图重选豁免走原 reselect', async () => {
    seedReaderTab('p-w6b')
    useReaderStore.getState().markTabDirty('p-w6b')
    const { folderWork } = setupEntryWorld(CLEAN_FOLDER_WORK)
    const reselect = vi.fn()
    expect(await requestFolderNavigation({ kind: 'picker', targetFolderId: OTHER, reselect })).toBe('blocked')
    expect(folderWork, '本地在途即判：零来源查询').not.toHaveBeenCalled()
    expect(toastStoreSpy).toHaveBeenCalledTimes(1)
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH, 'info')
    expect(TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH).not.toBe(TOPIC_SWITCH_FINALIZE_REQUIRED)
    expect(await requestFolderNavigation({ kind: 'picker', targetFolderId: SOURCE, reselect })).toBe('entered')
    expect(reselect, '同图豁免=原回调').toHaveBeenCalledTimes(1)
    expect(toastStoreSpy, '同图豁免零新 toast').toHaveBeenCalledTimes(1)
  })

  it('busy 优先于 blocked（真实写 IO 扣交付的在途 flight——行/picker/进门三入口均 busy 文案且零工作查询）', async () => {
    seedReaderTab('p-prio')
    const { folderWork } = setupEntryWorld(CLEAN_FOLDER_WORK)
    const gate = await holdRealFlushWrite('p-prio')
    const flight = runTopicGlobalFinalize()
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    try {
      expect(await requestFolderNavigation({ kind: 'row', targetFolderId: OTHER })).toBe('blocked')
      expect(await requestFolderNavigation({ kind: 'picker', targetFolderId: OTHER, reselect: () => undefined })).toBe('blocked')
      expect(await blockWorkspaceEntry(OTHER)).toBe(true)
      expect(folderWork, 'busy 先于工作查询：三入口零来源查询').not.toHaveBeenCalled()
      expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_BUSY, 'info')
      expect(toastStoreSpy, '三入口恰三次提示且全为 busy 文案').toHaveBeenCalledTimes(3)
      expect(toastStoreSpy).not.toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED, 'info')
      expect(toastStoreSpy).not.toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH, 'info')
    } finally {
      // finally 释放扣住的写：任一断言失败也不泄漏在途写（flight 落定）
      gate.release()
    }
    expect((await flight).outcome).toBe('success')
    expect(gate.returnedAsDelegated(), 'D 原样放回（字节对比）').toBe(true)
  })

  it('文案三常量逐字断言（裁决书已决 3）', () => {
    expect(TOPIC_SWITCH_FINALIZE_REQUIRED).toBe('请先在文献库、阅读器或脉络图定稿当前文件夹，再切换')
    expect(TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH).toBe('请先定稿当前文件夹，再切换')
    expect(TOPIC_SWITCH_FINALIZE_BUSY).toBe('定稿进行中，请稍候')
  })
})

describe('W6 裁决 13：空课题豁免（verdict 第零级——无任何可定稿对象直接 pass）', () => {
  it('全空正例：零 reader tab/零总评待写/零脉络会话/零悬浮草稿/零在途意图/W1 两侧零单元→pass（无凭证放行、零 toast）', () => {
    // beforeEach 缺省=全新空课题形态（桥在场、隔离档激活）。
    // 真实入口的空豁免放行（五类全空+来源净→异夹放行、零拦截提示）另见
    // switch-gate.test.ts「空豁免：五类全空+来源净（无凭证）真实异夹放行」例
    expect(topicSwitchGateVerdict()).toBe('pass')
    expect(toastStoreSpy, '全空形态零提示').not.toHaveBeenCalled()
  })

  it('五类非空负例各一：任一参与者非空即拦（无凭证 blocked）', () => {
    // ① reader tab 非空
    seedReaderTab('p-cls1')
    expect(topicSwitchGateVerdict(), '①reader tab 非空即拦').toBe('blocked')
    useReaderStore.setState({ tabs: {}, order: [], activeId: null })
    // ② 总评写链非空（notes pending）
    useNotesStore.getState().edit('p-note', { contentMd: '待写总评' })
    expect(useNotesStore.getState().noteByPaper['p-note']?.pending, '前提：notes pending 在场').toBe(true)
    expect(topicSwitchGateVerdict(), '②总评写链非空即拦').toBe('blocked')
    useNotesStore.getState().resetEditStateForTests()
    // ③ 脉络会话按内容/待写承载判（真机启动物化空 __main__ 不算——头注）：
    //    空会话不拦（真机常态），有内容/待写/未定稿标记才拦
    lineageRegistry.ensure('g-cls3-empty')
    expect(topicSwitchGateVerdict(), '③空物化会话不构成可定稿对象（豁免保持）').toBe('pass')
    const entry = lineageRegistry.ensure('g-cls3')
    entry.data.unfinalized = true
    expect(topicSwitchGateVerdict(), '③U（未定稿标记）非空即拦').toBe('blocked')
    entry.data.unfinalized = false
    expect(topicSwitchGateVerdict(), '③U 清除回归豁免').toBe('pass')
    // ③Q（待写队列）非空即拦（审核 F3——第③类空/内容/Q/F/U 分开锁定）
    entry.data.queue = [{ kind: 'remove-edge', id: 'e-cls3' }]
    expect(topicSwitchGateVerdict(), '③Q 非空即拦').toBe('blocked')
    entry.data.queue = []
    // ③图内容非空即拦
    entry.data.nodes = [{
      id: 'n-cls3', paperId: 'p-cls3', title: '内容节点', year: 2026, month: 1, slot: 0,
      folderId: 'g-cls3', x: 1, y: 1, createdAt: 't', updatedAt: 't'
    }]
    expect(topicSwitchGateVerdict(), '③图内容非空即拦').toBe('blocked')
    entry.data.nodes = []
    // ③F（在途写）非空即拦
    entry.data.inflight = { kind: 'write' as const }
    expect(topicSwitchGateVerdict(), '③F 非空即拦').toBe('blocked')
    entry.data.inflight = null
    expect(topicSwitchGateVerdict(), '③F 清除回归豁免').toBe('pass')
    resetLineageSessionsForTests()
    // ④ 悬浮笔记草稿非空
    setNoteDraftPending(true)
    expect(topicSwitchGateVerdict(), '④悬浮草稿非空即拦').toBe('blocked')
    setNoteDraftPending(false)
    // ⑤ 在途历史意图非空
    const intent = registerTopicFinalizeIntent({ requestId: 901, generation })
    expect(topicSwitchGateVerdict(), '⑤在途意图非空即拦').toBe('blocked')
    intent.settle()
    expect(topicSwitchGateVerdict(), '意图落定后回归豁免判定').toBe('pass')
    expect(toastStoreSpy).not.toHaveBeenCalled()
  })

  it('W1 两侧有有效单元（无凭证）：不豁免——blocked', async () => {
    // 真实定稿建立凭证后经桥正向提交推进投影 past（W1 两侧非空）→清凭证模拟
    // 「两侧有单元但无凭证」态——第零级不命中，回落 blocked
    seedReaderTab('p-w1side')
    await finalizeSuccessfully()
    const { observeAndRefresh, peekTopicHistorySession } = await import(
      '../../../src/renderer/shared/history/topic-history-client'
    )
    const bridge = window.apiHistoryIsolation!
    const forwardRequest: TopicHistoryRequest = {
      requestId: 2,
      originInstance: 'i1',
      source: fixtureSource('default', generation, MAIN_GRAPH_ID),
      unit: {
        unitId: 'fwd-empty', domain: 'reader', scopeId: ['p-w1side'], command: 'annotation-create',
        forward: { kind: 'annotation-create', workspaceId: 'default', paperId: 'p-w1side', input: {} },
        inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
      }
    }
    const session = peekTopicHistorySession()
    if (session === null) throw new Error('会话未绑定')
    const submitted = await bridge.submit({ generation, request: forwardRequest })
    if (!submitted.ok) throw new Error('正向提交失败')
    await observeAndRefresh(session, topicHistoryResponseSchema.parse(submitted.data))
    // 新编辑使凭证失配（blocked 径）——但课题非空（tab+W1 past）与豁免无关
    useReaderStore.setState((s) => ({ tabs: { ...s.tabs, 'p-w1side': { ...s.tabs['p-w1side']!, editRevision: 1, unfinalized: true } as never } }))
    expect(topicSwitchGateVerdict()).toBe('blocked')
  })
})

describe('W6 裁决 13/F3：W1 单侧锚（五类全空时任一侧有有效单元不豁免）', () => {
  /** 绑定 W1 会话（不经定稿——凭证保持缺席；会话绑定后投影可注入单侧单元） */
  async function bindW1Session(): Promise<void> {
    const { ensureTopicHistorySession } = await import(
      '../../../src/renderer/shared/history/topic-history-client'
    )
    await ensureTopicHistorySession()
  }

  /** 向已绑定会话投影注入仅 past / 仅 future 非空的权威快照（单元形状按 surface 合约） */
  function refreshProjectionSides(pastCount: number, futureCount: number): void {
    const session = peekTopicHistorySession()
    if (session === null) throw new Error('W1 会话未绑定')
    const unit = {
      unitId: 'w6-w1-side',
      domain: 'reader' as const,
      scopeId: ['p-w1side'],
      command: 'annotation-create',
      forward: { kind: 'annotation-create', workspaceId: 'default', paperId: 'p-w1side' },
      inverse: { undo: {}, redo: {} }
    }
    session.projection.refresh(
      topicHistorySnapshotSchema.parse({
        status: 'active',
        generation,
        version: pastCount + futureCount,
        past: Array.from({ length: pastCount }, (_, i) => ({ ...unit, unitId: `w6-past-${i}` })),
        future: Array.from({ length: futureCount }, (_, i) => ({ ...unit, unitId: `w6-future-${i}` })),
        currentGeneration: generation,
        currentVersion: pastCount + futureCount
      })
    )
  }

  it('五类全空＋W1 仅 past 非空：verdict=blocked（零凭证前提）', async () => {
    await bindW1Session()
    refreshProjectionSides(1, 0)
    expect(topicSwitchGateVerdict(), 'W1 past 单侧非空不豁免').toBe('blocked')
    expect(toastStoreSpy, 'verdict 纯谓词零 toast').not.toHaveBeenCalled()
  })

  it('五类全空＋W1 仅 future 非空：verdict=blocked（零凭证）', async () => {
    await bindW1Session()
    refreshProjectionSides(0, 1)
    expect(topicSwitchGateVerdict(), 'W1 future 单侧非空不豁免').toBe('blocked')
    expect(toastStoreSpy, 'verdict 纯谓词零 toast').not.toHaveBeenCalled()
  })
})

describe('W6 裁决 14②：保存期间编辑与保存后编辑分开验证（三态各自断言）', () => {
  it('flight 在途 verdict=busy→释放后 changed（保存期间新编辑）→用户重试 verdict=blocked——真实写 IO 扣交付', async () => {
    seedReaderTab('p-tri')
    const gate = await holdRealFlushWrite('p-tri')
    const flight = runTopicGlobalFinalize()
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    // ① 保存期间（flight 在途）：verdict=busy（busy 提示面=真实入口三入口例，见
    // 本件「busy 优先于 blocked」——行/picker/进门均 busy 文案且零工作查询）
    expect(topicSwitchGateVerdict()).toBe('busy')
    // ② 保存期间的新编辑（修订前进）→释放→changed（凭证不建档）
    useReaderStore.setState((s) => ({ tabs: { ...s.tabs, 'p-tri': { ...s.tabs['p-tri']!, editRevision: 1, unfinalized: true } as never } }))
    gate.release()
    expect((await flight).outcome).toBe('changed')
    // ③ 释放后用户重试：verdict=blocked（凭证未建立——结构面保留）；changed/旧凭证
    // 不构成真实导航的工作，不拦真实入口——folder-navigation-work.test.tsx
    // 「只读旧标签和单独灰点不拦导航，结构写仍受原保护」
    expect(topicSwitchGateVerdict()).toBe('blocked')
  })
})

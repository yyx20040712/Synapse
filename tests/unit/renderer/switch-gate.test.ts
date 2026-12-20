// @vitest-environment jsdom
/**
 * [F-UNDOHIST-02 W6 切片 G] switch-gate 判定矩阵（W12-E2 02d：档位短路退役——
 * verdict 按现态单点判定，无桥/坏桥不直通；隔离档孪生矩阵在
 * switch-gate-isolation.test.ts）。
 *
 * 锁面：第零级空课题豁免（W5 参与面五类全空 ∧ W1 两侧零单元→pass，不要求桥与
 * 凭证）；参与者非空（lineage 会话图内容承载）缺凭证→blocked——桥缺席/在场均
 * 不直通；三守卫文案常量原样。纯同步只读：verdict 不触传输（零 start/snapshot
 * 面可达）。
 *
 * 面划分（约束取舍）：topicSwitchGateVerdict 只供结构写保守判据（structural-
 * write-gate 消费）——真实导航行/选图/卡走 requestFolderNavigation 或
 * blockWorkspaceEntry，按真实工作事实判定，不消费凭证与 changed。本件的入口
 * 矩阵锁真实入口的 W6 门面：同值行/同图豁免、异值拒绝、精确提示恰一次、空豁免
 * 与未核负例；已核 C 与工作事实按 w6-entry-world 显式装配——事实由世界声明，
 * 不按期望返回值设置历史。行/选图与结构写对照的强证明另见 folder-entry-matrix
 * .test.ts（同版，本件为其 W6 门面互补矩阵）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub, toastStoreSpy } from '../../utils/api-client-mock'
makeApiStub({})

import {
  TOPIC_SWITCH_FINALIZE_BUSY,
  TOPIC_SWITCH_FINALIZE_REQUIRED,
  TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH,
  topicSwitchGateVerdict
} from '../../../src/renderer/app/topic-finalize/switch-gate'
import { cancelFolderNavigation, requestFolderNavigation } from '../../../src/renderer/app/folder-navigation'
import { blockWorkspaceEntry } from '../../../src/renderer/app/workspace-entry'
import { useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { CLEAN_FOLDER_WORK } from './local-entry-fixture'
import { OTHER, SOURCE, setupEntryWorld, WITH_HISTORY } from './w6-entry-world'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'

beforeEach(() => {
  toastStoreSpy.mockClear()
  resetLineageSessionsForTests()
})

afterEach(() => {
  vi.clearAllMocks()
  cancelFolderNavigation()
  resetLineageSessionsForTests()
})

/** 参与者非空最小形态：registry 会话带图内容（可定稿承载——topic-work-empty ③） */
function seedContentSession(): void {
  const entry = lineageRegistry.ensure('f-content')
  entry.data.nodes = [{ id: 'n1', paperId: 'p', title: '图卡', year: 2026, month: 1, slot: 0, folderId: 'f-content', x: 0, y: 0, createdAt: '', updatedAt: '' }]
  lineageRegistry.activate('f-content')
}

describe('W6 verdict 按现态判定（02d 去短路——缺桥不直通；结构写单点保留）', () => {
  it('全空裸 jsdom（无桥无参与者）：第零级空课题豁免 pass（不要求桥与凭证）', () => {
    expect(window.apiHistoryIsolation).toBeUndefined()
    expect(topicSwitchGateVerdict()).toBe('pass')
  })

  it('参与者非空且无凭证：无桥亦 blocked（不能直通）', () => {
    seedContentSession()
    expect(topicSwitchGateVerdict()).toBe('blocked')
  })

  it('桥在场（backend=reader）仍按现态：非空缺凭证 blocked；清空后全空豁免 pass', async () => {
    const { configureReaderHistoryBackend } = await import(
      '../../../src/renderer/shared/history/reader-history-backend'
    )
    window.apiHistoryIsolation = {
      start: async () => ({ ok: true as const, data: { workspaceId: 'default', snapshot: null as never } })
    } as unknown as NonNullable<typeof window.apiHistoryIsolation>
    configureReaderHistoryBackend('reader')
    try {
      seedContentSession()
      expect(topicSwitchGateVerdict()).toBe('blocked')
      resetLineageSessionsForTests()
      expect(topicSwitchGateVerdict()).toBe('pass') // 全空豁免不要求凭证
    } finally {
      configureReaderHistoryBackend('off')
      delete window.apiHistoryIsolation
    }
  })
})

describe('W6 真实入口（行/选图/卡的 W6 门面——已核 C 经 w6-entry-world 显式装配）', () => {
  it('行：异夹+来源有历史拒绝，REQUIRED 恰一次；同值行豁免直入（零新查询零新提示）', async () => {
    const { folderWork, folderContext, ctx } = setupEntryWorld(WITH_HISTORY)
    expect(await requestFolderNavigation({ kind: 'row', targetFolderId: OTHER })).toBe('blocked')
    expect(toastStoreSpy).toHaveBeenCalledTimes(1)
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED, 'info')
    expect(folderWork.mock.calls).toEqual([[{ expected: ctx, target: { targetFolderId: OTHER } }]])
    expect(folderContext, '拒绝在 select 提交前').not.toHaveBeenCalled()
    expect(useLibraryStore.getState().ctx).toEqual(ctx)
    expect(await requestFolderNavigation({ kind: 'row', targetFolderId: SOURCE })).toBe('entered')
    expect(folderWork.mock.calls, '同值豁免：零新来源查询').toHaveLength(1)
    expect(toastStoreSpy, '同值豁免：零新 toast').toHaveBeenCalledTimes(1)
  })

  it('选图（picker）：异 id 拒绝给 GRAPH 文案恰一次；同图重选豁免走原 reselect 回调', async () => {
    const { folderWork, ctx } = setupEntryWorld(WITH_HISTORY)
    const reselect = vi.fn()
    expect(await requestFolderNavigation({ kind: 'picker', targetFolderId: OTHER, reselect })).toBe('blocked')
    expect(toastStoreSpy).toHaveBeenCalledTimes(1)
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH, 'info')
    expect(folderWork.mock.calls).toEqual([[{ expected: ctx, target: { targetFolderId: OTHER } }]])
    expect(await requestFolderNavigation({ kind: 'picker', targetFolderId: SOURCE, reselect })).toBe('entered')
    expect(reselect, '同图豁免=原回调（nav-graph-picker 同型）').toHaveBeenCalledTimes(1)
    expect(folderWork.mock.calls, '同图豁免：零新来源查询').toHaveLength(1)
    expect(toastStoreSpy, '同图豁免：零新 toast').toHaveBeenCalledTimes(1)
  })

  it('空豁免：五类全空+来源净（无凭证）真实异夹放行——select 按完整 C 提交、零拦截提示', async () => {
    const { folderWork, folderContext, ctx } = setupEntryWorld(CLEAN_FOLDER_WORK)
    expect(await requestFolderNavigation({ kind: 'row', targetFolderId: OTHER })).toBe('entered')
    expect(folderWork.mock.calls).toEqual([[{ expected: ctx, target: { targetFolderId: OTHER } }]])
    expect(folderContext.mock.calls).toEqual([[{ kind: 'select', expected: ctx, targetFolderId: OTHER }]])
    expect(useLibraryStore.getState().ctx?.folderId, '放行终态=已核范围换装').toBe(OTHER)
    expect(toastStoreSpy, '空豁免零拦截提示').not.toHaveBeenCalled()
  })

  it('W6c 真进入门：来源有历史拦在确认之前（恰一次来源查询、无 target）；来源净放行', async () => {
    const { folderWork, ctx } = setupEntryWorld(WITH_HISTORY)
    expect(await blockWorkspaceEntry('other')).toBe(true)
    expect(folderWork.mock.calls).toEqual([[{ expected: ctx }]])
    expect(toastStoreSpy).toHaveBeenCalledTimes(1)
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED, 'info')
    setupEntryWorld(CLEAN_FOLDER_WORK)
    expect(await blockWorkspaceEntry('other')).toBe(false)
    expect(toastStoreSpy, '净来源零新提示').toHaveBeenCalledTimes(1)
  })

  it('未核负例：未核来源两入口都拦——不查来源；导航侧零提示，进门侧给重核提示', async () => {
    const { folderWork } = setupEntryWorld(WITH_HISTORY)
    useLibraryStore.getState().beginContextVerify()
    expect(await requestFolderNavigation({ kind: 'row', targetFolderId: OTHER })).toBe('blocked')
    expect(folderWork, '未核不查来源').not.toHaveBeenCalled()
    expect(toastStoreSpy, '导航侧未核静默拦').not.toHaveBeenCalled()
    expect(await blockWorkspaceEntry(OTHER)).toBe(true)
    expect(folderWork, '进门侧未核同样不查来源').not.toHaveBeenCalled()
    expect(toastStoreSpy).toHaveBeenCalledTimes(1)
    expect(toastStoreSpy).toHaveBeenCalledWith('当前文件夹尚未核实，请先重新核实', 'error')
  })
})

describe('W6 文案三常量（界面裁决原文逐字——裁决书已决 3；busy 出口内分流的数据面互异保留）', () => {
  it('W6a/W6c 与 W6b 文案有别；busy 三面共用且与 REQUIRED 族互异', () => {
    expect(TOPIC_SWITCH_FINALIZE_REQUIRED).toBe('请先在文献库、阅读器或脉络图定稿当前文件夹，再切换')
    expect(TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH).toBe('请先定稿当前文件夹，再切换')
    expect(TOPIC_SWITCH_FINALIZE_BUSY).toBe('定稿进行中，请稍候')
    expect(TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH).not.toBe(TOPIC_SWITCH_FINALIZE_REQUIRED)
    expect(TOPIC_SWITCH_FINALIZE_BUSY).not.toBe(TOPIC_SWITCH_FINALIZE_REQUIRED)
    expect(TOPIC_SWITCH_FINALIZE_BUSY).not.toBe(TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH)
  })
})

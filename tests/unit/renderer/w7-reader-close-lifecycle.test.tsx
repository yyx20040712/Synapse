// @vitest-environment jsdom
/**
 * W7d 关页生命周期——关页旅程与历史清除面（真实 TabBar/store/close-tab 状态机
 * ＋真实 W1 协调器/reader 适配器/真实作用域边界服务经隔离桥桩；夹具单源=
 * w7-close-lifecycle-fixture）。覆盖：
 * - U=0 直通关页→store 移除→单相 commit boundary（closedInstance=原实例）→
 *   旧单元双侧清除，业务行保留；
 * - U=1「是」关页提交边界恰一次；U=1「否」留页零调用（历史原样可撤）；
 * - 同篇重开：旧实例迟到意图拒绝零写（不写新会话），新实例新增→撤销可用；
 * - 无关篇历史不受边界影响（B 可撤）。
 * 收尾回调/冻结期组见 w7-reader-close-handover.test.tsx（本组按行数预算拆分）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))

import { act } from 'react'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'
import { TabBar } from '../../../src/renderer/features/reader/view/TabBar'
import { chooseCloseTabDecision } from '../../../src/renderer/features/reader/state/reader-close-tab'
import {
  setupLifecycleFixture,
  teardownLifecycleFixture,
  mountTabBar,
  closeButton,
  seedTabs,
  drain,
  createUnit,
  boundaryCalls,
  coordinator,
  repos,
  useReaderStore
} from './w7-close-lifecycle-fixture'
import {
  peekTopicHistorySession,
  prepareTopicAnnotationCreate,
  submitPreparedTopicAnnotationCreate
} from '../../../src/renderer/shared/history/topic-history-client'
// [W11-T] W2 受控对象退役：undo 经 H=runGlobalHistorySurface（真实钮/键同一
// 生产入场槽）。关页/重开实例的真实身份门由命令入口自身承载（原指名调用旁路
// 的 sourceInstance/现时实例核对现由 runGlobalHistory 核对——强度不降）。
import { runGlobalHistorySurface, resetGlobalHistorySurfaceForTests } from '../../../src/renderer/app/topic-history/global-history-surface'
import { resetGlobalHistoryCommandForTests } from '../../../src/renderer/app/topic-history/global-history-command'
import { resetReaderReverseForTests } from '../../../src/renderer/features/reader/state/topic-reader-reverse'

// notes 桩（本文件本地注册——api-client-mock 契约：先工厂后被测模块）
const mocks = vi.hoisted(() => ({
  notesGet: vi.fn(),
  notesSave: vi.fn()
}))
makeApiStub({ notes: { get: mocks.notesGet, save: mocks.notesSave } })
void mocks

async function boundGeneration(): Promise<string> {
  const generation = peekTopicHistorySession()?.generation
  if (generation === undefined) throw new Error('会话未绑定')
  return generation
}

beforeEach(async () => setupLifecycleFixture({ notesGet: mocks.notesGet, notesSave: mocks.notesSave }))
afterEach(() => {
  resetReaderReverseForTests()
  resetGlobalHistorySurfaceForTests()
  resetGlobalHistoryCommandForTests()
  teardownLifecycleFixture()
})

describe('W7d 关页生命周期（reader 域作用 scope 过期）', () => {
  it('U=0 直通：store 移除→boundary commit（closedInstance=原实例）→旧单元双侧清除，业务行保留', async () => {
    await createUnit('p-1', 'inst-A')
    seedTabs()
    mountTabBar(() => <TabBar />)
    const generation = await boundGeneration()
    await act(async () => {
      closeButton('p-1')?.click()
      await drain()
    })
    expect(useReaderStore.getState().tabs['p-1']).toBeUndefined()
    expect(useReaderStore.getState().tabs['p-2']).toBeDefined()
    expect(boundaryCalls).toEqual([{ scopeId: 'p-1', closedInstance: 'inst-A', generation }])
    const snapshot = coordinator.getSnapshot(generation)
    expect(snapshot.past.filter((unit) => unit.scopeId[0] === 'p-1')).toHaveLength(0)
    expect(snapshot.future).toHaveLength(0)
    // scope 过期≠业务行删除：库行保留
    expect(repos.annotations.listByPaper('p-1')).toHaveLength(1)
  })

  it('U=1「是」：二选确认后关闭并提交边界恰一次', async () => {
    await createUnit('p-1', 'inst-A')
    seedTabs({ 'p-1': { unfinalized: true } })
    mountTabBar(() => <TabBar />)
    await act(async () => {
      closeButton('p-1')?.click()
      await drain()
    })
    expect(useReaderStore.getState().tabs['p-1']?.closing?.phase).toBe('confirm')
    await act(async () => {
      chooseCloseTabDecision('p-1', true)
      await drain()
    })
    expect(useReaderStore.getState().tabs['p-1']).toBeUndefined()
    expect(boundaryCalls).toEqual([{ scopeId: 'p-1', closedInstance: 'inst-A', generation: expect.any(String) }])
  })

  it('U=1「否」留页：零 boundary 调用，历史原样可撤', async () => {
    await createUnit('p-1', 'inst-A')
    seedTabs({ 'p-1': { unfinalized: true } })
    mountTabBar(() => <TabBar />)
    const generation = await boundGeneration()
    await act(async () => {
      closeButton('p-1')?.click()
      await drain()
    })
    await act(async () => {
      chooseCloseTabDecision('p-1', false)
      await drain()
    })
    expect(useReaderStore.getState().tabs['p-1']).toBeDefined()
    expect(boundaryCalls).toEqual([])
    expect(coordinator.getSnapshot(generation).past).toHaveLength(1)
    const undone = await runGlobalHistorySurface('undo')
    expect(undone).toBe(true)
  })

  it('同篇重开：旧实例迟到意图拒绝零写；新实例新增→撤销可用', async () => {
    await createUnit('p-1', 'inst-A')
    seedTabs()
    mountTabBar(() => <TabBar />)
    await act(async () => {
      closeButton('p-1')?.click()
      await drain()
    })
    expect(useReaderStore.getState().tabs['p-1']).toBeUndefined()
    // 重开同篇=全新实例
    useReaderStore.setState({
      tabs: { ...useReaderStore.getState().tabs, 'p-1': makeTab('p-1', { instanceId: 'inst-A2' }) },
      order: ['p-2', 'p-1'],
      activeId: 'p-1'
    })
    const rowsBefore = repos.annotations.listByPaper('p-1').length
    // 旧实例迟到正向意图：截止集拒绝、零写（不写新会话）
    const latePrepared = await prepareTopicAnnotationCreate({
      workspaceId: 'default',
      paperId: 'p-1',
      originInstance: 'inst-A',
      annotation: {
        page: 0, kind: 'highlight', color: 'yellow', quoteText: '迟到', prefixText: '', suffixText: '',
        startOffset: 0, endOffset: 1, rects: [], comment: ''
      }
    })
    if (!latePrepared.done) throw new Error('late prepare failed')
    const lateOutcome = await submitPreparedTopicAnnotationCreate(latePrepared.prepared)
    expect(lateOutcome).toMatchObject({ done: false, reason: 'rejected' })
    expect(repos.annotations.listByPaper('p-1')).toHaveLength(rowsBefore)
    // 新实例新增→撤销可用（G/R1 放行用例）
    await createUnit('p-1', 'inst-A2')
    expect(useReaderStore.getState().tabs['p-1']?.annotations).toHaveLength(1)
    const undone = await runGlobalHistorySurface('undo')
    expect(undone).toBe(true)
    expect(useReaderStore.getState().tabs['p-1']?.annotations).toHaveLength(0)
    expect(repos.annotations.listByPaper('p-1')).toHaveLength(rowsBefore)
  })

  it('无关篇不受边界影响：关 A 后 B 的历史仍可撤', async () => {
    await createUnit('p-1', 'inst-A')
    await createUnit('p-2', 'inst-B')
    seedTabs()
    mountTabBar(() => <TabBar />)
    await act(async () => {
      closeButton('p-1')?.click()
      await drain()
    })
    expect(useReaderStore.getState().tabs['p-1']).toBeUndefined()
    const undone = await runGlobalHistorySurface('undo')
    expect(undone).toBe(true)
    expect(repos.annotations.listByPaper('p-2')).toHaveLength(0)
  })
})

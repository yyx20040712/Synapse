// @vitest-environment jsdom
/**
 * W7d 关页生命周期——关闭收尾回调与冻结期组（真实 TabBar/store/reader-close-tab
 * ＋真实 W1 协调器/真实作用域边界服务经隔离桥桩；夹具单源=
 * w7-close-lifecycle-fixture）。覆盖：
 * - flush 失败留下零调用；重试成功后关页恰一次提交；
 * - 冻结期（flush 在途）重复点击共享同一关闭流程：单次边界提交；
 * - [F6] 收尾回调异常：关闭结果保持 true＋记日志＋historyFault 锁（后续提交
 *   零调用），boolean 语义零改动。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))

import { act } from 'react'
import { makeApiStub } from '../../utils/api-client-mock'
import { TabBar } from '../../../src/renderer/features/reader/view/TabBar'
import { requestCloseTab, chooseCloseTabDecision } from '../../../src/renderer/features/reader/state/reader-close-tab'
import { commitReaderScopeClosedInstance } from '../../../src/renderer/shared/history/topic-scope-boundary'
import {
  setupLifecycleFixture,
  teardownLifecycleFixture,
  mountTabBar,
  closeButton,
  seedTabs,
  drain,
  boundaryCalls,
  noteResult,
  useReaderStore,
  useNotesStore
} from './w7-close-lifecycle-fixture'

// notes 桩（本文件本地注册——api-client-mock 契约：先工厂后被测模块）
const mocks = vi.hoisted(() => ({
  notesGet: vi.fn(),
  notesSave: vi.fn()
}))
makeApiStub({ notes: { get: mocks.notesGet, save: mocks.notesSave } })

beforeEach(async () => setupLifecycleFixture({ notesGet: mocks.notesGet, notesSave: mocks.notesSave }))
afterEach(() => teardownLifecycleFixture())

describe('W7d 关页收尾回调与冻结期', () => {
  it('flush 失败留下零调用；重试成功后关页恰一次提交', async () => {
    seedTabs()
    mocks.notesGet.mockResolvedValueOnce(noteResult('p-1', '基线'))
    await useNotesStore.getState().load('p-1')
    useNotesStore.getState().edit('p-1', { contentMd: '改动' })
    mocks.notesSave.mockRejectedValueOnce(new Error('io down'))
    mountTabBar(() => <TabBar />)
    await act(async () => {
      closeButton('p-1')?.click()
      await drain()
    })
    expect(useReaderStore.getState().tabs['p-1']?.closing?.phase).toBe('error')
    expect(boundaryCalls).toEqual([])
    await act(async () => {
      chooseCloseTabDecision('p-1', false)
      await drain()
    })
    expect(useReaderStore.getState().tabs['p-1']).toBeDefined()
    // 重试：写成功后关页（tab 未标 unfinalized——直通关闭）
    mocks.notesSave.mockResolvedValue(noteResult('p-1', '改动'))
    await act(async () => {
      closeButton('p-1')?.click()
      await drain()
    })
    expect(useReaderStore.getState().tabs['p-1']).toBeUndefined()
    expect(boundaryCalls).toEqual([{ scopeId: 'p-1', closedInstance: 'inst-A', generation: expect.any(String) }])
  })

  it('冻结期（flush 在途）重复点击共享同一关闭流程：单次边界提交', async () => {
    seedTabs()
    let releaseSave: (() => void) | null = null
    mocks.notesGet.mockResolvedValue(noteResult('p-1', '基线'))
    await useNotesStore.getState().load('p-1')
    useNotesStore.getState().edit('p-1', { contentMd: '改动' })
    mocks.notesSave.mockImplementation(() => new Promise((resolve) => {
      releaseSave = () => resolve(noteResult('p-1', '改动'))
    }))
    mountTabBar(() => <TabBar />)
    await act(async () => {
      closeButton('p-1')?.click()
      await drain(10)
    })
    expect(useReaderStore.getState().tabs['p-1']?.closing?.phase).toBe('flushing')
    // 冻结期第二击：命中同一在途流程（不二次 flush、不重复交接）
    await act(async () => {
      closeButton('p-1')?.click()
      await drain(5)
    })
    expect(releaseSave).not.toBeNull()
    await act(async () => {
      releaseSave?.()
      await drain()
    })
    expect(useReaderStore.getState().tabs['p-1']).toBeUndefined()
    expect(boundaryCalls).toEqual([{ scopeId: 'p-1', closedInstance: 'inst-A', generation: expect.any(String) }])
  })

  it('[F6] 收尾回调异常：关闭结果保持 true＋置 historyFault 锁（后续提交零调用）', async () => {
    seedTabs()
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await expect(requestCloseTab('p-1', () => {
      throw new Error('handover boom')
    })).resolves.toBe(true)
    expect(warnSpy).toHaveBeenCalled()
    // 锁定期：边界客户端零调用桥（failed 折叠——R3.3 良性降级）
    const outcome = await commitReaderScopeClosedInstance({
      workspaceId: 'default',
      sessionGeneration: 'g',
      paperId: 'p-1',
      closedInstance: 'inst-A'
    })
    expect(outcome).toEqual({ phase: 'failed', reason: 'history-fault' })
    expect(boundaryCalls).toEqual([])
    warnSpy.mockRestore()
  })
})

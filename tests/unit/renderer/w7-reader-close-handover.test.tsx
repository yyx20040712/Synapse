// @vitest-environment jsdom
/**
 * W7d 关页生命周期——关闭收尾回调与冻结期组（真实 TabBar/store/reader-close-tab
 * ＋真实 W1 协调器/真实作用域边界服务经隔离桥桩；夹具单源=
 * w7-close-lifecycle-fixture）。覆盖：
 * - flush 失败留下零调用；重试成功后关页恰一次提交；
 * - 冻结期（flush 在途）重复点击共享同一关闭流程：单次边界提交；
 * - [F6] 收尾回调异常：关闭结果保持 true＋记日志＋historyFault 锁（后续提交
 *   零调用），boolean 语义零改动。
 * [W9① 主控裁决：观察/注入点迁移] 隔离档总评落库自 paper-note-save 起经 W1
 * 通道——flush 失败/在途注入点自旧 api.notes.save 桩迁移到同通道等价故障点
 * （lifecycleKnobs 粘性失败集=两次到达均传输失败的真硬失败；提交闸=冻结期在
 * 途）；落库证据改核真实 SQLite 行。合同面断言同强度：phase='error'/零边界提
 * 交/留页重试恰一次提交/单次边界/'flushing' 共享流程/F6 锁全部保留。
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
  repos,
  lifecycleKnobs,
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
    // [W9①] 基线落真库：W1 严格条件写的 expected 必须与 SQLite 同源（load 经
    // notes.get 桩回真库行）
    mocks.notesGet.mockImplementation(async (req: { paperId: string }) => ({
      ok: true as const,
      data: repos.notes.findByPaper(req.paperId)
    }))
    repos.notes.upsert({ paperId: 'p-1', contentMd: '基线' })
    await useNotesStore.getState().load('p-1')
    useNotesStore.getState().edit('p-1', { contentMd: '改动' })
    // [W9①] flush 失败注入=W1 通道真硬失败（粘性失败集：两次到达均传输失败——
    // 失败路径真实走过；号 1=本用例 session 首个请求即总评写）
    lifecycleKnobs.armStickyFailure(1)
    mountTabBar(() => <TabBar />)
    await act(async () => {
      closeButton('p-1')?.click()
      await drain()
    })
    expect(useReaderStore.getState().tabs['p-1']?.closing?.phase).toBe('error')
    // 两次到达=同号核账重试（写体 transport 丢回执惯例）——均被粘性失败拒绝
    expect(lifecycleKnobs.submittedCommands()).toEqual(['paper-note-save', 'paper-note-save'])
    expect(boundaryCalls).toEqual([])
    await act(async () => {
      chooseCloseTabDecision('p-1', false)
      await drain()
    })
    expect(useReaderStore.getState().tabs['p-1']).toBeDefined()
    // 重试：写成功后关页（tab 未标 unfinalized——直通关闭）；落库证据=真实 SQLite 行
    lifecycleKnobs.clearStickyFailure()
    await act(async () => {
      closeButton('p-1')?.click()
      await drain()
    })
    expect(repos.notes.findByPaper('p-1')?.contentMd).toBe('改动')
    expect(useReaderStore.getState().tabs['p-1']).toBeUndefined()
    expect(boundaryCalls).toEqual([{ scopeId: 'p-1', closedInstance: 'inst-A', generation: expect.any(String) }])
  })

  it('冻结期（flush 在途）重复点击共享同一关闭流程：单次边界提交', async () => {
    seedTabs()
    // [W9①] 基线落真库（同上——expected 与 SQLite 同源）
    mocks.notesGet.mockImplementation(async (req: { paperId: string }) => ({
      ok: true as const,
      data: repos.notes.findByPaper(req.paperId)
    }))
    repos.notes.upsert({ paperId: 'p-1', contentMd: '基线' })
    await useNotesStore.getState().load('p-1')
    useNotesStore.getState().edit('p-1', { contentMd: '改动' })
    // [W9①] 冻结期注入=W1 提交闸（该号到达即挂起——在途等价面，号 1=总评写）
    lifecycleKnobs.armGate(1)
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
    expect(lifecycleKnobs.gateArmed(), '总评写在 W1 通道在途（闸挂起）').toBe(true)
    await act(async () => {
      lifecycleKnobs.releaseGate()
      await drain()
    })
    expect(repos.notes.findByPaper('p-1')?.contentMd).toBe('改动')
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

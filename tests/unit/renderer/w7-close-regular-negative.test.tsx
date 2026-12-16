// @vitest-environment jsdom
/**
 * W7d 关页交接装配面（W12-E2 02d：TabBar 总接 handover——档位条件注入退役）。
 * 覆盖：
 * - 无桥旅程：桥恒缺席（组合根零装配）关页照常（B8 路径同步原样）——未绑定
 *   会话不自建、零 start、零边界 IPC；
 * - 独立缺桥失败面：边界客户端缺传输折叠 failed/isolation-unavailable（零 IPC
 *   面可达，不裸抛丢 pending）；
 * - [02d 红面] 桥在场（backend off/构建宏均不再短路）：关页「是」=按原实例恰
 *   一次边界提交——旧实现档位关闭时略过边界（零提交），新实现 handover 常接。
 * 绑定流程的完整时序（flush 失败/冻结期/F6 锁）在 w7-reader-close-handover/
 * w7-close-lifecycle 承载——本件只锁装配归属与零 IPC 面。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'
import { TabBar } from '../../../src/renderer/features/reader/view/TabBar'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { chooseCloseTabDecision } from '../../../src/renderer/features/reader/state/reader-close-tab'
import { commitReaderScopeClosedInstance } from '../../../src/renderer/shared/history/topic-scope-boundary'
import { topicScopeBoundaryResSchema } from '../../../src/shared/history/topic-scope-boundary'
import { topicHistorySnapshotSchema } from '../../../src/shared/history/topic-isolation-surface'
import {
  ensureTopicHistorySession,
  resetTopicHistoryClientForTests
} from '../../../src/renderer/shared/history/topic-history-client'
import { setReaderHistoryWorkspaceId } from '../../../src/renderer/shared/history/reader-history-backend'

const mocks = vi.hoisted(() => ({
  notesGet: vi.fn(),
  notesSave: vi.fn()
}))
makeApiStub({ notes: { get: mocks.notesGet, save: mocks.notesSave } })

let root: Root | null = null
let host: HTMLDivElement | null = null
const boundaryReqs: unknown[] = []

/** 桥桩（scopeBoundary 记账＋committed 回执；start 供客户端绑定会话） */
function installBridge(): void {
  window.apiHistoryIsolation = {
    start: async () => ({
      ok: true as const,
      data: { workspaceId: 'default', acknowledgedRequestId: 0, snapshot: topicHistorySnapshotSchema.parse({ status: 'active', generation: 'w7d-neg:1', version: 0, past: [], future: [], currentGeneration: 'w7d-neg:1', currentVersion: 0 }) }
    }),
    submit: async () => ({ ok: false as const, error: { code: 'E', message: '本件零业务写面' } }),
    snapshot: async () => ({
      ok: true as const,
      data: topicHistorySnapshotSchema.parse({ status: 'active', generation: 'w7d-neg:1', version: 0, past: [], future: [], currentGeneration: 'w7d-neg:1', currentVersion: 0 })
    }),
    acknowledge: async () => ({ ok: true as const, data: { ok: true } }),
    cancel: async () => ({ ok: true as const, data: { generation: 'w7d-neg:1', requestId: 1, status: 'cancelled' as const, currentGeneration: 'w7d-neg:1', currentVersion: 0 } }),
    scopeBoundary: async (req: unknown) => {
      boundaryReqs.push(req)
      return {
        ok: true as const,
        data: topicScopeBoundaryResSchema.parse({ phase: 'committed', boundaryId: 'b-1', epoch: 1, version: 1 })
      }
    }
  } as unknown as NonNullable<typeof window.apiHistoryIsolation>
}

beforeEach(() => {
  useReaderStore.setState({
    tabs: {
      'p-1': makeTab('p-1', { instanceId: 'inst-A', title: '甲', unfinalized: true }),
      'p-2': makeTab('p-2', { instanceId: 'inst-B', title: '乙' })
    },
    order: ['p-1', 'p-2'],
    activeId: 'p-1'
  })
  useNotesStore.setState({ noteByPaper: {} })
  boundaryReqs.length = 0
})

afterEach(async () => {
  act(() => {
    root?.unmount()
  })
  host?.remove()
  root = null
  host = null
  resetTopicHistoryClientForTests()
  delete window.apiHistoryIsolation
})

describe('W7d 关页交接（02d：handover 常接）', () => {
  it('无桥旅程照常（二选「是」关页）；未绑定会话不自建不 start、零边界 IPC', async () => {
    expect(window.apiHistoryIsolation).toBeUndefined()
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    act(() => {
      root?.render(<TabBar />)
    })
    await act(async () => {
      host?.querySelector<HTMLButtonElement>('[data-tab-id="p-1"] .rdr-tab-close')?.click()
      for (let i = 0; i < 20; i++) await Promise.resolve()
    })
    expect(useReaderStore.getState().tabs['p-1']?.closing?.phase).toBe('confirm')
    await act(async () => {
      chooseCloseTabDecision('p-1', true)
      for (let i = 0; i < 40; i++) await Promise.resolve()
    })
    // B8 路径同步原样：tab 移除（store 移除单点仍在 TabBar 守卫）
    expect(useReaderStore.getState().tabs['p-1']).toBeUndefined()
    expect(useReaderStore.getState().tabs['p-2']).toBeDefined()
    // 未绑定不自建：零边界请求（桥恒缺席——删除前后双断言口径）
    expect(boundaryReqs).toHaveLength(0)
    expect(window.apiHistoryIsolation).toBeUndefined()
  })

  it('独立缺桥：作用域边界客户端折叠 failed/isolation-unavailable（零 IPC 面可达）', async () => {
    const outcome = await commitReaderScopeClosedInstance({
      workspaceId: 'default',
      sessionGeneration: 'g',
      paperId: 'p-1',
      closedInstance: 'inst-A'
    })
    // 缺传输折叠为受控失败（不裸抛——pending 待确认记录保留待续试）
    expect(outcome.phase).toBe('failed')
    expect(window.apiHistoryIsolation).toBeUndefined()
  })

  it('[02d] 桥在场：关页「是」=按原实例恰一次边界提交（旧档位面略过边界在此转红）', async () => {
    installBridge()
    setReaderHistoryWorkspaceId('default')
    await ensureTopicHistorySession() // 绑定 W1 会话（关闭交接按绑定代发边界）
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    act(() => {
      root?.render(<TabBar />)
    })
    await act(async () => {
      host?.querySelector<HTMLButtonElement>('[data-tab-id="p-1"] .rdr-tab-close')?.click()
      for (let i = 0; i < 20; i++) await Promise.resolve()
    })
    await act(async () => {
      chooseCloseTabDecision('p-1', true)
      for (let i = 0; i < 40; i++) await Promise.resolve()
    })
    // 目标篇关闭、旁篇不动；边界按原实例恰一次
    expect(useReaderStore.getState().tabs['p-1']).toBeUndefined()
    expect(useReaderStore.getState().tabs['p-2']).toBeDefined()
    expect(boundaryReqs).toHaveLength(1)
    expect(boundaryReqs[0]).toMatchObject({ closedInstance: 'inst-A', scopeId: 'p-1', domain: 'reader' })
  })
})

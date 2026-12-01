// @vitest-environment jsdom
/**
 * W7d 常规档负向（组合根装配面零接线）：常规构建（不注入隔离位 mock——
 * HISTORY_ISOLATION_BUILD=false 生产缺省）关页旅程照常（B8 路径同步原样），
 * 隔离桥恒缺席、作用域边界客户端零通道（commit 在常规档不触 api 直接折叠）。
 * 锁面：TabBar 隔离编排器在常规档返回 undefined 回调＝零 boundary 调用
 * （「组合根 spy=0」的装配观察面）。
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

const mocks = vi.hoisted(() => ({
  notesGet: vi.fn(),
  notesSave: vi.fn()
}))
makeApiStub({ notes: { get: mocks.notesGet, save: mocks.notesSave } })

let root: Root | null = null
let host: HTMLDivElement | null = null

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
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  host?.remove()
  root = null
  host = null
})

describe('W7d 常规档负向（零 scope-boundary 装配）', () => {
  it('常规构建关页旅程照常（二选「是」关页）；隔离桥恒缺席、边界客户端零通道', async () => {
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
    // 隔离桥恒缺席（常规根零装配零通道——删除前后双断言口径）
    expect(window.apiHistoryIsolation).toBeUndefined()
  })

  it('常规档作用域边界客户端不触 api（直接折叠 failed——零通道）', async () => {
    const outcome = await commitReaderScopeClosedInstance({
      workspaceId: 'default',
      sessionGeneration: 'g',
      paperId: 'p-1',
      closedInstance: 'inst-A'
    })
    // 隔离档判定门先折——window.apiHistoryIsolation 缺席即 failed，零 IPC 面可达
    expect(outcome.phase).toBe('failed')
    expect(window.apiHistoryIsolation).toBeUndefined()
  })
})

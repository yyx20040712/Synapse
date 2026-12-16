// @vitest-environment jsdom
/**
 * 关闭重入契约（§2.5 #24）—— 同一在途关闭 promise（自 close-tab-freeze.test.tsx
 * 拆出——02b 观察点迁移使母件超行数上限；拆件先例=close-tab-flush-r1 自 flush 拆出）。
 * 锁链：flush 在途重入返回原 promise（身份相同、单次写、同终态、流程终结出表）；
 * TabBar 连点共享同一 promise——closeTab 收口接缝只执行一次。
 * [W12-E2 02b] notes 普通写=paper-note-save topic 提交（门控世界扣住承载在途窗）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeTab } from '../../utils/factories'
import { makeApiStub } from '../../utils/api-client-mock'

const mocks = vi.hoisted(() => ({
  notesGet: vi.fn(),
  notesSave: vi.fn()
}))
makeApiStub({ notes: { get: mocks.notesGet, save: mocks.notesSave } })
import { requestCloseTab, chooseCloseTabDecision } from '../../../src/renderer/features/reader/state/reader-close-tab'
import { tabClosingFlight, tabWriteBlocked } from '../../../src/renderer/features/reader/state/tab-closing-gate'
import { TabBar } from '../../../src/renderer/features/reader/view/TabBar'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { registerDraftFlush, unregisterDraftFlush } from '../../../src/renderer/features/reader/interact/annotation-draft-registry'
import {
  setupW4IsolationFixture,
  teardownW4IsolationFixture,
  db,
  repos,
  type W4SubmitGate
} from '../../utils/w4-isolation-fixture'
import { seedPaper } from '../../utils/lineage-history-db'

const workspaceRef = { current: 'default' }
let submitCallsArr: number[] = []
let submitCommandsArr: string[] = []
let holdGate: W4SubmitGate | null = null
let root: Root | null = null
let host: HTMLDivElement | null = null
const handleIds: string[] = []

function setupGateWorld(): void {
  submitCallsArr = []
  submitCommandsArr = []
  holdGate = null
  setupW4IsolationFixture({
    workspaceRef,
    submitCalls: () => submitCallsArr,
    submitCommands: () => submitCommandsArr,
    submitGate: () => holdGate,
    failRequestIds: () => new Set<number>()
  })
}
function releaseGate(): void { holdGate?.release(); holdGate = null }

async function turns(n = 30): Promise<void> {
  for (let i = 0; i < n; i++) await Promise.resolve()
}

function phaseOf(paperId: string): string {
  return useReaderStore.getState().tabs[paperId]?.closing?.phase ?? 'none'
}

/** 单 tab 夹具（活动=该篇；U=1 使关闭走 confirm 相——冻结持续到用户决策） */
function seedTab(paperId: string): void {
  useReaderStore.setState({
    tabs: { [paperId]: makeTab(paperId, { instanceId: `tab-${paperId}` }) },
    order: [paperId],
    activeId: paperId
  })
  useReaderStore.getState().markTabUnfinalized(paperId)
}

beforeEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
  mocks.notesGet.mockReset()
  mocks.notesSave.mockReset()
  setupGateWorld()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  useNotesStore.getState().resetEditStateForTests()
})

afterEach(() => {
  for (const id of handleIds.splice(0)) unregisterDraftFlush(id)
  act(() => {
    root?.unmount()
  })
  host?.remove()
  root = null
  host = null
  workspaceRef.current = 'default'
  teardownW4IsolationFixture()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  useNotesStore.getState().resetEditStateForTests()
})

describe('关闭重入契约（§2.5 #24）—— 同一在途关闭 promise', () => {
  it('flush 在途重入：返回原 promise（身份相同、单次写、同终态）；流程终结后在途表出表', async () => {
    const id = 'p-close-reentry'
    seedTab(id)
    let release!: (v: string) => void
    const gate = new Promise<string>((r) => {
      release = r
    })
    const handle = vi.fn(() => gate)
    registerDraftFlush('a-reentry', handle)
    handleIds.push('a-reentry')
    expect(tabClosingFlight(id)).toBeUndefined()
    const first = requestCloseTab(id)
    await turns(5)
    expect(handle).toHaveBeenCalledTimes(1)
    expect(tabClosingFlight(id)).toBe(first)
    // 预 flush 在途：相位投影=flushing（#24；none/flushing 不渲染对话框）
    expect(phaseOf(id)).toBe('flushing')
    const second = requestCloseTab(id)
    const third = requestCloseTab(id)
    expect(second).toBe(first)
    expect(third).toBe(first)
    release('saved')
    await turns()
    // confirm 相（U=1）：同一 promise 等同一决策
    expect(phaseOf(id)).toBe('confirm')
    chooseCloseTabDecision(id, true)
    expect(await first).toBe(true)
    expect(await second).toBe(true)
    expect(handle).toHaveBeenCalledTimes(1)
    expect(tabClosingFlight(id)).toBeUndefined()
    expect(tabWriteBlocked(id)).toBe(false)
  })
  it('TabBar 连点：flush 在途两次关闭请求共享同一 promise——closeTab 收口接缝只执行一次', async () => {
    const id = 'p-close-tabbar'
    useReaderStore.setState({
      tabs: { [id]: makeTab(id) },
      order: [id],
      activeId: id
    })
    // 非门控 dirty 篇（load 后 edit）——[W12-E2 02b] 写=paper-note-save topic
    // 提交（首笔门控扣住承载 flush 在途窗；tab 实例 fail-closed）
    seedPaper(db, id)
    const seededNote = repos.notes.upsert({ paperId: id, contentMd: '基线' })
    mocks.notesGet.mockResolvedValueOnce({ ok: true as const, data: seededNote })
    useReaderStore.setState({
      tabs: { [id]: { ...makeTab(id), instanceId: `tab-${id}` } },
      order: [id],
      activeId: id
    })
    await useNotesStore.getState().load(id)
    useNotesStore.getState().edit(id, { contentMd: '连点' })
    const realCloseTab = useReaderStore.getState().closeTab
    const closeTab = vi.fn((paperId: string) => realCloseTab(paperId))
    useReaderStore.setState({ closeTab })
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    await act(async () => {
      root!.render(<TabBar />)
    })
    const close = host.querySelector<HTMLButtonElement>('[aria-label^="关闭"]')!
    await act(async () => {
      close.click()
      await turns(5)
      close.click()
      await turns(5)
    })
    expect(submitCallsArr).toHaveLength(1)
    expect(submitCommandsArr).toContain('paper-note-save')
    releaseGate()
    await act(async () => {
      await turns()
    })
    // U=0 直接放行：两次请求同获 true，store 收口接缝恰一次
    expect(closeTab).toHaveBeenCalledTimes(1)
    expect(useReaderStore.getState().tabs[id]).toBeUndefined()
    expect(mocks.notesSave).not.toHaveBeenCalled()
  })
})

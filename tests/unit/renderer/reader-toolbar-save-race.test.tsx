// @vitest-environment jsdom
/**
 * [B6 返工] 工具栏保存竞态：普通笔记写进入 saving 时，一次鼠标点击和
 * textarea Ctrl+S 都必须进入同一个 tab 级 finalize，而不是只落库。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'
import { seedPaper } from '../../utils/lineage-history-db'
import {
  setupW4IsolationFixture,
  teardownW4IsolationFixture,
  db,
  repos,
  type W4SubmitGate
} from '../../utils/w4-isolation-fixture'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'

const stubApi = makeApiStub({ notes: { get: vi.fn(), save: vi.fn() } })
const notesGet = vi.fn()
stubApi.notes.get = notesGet
const notesSave = vi.fn()
stubApi.notes.save = notesSave

import { ReaderNotesPanel } from '../../../src/renderer/features/reader/panels/ReaderNotesPanel'
import { ReaderToolbarCommands } from '../../../src/renderer/features/reader/view/ReaderToolbarCommands'
import { finalizeInFlight } from '../../../src/renderer/features/reader/state/reader-save-coordinator'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { clearAllTextHistory } from '../../../src/renderer/features/reader/state/reader-text-history'
import { clearStack } from '../../../src/renderer/features/reader/state/annotation-undo'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import { setQuitClosing } from '../../../src/renderer/app/quit-closing-gate'
import { setReaderHistoryWorkspaceId, configureReaderHistoryBackend } from '../../../src/renderer/shared/history/reader-history-backend'
configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('ws-02b-unpin') // [W12-E1②] 过渡期缺省已改 lineage；本件锁旧档(off)语义——显式钉住维持原合约


const P = 'p-toolbar-save-race'
let root: Root | null = null
let host: HTMLDivElement | null = null

// [W12-E2 02b] 真桥世界旋钮：普通写唯一路由=paper-note-save topic 提交——
// 在途=夹具门扣（release 后真实执行体落库）；载荷观测=contentLog（扁平 contentMd）；
// api.notes.save 作旧正向零调用哨兵
const workspaceRef = { current: 'default' }
let submitIds: number[] = []
let contentLog: string[] = []
let holdGate: W4SubmitGate | null = null
let gateArmed = false
const armGate = (): void => { gateArmed = true }
const releaseGate = (): void => { holdGate?.release(); holdGate = null; gateArmed = false }
function setupRaceWorld(): void {
  submitIds = []; contentLog = []; holdGate = null; gateArmed = false
  workspaceRef.current = 'default'
  setupW4IsolationFixture({
    workspaceRef,
    submitCalls: () => submitIds,
    submitCommands: () => [],
    submitGate: () => {
      if (holdGate !== null) return holdGate
      if (gateArmed && submitIds.length > 0) {
        holdGate = { requestId: submitIds[submitIds.length - 1] ?? 0, release: () => undefined, armed: false }
      }
      return holdGate
    },
    failRequestIds: () => new Set<number>()
  })
  seedPaper(db, P)
  useReaderStore.setState({ tabs: { [P]: makeTab(P, { instanceId: 'tab-save-race' }) }, order: [P], activeId: P })
  const bridge = window.apiHistoryIsolation!
  const real = bridge.submit.bind(bridge)
  bridge.submit = async (req) => {
    // 到达计数由夹具 stub（knobs.submitCalls）承担——本层只记载荷
    const unit = (req.request as { unit?: { command?: string; forward?: { contentMd?: string } } }).unit
    if (unit?.command === 'paper-note-save') contentLog.push(unit.forward?.contentMd ?? '')
    try {
      return await real(req)
    } finally {
      holdGate = null
    }
  }
}

function mount(): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root?.render(
      <div>
        <ReaderToolbarCommands />
        <ReaderNotesPanel annotations={[]} onLocate={() => undefined} />
      </div>
    )
  })
}

function body(): HTMLTextAreaElement {
  const el = host?.querySelector<HTMLTextAreaElement>('textarea[aria-label="笔记正文"]')
  if (el === null || el === undefined) throw new Error('笔记正文不在场')
  return el
}

function saveButton(): HTMLButtonElement {
  const el = host?.querySelector<HTMLButtonElement>('[data-testid="reader-toolbar-save"]')
  if (el === null || el === undefined) throw new Error('工具栏保存钮不在场')
  return el
}

function typeInto(el: HTMLTextAreaElement, text: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
  setter?.call(el, text)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

async function settleSave(): Promise<void> {
  // [W12-E2 02b] 在途=门扣：release 后真实执行体落库（微任务排空＋timer 收尾）
  await act(async () => {
    releaseGate()
    for (let i = 0; i < 16; i += 1) await Promise.resolve()
    await vi.runOnlyPendingTimersAsync()
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  vi.clearAllMocks()
  setQuitClosing(false)
  resetTabLanes()
  clearAllTextHistory()
  clearStack(P)
  void finalizeInFlight(P)
  useNotesStore.getState().resetEditStateForTests()
  notesGet.mockResolvedValue({ ok: true, data: null })
  setupRaceWorld()
})

afterEach(async () => {
  await act(async () => {
    releaseGate() // 释放上一格可能悬置的门扣（否则旧在途承诺永不落定，inflight 跨格泄漏）
    await vi.runOnlyPendingTimersAsync()
    for (let i = 0; i < 16; i += 1) await Promise.resolve()
  })
  act(() => {
    root?.unmount()
  })
  resetTabLanes()
  clearAllTextHistory()
  clearStack(P)
  useNotesStore.getState().resetEditStateForTests()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  setQuitClosing(false)
  workspaceRef.current = 'default'
  teardownW4IsolationFixture()
  host?.remove()
  host = null
  root = null
  vi.useRealTimers()
})

describe('B6 工具栏保存命令竞态', () => {
  it('saving 中 mousedown→focus→click 一次进入 finalize 并清 U', async () => {
    mount()
    await act(async () => {
      await vi.runOnlyPendingTimersAsync()
    })
    expect(useNotesStore.getState().noteByPaper[P]?.pending).toBe(false)
    // [W12-E2 02b] 在途=夹具门扣；载荷断言迁 contentLog（forward.contentMd 扁平）
    armGate()
    act(() => {
      const el = body()
      el.focus()
      typeInto(el, '点击保存')
      el.blur()
    })
    await act(async () => {
      for (let i = 0; i < 8; i += 1) await Promise.resolve()
    })
    expect(submitIds).toHaveLength(1)
    expect(contentLog).toEqual(['点击保存'])
    expect(notesSave).not.toHaveBeenCalled()
    expect(useNotesStore.getState().noteByPaper[P]?.saving).toBe(true)
    expect(useReaderStore.getState().tabs[P]?.unfinalized).toBe(true)
    expect(saveButton().disabled).toBe(false)
    act(() => {
      saveButton().dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    })
    act(() => {
      saveButton().focus()
    })
    expect(saveButton().disabled).toBe(false)
    act(() => {
      saveButton().click()
    })
    expect(finalizeInFlight(P)).toBe(true)
    await settleSave()
    expect(finalizeInFlight(P)).toBe(false)
    expect(repos.notes.findByPaper(P)?.contentMd).toBe('点击保存')
    expect(useReaderStore.getState().tabs[P]?.unfinalized).toBe(false)
  })

  it('saving 中 textarea Ctrl+S 对照同样进入 finalize 并清 U', async () => {
    mount()
    await act(async () => {
      await vi.runOnlyPendingTimersAsync()
    })
    // [W12-E2 02b] 在途=夹具门扣；载荷断言迁 contentLog（forward.contentMd 扁平）
    armGate()
    const el = body()
    act(() => {
      el.focus()
      typeInto(el, 'Ctrl+S 保存')
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS)
      for (let i = 0; i < 8; i += 1) await Promise.resolve()
    })
    expect(submitIds).toHaveLength(1)
    expect(contentLog).toEqual(['Ctrl+S 保存'])
    expect(notesSave).not.toHaveBeenCalled()
    expect(useNotesStore.getState().noteByPaper[P]?.saving).toBe(true)
    act(() => {
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true }))
    })
    expect(finalizeInFlight(P)).toBe(true)
    await settleSave()
    expect(finalizeInFlight(P)).toBe(false)
    expect(repos.notes.findByPaper(P)?.contentMd).toBe('Ctrl+S 保存')
    expect(useReaderStore.getState().tabs[P]?.unfinalized).toBe(false)
  })
})

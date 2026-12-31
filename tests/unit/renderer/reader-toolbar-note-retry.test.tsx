// @vitest-environment jsdom
/**
 * [B6 返工 4] 面板关闭后的工具栏重试：失败总评不在挂载句柄表，finalize 仍须
 * 经现有 notes.flushNow 派发写，不得停在 laneDrain/IO 复查。
 */
import { expectNoteSettled } from './save-feedback-assert'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'

const stubApi = makeApiStub({ notes: { get: vi.fn(), save: vi.fn() } })
const notesGet = vi.fn()
stubApi.notes.get = notesGet
const notesSave = vi.fn()
stubApi.notes.save = notesSave

import { ReaderNotesPanel } from '../../../src/renderer/features/reader/panels/ReaderNotesPanel'
import { ReaderToolbarCommands } from '../../../src/renderer/features/reader/view/ReaderToolbarCommands'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { clearAllTextHistory } from '../../../src/renderer/features/reader/state/reader-text-history'
import { clearStack } from '../../../src/renderer/features/reader/state/annotation-undo'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import { setQuitClosing } from '../../../src/renderer/app/quit-closing-gate'
import { seedPaper } from '../../utils/lineage-history-db'
import {
  setupW4IsolationFixture,
  teardownW4IsolationFixture,
  db,
  repos,
  type W4SubmitGate
} from '../../utils/w4-isolation-fixture'
import { setReaderHistoryWorkspaceId, configureReaderHistoryBackend } from '../../../src/renderer/shared/history/reader-history-backend'
configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('ws-02b-unpin') // [W12-E1②] 过渡期缺省已改 lineage；本件锁旧档(off)语义——显式钉住维持原合约


const P = 'p-toolbar-note-retry'

// [W12-E2 02b] 真桥世界旋钮：普通写唯一路由=paper-note-save topic 提交——
// 到达表/载荷日志（forward.contentMd 扁平）＋门扣；失败注入两路：
// staleNow()=执行刻 workspace 陈旧（严格条件写拒绝——真实失败路），
// failAll=传输持续不可用（同号重试一次后仍失败——writeNoteViaTopic 两次抛出）
const workspaceRef = { current: 'default' }
let submitIds: number[] = []
let submitCommands: string[] = []
let contentLog: string[] = []
let holdGate: W4SubmitGate | null = null
let gateArmed = false
let failAll = false
const armGate = (): void => { gateArmed = true }
const releaseGateStale = (): void => {
  holdGate?.release(); holdGate = null; gateArmed = false
  workspaceRef.current = 'stale' // release 后续跑下一微任务才读装配——同步置值窗口成立
}
const settleTurns = async (): Promise<void> => {
  await act(async () => {
    for (let i = 0; i < 40; i += 1) await Promise.resolve()
  })
}
function setupToolbarWorld(): void {
  submitIds = []; submitCommands = []; contentLog = []
  holdGate = null; gateArmed = false; failAll = false
  workspaceRef.current = 'default'
  setupW4IsolationFixture({
    workspaceRef,
    submitCalls: () => submitIds,
    submitCommands: () => submitCommands,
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
  useReaderStore.setState({ tabs: { [P]: makeTab(P, { instanceId: 'tab-toolbar-note' }) }, order: [P], activeId: P })
  const bridge = window.apiHistoryIsolation!
  const real = bridge.submit.bind(bridge)
  bridge.submit = async (req) => {
    // 到达计数在注入前（失败格也计次——与旧 api 调用计数同语义）
    submitIds.push(req.request.requestId)
    const unit = (req.request as { unit?: { command?: string; forward?: { contentMd?: string } } }).unit
    submitCommands.push(unit?.command ?? '')
    if (unit?.command === 'paper-note-save') contentLog.push(unit.forward?.contentMd ?? '')
    if (failAll) throw new Error('transport down')
    try {
      return await real(req)
    } finally {
      holdGate = null
    }
  }
}


let panelRoot: Root | null = null
let toolbarRoot: Root | null = null
let panelHost: HTMLDivElement | null = null
let toolbarHost: HTMLDivElement | null = null

function mount(): void {
  panelHost = document.createElement('div')
  toolbarHost = document.createElement('div')
  document.body.append(panelHost, toolbarHost)
  panelRoot = createRoot(panelHost)
  toolbarRoot = createRoot(toolbarHost)
  act(() => {
    panelRoot?.render(<ReaderNotesPanel annotations={[]} onLocate={() => undefined} />)
    toolbarRoot?.render(<ReaderToolbarCommands />)
  })
}

function body(): HTMLTextAreaElement {
  const el = panelHost?.querySelector<HTMLTextAreaElement>('textarea[aria-label="笔记正文"]')
  if (el === null || el === undefined) throw new Error('笔记正文不在场')
  return el
}

function savedText(): string {
  const el = panelHost?.querySelector<HTMLSpanElement>('[aria-live="polite"]')
  if (el === null || el === undefined) throw new Error('保存状态不在场')
  return el.textContent ?? ''
}

function saveButton(): HTMLButtonElement {
  const el = toolbarHost?.querySelector<HTMLButtonElement>('[data-testid="reader-toolbar-save"]')
  if (el === null || el === undefined) throw new Error('工具栏保存钮不在场')
  return el
}

function typeInto(el: HTMLTextAreaElement, text: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
  setter?.call(el, text)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

beforeEach(() => {
  vi.useFakeTimers()
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  vi.clearAllMocks()
  setQuitClosing(false)
  resetTabLanes()
  clearAllTextHistory()
  clearStack(P)
  useNotesStore.getState().resetEditStateForTests()
  notesGet.mockResolvedValue({ ok: true, data: null })
  setupToolbarWorld()
  mount()
})

afterEach(async () => {
  await act(async () => {
    await vi.runOnlyPendingTimersAsync()
    for (let i = 0; i < 8; i += 1) await Promise.resolve()
  })
  act(() => {
    panelRoot?.unmount()
    toolbarRoot?.unmount()
  })
  resetTabLanes()
  clearAllTextHistory()
  clearStack(P)
  useNotesStore.getState().resetEditStateForTests()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  setQuitClosing(false)
  panelHost?.remove()
  toolbarHost?.remove()
  panelRoot = null
  toolbarRoot = null
  panelHost = null
  toolbarHost = null
  workspaceRef.current = 'default'
  teardownW4IsolationFixture()
  vi.useRealTimers()
})

describe('B6 工具栏笔记重试', () => {
  it('面板仍打开时首次失败只写一次，下一次显式重试才成功', async () => {
    await act(async () => {
      await vi.runOnlyPendingTimersAsync()
    })
    expect(useNotesStore.getState().noteByPaper[P]?.pending).toBe(false)

    act(() => {
      const el = body()
      el.focus()
      typeInto(el, '挂载失败重试')
    })
    expect(useReaderStore.getState().tabs[P]?.unfinalized).toBe(true)

    // [W12-E2 02b] 观察面迁移：首笔=idle 自动提交被门扣住（在途=saving）；
    // 失败注入=release 后执行刻 workspace 陈旧（严格条件写拒绝——真实失败路）；
    // 显式重试恢复装配后恰一新提交；api.notes.save 作旧正向零调用哨兵
    armGate()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS)
      for (let i = 0; i < 8; i += 1) await Promise.resolve()
    })
    expect([...new Set(submitIds)]).toHaveLength(1)
    expect(submitCommands).toEqual(['paper-note-save', 'paper-note-save'])
    expect(useNotesStore.getState().noteByPaper[P]?.pending).toBe(true)
    expect(useNotesStore.getState().noteByPaper[P]?.saving).toBe(true)
    act(() => {
      saveButton().click()
    })
    await act(async () => {
      releaseGateStale()
      for (let i = 0; i < 16; i += 1) await Promise.resolve()
    })
    await settleTurns()
    expect([...new Set(submitIds)]).toHaveLength(1)
    expect(savedText()).toBe('保存失败')
    // [W12-E2 02d] 保存钮恒载「定稿本篇」覆盖（W5b 契约：覆盖语替换态语文本、
    // 失败态可见「重试」退位）——失败态观察点迁移=危险变体＋可点（重试语义）
    expect(saveButton().className).toContain('syn-btn-danger')
    expect(saveButton().disabled).toBe(false)
    expect(useNotesStore.getState().noteByPaper[P]?.pending).toBe(true)
    expect(useNotesStore.getState().noteByPaper[P]?.saveFailed).toBe(true)
    expect(useReaderStore.getState().tabs[P]?.unfinalized).toBe(true)

    workspaceRef.current = 'default'
    act(() => {
      saveButton().click()
    })
    await act(async () => {
      await vi.runOnlyPendingTimersAsync()
      for (let i = 0; i < 16; i += 1) await Promise.resolve()
    })
    await settleTurns()
    expect([...new Set(submitIds)]).toHaveLength(2)
    expect(contentLog).toEqual(['挂载失败重试', '挂载失败重试'])
    expect(notesSave).not.toHaveBeenCalled()
    expect(repos.notes.findByPaper(P)?.contentMd).toBe('挂载失败重试')
    expectNoteSettled(panelHost!)
    expect(useNotesStore.getState().noteByPaper[P]?.pending).toBe(false)
    expect(useNotesStore.getState().noteByPaper[P]?.saveFailed).toBe(false)
    expect(useReaderStore.getState().tabs[P]?.unfinalized).toBe(false)
  })

  it('面板关闭后仍经 flushNow 重试并按未前进 revision 清 U', async () => {
    await act(async () => {
      await vi.runOnlyPendingTimersAsync()
    })
    expect(useNotesStore.getState().noteByPaper[P]?.pending).toBe(false)

    act(() => {
      const el = body()
      el.focus()
      typeInto(el, '重试这篇总评')
    })
    expect(useReaderStore.getState().tabs[P]?.unfinalized).toBe(true)

    // [W12-E2 02b] 失败注入=传输持续不可用（同号重试一次后仍失败——真实失败路）；
    // 卸载收口的失败重试与工具栏显式重试都经唯一 topic 路由
    failAll = true
    await act(async () => {
      await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS)
      for (let i = 0; i < 8; i += 1) await Promise.resolve()
    })
    await settleTurns()
    expect(useNotesStore.getState().noteByPaper[P]?.pending).toBe(true)
    expect(useNotesStore.getState().noteByPaper[P]?.saveFailed).toBe(true)

    act(() => {
      panelRoot?.unmount()
    })
    await act(async () => {
      for (let i = 0; i < 8; i += 1) await Promise.resolve()
    })
    await settleTurns()
    // 面板卸载已有失败重试；记录其请求号数（一次派发=一请求号，含核账重发），
    // 后续只断言工具栏一次点击恰新增一笔（相对计数——对齐旧 api 调用相对口径）。
    const submitsBeforeRetry = [...new Set(submitIds)].length
    expect(submitsBeforeRetry).toBeGreaterThan(1)
    expect(saveButton().disabled).toBe(false)
    expect(saveButton().className).toContain('syn-btn-danger') // [02d] 失败态=危险变体可重试（态语文本见 02d 契约）

    failAll = false
    act(() => {
      saveButton().click()
    })
    await act(async () => {
      await vi.runOnlyPendingTimersAsync()
      for (let i = 0; i < 16; i += 1) await Promise.resolve()
    })
    await settleTurns()
    expect([...new Set(submitIds)]).toHaveLength(submitsBeforeRetry + 1)
    expect(contentLog[contentLog.length - 1]).toBe('重试这篇总评')
    expect(notesSave).not.toHaveBeenCalled()
    expect(repos.notes.findByPaper(P)?.contentMd).toBe('重试这篇总评')
    expect(useNotesStore.getState().noteByPaper[P]?.pending).toBe(false)
    expect(useNotesStore.getState().noteByPaper[P]?.saveFailed).toBe(false)
    expect(useReaderStore.getState().tabs[P]?.unfinalized).toBe(false)
  })
})

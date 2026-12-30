// @vitest-environment jsdom
/**
 * [F-VISFB-13 / B6 / R21] 总评面板没有独立保存钮，保存本篇由工具栏和 Ctrl+S 承接。
 * 本件核对 A4 落定静默、空面板零写，以及 A5 写入反馈与节标同处头部。
 * 在途、失败与卸载写入见 reader-notes-panel-b3.test.tsx。
 *
 * 动态装载形态对齐 b3（vi.resetModules 隔离 notes.store 模块级编辑元数据）。
 */
import { expectNoteSettled } from './save-feedback-assert'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'

const stubApi = makeApiStub({ notes: { get: vi.fn(), save: vi.fn() } })
const notesGet = vi.fn()
stubApi.notes.get = notesGet
const notesSave = vi.fn()
stubApi.notes.save = notesSave

/** 动态装载：vi.resetModules 隔离 notes.store 模块级编辑元数据（b3 同形态） */
async function loadPanel() {
  vi.resetModules()
  const [panelMod, notesMod, readerMod] = await Promise.all([
    import('../../../src/renderer/features/reader/panels/ReaderNotesPanel'),
    import('../../../src/renderer/features/notes/notes.store'),
    import('../../../src/renderer/features/reader/state/reader.store')
  ])
  return {
    Panel: panelMod.ReaderNotesPanel,
    useNotesStore: notesMod.useNotesStore,
    useReaderStore: readerMod.useReaderStore
  }
}

let root: Root | null = null
let host: HTMLDivElement | null = null

function mount(node: JSX.Element): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root?.render(node)
  })
}

describe('F-VISFB-13 ReaderNotesPanel 写入反馈', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
  })

  afterEach(() => {
    act(() => {
      root?.unmount()
    })
    root = null
    host?.remove()
    host = null
    vi.useRealTimers()
  })

  it('A4 文字态与无钮负锚：clean 静默；局部保存动作不存在', async () => {
    const { Panel, useReaderStore } = await loadPanel()
    useReaderStore.setState({ tabs: { 'p-1': makeTab('p-1') }, order: ['p-1'], activeId: 'p-1' })
    notesGet.mockResolvedValue({ ok: true, data: null })
    notesSave.mockResolvedValue({ ok: true, data: { id: 'n-1', paperId: 'p-1', contentMd: '', createdAt: 't', updatedAt: 't' } })
    mount(<Panel annotations={[]} onLocate={() => undefined} />)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expectNoteSettled(host!)
    expect(host?.querySelector('button')).toBeNull()
    expect(notesSave).not.toHaveBeenCalled()
  })

  it('A5 消费方位：IO/U 文字态与「全文笔记」节标同头部行', async () => {
    const { Panel, useReaderStore } = await loadPanel()
    useReaderStore.setState({ tabs: { 'p-1': makeTab('p-1') }, order: ['p-1'], activeId: 'p-1' })
    notesGet.mockResolvedValue({ ok: true, data: null })
    mount(<Panel annotations={[]} onLocate={() => undefined} />)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    const title = [...host!.querySelectorAll('span')].find((s) => s.textContent === '全文笔记')
    expect(title).toBeDefined()
    expect(host?.querySelector('[aria-live="polite"]')?.closest('div')).toBe(title!.closest('div'))
  })
})

// @vitest-environment jsdom
/**
 * 多段标注从面板回到阅读器的两处投影。
 *
 * 锁点：脉络侧板片段 Ctrl＋左键的跳转载荷携带各段（图侧→总线→阅读器的锚）；研究面板片段
 * Ctrl＋左键经 locateAnchor 按各段核对后精确回跳到本标注色块——页面没有拼接后的连续引文
 * 「甲乙丙」，只有逐段核对才能 exact。页面文字与锚见 annotation-parts-fixture.ts。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import type { LineageNode } from '../../../src/shared/models/lineage'
import { makeApiStub, stubApiEvents } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'
import { bindReaderEntryFixture } from './reader-entry-fixture'
import { LineageSidePanel } from '../../../src/renderer/features/lineage/LineageSidePanel'
import { ResearchAside } from '../../../src/renderer/features/reader/panels/ResearchAside'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { SIDE_ANCHOR, SOURCE_TEXT, mountBlock, mountPageRoot, multiRow } from './annotation-parts-fixture'

const stubApi = makeApiStub({
  ai_sensor: { listByPaper: vi.fn() },
  notes: { get: vi.fn(), save: vi.fn() },
  reader: {
    listAnnotations: vi.fn(),
    open: vi.fn(),
    saveProgress: vi.fn(async () => ({ ok: true, data: null }))
  },
  // 侧板信息区取数面：本件只关心片段节，信息区按 error 态呈现
  library: { detail: vi.fn(() => Promise.reject(new Error('library.detail: 本件不桩接'))) }
})
stubApiEvents({
  onExportCorpus: vi.fn(() => () => undefined),
  onImportProgress: vi.fn(() => () => undefined),
  onFoldersChanged: vi.fn(() => () => undefined)
})

const PAPER = 'p-1'

function node(paperId: string): LineageNode {
  return { id: 'n-a', paperId, title: '样例节点', year: 2026, x: null, y: null, month: null, slot: null, folderId: 'f', createdAt: 't', updatedAt: 't' }
}

let root: Root | null = null
let host: HTMLDivElement | null = null

function mount(element: JSX.Element): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root?.render(element)
  })
}

const flush = async (turns = 6): Promise<void> => {
  for (let i = 0; i < turns; i++) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

beforeEach(() => {
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  stubApi.ai_sensor.listByPaper.mockResolvedValue({ ok: true, data: [] })
  stubApi.notes.get.mockResolvedValue({ ok: true, data: null })
  stubApi.reader.listAnnotations.mockResolvedValue({ ok: true, data: [] })
  useReaderStore.setState({ tabs: {}, order: [], activeId: null, noteHighlight: null })
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = null
  useReaderStore.getState().close()
})

it('脉络侧板片段 Ctrl＋左键：跳转载荷携带各段（顶层锚、multiAnchor 与 annotationId）', async () => {
  stubApi.reader.listAnnotations.mockResolvedValue({ ok: true, data: [multiRow('m1', 'paper-A')] })
  const jump = vi.fn()
  mount(<LineageSidePanel node={node('paper-A')} onJumpToPaper={jump} />)
  await flush()
  const entry = host!.querySelector('[data-fragment-id="m1"] button')
  if (entry === null) throw new Error('多段标注的片段条目未渲染')
  act(() => {
    entry.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }))
  })
  expect(jump).toHaveBeenCalledTimes(1)
  expect(jump).toHaveBeenCalledWith({ paperId: 'paper-A', anchor: { ...SIDE_ANCHOR, annotationId: 'm1' } })
})

it('研究面板片段Ctrl＋左键：按各段核对后精确回跳到本标注色块（同页没有拼接后的连续引文）', async () => {
  onTestFinished(bindReaderEntryFixture({ activeFolderId: 'f', owns: (id, folder) => id === PAPER && folder === 'f' }))
  useReaderStore.setState({
    tabs: {
      [PAPER]: makeTab(PAPER, {
        instanceId: 'instance-p-1', folderId: 'f', annotations: [multiRow('m1', PAPER)], researchTab: 'notes'
      })
    },
    order: [PAPER],
    activeId: PAPER
  })
  const pageRoot = mountPageRoot(SOURCE_TEXT)
  const block = mountBlock(pageRoot, 'm1')
  mount(<ResearchAside />)
  const entry = host!.querySelector<HTMLElement>('[data-fragment-id="m1"] button')
  if (entry === null) throw new Error('多段标注的片段条目未渲染')
  await act(async () => {
    entry.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }))
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  expect(block.classList.contains('locate-flash')).toBe(true)
})

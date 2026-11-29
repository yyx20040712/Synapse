// @vitest-environment jsdom
/** W2 正向成功迟到回显：旧 tab 实例不写重开的同篇 tab。 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeAnnotation, makeTab, mkItem, mkText, seedRegistry } from '../../utils/factories'
import { stubElementRects, stubRangeGBCR, type StubBox } from '../../utils/geometry'

vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
const clientMocks = vi.hoisted(() => ({ prepareCreate: vi.fn(), submitCreate: vi.fn() }))
vi.mock('../../../src/renderer/shared/history/topic-history-client', () => ({
  topicHistoryIsolationActive: () => true,
  prepareTopicAnnotationCreate: clientMocks.prepareCreate,
  submitPreparedTopicAnnotationCreate: clientMocks.submitCreate
}))

import { SelectionLayer } from '../../../src/renderer/features/reader/interact/SelectionLayer'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import {
  configureReaderHistoryBackend,
  resetReaderHistoryBackendForTests,
  setReaderHistoryWorkspaceId
} from '../../../src/renderer/shared/history/reader-history-backend'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'

let root: Root | null = null
let host: HTMLDivElement | null = null
let rangeStub: { restore(): void } | null = null

async function mountSelection(): Promise<() => Promise<void>> {
  const page = document.createElement('div')
  page.setAttribute('data-page-root', '1')
  page.innerHTML = '<div class="textLayer"><span>success selection alpha</span></div>'
  document.body.appendChild(page)
  const rects = new Map<Element, StubBox>()
  rects.set(page, { x: 0, y: 0, width: 600, height: 800 })
  rects.set(page.querySelector('.textLayer')!, { x: 0, y: 0, width: 600, height: 800 })
  stubElementRects(rects)
  rangeStub = stubRangeGBCR(() => ({ x: 10, y: 60, width: 200, height: 20 }))
  seedRegistry(1, mkText([mkItem('success selection alpha', 72, 700)]))
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => {
    root!.render(createElement(SelectionLayer, {
      pageRoot: page,
      paperId: 'p-1',
      page: 0,
      onSaved: (annotation) => useReaderStore.getState().addAnnotation('p-1', annotation)
    }))
  })
  const textNode = page.querySelector('span')!.firstChild!
  const range = document.createRange()
  range.setStart(textNode, 0)
  range.setEnd(textNode, 4)
  window.getSelection()?.removeAllRanges()
  window.getSelection()?.addRange(range)
  await act(async () => {
    document.dispatchEvent(new Event('selectionchange'))
    await new Promise((resolve) => setTimeout(resolve, 220))
  })
  const toolbar = host.querySelector('[data-testid="selection-toolbar"]')
  if (toolbar === null) throw new Error('selection-toolbar 未挂载')
  const button = Array.from(toolbar.querySelectorAll('button')).find((item) => item.textContent === '高亮')
  if (button === undefined) throw new Error('高亮钮缺失')
  return async () => {
    await act(async () => {
      button.click()
      await Promise.resolve()
    })
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  resetTabLanes()
  resetReaderHistoryBackendForTests()
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('default')
  useReaderStore.setState({
    tabs: { 'p-1': makeTab('p-1', { instanceId: 'tab-old' }) },
    order: ['p-1'],
    activeId: 'p-1'
  })
  document.body.innerHTML = ''
})

afterEach(() => {
  act(() => { root?.unmount() })
  root = null
  host?.remove()
  host = null
  document.body.innerHTML = ''
  window.getSelection()?.removeAllRanges()
  rangeStub?.restore()
  rangeStub = null
  resetTabLanes()
  resetReaderHistoryBackendForTests()
})

describe('W2 正向迟到成功回显', () => {
  it('成功回执不写重开的同篇 tab', async () => {
    const echo = { ...makeAnnotation('old-tab'), id: 'old-tab-anno', paperId: 'p-1' }
    clientMocks.prepareCreate.mockResolvedValue({
      done: true,
      prepared: { session: {}, request: { generation: 'gen:1', request: { requestId: 1 } }, unitId: 'unit-1' }
    })
    let release!: (value: unknown) => void
    clientMocks.submitCreate.mockImplementation(() => new Promise((resolve) => { release = resolve }))
    const highlight = await mountSelection()
    const flight = highlight()
    await act(async () => { await Promise.resolve() })
    const reopened = makeTab('p-1', { instanceId: 'tab-new' })
    reopened.annotations = [{ ...echo, id: 'new-tab-anno' }]
    useReaderStore.setState({ tabs: { 'p-1': reopened }, order: ['p-1'], activeId: 'p-1' })
    await act(async () => {
      release({ done: true, annotation: echo })
      await flight
    })
    const tab = useReaderStore.getState().tabs['p-1']!
    expect(tab.instanceId).toBe('tab-new')
    expect(tab.annotations.map((item) => item.id)).toEqual(['new-tab-anno'])
    expect(tab.dirty).toBe(false)
    expect(tab.unfinalized ?? false).toBe(false)
  })
})

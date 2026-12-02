// @vitest-environment jsdom
/**
 * W2 隔离迟到回显合约：旧 tab 实例的成功/失败回执不得写入重开的同篇 tab；
 * 正向与受控逆向都按发起时 tab 实例复核。
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeAnnotation, makeTab, mkItem, mkText, seedRegistry } from '../../utils/factories'
import { stubElementRects, stubRangeGBCR, type StubBox } from '../../utils/geometry'
import { toastSpy } from '../../utils/api-client-mock'

vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))

const clientMocks = vi.hoisted(() => ({
  prepareCreate: vi.fn(),
  submitCreate: vi.fn(),
  prepareReverse: vi.fn(),
  submitReverse: vi.fn()
}))

vi.mock('../../../src/renderer/shared/history/topic-history-client', () => ({
  topicHistoryIsolationActive: () => true,
  prepareTopicAnnotationCreate: clientMocks.prepareCreate,
  submitPreparedTopicAnnotationCreate: clientMocks.submitCreate,
  prepareTopicHistoryReverse: clientMocks.prepareReverse,
  submitPreparedTopicHistoryReverse: clientMocks.submitReverse,
  // [W8/S4] 执行体改经 detailed 判读出口（同桩别名——本件不涉定位断言，
  // locateEligible 缺省 falsy 即零定位；断言零改动）
  submitPreparedTopicHistoryReverseDetailed: clientMocks.submitReverse
}))

import { SelectionLayer } from '../../../src/renderer/features/reader/interact/SelectionLayer'
import {
  installTopicHistoryIsolationCommands
} from '../../../src/renderer/features/reader/state/topic-isolation-commands'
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

async function mountSelection(text = 'page one alpha beta', pageNo = 1): Promise<() => Promise<void>> {
  const page = document.createElement('div')
  page.setAttribute('data-page-root', String(pageNo))
  page.innerHTML = `<div class="textLayer"><span>${text}</span></div>`
  document.body.appendChild(page)
  const rects = new Map<Element, StubBox>()
  rects.set(page, { x: 0, y: 0, width: 600, height: 800 })
  rects.set(page.querySelector('.textLayer')!, { x: 0, y: 0, width: 600, height: 800 })
  stubElementRects(rects)
  rangeStub = stubRangeGBCR(() => ({ x: 10, y: 60, width: 200, height: 20 }))
  seedRegistry(pageNo, mkText([mkItem(text, 72, 700)]))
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
  const selection = window.getSelection()
  const range = document.createRange()
  range.setStart(textNode, 0)
  range.setEnd(textNode, 4)
  selection?.removeAllRanges()
  selection?.addRange(range)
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

function reopenSamePaper(): void {
  const reopened = makeTab('p-1', { instanceId: 'tab-new' })
  reopened.annotations = [{ ...makeAnnotation('new-tab'), id: 'new-tab-anno', paperId: 'p-1' }]
  useReaderStore.setState({
    tabs: { 'p-1': reopened },
    order: ['p-1'],
    activeId: 'p-1'
  })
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
  act(() => {
    root?.unmount()
  })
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

describe('W2 隔离迟到回显', () => {
  it('正向失败回执不给重开的同篇 tab 置灰点或提示', async () => {
    clientMocks.prepareCreate.mockResolvedValue({
      done: true,
      prepared: { session: {}, request: { generation: 'gen:1', request: { requestId: 1 } }, unitId: 'unit-1' }
    })
    let release!: (value: unknown) => void
    clientMocks.submitCreate.mockImplementation(() => new Promise((_resolve, reject) => { release = reject }))

    const highlight = await mountSelection('failure selection alpha', 2)
    const flight = highlight()
    await act(async () => { await Promise.resolve() })
    reopenSamePaper()
    await act(async () => {
      release(new Error('late failure'))
      await flight.catch(() => undefined)
    })

    const tab = useReaderStore.getState().tabs['p-1']!
    expect(tab.instanceId).toBe('tab-new')
    expect(tab.dirty).toBe(false)
    expect(toastSpy).not.toHaveBeenCalled()
  })

  it('隔离逆向成功回执不写重开的同篇 tab', async () => {
    installTopicHistoryIsolationCommands()
    clientMocks.prepareReverse.mockResolvedValue({
      done: true,
      prepared: { session: {}, request: { generation: 'gen:1', request: { requestId: 2 } }, selected: {} }
    })
    let release!: (value: unknown) => void
    clientMocks.submitReverse.mockImplementation(() => new Promise((resolve) => { release = resolve }))

    const command = window.__synapseW2TopicHistory
    expect(command).not.toBeUndefined()
    const flight = command!.undo('p-1')
    await act(async () => { await Promise.resolve() })
    reopenSamePaper()
    await act(async () => {
      release({ done: true, apply: { type: 'remove', id: 'new-tab-anno' } })
      await flight
    })

    const tab = useReaderStore.getState().tabs['p-1']!
    expect(tab.annotations).toHaveLength(1)
    expect(tab.unfinalized ?? false).toBe(false)
  })

  it('隔离逆向失败回执不写重开的同篇 tab', async () => {
    installTopicHistoryIsolationCommands()
    clientMocks.prepareReverse.mockResolvedValue({
      done: true,
      prepared: { session: {}, request: { generation: 'gen:1', request: { requestId: 2 } }, selected: {} }
    })
    let release!: (value: unknown) => void
    clientMocks.submitReverse.mockImplementation(() => new Promise((resolve) => { release = resolve }))

    const command = window.__synapseW2TopicHistory
    expect(command).not.toBeUndefined()
    const flight = command!.redo('p-1')
    await act(async () => { await Promise.resolve() })
    reopenSamePaper()
    await act(async () => {
      release({ done: false, reason: 'rejected' })
      expect(await flight).toBe(false)
    })

    const tab = useReaderStore.getState().tabs['p-1']!
    expect(tab.annotations).toHaveLength(1)
    expect(tab.unfinalized ?? false).toBe(false)
  })
})

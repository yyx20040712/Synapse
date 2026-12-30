// @vitest-environment jsdom
/** [F-FOLDERFLOW-01 RW6.4] 经真实阅读器进入判定端口、挂载补读和原标注层检查编辑目标。 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'
import { deferred } from '../../utils/reader-note-raw-gates'
import { bindReaderEntryFixture } from './reader-entry-fixture'
import { mountPageRoot, multiRow, MULTI_ANCHOR, SOURCE_TEXT } from './annotation-parts-fixture'
import { AnnotationLayer } from '../../../src/renderer/features/reader/view/AnnotationLayer'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { openFromBus } from '../../../src/renderer/features/reader/anchors/open-paper-anchor'
import { bumpReaderAuthorityEpoch } from '../../../src/renderer/shared/history/reader-history-backend'
import { requestOpenPaperAnchored, takePendingOpenPaper } from '../../../src/renderer/shared/open-paper-bus'

const source = '首式 \\(Q\\)\r\n第二式 \\(Q\\)'
const row = { ...multiRow(), comment: source }
const { paperId, id } = row
const api = makeApiStub({ reader: {
  open: vi.fn(), listAnnotations: vi.fn(async () => ({ ok: true, data: [row] })),
  saveProgress: vi.fn(async () => ({ ok: true, data: null })), updateAnnotation: vi.fn()
} })
let root: Root
let page: HTMLElement
let unbind: () => void

function showTab(instanceId = 'original', selectionMode = false): void {
  const tab = makeTab(paperId, { instanceId, folderId: 'f', annotations: [row], selectionMode })
  useReaderStore.setState({ tabs: { [paperId]: tab }, order: [paperId], activeId: paperId })
}

function request(start: number, folder = 'f') {
  requestOpenPaperAnchored({
    paperId, anchor: { ...MULTI_ANCHOR, annotationId: id },
    formulaTarget: { kind: 'annotation', annotationId: id, source, inner: { start, end: start + 1 } }
  }, folder)
  const req = takePendingOpenPaper()
  return req && openFromBus(req)
}

function selected(): number[] | null {
  const input = document.querySelector<HTMLTextAreaElement>('[aria-label="批注内容"]')
  if (!input) return null
  expect(input.value).toBe(source.replace('\r\n', '\n'))
  expect(document.activeElement === input).toBe(true)
  return [input.selectionStart, input.selectionEnd]
}

const first = source.indexOf('Q')
const second = source.lastIndexOf('Q')
const secondSelection = [second - 1, second]

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.clearAllMocks()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  unbind = bindReaderEntryFixture({ activeFolderId: 'f', owns: (pid, folder) => pid === paperId && folder === 'f' })
  showTab()
  page = mountPageRoot(SOURCE_TEXT)
  const host = document.createElement('div')
  page.append(host)
  root = createRoot(host)
  act(() => root.render(<AnnotationLayer annotations={[row]} page={0} pageRoot={page} onChanged={() => undefined} />))
})

afterEach(() => {
  act(() => root.unmount())
  unbind()
  useReaderStore.getState().close()
  page.remove()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('已开篇：异夹拒绝不广播，同篇相同两式只选所点的那一处，不在重绘时重放', async () => {
  expect(request(first, 'other') === null).toBe(true)
  expect(selected()).toBeNull()
  await act(async () => { expect(await request(second)).toBe('exact') })
  expect(selected()).toEqual(secondSelection)
  const input = document.querySelector<HTMLTextAreaElement>('[aria-label="批注内容"]')!
  input.setSelectionRange(0, 1)
  act(() => root.render(<AnnotationLayer annotations={[row]} page={0} pageRoot={page} onChanged={() => undefined} />))
  expect(selected()).toEqual([0, 1])
  await act(async () => { await request(first) })
  expect(selected()).toEqual([first, first + 1])
  expect(api.reader.open.mock.calls.length).toBe(0)
})

it('新开篇：原打开未完成时不编辑，等同一实例就绪并逐段验证，通过原编辑器选中第二式', async () => {
  act(() => useReaderStore.setState({ tabs: {}, activeId: null, order: [] }))
  const load = deferred()
  api.reader.open.mockImplementationOnce(async () => {
    await load.promise
    return { ok: true, data: { fileUrl: 'app-file://p-1', fileName: 'test.pdf', title: '测试篇', lastReadPage: 0 } }
  })
  await act(async () => {
    const opened = request(second)
    expect(useReaderStore.getState().tabs[paperId]?.status).toBe('loading')
    expect(selected()).toBeNull()
    load.release()
    await vi.advanceTimersByTimeAsync(150)
    expect(await opened).toBe('exact')
  })
  expect(selected()).toEqual(secondSelection)
  expect(api.reader.open.mock.calls).toEqual([[{ paperId }]])
})

it('已在选择模式和定位中进入选择模式均不打开、不写入，退出时不重放；重新点按才进入', async () => {
  await act(async () => {
    useReaderStore.getState().setSelectionMode(true)
    await request(first)
  })
  expect(selected()).toBeNull()
  act(() => useReaderStore.getState().setSelectionMode(false))
  await act(async () => {
    const pending = request(first)
    useReaderStore.getState().setSelectionMode(true)
    useReaderStore.getState().setSelectionMode(false)
    await pending
  })
  expect(selected()).toBeNull()
  expect(api.reader.updateAnnotation.mock.calls.length).toBe(0)
  await act(async () => { await request(second) })
  expect(selected()).toEqual(secondSelection)
})

for (const change of ['删除标注', '正文改变', '切篇返回', '关闭重开', '权威代变化', '另选控件', '另一次请求']) {
  it(`${change}：旧定位回到原页也不应用旧选区，仍能接收新请求`, async () => {
    const layer = page.querySelector('.textLayer')!
    layer.remove()
    await act(async () => {
      const pending = request(first)
      const tab = useReaderStore.getState().tabs[paperId]!
      if (change === '删除标注' || change === '正文改变') {
        const annotations = change === '删除标注' ? [] : [{ ...row, comment: '别的正文' }]
        useReaderStore.setState({ tabs: { [paperId]: { ...tab, annotations } } })
        showTab()
      } else if (change === '切篇返回') {
        useReaderStore.setState({ activeId: 'other' })
        showTab()
      } else if (change === '关闭重开') {
        showTab('reopened')
      } else if (change === '权威代变化') {
        bumpReaderAuthorityEpoch()
      } else if (change === '另选控件') {
        document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
      }
      page.prepend(layer)
      if (change === '另一次请求') await request(second)
      await vi.advanceTimersByTimeAsync(100)
      await pending
    })
    if (change !== '另一次请求') {
      expect(selected()).toBeNull()
      await act(async () => { await request(second) })
    }
    expect(selected()).toEqual(secondSelection)
  })
}

it('多段中间原文失配只到页，不打开匹配别处的批注；恢复原文后可显式重试', async () => {
  const middle = page.querySelectorAll('.textLayer span')[2]!
  const before = middle.textContent
  middle.textContent = '错'
  await act(async () => {
    const result = request(first)
    await vi.advanceTimersByTimeAsync(3100)
    expect(await result).toBe('page')
  })
  expect(selected()).toBeNull()
  middle.textContent = before
  await act(async () => { await request(second) })
  expect(selected()).toEqual(secondSelection)
})

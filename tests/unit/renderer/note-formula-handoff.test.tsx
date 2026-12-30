// @vitest-environment jsdom
/** RW6.4 同页两条批注：甲的实际撤销写在途时，乙的公式已经精确定位。 */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'
import { multiInput } from '../../utils/annotation-parts'
import { deferred } from '../../utils/reader-note-raw-gates'
import { db, dbRow, generation, insertAnnotation, paperId, repos, setupTopicWorld, tabInstanceId, teardownW4IsolationFixture } from '../../utils/w4-isolation-fixture'
import { bindHistoryReader } from './reader-entry-fixture'
import { mountPageRoot, SOURCE_TEXT } from './annotation-parts-fixture'
import { typeInto } from './annotation-editor-units-world'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'
import type { Annotation } from '../../../src/shared/models/annotation'
import { AnnotationLayer } from '../../../src/renderer/features/reader/view/AnnotationLayer'
import { ResearchAside } from '../../../src/renderer/features/reader/panels/ResearchAside'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { clearAllTextHistory } from '../../../src/renderer/features/reader/state/reader-text-history'

const api = makeApiStub({
  reader: { updateAnnotation: vi.fn() },
  notes: { get: vi.fn(async () => ({ ok: true, data: null })) }
})

function SamePage({ page }: { page: HTMLElement }): JSX.Element {
  const annotations = useReaderStore(state => state.tabs[paperId]!.annotations)
  return <>
    <AnnotationLayer annotations={annotations} page={0} pageRoot={page} onChanged={() => undefined} />
    <ResearchAside />
  </>
}

it('同页撤销写在途时选另一条片段公式：原写结算后只进入新批注一次，原稿与选区不串', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  setupTopicWorld()
  const unbind = bindHistoryReader(db, generation)
  const page = mountPageRoot(SOURCE_TEXT)
  const host = document.createElement('div')
  page.append(host)
  const root = createRoot(host)
  const gate = deferred()
  try {
    const a = insertAnnotation('原稿')
    const b = repos.annotations.insert(paperId, { ...multiInput(), comment: String.raw`乙式 \(Q\)` })
    const tab = makeTab(paperId, { folderId: '__main__', instanceId: tabInstanceId, annotations: [a, b], researchTab: 'notes' })
    useReaderStore.setState({ tabs: { [paperId]: tab }, order: [paperId], activeId: paperId, researchOpen: true })
    api.reader.updateAnnotation.mockImplementation(async ({ annotation }: { annotation: Annotation }) => {
      await gate.promise
      repos.annotations.update(annotation)
      return { ok: true, data: annotation }
    })
    await act(async () => root.render(<SamePage page={page} />))
    await act(async () => { await vi.dynamicImportSettled() })
    const editor = () => host.querySelector<HTMLTextAreaElement>('[aria-label="批注内容"]')!
    act(() => host.querySelector<HTMLElement>(`[data-annotation-id="${a.id}"]`)!.click())
    const edit = Array.from(host.querySelectorAll<HTMLButtonElement>('[data-testid="annotation-menu"] button'))
      .find(button => button.textContent === '添加笔记')!
    act(() => edit.click())
    expect(editor().value).toBe('原稿')
    typeInto(editor(), '原稿甲')
    await act(async () => { await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS) })
    expect(dbRow(a.id).comment).toBe('原稿甲')
    // 鼠标按下先移到撤销按钮，甲的失焦交稿先于点击。不能把 .click() 当作移焦。
    const undo = host.querySelector<HTMLButtonElement>('[data-testid="annotation-editor-undo"]')!
    await act(async () => {
      undo.focus()
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(document.activeElement === undo).toBe(true)
    await act(async () => {
      undo.click()
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(api.reader.updateAnnotation.mock.calls.length).toBe(1)
    expect(api.reader.updateAnnotation.mock.calls[0]?.[0].annotation.comment).toBe('原稿')
    const formula = host.querySelector<HTMLButtonElement>(`[data-fragment-id="${b.id}"] button[aria-label^="编辑公式"]`)!
    await act(async () => {
      formula.focus()
      formula.click()
      await vi.advanceTimersByTimeAsync(100)
    })
    expect(host.querySelector(`[data-annotation-id="${b.id}"]`)?.classList.contains('locate-flash')).toBe(true)
    expect(editor().value).toBe('原稿甲')
    await act(async () => {
      gate.release()
      await vi.advanceTimersByTimeAsync(100)
    })
    expect(dbRow(a.id).comment).toBe('原稿')
    expect(dbRow(b.id).comment).toBe(b.comment)
    expect(editor().value).toBe(b.comment)
    expect(document.activeElement === editor()).toBe(true)
    expect([editor().selectionStart, editor().selectionEnd]).toEqual([5, 6])
    editor().setSelectionRange(0, 1)
    act(() => root.render(<SamePage page={page} />))
    expect([editor().selectionStart, editor().selectionEnd]).toEqual([0, 1])
  } finally {
    gate.release()
    act(() => root.unmount())
    page.remove()
    unbind()
    clearAllTextHistory()
    useReaderStore.setState({ tabs: {}, order: [], activeId: null })
    teardownW4IsolationFixture()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
})

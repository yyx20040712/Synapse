// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'

const mocks = vi.hoisted(() => ({
  listAnnotations: vi.fn(),
  get: vi.fn(),
  updateAnnotation: vi.fn(),
  deleteAnnotation: vi.fn()
}))
makeApiStub({
  reader: { listAnnotations: mocks.listAnnotations, updateAnnotation: mocks.updateAnnotation, deleteAnnotation: mocks.deleteAnnotation },
  notes: { get: mocks.get }
})

import { bumpReaderAuthorityEpoch, configureReaderHistoryBackend, currentReaderAuthorityEpoch, resetReaderHistoryBackendForTests, setReaderHistoryWorkspaceId } from '../../../src/renderer/shared/history/reader-history-backend'
import { AnnotationLayer } from '../../../src/renderer/features/reader/view/AnnotationLayer'
import {
  annotationWriteGen,
  invalidateAnnotationDraftsForStructure,
  registerDraftFlush,
  saveAnnotationDraft,
  takeAnnotationDraft,
  unregisterDraftFlush
} from '../../../src/renderer/features/reader/interact/annotation-draft-registry'
import { TextController } from '../../../src/renderer/features/reader/state/reader-text-controller'
import { clearAllTextHistory, readerTextHistoryRegistry, readerTextHistoryScope } from '../../../src/renderer/features/reader/state/reader-text-history'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { makeAnnotation, makeTab } from '../../utils/factories'
import { resetReaderStructureReconcileForTests } from '../../../src/renderer/features/reader/state/reader-structure-reconcile'
import { resetNotesAuthoritativeLoadForTests } from '../../../src/renderer/features/notes/notes-authoritative-load'
import type { Annotation } from '../../../src/shared/models/annotation'

const ANNO = makeAnnotation('旧目标')
let root: Root | null = null
let host: HTMLDivElement | null = null

function renderLayer(annotations: Annotation[]): void {
  act(() => {
    root?.render(<AnnotationLayer annotations={annotations} page={0} pageRoot={null} onChanged={() => undefined} />)
  })
}

function openEditor(): void {
  act(() => {
    host!.querySelector<HTMLElement>('[data-testid="annotation-rect"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  const addNote = [...host!.querySelectorAll('button')].find((b) => b.textContent === '添加笔记')
  act(() => {
    addNote?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('ws-annotation')
  for (const m of [mocks.listAnnotations, mocks.get, mocks.updateAnnotation, mocks.deleteAnnotation]) m.mockReset()
  resetReaderStructureReconcileForTests()
  resetNotesAuthoritativeLoadForTests()
  clearAllTextHistory()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => { root?.unmount() })
  root = null
  host?.remove()
  host = null
  document.body.innerHTML = ''
  takeAnnotationDraft(ANNO.id)
  unregisterDraftFlush(ANNO.id)
  resetReaderHistoryBackendForTests()
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe('批注结构权威采用 R1', () => {
  it('失效沿冻结挂载 dirty 控制器、保留卸载草稿且置 failed', () => {
    saveAnnotationDraft('unmounted-anno', '卸载未决', false)
    let frozen = 0
    registerDraftFlush(ANNO.id, () => Promise.resolve('clean'), {
      paperId: ANNO.paperId,
      prepare: () => ({ pending: null, run: async () => true, release: () => undefined })
    }, () => { frozen += 1; return '' })
    invalidateAnnotationDraftsForStructure()
    expect(frozen).toBe(1)
    expect(annotationWriteGen(ANNO.id)).toBe(1)
    expect(takeAnnotationDraft('unmounted-anno')).toEqual({ comment: '卸载未决', failed: true })
    expect(takeAnnotationDraft(ANNO.id)).toEqual({ comment: '', failed: true })
  })

  it('权威重读重挂编辑器：clean 采用导入值，dirty 保留本地失败草稿', async () => {
    renderLayer([ANNO])
    openEditor()
    expect(host!.querySelector('textarea')!.value).toBe('旧目标')
    const authority: Annotation = { ...ANNO, comment: '权威导入' }
    const epochBefore = currentReaderAuthorityEpoch()
    act(() => { bumpReaderAuthorityEpoch() })
    expect(currentReaderAuthorityEpoch()).toBe(epochBefore + 1)
    renderLayer([authority])
    expect(Number(host!.querySelector('[data-testid="annotation-editor"]')?.getAttribute('data-authority-epoch'))).toBe(epochBefore + 1)
    expect(host!.querySelector('textarea')!.value).toBe('权威导入')

    invalidateAnnotationDraftsForStructure()
    saveAnnotationDraft(ANNO.id, '本地未决', true)
    const conflicted: Annotation = { ...ANNO, comment: '权威第二值' }
    act(() => { bumpReaderAuthorityEpoch() })
    renderLayer([conflicted])
    expect(host!.querySelector('textarea')!.value).toBe('本地未决')
    expect(host!.textContent).toContain('保存失败')
    expect(takeAnnotationDraft(ANNO.id)).toBeNull()
  })

  it('结构重读不清共享文本 H/R；对象身份保持', async () => {
    const paper = `authority-${ANNO.id}`
    const textTarget = { paperId: paper, kind: 'paper-note' } as const
    useReaderStore.setState({
      tabs: { [paper]: makeTab(paper) },
      order: [paper],
      activeId: paper
    })
    const ctl = new TextController(textTarget, '', {
      persist: () => Promise.resolve(true),
      persistRaw: () => Promise.resolve(true),
      historyWriteRaw: () => Promise.resolve(true),
      onChange: () => undefined
    })
    ctl.attach()
    ctl.edit('旧值')
    await act(async () => { await ctl.flush() })
    const scope = readerTextHistoryScope(textTarget)
    const stackBefore = readerTextHistoryRegistry.lookup(scope)
    mocks.listAnnotations.mockResolvedValue({ ok: true, data: [] })
    mocks.get.mockResolvedValue({ ok: true, data: null })
    invalidateAnnotationDraftsForStructure()
    const { reconcileReaderStructure } = await import('../../../src/renderer/features/reader/state/reader-structure-reconcile')
    await act(async () => { await reconcileReaderStructure() })
    const stackAfter = readerTextHistoryRegistry.lookup(scope)
    expect(stackAfter).toBe(stackBefore)
    expect(stackAfter?.depth('undo')).toBe(1)
    ctl.dispose()
  })
})

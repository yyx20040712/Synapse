// @vitest-environment jsdom
/**
 * [F-FOLDERFLOW-01 T6.3] 导入部分中止 → App 提取桥补驱（组件组合回归——真实
 * useFigureExtractionBridge + 真实 ImportDropZone + 真实 unwrap；FigureExtractor
 * 模块级 mock 同 figure-bridge 口径——jsdom 零 pdfjs）：
 * ①规范 Result 失败（reason=IMPORT_PARTIAL）经真实 unwrap 折叠为 ApiClientError
 *   ——原 catch 单发无载荷通知后仍走原错误 toast 一次；原发起组件已换页卸载时
 *   闭包照常通知；桥订阅通知走原 runOnce 恰一轮，拾起已建 figure_jobs 补完；
 * ②普通拒绝（Result 失败无 reason）零误驱（原错误 toast 零变）；
 * ③桥运行中通知→queued 补查（不并发第二轮，首轮毕恰补一轮）；
 * ④桥已卸载→通知零驱动（退订生效，原闭包不因通知崩溃）。
 * 通知无缓存无队列：无订阅者即逝，不重放。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub, stubApiEvents, toastSpy } from '../../utils/api-client-mock'

const pendingFigures = vi.fn()
const beginFigure = vi.fn()
const storeFigure = vi.fn()
const completeFigure = vi.fn()
const stubApi = makeApiStub({
  import_: { fromDialog: vi.fn(), fromFolder: vi.fn() },
  folders: { list: vi.fn() },
  figures: {
    pending: pendingFigures,
    begin: beginFigure,
    store: storeFigure,
    complete: completeFigure
  }
})
stubApiEvents({
  onImportProgress: vi.fn(() => () => undefined),
  onFoldersChanged: vi.fn(() => () => undefined)
})

/** FigureExtractor 模块级 mock（figure-bridge 同口径——桥编排面真实、零 pdfjs） */
const loadFigureDocument = vi.fn()
const extractDocFigures = vi.fn()
vi.mock('../../../src/renderer/shared/figures/FigureExtractor', () => ({
  loadFigureDocument: (...a: unknown[]) => loadFigureDocument(...(a as [string])),
  loadFigureOpCodes: vi.fn(async () => ({ save: 1, restore: 2, transform: 3, formBegin: 4, formEnd: 5, paintImageXObject: 6 })),
  makeProductionDeps: (over: { sendAsset: (a: unknown) => Promise<boolean> }) => ({
    ops: { save: 1, restore: 2, transform: 3, formBegin: 4, formEnd: 5, paintImageXObject: 6 },
    digest: async () => 'd',
    encodePng: async () => new Uint8Array(4),
    sendAsset: over.sendAsset,
    sleep: async () => undefined,
    now: () => 0
  }),
  extractDocFigures: (...a: unknown[]) => extractDocFigures(...(a as [unknown, unknown]))
}))
import { ImportDropZone } from '../../../src/renderer/features/library/ImportDropZone'
import { useFigureExtractionBridge } from '../../../src/renderer/shared/figures/useFigureExtractionBridge'
import { useImportBusyStore } from '../../../src/renderer/shared/import-busy.store'
import { useLibraryStore } from '../../../src/renderer/features/library/library.store'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const ASSET = { digest: 'a'.repeat(64), bytes: new Uint8Array(4), page: 1, width: 10, height: 10, ctmX: 0, ctmY: 0, ctmW: 100, ctmH: 100 }

/** 来源夹被删除时的失败回执。换夹引起的 CONFLICT 也通过同一 reason 通知提取桥。 */
const PARTIAL_MSG = '导入已中止，已导入 1 篇。来源夹已不存在，请重新核实当前夹'
const partialFail = {
  ok: false as const,
  error: { code: 'NOT_FOUND' as const, message: PARTIAL_MSG, reason: 'IMPORT_PARTIAL' }
}
type ImportFail = typeof partialFail

const onImportedSpy = vi.fn()

/** 组合宿主：App 级提取桥 + 导入条（withZone=false=换页卸载导入条、桥保持挂载） */
function Host({ withZone }: { withZone: boolean }): JSX.Element | null {
  useFigureExtractionBridge()
  return withZone ? <ImportDropZone onImported={onImportedSpy} targetFolderId="f-1" /> : null
}

let root: Root | null = null
let host: HTMLDivElement | null = null

async function render(withZone: boolean): Promise<void> {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => {
    root?.render(<Host withZone={withZone} />)
  })
}

async function rerender(withZone: boolean): Promise<void> {
  await act(async () => {
    root?.render(<Host withZone={withZone} />)
  })
}

async function unmount(): Promise<void> {
  await act(async () => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
}

async function flush(): Promise<void> {
  for (let i = 0; i < 12; i += 1) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

function findButton(label: string): HTMLButtonElement | undefined {
  return [...(host?.querySelectorAll('button') ?? [])].find(
    (b) => (b.textContent ?? '').replace('⟳', '') === label
  )
}

async function click(label: string): Promise<void> {
  const btn = findButton(label)
  expect(btn != null, `按钮存在：${label}`).toBe(true)
  await act(async () => {
    btn?.click()
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  stubApi.folders.list.mockReset()
  stubApi.folders.list.mockResolvedValue({
    ok: true as const,
    data: [{ id: 'f-1', name: '调研计划', position: 1, paperCount: 0 }]
  })
  stubApi.import_.fromDialog.mockReset()
  stubApi.import_.fromFolder.mockReset()
  pendingFigures.mockReset()
  pendingFigures.mockResolvedValue({ ok: true as const, data: { jobs: [] } })
  beginFigure.mockReset()
  beginFigure.mockResolvedValue({ ok: true as const, data: { token: 't-1', sha256: 'sha-1' } })
  storeFigure.mockReset()
  storeFigure.mockResolvedValue({ ok: true as const, data: { stored: true, figureId: 'fig-1', reason: null } })
  completeFigure.mockReset()
  completeFigure.mockResolvedValue({ ok: true as const, data: { status: 'ready' } })
  loadFigureDocument.mockReset()
  loadFigureDocument.mockResolvedValue({ numPages: 0, getPage: vi.fn(), destroy: vi.fn(async () => undefined) })
  extractDocFigures.mockReset()
  extractDocFigures.mockImplementation(async (_doc: unknown, deps: { sendAsset(a: typeof ASSET): Promise<boolean> }) => {
    const stored = await deps.sendAsset(ASSET)
    return { stored: stored ? 1 : 0, excess: 0, failed: 0 }
  })
  useImportBusyStore.getState().setBusy(false)
  useLibraryStore.setState({ pendingFolderId: null })
})

afterEach(async () => {
  await unmount()
})

describe('[F-FOLDERFLOW-01 T6.3] 导入部分中止 → 提取桥补驱（组合回归）', () => {
  it('①部分中止：换页卸载原发起组件后，原闭包单发通知驱动桥恰一轮并拾起已建任务（原错误 toast 一次，成功回调零调用）', async () => {
    // 导入调用可控挂起——先换页再落定（原发起组件卸载后失败沿仍由原闭包接管）
    let release!: (v: ImportFail) => void
    stubApi.import_.fromDialog.mockImplementationOnce(
      () =>
        new Promise<ImportFail>((resolve) => {
          release = resolve
        })
    )
    pendingFigures
      .mockResolvedValueOnce({ ok: true as const, data: { jobs: [] } })
      .mockResolvedValueOnce({
        ok: true as const,
        data: { jobs: [{ paperId: 'p-1', sha256: 's1' }] }
      })
      .mockResolvedValue({ ok: true as const, data: { jobs: [] } })
    await render(true)
    await flush()
    expect(pendingFigures, '挂载沿一轮').toHaveBeenCalledTimes(1)
    await click('导入 PDF')
    expect(stubApi.import_.fromDialog).toHaveBeenCalledTimes(1)
    await rerender(false)
    expect(host?.querySelectorAll('button').length, '导入条已随页卸载、桥保持').toBe(0)
    await act(async () => {
      release(partialFail)
      await Promise.resolve()
    })
    await flush()
    expect(pendingFigures, '通知恰驱动一轮（挂载沿 1 + 中止沿 1，无重放）').toHaveBeenCalledTimes(2)
    expect(beginFigure, '已建 figure_jobs 补完').toHaveBeenCalledTimes(1)
    expect(beginFigure).toHaveBeenCalledWith({ paperId: 'p-1' })
    expect(completeFigure).toHaveBeenCalledWith({ token: 't-1', excess: 0, failed: 0 })
    expect(toastSpy, '原错误 toast 一次').toHaveBeenCalledTimes(1)
    expect(toastSpy).toHaveBeenCalledWith(PARTIAL_MSG, 'error')
    expect(onImportedSpy, '不调用成功回调').not.toHaveBeenCalled()
  })

  it('②普通拒绝（Result 失败无 reason）→原错误 toast 零变、桥零误驱', async () => {
    stubApi.import_.fromDialog.mockResolvedValueOnce({
      ok: false as const,
      error: { code: 'IO_ERROR', message: '导入失败：文件不可读' }
    })
    await render(true)
    await flush()
    await click('导入 PDF')
    await flush()
    expect(toastSpy).toHaveBeenCalledTimes(1)
    expect(toastSpy).toHaveBeenCalledWith('导入失败：文件不可读', 'error')
    expect(pendingFigures, '无 reason 不通知').toHaveBeenCalledTimes(1)
    expect(beginFigure).not.toHaveBeenCalled()
    expect(completeFigure).not.toHaveBeenCalled()
  })

  it('③桥运行中通知→queued 补查：不并发第二轮，首轮毕恰补一轮', async () => {
    let releasePending!: () => void
    pendingFigures
      .mockImplementationOnce(
        () =>
          new Promise<{ ok: true; data: { jobs: [] } }>((resolve) => {
            releasePending = () => resolve({ ok: true, data: { jobs: [] } })
          })
      )
      .mockResolvedValueOnce({
        ok: true as const,
        data: { jobs: [{ paperId: 'p-9', sha256: 's9' }] }
      })
      .mockResolvedValue({ ok: true as const, data: { jobs: [] } })
    stubApi.import_.fromDialog.mockResolvedValueOnce({
      ok: false as const,
      error: { ...partialFail.error, code: 'CONFLICT' as const }
    })
    await render(true)
    await act(async () => {
      await Promise.resolve()
    })
    expect(pendingFigures, '挂载沿在途（running）').toHaveBeenCalledTimes(1)
    await click('导入 PDF')
    await flush()
    expect(toastSpy, '原错误 toast 零变').toHaveBeenCalledWith(PARTIAL_MSG, 'error')
    expect(pendingFigures, '运行中不并发第二轮（queued 置位）').toHaveBeenCalledTimes(1)
    expect(beginFigure).not.toHaveBeenCalled()
    await act(async () => {
      releasePending()
      for (let i = 0; i < 12; i += 1) await Promise.resolve()
    })
    await flush()
    expect(pendingFigures, '首轮毕恰补一轮').toHaveBeenCalledTimes(2)
    expect(beginFigure).toHaveBeenCalledTimes(1)
    expect(beginFigure).toHaveBeenCalledWith({ paperId: 'p-9' })
  })

  it('④桥已卸载：通知零驱动（退订生效）、原闭包不因通知崩溃', async () => {
    let release!: (v: ImportFail) => void
    stubApi.import_.fromDialog.mockImplementationOnce(
      () =>
        new Promise<ImportFail>((resolve) => {
          release = resolve
        })
    )
    await render(true)
    await flush()
    expect(pendingFigures).toHaveBeenCalledTimes(1)
    await click('导入 PDF')
    await unmount()
    await act(async () => {
      release(partialFail)
      await Promise.resolve()
    })
    await flush()
    expect(toastSpy, '原错误 toast 仍一次（全局面）').toHaveBeenCalledTimes(1)
    expect(pendingFigures, '通知零驱动').toHaveBeenCalledTimes(1)
    expect(beginFigure).not.toHaveBeenCalled()
  })
})

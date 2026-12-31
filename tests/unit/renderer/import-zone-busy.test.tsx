// @vitest-environment jsdom
/**
 * [T6.3] 导入条全局 busy 单源（useImportBusyStore）定向（progress 会话过滤
 * 既有 import-dropzone 合约不动）：
 * ①组件重挂不重复发起——重挂窗全局 busy 存活，新实例按钮随全局 busy 禁用，
 *   再点零第二笔；
 * ②不提前解忙——卸载/重挂期间全局 busy 由发起闭包持有至落定；
 * ③切库在途（选夹已提交回执未落定 pendingFolderId 非空）不新接冲突导入
 *   （info 告知+零 invoke+不计忙）；
 * ④重挂窗按钮随全局 busy 禁用、不渲染他实例会话进度行（INV-52 B 面会话
 *   过滤合约原样保留——进度=本实例会话面）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import type { ImportProgressEvent } from '../../../src/shared/ipc/schemas'
import { makeApiStub, stubApiEvents, toastSpy } from '../../utils/api-client-mock'

const stubApi = makeApiStub({
  import_: { fromDialog: vi.fn(), fromFolder: vi.fn() },
  folders: { list: vi.fn() }
})
const holder = { cb: null as ((e: ImportProgressEvent) => void) | null }
stubApiEvents({
  onImportProgress: vi.fn((cb: (e: ImportProgressEvent) => void) => {
    holder.cb = cb
    return () => {
      holder.cb = null
    }
  }),
  onFoldersChanged: vi.fn(() => () => undefined)
})

import { ImportDropZone } from '../../../src/renderer/features/library/ImportDropZone'
import { useImportBusyStore } from '../../../src/renderer/shared/import-busy.store'
import { useLibraryStore } from '../../../src/renderer/features/library/library.store'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

/** 空结果 resolve 形状（用户取消静默面——零 toast 零刷新） */
const emptyOk = { ok: true as const, data: { imported: [], duplicates: [], failed: [] } }
type EmptyOk = typeof emptyOk

let root: Root | null = null
let host: HTMLDivElement | null = null

async function renderZone(node: ReactNode): Promise<void> {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => {
    root?.render(node)
  })
  for (let i = 0; i < 3; i += 1) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

async function unmountZone(): Promise<void> {
  await act(async () => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
}

async function settle(turns = 4): Promise<void> {
  for (let i = 0; i < turns; i += 1) {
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

function statusText(): string | null {
  return host?.querySelector('[role="status"]')?.textContent ?? null
}

async function emit(e: ImportProgressEvent): Promise<void> {
  expect(holder.cb, '事件回调已注册').not.toBeNull()
  await act(async () => {
    holder.cb!(e)
  })
}

function zone(): ReactNode {
  return <ImportDropZone onImported={() => undefined} targetFolderId="f-1" />
}

beforeEach(() => {
  vi.clearAllMocks()
  holder.cb = null
  stubApi.folders.list.mockResolvedValue({
    ok: true,
    data: [{ id: 'f-1', name: '调研计划', position: 1, paperCount: 0 }]
  })
  stubApi.import_.fromDialog.mockReset()
  stubApi.import_.fromFolder.mockReset()
  useImportBusyStore.getState().setBusy(false)
  useLibraryStore.setState({ pendingFolderId: null })
  toastSpy.mockClear()
})

afterEach(async () => {
  await unmountZone()
})

describe('T6.3 导入条全局 busy 单源', () => {
  it('组件重挂不重复发起：全局 busy 存活、新实例按钮禁用、再点零第二笔', async () => {
    let release!: () => void
    stubApi.import_.fromDialog.mockImplementationOnce(
      () =>
        new Promise<EmptyOk>((resolve) => {
          release = () => resolve(emptyOk)
        })
    )
    await renderZone(zone())
    await click('导入 PDF')
    expect(stubApi.import_.fromDialog).toHaveBeenCalledTimes(1)
    expect(useImportBusyStore.getState().busy, '发起后全局 busy').toBe(true)
    await unmountZone()
    expect(useImportBusyStore.getState().busy, '卸载不提前解忙（发起闭包持有）').toBe(true)
    await renderZone(zone())
    expect(useImportBusyStore.getState().busy, '重挂读全局 busy').toBe(true)
    expect(findButton('导入 PDF')?.disabled, '重挂窗按钮随全局 busy 禁用').toBe(true)
    await click('导入 PDF')
    expect(stubApi.import_.fromDialog, '重挂窗再点零第二笔').toHaveBeenCalledTimes(1)
    await act(async () => {
      release()
      await settle()
    })
    expect(useImportBusyStore.getState().busy, '落定后解忙').toBe(false)
    expect(findButton('导入 PDF')?.disabled, '落定后按钮恢复').toBe(false)
  })

  it('切库在途（选夹回执未落定）不新接冲突导入', async () => {
    await renderZone(zone())
    act(() => {
      useLibraryStore.getState().setSelectPending('f-2')
    })
    await click('导入 PDF')
    expect(stubApi.import_.fromDialog, '切库窗零 invoke').not.toHaveBeenCalled()
    expect(toastSpy).toHaveBeenCalledWith('文件夹切换中，请稍候再导入', 'info')
    expect(useImportBusyStore.getState().busy, '拒绝不计忙').toBe(false)
  })

  it('重挂窗：按钮随全局 busy 禁用、不渲染他实例会话进度行（INV-52 B 面保留）', async () => {
    let release!: () => void
    stubApi.import_.fromDialog.mockImplementationOnce(
      () =>
        new Promise<EmptyOk>((resolve) => {
          release = () => resolve(emptyOk)
        })
    )
    await renderZone(zone())
    await click('导入 PDF')
    await emit({ phase: 'copying', current: 1, total: 2, fileName: 'a.pdf', sessionId: 's1' })
    expect(statusText(), '本实例在途进度显').toContain('复制文件')
    await unmountZone()
    await renderZone(zone())
    expect(useImportBusyStore.getState().busy, '全局 busy 存活').toBe(true)
    expect(findButton('导入 PDF')?.disabled, '重挂窗按钮随全局 busy 禁用').toBe(true)
    expect(statusText(), '重挂窗不渲染他实例会话进度行').toBeNull()
    await act(async () => {
      release()
      await settle()
    })
    expect(useImportBusyStore.getState().busy, '落定后解忙').toBe(false)
    expect(statusText(), '落定后进度行收起').toBeNull()
  })
})

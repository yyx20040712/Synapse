// @vitest-environment jsdom
/**
 * [T6.3] 确认支路实删在途登记定向（离夹检查两支路全覆盖；静默支路
 * useFolderDelete/usePaperDelete 既有登记不动，部分成功/剩余重试/取消语义
 * 零变——存量 tag-dropdown-delete、paper-delete 合约不触碰）：
 * ①FolderDeleteDialog 确认=folders.delete 经 observePreparingWrite 登记，
 *   落定后解除并收口；
 * ②TagDeleteConfirm 整批删除在途登记覆盖批次全程（首笔发起至末笔落定），
 *   全删成功才收口。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { makeApiStub, toastSpy } from '../../utils/api-client-mock'

const stubApi = makeApiStub({
  lineage: { graph: vi.fn() },
  folders: { delete: vi.fn() },
  tags: { delete: vi.fn(), list: vi.fn() }
})

import { FolderDeleteDialog } from '../../../src/renderer/features/library/FolderDialogs'
import { TagDeleteConfirm } from '../../../src/renderer/features/tags/TagDeleteConfirm'
import { hasPendingNavigationWork } from '../../../src/renderer/app/folder-work'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | null = null
let host: HTMLDivElement | null = null

async function renderTree(node: ReactNode): Promise<void> {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => {
    root?.render(node)
  })
}

async function settle(turns = 6): Promise<void> {
  for (let i = 0; i < turns; i += 1) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

function buttonByLabel(label: string): HTMLButtonElement | undefined {
  return [...(host?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find(
    (b) => (b.textContent ?? '').trim() === label
  )
}

afterEach(async () => {
  await act(async () => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
})

beforeEach(() => {
  vi.clearAllMocks()
  toastSpy.mockClear()
})

describe('T6.3 确认支路实删在途登记', () => {
  it('文件夹删除确认支路：实删在途计入离夹检查，落定后收口', async () => {
    stubApi.lineage.graph.mockResolvedValue({ ok: true, data: { nodes: [], edges: [] } })
    let release!: () => void
    stubApi.folders.delete.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ ok: true as const, data: { ok: true } })
        })
    )
    const onDone = vi.fn()
    const onClose = vi.fn()
    await renderTree(
      <FolderDeleteDialog folder={{ id: 'f-1', name: '甲图', position: 1, paperCount: 2 }} onClose={onClose} onDone={onDone} />
    )
    await settle()
    const del = buttonByLabel('删除文件夹')
    expect(del != null, '计数落定后确认钮启用').toBe(true)
    expect(del?.disabled).toBe(false)
    await act(async () => {
      del!.click()
    })
    await settle(2)
    expect(stubApi.folders.delete).toHaveBeenCalledTimes(1)
    expect(hasPendingNavigationWork(), '确认支路实删在途计入离夹检查').toBe(true)
    await act(async () => {
      release()
      await settle()
    })
    expect(hasPendingNavigationWork(), '落定后解除（onDone 重载=读面不计入）').toBe(false)
    expect(onDone).toHaveBeenCalledWith('f-1')
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('标签整批删除：在途登记覆盖批次全程，落定后解除+收口', async () => {
    stubApi.tags.list.mockResolvedValue({ ok: true, data: [] })
    const releases: Array<() => void> = []
    stubApi.tags.delete.mockImplementation(
      () =>
        new Promise((resolve) => {
          releases.push(() => resolve({ ok: true as const, data: { ok: true } }))
        })
    )
    const onFilterChange = vi.fn()
    const onMutated = vi.fn()
    const onClose = vi.fn()
    await renderTree(
      <TagDeleteConfirm
        targets={[
          { id: 't1', name: '甲', color: null, paperCount: 1 },
          { id: 't2', name: '乙', color: null, paperCount: 1 }
        ]}
        selectedTagIds={['t1', 't2']}
        onFilterChange={onFilterChange}
        onMutated={onMutated}
        onClose={onClose}
        folderId="f-1"
      />
    )
    await act(async () => {
      buttonByLabel('删除')!.click()
    })
    await settle(2)
    expect(stubApi.tags.delete, '批次首笔发起').toHaveBeenCalledTimes(1)
    expect(hasPendingNavigationWork(), '批次首笔在途=登记').toBe(true)
    await act(async () => {
      releases[0]!()
      await settle()
    })
    expect(stubApi.tags.delete, '首笔落定后第二笔接续（批次串行）').toHaveBeenCalledTimes(2)
    expect(hasPendingNavigationWork(), '批次第二笔在途=登记连续').toBe(true)
    await act(async () => {
      releases[1]!()
      await settle()
    })
    expect(hasPendingNavigationWork(), '批次末笔落定后解除').toBe(false)
    expect(onFilterChange).toHaveBeenCalledWith([])
    expect(onClose, '全删成功才收口').toHaveBeenCalledTimes(1)
    expect(toastSpy, '全删成功零错误 toast').not.toHaveBeenCalled()
  })
})

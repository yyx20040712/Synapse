// @vitest-environment jsdom
/**
 * [T6.3] 文献删除确认支路定向（LibraryPage 真挂载+行菜单真实入口——引用
 * paper-row-scope-world 夹具，不全局默认核夹；静默支路既有 paper-delete
 * 合约不动）：
 * ①确认支路（预检+级联门等待后）实删经 observePreparingWrite 登记离夹检查，
 *   收尾读不计入；
 * ②弹窗开着期间范围实例换代（同夹甲→乙→甲归来的新实例）→ 旧意图拒绝：
 *   零写+info 告知+弹窗关——文献须真实同一列表目标。
 */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub, stubApiEvents, toastSpy } from '../../utils/api-client-mock'
import type { PaperSummary } from '../../../src/shared/models/paper'

let foldersNow: Array<{ id: string; name: string; position: number; paperCount: number }> = [
  { id: '__main__', name: '主图', position: 0, paperCount: 1 },
  { id: 'f-1', name: '调研计划', position: 1, paperCount: 2 }
]
const stubApi = makeApiStub({
  library: { list: vi.fn(), detail: vi.fn() },
  folders: { list: vi.fn() },
  papers: { delete: vi.fn() },
  tags: { list: vi.fn() }
})
stubApiEvents({
  onFoldersChanged: vi.fn(() => () => undefined),
  onImportProgress: vi.fn(() => () => undefined)
})

import { LibraryPageWithFolderRows } from './library-directory-fixture'
import { hasPendingNavigationWork } from '../../../src/renderer/app/folder-work'
import {
  createLibraryHarness,
  installScopeFolder,
  scopeDetail,
  scopeSummary,
  type ScopeSeed
} from './paper-row-scope-world'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

/** 已核 C 身份（当前夹=调研计划 f-1） */
const SCOPE: ScopeSeed = {
  workspaceId: 'ws-confirm-src',
  generation: 'gen-confirm-src',
  folderId: 'f-1',
  folderEpoch: 0
}

/** 普通列表按请求夹闭合造数 */
const byFolder: Record<string, PaperSummary[]> = {}

const page = createLibraryHarness()

function setList(items: PaperSummary[]): void {
  byFolder['f-1'] = items
}

function dialog(): HTMLElement | null {
  return page.host()?.querySelector('[role="dialog"]') ?? null
}

function dialogButton(label: string): HTMLButtonElement | undefined {
  return [...(dialog()?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find(
    (b) => (b.textContent ?? '').trim() === label
  )
}

async function clickDeleteMenu(id: string): Promise<void> {
  const r = page.rowByTitle(`论文${id}`)
  expect(r != null, `行存在：论文${id}`).toBe(true)
  await act(async () => {
    r!.dispatchEvent(
      new MouseEvent('contextmenu', { clientX: 220, clientY: 160, bubbles: true, cancelable: true })
    )
  })
  const menuEl = page.host()?.querySelector('[data-testid="paper-row-menu"]') ?? null
  const item = [...(menuEl?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find(
    (b) => (b.textContent ?? '').trim() === '删除文献'
  )
  expect(item != null, '菜单删除项存在').toBe(true)
  await act(async () => {
    item!.click()
  })
  await page.settle()
}

beforeEach(() => {
  Element.prototype.scrollIntoView = () => undefined
  vi.clearAllMocks()
  foldersNow = [
    { id: '__main__', name: '主图', position: 0, paperCount: 1 },
    { id: 'f-1', name: '调研计划', position: 1, paperCount: 2 }
  ]
  stubApi.library.list.mockImplementation(async (q: { folderScope?: { folderId?: string } }) => {
    const items = byFolder[q.folderScope?.folderId ?? ''] ?? []
    return { ok: true as const, data: { items, total: items.length } }
  })
  stubApi.folders.list.mockImplementation(async () => ({ ok: true, data: foldersNow }))
  stubApi.tags.list.mockResolvedValue({ ok: true, data: [] })
  stubApi.papers.delete.mockReset()
  stubApi.papers.delete.mockResolvedValue({ ok: true, data: { ok: true } })
  toastSpy.mockClear()
  for (const key of Object.keys(byFolder)) delete byFolder[key]
  byFolder['f-1'] = []
  installScopeFolder(SCOPE)
})

afterEach(async () => {
  await page.unmount()
})

describe('T6.3 文献删除确认支路：来源复核与在途登记', () => {
  it('确认支路实删在途计入离夹检查，落定后解除（收尾读不计入）', async () => {
    setList([scopeSummary('p1', 'f-1')])
    stubApi.library.detail.mockResolvedValue({
      ok: true,
      data: scopeDetail('p1', 'f-1', { edgeCount: 3 })
    })
    let release!: () => void
    stubApi.papers.delete.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ ok: true as const, data: { ok: true } })
        })
    )
    await page.render(<LibraryPageWithFolderRows />)
    await clickDeleteMenu('p1')
    expect(dialog() != null, '保护弹窗在场').toBe(true)
    await act(async () => {
      dialogButton('删除文献')!.click()
    })
    await page.settle()
    expect(stubApi.papers.delete).toHaveBeenCalledTimes(1)
    expect(hasPendingNavigationWork(), '确认支路实删在途计入离夹检查').toBe(true)
    await act(async () => {
      release()
      await page.settle()
    })
    expect(hasPendingNavigationWork(), '落定后解除（收尾重载不计入）').toBe(false)
    expect(dialog(), '成功收口弹窗关').toBeNull()
  })

  it('甲→乙→甲旧意图拒绝：范围实例换代后确认零写+info 告知+弹窗关', async () => {
    setList([scopeSummary('p1', 'f-1')])
    stubApi.library.detail.mockResolvedValue({
      ok: true,
      data: scopeDetail('p1', 'f-1', { edgeCount: 3 })
    })
    await page.render(<LibraryPageWithFolderRows />)
    await clickDeleteMenu('p1')
    expect(dialog() != null, '保护弹窗在场').toBe(true)
    // 弹窗开着期间范围实例换代：同夹 f-1 新实例（甲→乙→甲归来的旧意图——
    // installScopeFolder 经生产通道换装，旧 ctx 引用不再在装）
    act(() => {
      installScopeFolder({ ...SCOPE, folderEpoch: 1 })
    })
    await act(async () => {
      dialogButton('删除文献')!.click()
    })
    await page.settle()
    expect(stubApi.papers.delete, '旧意图零写').not.toHaveBeenCalled()
    expect(toastSpy).toHaveBeenCalledWith('文献列表已变化，已取消本次删除', 'info')
    expect(dialog(), '旧意图已废弹窗关').toBeNull()
  })
})

// @vitest-environment jsdom
/**
 * [F-UIRES-01 批 B] 文献删除流 renderer 矩阵（设计稿 §2.4 态空间全跨格序列——
 * idle→prechecking→deleting/confirming→收尾两分支）。
 *
 * 覆盖：菜单三项版（删除文献点亮）/静默分支两判据（无节点∨edgeCount=0→直删
 * +无 Dialog）/保护分支（edgeCount>0→Dialog 三要素：标题+连带句+图名+连线数）/
 * 取消零调用/确认+收尾两分支（被删行=选中→selectPaper(null)；他行→保持）/
 * 失败→toast+选中不动/预检失败 fail-closed/在途守卫（同 id 静默早退+异 id info
 * toast）/图名派生。always-active（不经 guardedDescribe）。
 * [T6.1 proofs 对照] 前提随范围收紧改写（tests-map「列表、拖放、标签与旧夹具」
 * 表行 3，夹具级迁移——异夹保护不删）：已核 C 经 paper-row-scope-world 局部
 * 显式安装（不全局默认 ready），列表只查已核实夹且按请求夹闭合造数；原「删
 * p1 后 p2 他夹仍在列表」的混列前提退役——改为同夹两篇（删除选中清/删非选
 * 中不清）+他夹对照篇存活但不混入来源夹列表、换装后实读在场；detail 归属≠
 * 已核夹=预检拒绝（folderId=null 无归属防御形态随 016 NOT NULL+范围收紧不可
 * 达——原「null→主图」观察点移至 W4⑤ 目录竞态例，本件锁 fail-closed 新面）。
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
  papers: { moveFolder: vi.fn(), delete: vi.fn() },
  tags: { list: vi.fn() }
})
stubApiEvents({
  onFoldersChanged: vi.fn(() => () => undefined),
  onImportProgress: vi.fn(() => () => undefined)
})

import { LibraryPageWithFolderRows } from './library-directory-fixture'
import { useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { hasPendingNavigationWork } from '../../../src/renderer/app/folder-work'
import {
  createLibraryHarness,
  installScopeFolder,
  scopeDetail,
  scopeSummary,
  type ScopeSeed
} from './paper-row-scope-world'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

/** [T6.1 proofs 对照] 已核 C 身份（本件当前夹=调研计划 f-1；他夹对照=主图） */
const SCOPE: ScopeSeed = {
  workspaceId: 'ws-paper-del',
  generation: 'gen-paper-del',
  folderId: 'f-1',
  folderEpoch: 0
}

/** 普通列表按请求夹闭合造数（响应归属单点——任一行越域整批拒） */
const byFolder: Record<string, PaperSummary[]> = {}

const page = createLibraryHarness()

/** 受控列表态：按当前夹播种（挂载 load 经生产通道实读发布——不直写 store 行） */
function setList(items: PaperSummary[]): void {
  byFolder['f-1'] = items
}

function row(id: string): HTMLElement | undefined {
  return page.rowByTitle(`论文${id}`)
}

function menu(): HTMLElement | null {
  return page.host()?.querySelector('[data-testid="paper-row-menu"]') ?? null
}

function dialog(): HTMLElement | null {
  return page.host()?.querySelector('[role="dialog"]') ?? null
}

function dialogButton(label: string): HTMLButtonElement | undefined {
  return [...(dialog()?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find(
    (b) => (b.textContent ?? '').trim() === label
  )
}

async function rightClickRow(id: string): Promise<void> {
  const r = row(id)
  expect(r, `行存在：论文${id}`).toBeDefined()
  await act(async () => {
    r!.dispatchEvent(
      new MouseEvent('contextmenu', { clientX: 220, clientY: 160, bubbles: true, cancelable: true })
    )
  })
}

/** 右键行→点菜单「删除文献」（菜单即收起——§2.4） */
async function clickDeleteMenu(id: string): Promise<void> {
  await rightClickRow(id)
  const item = [...(menu()?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find(
    (b) => (b.textContent ?? '').trim() === '删除文献'
  )
  expect(item, '菜单删除项存在').toBeDefined()
  await act(async () => {
    item!.click()
  })
  await page.settle()
}

beforeEach(() => {
  Element.prototype.scrollIntoView = () => undefined
  vi.clearAllMocks()
  stubApi.library.list.mockReset()
  stubApi.library.detail.mockReset()
  stubApi.folders.list.mockReset()
  stubApi.papers.moveFolder.mockReset()
  stubApi.papers.delete.mockReset()
  stubApi.tags.list.mockReset()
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
  stubApi.papers.delete.mockResolvedValue({ ok: true, data: { ok: true } })
  toastSpy.mockClear()
  for (const key of Object.keys(byFolder)) delete byFolder[key]
  byFolder['f-1'] = []
  // [T6.1] 局部显式安装已核实夹（生产通道 installActiveContext——不全局默认 ready）
  installScopeFolder(SCOPE)
})

afterEach(async () => {
  await page.unmount()
})

describe('F-UIRES-01 批 B 菜单三项版（删除项点亮）', () => {
  it('右键行→菜单三项：在阅读器中打开/移动到文件夹/删除文献（danger）；星标项零渲染（DB 窗口）', async () => {
    setList([scopeSummary('p1', 'f-1')])
    await page.render(<LibraryPageWithFolderRows />)
    await rightClickRow('p1')
    expect(menu()).not.toBeNull()
    expect(menu()?.textContent).toContain('在阅读器中打开')
    expect(menu()?.textContent).toContain('移动到文件夹')
    expect(menu()?.textContent).toContain('删除文献')
    expect(menu()?.textContent).toContain('星标') // [F-DBCAMP-01 DB-4 A2] 星标项点亮（未星标行文案）
    // danger 色（§3.5——var(--danger)）
    const del = [...(menu()?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find(
      (b) => (b.textContent ?? '').trim() === '删除文献'
    )
    expect(del?.style.color).toBe('var(--danger)')
  })
})

describe('F-UIRES-01 批 B 删除流态空间（§2.4）', () => {
  it('静默判据①：无节点（detail.lineage 省略）→直删+无 Dialog+收尾重载', async () => {
    setList([scopeSummary('p1', 'f-1')])
    stubApi.library.detail.mockResolvedValue({ ok: true, data: scopeDetail('p1', 'f-1') })
    await page.render(<LibraryPageWithFolderRows />)
    const listCallsBefore = stubApi.library.list.mock.calls.length
    await clickDeleteMenu('p1')
    expect(stubApi.library.detail).toHaveBeenCalledWith({ paperId: 'p1' })
    expect(stubApi.papers.delete).toHaveBeenCalledWith({ paperId: 'p1' })
    expect(dialog()).toBeNull()
    expect(stubApi.library.list.mock.calls.length).toBeGreaterThan(listCallsBefore) // 收尾重载
  })

  it('静默判据②：节点无边（edgeCount=0）→直删+无 Dialog', async () => {
    setList([scopeSummary('p1', 'f-1')])
    stubApi.library.detail.mockResolvedValue({ ok: true, data: scopeDetail('p1', 'f-1', { edgeCount: 0 }) })
    await page.render(<LibraryPageWithFolderRows />)
    await clickDeleteMenu('p1')
    expect(stubApi.papers.delete).toHaveBeenCalledTimes(1)
    expect(stubApi.papers.delete).toHaveBeenCalledWith({ paperId: 'p1' })
    expect(dialog()).toBeNull()
  })

  it('保护分支：节点有边（edgeCount>0）→Dialog 三要素（标题+连带句+图名+连线数）+零直删', async () => {
    setList([scopeSummary('p1', 'f-1')])
    stubApi.library.detail.mockResolvedValue({ ok: true, data: scopeDetail('p1', 'f-1', { edgeCount: 3 }) })
    await page.render(<LibraryPageWithFolderRows />)
    await clickDeleteMenu('p1')
    expect(dialog()).not.toBeNull()
    expect(dialog()?.textContent).toContain('删除文献？')
    expect(dialog()?.textContent).toContain('同时移除其节点与全部连线')
    expect(dialog()?.textContent).toContain('调研计划') // 图名（folders.list 派生=已核夹实名）
    expect(dialog()?.textContent).toContain('3 条连线') // [RR1-4] 连线数整句锚（防裸数字误配）
    expect(stubApi.papers.delete).not.toHaveBeenCalled() // 未确认零调用
  })

  it('图名派生：folderId=null（016 后无归属防御形态）→范围预检拒绝 fail-closed（零 delete 零 Dialog；主图兜底观察点=W4⑤ 目录竞态例）', async () => {
    // [T6.1 对照] detail 归属≠已核夹（null 不可能属当前夹）=预检拒绝（
    // usePaperDelete stillCurrent/归属核——016 列级 NOT NULL 后 null 无归属历史
    // 行形态已消亡；原「null→主图」映射分支保留为防御读面，观察点移 W4⑤）
    const legacyNull = null as unknown as string
    setList([scopeSummary('p1', 'f-1')])
    stubApi.library.detail.mockResolvedValue({ ok: true, data: scopeDetail('p1', legacyNull, { edgeCount: 2 }) })
    await page.render(<LibraryPageWithFolderRows />)
    await clickDeleteMenu('p1')
    expect(toastSpy).toHaveBeenCalledWith('无法确认该文献的脉络图状态，已取消删除', 'error')
    expect(stubApi.papers.delete).not.toHaveBeenCalled()
    expect(dialog()).toBeNull()
  })

  it('取消→零 delete 调用+弹窗关闭', async () => {
    setList([scopeSummary('p1', 'f-1')])
    stubApi.library.detail.mockResolvedValue({ ok: true, data: scopeDetail('p1', 'f-1', { edgeCount: 3 }) })
    await page.render(<LibraryPageWithFolderRows />)
    await clickDeleteMenu('p1')
    await act(async () => {
      dialogButton('取消')!.click()
    })
    await page.settle()
    expect(stubApi.papers.delete).not.toHaveBeenCalled()
    expect(dialog()).toBeNull()
  })

  it('确认→delete 调用+收尾：被删行=当前选中→selectPaper(null)（抽屉随清）；他夹存活但不混列', async () => {
    // [T6.1 对照] 原「删 p1 后 p2 他夹仍在列表」混列前提退役：同夹两篇（p1/p2
    // ∈已核夹）验选中清；他夹对照篇 p3 存活但不混入来源夹列表，换装后实读在场
    setList([scopeSummary('p1', 'f-1'), scopeSummary('p2', 'f-1')])
    byFolder['__main__'] = [scopeSummary('p3', '__main__')]
    stubApi.library.detail.mockImplementation(async (q: { paperId: string }) => ({
      ok: true,
      data: scopeDetail(q.paperId, 'f-1', q.paperId === 'p1' ? { edgeCount: 3 } : undefined)
    }))
    await page.render(<LibraryPageWithFolderRows />)
    await act(async () => {
      useLibraryStore.setState({ selectedId: 'p1' })
    })
    await clickDeleteMenu('p1')
    // 重载后来源夹列表无 p1（被删必离开）
    byFolder['f-1'] = [scopeSummary('p2', 'f-1')]
    await act(async () => {
      dialogButton('删除文献')!.click()
    })
    await page.settle()
    expect(stubApi.papers.delete).toHaveBeenCalledWith({ paperId: 'p1' })
    expect(stubApi.papers.delete, '异夹保护：p3 不被连带删除').toHaveBeenCalledTimes(1)
    expect(useLibraryStore.getState().selectedId).toBeNull()
    expect(row('p2'), '同夹幸存行在场').toBeDefined()
    expect(row('p3'), '他夹对照篇不混入来源夹列表').toBeUndefined()
    // 他夹存活实读：换装至他夹后 p3 真实在场
    act(() => { installScopeFolder({ ...SCOPE, folderId: '__main__', folderEpoch: 1 }) })
    await act(async () => {
      void useLibraryStore.getState().load()
    })
    await page.settle()
    expect(row('p3'), '他夹对照篇存活（目标夹实读在场）').toBeDefined()
  })

  it('确认→收尾：他行选中→保持（selectPaper 不动）', async () => {
    setList([scopeSummary('p1', 'f-1'), scopeSummary('p2', 'f-1')])
    stubApi.library.detail.mockImplementation(async (q: { paperId: string }) => ({
      ok: true,
      data: scopeDetail(q.paperId, 'f-1', q.paperId === 'p1' ? { edgeCount: 3 } : undefined)
    }))
    await page.render(<LibraryPageWithFolderRows />)
    await act(async () => {
      useLibraryStore.setState({ selectedId: 'p2' })
    })
    await clickDeleteMenu('p1')
    byFolder['f-1'] = [scopeSummary('p2', 'f-1')]
    await act(async () => {
      dialogButton('删除文献')!.click()
    })
    await page.settle()
    expect(stubApi.papers.delete).toHaveBeenCalledTimes(1)
    expect(useLibraryStore.getState().selectedId, '他行选中→保持').toBe('p2')
  })

  it('删除失败→ApiClientError.message 透传 toast+选中不动+列表零动作', async () => {
    setList([scopeSummary('p1', 'f-1')])
    stubApi.library.detail.mockResolvedValue({ ok: true, data: scopeDetail('p1', 'f-1') })
    stubApi.papers.delete.mockResolvedValue({
      ok: false,
      error: { code: 'CONFLICT', message: '脉络图编辑保存中，请先完成保存再操作文献归属' }
    })
    await page.render(<LibraryPageWithFolderRows />)
    await act(async () => {
      useLibraryStore.setState({ selectedId: 'p1' })
    })
    const listCallsBefore = stubApi.library.list.mock.calls.length
    await clickDeleteMenu('p1')
    expect(toastSpy).toHaveBeenCalledWith('脉络图编辑保存中，请先完成保存再操作文献归属', 'error')
    expect(useLibraryStore.getState().selectedId).toBe('p1') // 选中不动
    expect(stubApi.library.list.mock.calls.length).toBe(listCallsBefore) // 列表保持零动作
  })

  it('[裁决部 C1] 弹窗路径删除失败→Dialog 仍开（toast+可重试）——RR1-2b 失败态先例（FolderDeleteDialog 同型）', async () => {
    setList([scopeSummary('p1', 'f-1')])
    stubApi.library.detail.mockResolvedValue({ ok: true, data: scopeDetail('p1', 'f-1', { edgeCount: 3 }) })
    // 第一次确认失败（Once 覆盖），回落 beforeEach 缺省成功——重试路径自证
    stubApi.papers.delete.mockResolvedValueOnce({
      ok: false,
      error: { code: 'CONFLICT', message: '脉络图编辑保存中，请先完成保存再操作文献归属' }
    })
    await page.render(<LibraryPageWithFolderRows />)
    await clickDeleteMenu('p1')
    await act(async () => {
      dialogButton('删除文献')!.click()
    })
    await page.settle()
    expect(toastSpy).toHaveBeenCalledWith('脉络图编辑保存中，请先完成保存再操作文献归属', 'error')
    expect(dialog()).not.toBeNull() // 失败=弹窗保持开可重试（主控裁定随 FolderDeleteDialog 先例）
    // 可重试：busy 已复位，第二次确认走缺省成功→onDone+onClose
    byFolder['f-1'] = []
    await act(async () => {
      dialogButton('删除文献')!.click()
    })
    await page.settle()
    expect(stubApi.papers.delete).toHaveBeenCalledTimes(2)
    expect(dialog()).toBeNull()
  })

  it('预检失败→fail-closed：error toast+零 delete 零 Dialog（useFolderDelete 同判据先例）', async () => {
    setList([scopeSummary('p1', 'f-1')])
    stubApi.library.detail.mockResolvedValue({
      ok: false,
      error: { code: 'NOT_FOUND', message: '文献不存在：p1' }
    })
    await page.render(<LibraryPageWithFolderRows />)
    await clickDeleteMenu('p1')
    expect(toastSpy).toHaveBeenCalledWith('文献不存在：p1', 'error')
    expect(stubApi.papers.delete).not.toHaveBeenCalled()
    expect(dialog()).toBeNull()
  })

  /** 在途挂起桩（detail 悬置——folder-nav hangGraph 同型） */
  function hangDetail(): (v: unknown) => void {
    let resolveDetail!: (v: unknown) => void
    stubApi.library.detail.mockImplementation(
      () => new Promise((res) => { resolveDetail = res })
    )
    return (v: unknown) => resolveDetail(v)
  }

  it('在途守卫：异 id 再点→info toast「上一次删除仍在进行」+不执行（预检都不发）', async () => {
    const resolveDetail = hangDetail()
    setList([scopeSummary('p1', 'f-1'), scopeSummary('p2', 'f-1')])
    await page.render(<LibraryPageWithFolderRows />)
    await clickDeleteMenu('p1')
    // 在途窗内右键删除另一文献
    await rightClickRow('p2')
    const item = [...(menu()?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find(
      (b) => (b.textContent ?? '').trim() === '删除文献'
    )
    await act(async () => {
      item!.click()
    })
    await page.settle()
    expect(toastSpy).toHaveBeenCalledWith('上一次删除仍在进行，请稍候', 'info')
    expect(stubApi.library.detail).toHaveBeenCalledTimes(1) // 第二请求预检都不发
    // 第一目标照常落定
    resolveDetail({ ok: true, data: scopeDetail('p1', 'f-1') })
    await page.settle()
    expect(stubApi.papers.delete).toHaveBeenCalledTimes(1)
    expect(stubApi.papers.delete).toHaveBeenCalledWith({ paperId: 'p1' })
  })

  it('在途守卫：同 id 再点→静默早退（无 toast+仅一次预检/删除）', async () => {
    const resolveDetail = hangDetail()
    setList([scopeSummary('p1', 'f-1')])
    await page.render(<LibraryPageWithFolderRows />)
    await clickDeleteMenu('p1')
    await clickDeleteMenu('p1') // 同 id 重复点（菜单已收起→重开再点）
    expect(stubApi.library.detail).toHaveBeenCalledTimes(1)
    expect(toastSpy).not.toHaveBeenCalled()
    resolveDetail({ ok: true, data: scopeDetail('p1', 'f-1') })
    await page.settle()
    expect(stubApi.papers.delete).toHaveBeenCalledTimes(1)
  })

  /** folders.list 悬置桩（RR1-6a——hangDetail 同型；folders.list 同被
   * FolderNav/行菜单并发消费，悬置窗内全部挂起调用一并决议） */
  function hangFolders(): (v: unknown) => void {
    const resolvers: Array<(v: unknown) => void> = []
    stubApi.folders.list.mockImplementation(
      () => new Promise((res) => { resolvers.push(res) })
    )
    return (v: unknown) => {
      for (const r of resolvers.splice(0)) r(v)
    }
  }

  it('[RR1-1/W1] folders.list 悬置窗同 id 再点→静默早退（detail 仅一次——守卫窗连续覆盖 prechecking 全程）', async () => {
    const resolveFolders = hangFolders()
    setList([scopeSummary('p1', 'f-1')])
    stubApi.library.detail.mockResolvedValue({ ok: true, data: scopeDetail('p1', 'f-1', { edgeCount: 2 }) })
    await page.render(<LibraryPageWithFolderRows />)
    await clickDeleteMenu('p1') // detail 已落→folders.list 悬置（保护分支后半段）
    await clickDeleteMenu('p1') // 同 id 再点——ref 未释放应早退
    expect(stubApi.library.detail).toHaveBeenCalledTimes(1)
    expect(toastSpy).not.toHaveBeenCalled()
    resolveFolders({ ok: true, data: foldersNow })
    await page.settle()
    expect(dialog()).not.toBeNull() // 第一请求照常落定→保护弹窗
  })

  it('[RR1-2/W4] folders.list 失败→fail-closed：error toast+零 delete+零 Dialog（图名派生数据源同判据）', async () => {
    setList([scopeSummary('p1', 'f-1')])
    stubApi.library.detail.mockResolvedValue({ ok: true, data: scopeDetail('p1', 'f-1', { edgeCount: 2 }) })
    stubApi.folders.list.mockResolvedValue({
      ok: false,
      error: { code: 'NOT_FOUND', message: '文件夹列表暂不可用' }
    })
    await page.render(<LibraryPageWithFolderRows />)
    await clickDeleteMenu('p1')
    expect(toastSpy).toHaveBeenCalledWith('文件夹列表暂不可用', 'error')
    expect(stubApi.papers.delete).not.toHaveBeenCalled()
    expect(dialog()).toBeNull()
  })

  it('[W4·自报⑤补测] 图名派生竞态：folderId 不在 folders.list→Dialog 含「主图」（事务内级联权威——提示值兜底）', async () => {
    // [T6.1 对照] 竞态窗=目录载荷缺当前夹行（p1 实属已核夹 f-1——归属核通过，
    // 仅 folders.list 快照缺行）；?? 主图兜底读面由此例锁定
    setList([scopeSummary('p1', 'f-1')])
    stubApi.library.detail.mockResolvedValue({ ok: true, data: scopeDetail('p1', 'f-1', { edgeCount: 1 }) })
    stubApi.folders.list.mockResolvedValue({
      ok: true,
      data: [{ id: '__main__', name: '主图', position: 0, paperCount: 1 }]
    })
    await page.render(<LibraryPageWithFolderRows />)
    await clickDeleteMenu('p1')
    expect(dialog()).not.toBeNull()
    expect(dialog()?.textContent).toContain('主图')
  })

  it('[T6.3] 静默删除在途计入离夹检查，落定后解除', async () => {
    setList([scopeSummary('p1', 'f-1')])
    stubApi.library.detail.mockResolvedValue({ ok: true, data: scopeDetail('p1', 'f-1') })
    let release!: () => void
    stubApi.papers.delete.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ ok: true as const, data: { ok: true } })
        })
    )
    await page.render(<LibraryPageWithFolderRows />)
    await clickDeleteMenu('p1')
    expect(stubApi.papers.delete).toHaveBeenCalledWith({ paperId: 'p1' })
    expect(hasPendingNavigationWork(), '静默实删在途计入离夹检查').toBe(true)
    await act(async () => {
      release()
      await page.settle()
    })
    expect(hasPendingNavigationWork(), '删除落定后解除').toBe(false)
  })
})

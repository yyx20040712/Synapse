// @vitest-environment jsdom
/**
 * [F-UIRES-01 批 A U4→批 B 三项版] PaperRowMenu（P-10：菜单=「在阅读器中
 * 打开」+「移动到文件夹 ▸」+「删除文献」（批 B 点亮）；星标项 DB 窗口点亮
 * ——不渲染禁用项=零死交互。删除流全矩阵=paper-delete.test.tsx[批 B 新增]。
 * 覆盖：右键行弹出+命中行高亮（按下即高亮）；三项文本；移动子面（catalog
 * 共享读面——[F-ALIGN-01 D5]「未归档（移出）」项随未归档域退役删除，在场
 * 即红）；moveFolder 链+成功收尾两分支；失败→拒因中文 toast；「在阅读器中
 * 打开」走 openPaper 通道。
 * [T6.1 proofs 对照] 前提随范围收紧改写（tests-map「列表、拖放、标签与旧夹
 * 具」表行 2）：已核 C 经 paper-row-scope-world 局部显式安装（不全局默认
 * ready），原入口初始无夹=零普通读负例单列；load 按已核实夹；真实异夹移动
 * 后来源不再见该篇、清其选中、目标夹实际读回；同夹仍可见的选中旁篇不被旧
 * 回执误清（对照 active-folder-actions.test.tsx）。「行仍在视图→选中保持」
 * 以同夹幂等移动（INV-88）的真实回包观察，不用异夹假回包证可见（响应闭合
 * 按请求夹核归属，越域整批拒）。always-active（不经 guardedDescribe）。
 */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub, stubApiEvents, toastSpy } from '../../utils/api-client-mock'
import { deferred } from '../../utils/reader-note-raw-gates'
import { hasPreparingWrite } from '../../../src/renderer/shared/navigation-input'
import type { PaperSummary } from '../../../src/shared/models/paper'

let foldersNow: Array<{ id: string; name: string; position: number; paperCount: number }> = [
  { id: '__main__', name: '主图', position: 0, paperCount: 1 },
  { id: 'f-1', name: '调研计划', position: 1, paperCount: 2 }
]
const stubApi = makeApiStub({
  library: { list: vi.fn(), detail: vi.fn() },
  // [T6.2] 行点击选中（requestLibrarySelection）同夹核篇的具名 folderContext
  // 桥桩——makeFolderBridge 单点按 SCOPE CAS，不设全局默认放行
  workspaces: { folderContext: vi.fn() },
  folders: { list: vi.fn() },
  papers: { moveFolder: vi.fn() },
  tags: { list: vi.fn() }
})
stubApiEvents({
  onFoldersChanged: vi.fn(() => () => undefined),
  onImportProgress: vi.fn(() => () => undefined)
})

import { LibraryPageWithFolderRows } from './library-directory-fixture'
import { useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { OPEN_PAPER_EVENT } from '../../../src/renderer/shared/open-paper-bus'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import {
  createLibraryHarness,
  installScopeFolder,
  resetLibraryScope,
  scopeDetail, scopeSummary,
  type ScopeSeed
} from './paper-row-scope-world'
import { makeFolderBridge } from './folder-scope-fixture'
import { bindLocalEntryPorts, flushAct } from './local-entry-fixture'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

/** [T6.1 proofs 对照] 已核 C 身份（本件当前夹=调研计划 f-1；跨夹目标=主图） */
const SCOPE: ScopeSeed = {
  workspaceId: 'ws-row-menu',
  generation: 'gen-row-menu',
  folderId: 'f-1',
  folderEpoch: 0
}

/** 普通列表按请求夹闭合造数（响应归属单点——任一行越域整批拒） */
const byFolder: Record<string, PaperSummary[]> = {}

const page = createLibraryHarness()

/** [T6.2] 局部发布端口解绑（afterEach 成对撤销——不残留装配到其他件） */
let unbindEntryPorts: () => void = () => undefined

/** 受控列表态：按当前夹播种（挂载 load 经生产通道实读发布——不直写 store 行） */
function setList(items: PaperSummary[]): void {
  byFolder['f-1'] = items
}

/** 最近一次普通读的查询范围（load 要实夹观察点） */
function lastListScope(): unknown {
  const calls = stubApi.library.list.mock.calls as unknown as Array<[{ folderScope?: unknown }]>
  return calls.at(-1)?.[0]?.folderScope
}

function row(id: string): HTMLElement | undefined {
  return page.rowByTitle(`论文${id}`)
}

function menu(): HTMLElement | null {
  return page.host()?.querySelector('[data-testid="paper-row-menu"]') ?? null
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

beforeEach(() => {
  Element.prototype.scrollIntoView = () => undefined
  vi.clearAllMocks()
  stubApi.library.list.mockReset()
  stubApi.folders.list.mockReset()
  stubApi.papers.moveFolder.mockReset()
  stubApi.tags.list.mockReset()
  foldersNow = [
    { id: '__main__', name: '主图', position: 0, paperCount: 1 },
    { id: 'f-1', name: '调研计划', position: 1, paperCount: 2 }
  ]
  stubApi.folders.list.mockImplementation(async () => ({ ok: true, data: foldersNow }))
  stubApi.tags.list.mockResolvedValue({ ok: true, data: [] })
  for (const key of Object.keys(byFolder)) delete byFolder[key]
  byFolder['f-1'] = []
  stubApi.library.list.mockImplementation(async (q: { folderScope?: { folderId?: string } }) => {
    const items = byFolder[q.folderScope?.folderId ?? ''] ?? []
    return { ok: true as const, data: { items, total: items.length } }
  })
  toastSpy.mockClear()
  // [T6.1] 局部显式安装已核实夹（生产通道 installActiveContext——不全局默认 ready）
  installScopeFolder(SCOPE)
  // [T6.2] 同夹核篇桥（行点击选中=同一进入判定链的真实 folderContext 终核）
  stubApi.workspaces.folderContext.mockImplementation(makeFolderBridge(SCOPE))
  // [T6.2] 「在阅读器中打开」链的局部发布端口显式装配（未装配=产品语义拒绝；
  // 端口实现=真实 app 判定函数薄导入，不 mock 被测功能）
  unbindEntryPorts = bindLocalEntryPorts()
})

afterEach(async () => {
  await page.unmount()
  unbindEntryPorts()
  // 核准发布已创建真实标签；不能把本题打开的实例交给下一题的结构检查。
  useReaderStore.getState().close()
})

// 组名数字保持基线指纹 key 稳定（test-surface describePath 入 key——组名冻结
// 先例=api-surface-closure「55 通道 pin」）；活锚=本组首用例三项版断言
describe('F-UIRES-01 U4 PaperRowMenu 两项版（P-10/P-12）', () => {
  it('右键行→菜单弹出：四项文本（在阅读器中打开/星标[F-STAR-01 A2 点亮——P-10 退出条件：不渲染禁用项→点亮即渲染]/移动到文件夹/删除文献[批 B 点亮]）', async () => {
    setList([scopeSummary('p1', 'f-1')])
    await page.render(<LibraryPageWithFolderRows />)
    await rightClickRow('p1')
    expect(menu()).not.toBeNull()
    expect(menu()?.textContent).toContain('在阅读器中打开')
    expect(menu()?.textContent).toContain('星标') // [F-DBCAMP-01 DB-4 A2] 未星标行文案（isStarred=false）
    expect(menu()?.textContent).toContain('移动到文件夹')
    expect(menu()?.textContent).toContain('删除文献')
  })

  it('命中行=按下即高亮（.hit 类挂右键行）；他行不挂', async () => {
    setList([scopeSummary('p1', 'f-1'), scopeSummary('p2', 'f-1')])
    await page.render(<LibraryPageWithFolderRows />)
    await rightClickRow('p2')
    expect(row('p2')?.classList.contains('hit')).toBe(true)
    expect(row('p1')?.classList.contains('hit')).toBe(false)
  })

  it('「在阅读器中打开」→openPaper 通道（open-paper 事件广播）+菜单收起', async () => {
    setList([scopeSummary('p1', 'f-1')])
    const seen: string[] = []
    const listener = (): void => {
      seen.push('fired')
    }
    window.addEventListener(OPEN_PAPER_EVENT, listener)
    await page.render(<LibraryPageWithFolderRows />)
    await rightClickRow('p1')
    await act(async () => {
      ;[...(menu()?.querySelectorAll<HTMLButtonElement>('button') ?? [])]
        .find((b) => (b.textContent ?? '').includes('在阅读器中打开'))!
        .click()
    })
    // [T6.2] 真实核准链（发布端口→统一进入判定→主端核篇→核准提交段广播）的
    // 异步落定沿——显式 act 交接，非超时等待；断言零改
    await flushAct()
    expect(seen.length).toBe(1)
    expect(menu()).toBeNull()
    window.removeEventListener(OPEN_PAPER_EVENT, listener)
  })

  it('移动子面：folders.list 自取+子项=文件夹清单（[F-ALIGN-01 D5]「未归档（移出）」零残留负锚）', async () => {
    setList([scopeSummary('p1', 'f-1')])
    await page.render(<LibraryPageWithFolderRows />)
    await rightClickRow('p1')
    await act(async () => {
      ;[...(menu()?.querySelectorAll<HTMLButtonElement>('button') ?? [])]
        .find((b) => (b.textContent ?? '').includes('移动到文件夹'))!
        .click()
    })
    await page.settle()
    const sub = page.host()?.querySelector('[data-testid="paper-move-sub"]')
    expect(sub).not.toBeNull()
    expect(sub?.textContent).toContain('主图')
    expect(sub?.textContent).toContain('调研计划')
    expect(sub?.textContent).not.toContain('未归档') // D5：null 移出入口消亡（在场即红）
  })
})

describe('[T6.1 proofs 对照] 范围前置（原入口初始无夹→已核夹首读）', () => {
  it('初始无夹：未核夹零普通列表请求+未核实提示+零行；安装实夹后首读按该夹范围', async () => {
    // 原入口初始无夹（createLibraryStoreInitialState——ctx=null/ctxState=idle）
    resetLibraryScope()
    await page.render(<LibraryPageWithFolderRows />)
    expect(stubApi.library.list.mock.calls.length, '未核夹零普通列表请求').toBe(0)
    expect(page.host()?.querySelector('[role="alert"]')?.textContent).toContain('未核实')
    expect(row('p1'), '未核夹零行').toBeUndefined()
    await page.unmount()
    // 局部显式安装实夹后：首笔普通读精确携带该夹 scope，列表实读发布
    act(() => { installScopeFolder(SCOPE) })
    setList([scopeSummary('p1', 'f-1')])
    await page.render(<LibraryPageWithFolderRows />)
    expect((stubApi.library.list.mock.calls[0]?.[0] as { folderScope?: unknown })?.folderScope, '首读=已核实夹').toEqual({ kind: 'folder', folderId: 'f-1' })
    expect(row('p1'), '已核夹后列表按实夹发布').toBeDefined()
  })
})

describe('F-UIRES-01 U4 菜单移动链（moveFolder+收尾两分支）', () => {
  async function openMoveSub(): Promise<void> {
    await rightClickRow('p1')
    await act(async () => {
      ;[...(menu()?.querySelectorAll<HTMLButtonElement>('button') ?? [])]
        .find((b) => (b.textContent ?? '').includes('移动到文件夹'))!
        .click()
    })
    await page.settle()
  }

  function subItem(label: string): HTMLButtonElement | undefined {
    return [...(page.host()?.querySelectorAll<HTMLButtonElement>('[data-testid="paper-move-sub"] button') ?? [])].find(
      (b) => (b.textContent ?? '').includes(label)
    )
  }

  it('移入文件夹：moveFolder({paperId,toFolderId})+列表重载+行仍在视图→选中保持', async () => {
    // [T6.1] 「仍在场」合法观察=同夹幂等移动（INV-88 同值幂等）的真实回包：
    // 异夹假回包（回包行实属他夹）触发越域整批拒，不可用于证明可见
    setList([scopeSummary('p1', 'f-1')])
    await page.render(<LibraryPageWithFolderRows />)
    await act(async () => {
      useLibraryStore.setState({ selectedId: 'p1' })
    })
    await openMoveSub()
    stubApi.papers.moveFolder.mockResolvedValue({ ok: true, data: { ok: true } })
    await act(async () => {
      subItem('调研计划')!.click()
    })
    await page.settle()
    expect(stubApi.papers.moveFolder).toHaveBeenCalledWith({ paperId: 'p1', toFolderId: 'f-1' })
    expect(useLibraryStore.getState().selectedId, '仍在视图→选中保持').toBe('p1')
    expect(menu()).toBeNull()
    expect(useLibraryStore.getState().error, '同夹回包过响应闭合（零越域拒）').toBeNull()
  })

  it('移出收尾（folder 视图）：移动至他夹行离开当前视图→选中清空（[F-ALIGN-01 D5] null 移出消亡——收尾分支沿移动语义保持）', async () => {
    setList([scopeSummary('p1', 'f-1')])
    stubApi.library.detail.mockResolvedValue({ ok: true, data: { ...scopeDetail('p1', SCOPE.folderId), title: '论文p1' } })
    useLibraryStore.setState({ detailOpen: true })
    await page.render(<LibraryPageWithFolderRows />)
    await act(async () => { page.rowByTitle('论文p1')!.click() })
    // [T6.2] 行点击选中经真实核准链异步落定（显式 act 交接——断言零改）
    await flushAct()
    expect(page.host()?.querySelector('.lib-dr-title')?.textContent).toBe('论文p1')
    expect(page.host()?.querySelector('.lib-dr-actions') !== null).toBe(true)
    await openMoveSub()
    stubApi.papers.moveFolder.mockResolvedValue({ ok: true, data: { ok: true } })
    byFolder['f-1'] = [] // 真实异夹移动：来源夹重载不再含该篇（假回包=越域整批拒）
    await act(async () => {
      subItem('主图')!.click()
    })
    await page.settle()
    expect(stubApi.papers.moveFolder).toHaveBeenCalledWith({ paperId: 'p1', toFolderId: '__main__' })
    expect(row('p1'), '来源不再见该篇').toBeUndefined()
    expect(page.host()?.querySelector('.lib-dr-title') === null).toBe(true)
    expect(page.host()?.querySelector('.lib-dr-actions') === null).toBe(true)
    expect(page.host()?.querySelector('.lib-dr-empty')?.textContent).toContain('选中列表中的文献后显示详情')
    expect(useLibraryStore.getState().selectedId, '行离开视图→选中清空（抽屉随清）').toBeNull()
    expect(lastListScope(), '收尾重取仍按来源夹（不借移动换签范围）').toEqual({ kind: 'folder', folderId: 'f-1' })
    expect(toastSpy, '成功移动零提示').not.toHaveBeenCalled()
    // 目标夹实际读回：经生产通道换装至目标夹后，真实读回移动后的篇
    act(() => { installScopeFolder({ ...SCOPE, folderId: '__main__', folderEpoch: 1 }) })
    byFolder['__main__'] = [scopeSummary('p1', '__main__')]
    await act(async () => {
      void useLibraryStore.getState().load()
    })
    await page.settle()
    expect(row('p1'), '目标夹读回：移动后的篇实读在场').toBeDefined()
  })

  it('移动已受理后继续选择同夹旁篇，原篇移出后的回执不清旁篇选择（对照 active-folder-actions）', async () => {
    const held = deferred()
    setList([scopeSummary('p1', 'f-1'), scopeSummary('p2', 'f-1')])
    await page.render(<LibraryPageWithFolderRows />)
    stubApi.papers.moveFolder.mockImplementationOnce(async () => {
      await held.promise
      return { ok: true as const, data: { ok: true } }
    })
    await act(async () => {
      row('p1')!.click()
    })
    // [T6.2] 真实核准链异步落定沿（显式 act 交接——断言零改）
    await flushAct()
    expect(useLibraryStore.getState().selectedId).toBe('p1')
    try {
      await openMoveSub()
      await act(async () => {
        subItem('主图')!.click()
      })
      expect(stubApi.papers.moveFolder.mock.calls).toEqual([[{ paperId: 'p1', toFolderId: '__main__' }]])
      expect(hasPreparingWrite(), '移动在途：observePreparingWrite 提交期登记').toBe(true)
      byFolder['f-1'] = [scopeSummary('p2', 'f-1')] // 主端已受理移动：来源夹重载将不含原篇
      await act(async () => {
        row('p2')!.click()
      })
      // [T6.2] 真实核准链异步落定沿（显式 act 交接——断言零改）
      await flushAct()
      expect(useLibraryStore.getState().selectedId).toBe('p2')
    } finally {
      await act(async () => {
        held.release()
      })
    }
    await page.settle()
    expect(hasPreparingWrite(), '回执完成即释放（完成不重放）').toBe(false)
    expect(row('p1'), '来源不再见被移篇').toBeUndefined()
    expect(useLibraryStore.getState().selectedId, '旁篇选择不被旧回执误清').toBe('p2')
    expect(page.host()?.querySelector('.lib-row.sel .lib-r-title')?.textContent).toBe('论文p2')
  })

  it('失败→拒因中文 toast（ApiClientError.message 透传）+列表保持', async () => {
    setList([scopeSummary('p1', 'f-1')])
    await page.render(<LibraryPageWithFolderRows />)
    await openMoveSub()
    stubApi.papers.moveFolder.mockResolvedValue({
      ok: false,
      error: { code: 'CONFLICT', message: '脉络图编辑保存中，请先完成保存再操作文献归属' }
    })
    const listCallsBefore = stubApi.library.list.mock.calls.length
    await act(async () => {
      subItem('主图')!.click()
    })
    await page.settle()
    expect(toastSpy).toHaveBeenCalledWith('脉络图编辑保存中，请先完成保存再操作文献归属', 'error')
    expect(stubApi.library.list.mock.calls.length, '失败零重载（列表保持）').toBe(listCallsBefore)
    expect(useLibraryStore.getState().selectedId, '失败零改选').toBeNull()
  })
})

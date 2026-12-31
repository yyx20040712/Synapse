// @vitest-environment jsdom
/**
 * [F-UIRES-01 批 A U4] 文献行拖拽（§2.3/R13）+ DnD 两域判别（§2.5）。
 * 覆盖：dragstart 设自定义 MIME application/x-synapse-paper+源行 faded 0.3；
 * 合法目标=文件夹行（[F-ALIGN-01 D5] 未归档行随未归档域退役删除——零残留
 * 负锚）；dragover 候选高亮+「移入↩」徽标；ghost「题名截断→目标」跟随；
 * drop→moveFolder+成功收尾两分支；drag 期目标消失→no-op+toast「目标文件夹
 * 已不存在」；跨图边拒/失败→拒因中文 toast；busy=dragstart 拒启+drop 双重
 * +busy 上升沿取消进行中拖拽；两域判别（左栏行仅响应内部 MIME；导入条
 * dragover 仅响应 Files）。
 * [T6.1 proofs 对照] 前提随范围收紧改写（tests-map「T6.1 列表、拖放、标签与
 * 旧夹具」表行 1-2）：已核 C 经 paper-row-scope-world 局部显式安装（不全局
 * 默认 ready），普通列表只查已核夹且按请求夹闭合造数；「全部文献」虚拟行
 * 退役——原「虚拟行不可投」以「无虚拟行负锚+真实非目标区拖悬零高亮/投放零
 * 写」等强替代；移出收尾=来源夹重取无原篇+选中清空+目标夹实际读回，「行仍
 * 在视图」分支以同夹幂等移动（INV-88）的真实回包观察，不用异夹假回包证可见。
 * always-active（不经 guardedDescribe——K3 威胁结构性缺位）。
 */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub, stubApiEvents, toastSpy } from '../../utils/api-client-mock'
import type { PaperSummary } from '../../../src/shared/models/paper'
import { makeFolderBridge } from './folder-scope-fixture'

let foldersNow: Array<{ id: string; name: string; position: number; paperCount: number }> = [
  { id: '__main__', name: '主图', position: 0, paperCount: 1 },
  { id: 'f-1', name: '方法工具箱', position: 1, paperCount: 0 }
]
const stubApi = makeApiStub({
  workspaces: { folderContext: vi.fn() },
  library: { list: vi.fn(), detail: vi.fn() },
  folders: { list: vi.fn() },
  papers: { moveFolder: vi.fn() },
  tags: { list: vi.fn() }
})
/** folders.changed 订阅捕获（drag 期目标消失用例驱动面）——[RR1-1] 后
 * LibraryPage 内两订阅者（FolderNav+ImportDropZone），广播式驱动全量 */
const foldersChangedSubs: Array<() => void> = []
let fireFoldersChanged: () => void = () => undefined
stubApiEvents({
  onFoldersChanged: (cb: () => void) => {
    foldersChangedSubs.push(cb)
    fireFoldersChanged = () => foldersChangedSubs.forEach((f) => f())
    return () => undefined
  },
  onImportProgress: vi.fn(() => () => undefined)
})

import { useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { useLibraryDnd, PAPER_DRAG_MIME } from '../../../src/renderer/features/library/library-dnd.store'
import { useImportBusyStore } from '../../../src/renderer/shared/import-busy.store'
import { makeTab } from '../../utils/factories'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import {
  createLibraryHarness,
  installScopeFolder,
  scopeDetail, scopeSummary,
  type ScopeSeed
} from './paper-row-scope-world'
import { LibraryPageWithFolderRows } from './library-directory-fixture'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

/** [T6.1 proofs 对照] 已核 C 身份（本件当前夹=主图；跨夹目标=方法工具箱 f-1） */
const SCOPE: ScopeSeed = {
  workspaceId: 'ws-row-drag',
  generation: 'gen-row-drag',
  folderId: '__main__',
  folderEpoch: 0
}

/** 普通列表按请求夹闭合造数（响应归属单点——任一行越域整批拒） */
const byFolder: Record<string, PaperSummary[]> = {}

const page = createLibraryHarness()

/** 最近一次普通读的查询范围（load 要实夹观察点） */
function lastListScope(): unknown {
  const calls = stubApi.library.list.mock.calls as unknown as Array<[{ folderScope?: unknown }]>
  return calls.at(-1)?.[0]?.folderScope
}

/** 任一夹行处于候选高亮（非目标区拖悬零响应的判别面） */
function anyNavDrop(): boolean {
  return [...(page.host()?.querySelectorAll<HTMLElement>('.lib-fn-row') ?? [])].some((b) =>
    b.classList.contains('drop')
  )
}

/** jsdom 无 DragEvent：Event+dataTransfer 桩（types+setData 记录） */
function dragEvent(type: string, types: string[], files: unknown[] = []): Event {
  const ev = new Event(type, { bubbles: true, cancelable: true })
  const setData = vi.fn()
  const setDragImage = vi.fn()
  Object.defineProperty(ev, 'dataTransfer', {
    value: {
      types,
      files,
      setData,
      setDragImage,
      dropEffect: 'none',
      effectAllowed: 'all'
    }
  })
  return ev
}

function dtOf(ev: Event): { setData: ReturnType<typeof vi.fn> } {
  return (ev as unknown as { dataTransfer: { setData: ReturnType<typeof vi.fn> } }).dataTransfer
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
    { id: 'f-1', name: '方法工具箱', position: 1, paperCount: 0 }
  ]
  stubApi.folders.list.mockImplementation(async () => ({ ok: true, data: foldersNow }))
  stubApi.tags.list.mockResolvedValue({ ok: true, data: [] })
  for (const key of Object.keys(byFolder)) delete byFolder[key]
  byFolder['__main__'] = [scopeSummary('p1', '__main__', '移动甲文献')]
  stubApi.library.list.mockImplementation(async (q: { folderScope?: { folderId?: string } }) => {
    const items = byFolder[q.folderScope?.folderId ?? ''] ?? []
    return { ok: true as const, data: { items, total: items.length } }
  })
  toastSpy.mockClear()
  useImportBusyStore.getState().setBusy(false)
  useLibraryDnd.getState().end()
  // [T6.1] 局部显式安装已核实夹（生产通道 installActiveContext——不全局默认 ready）
  installScopeFolder(SCOPE)
  stubApi.workspaces.folderContext.mockImplementation(makeFolderBridge(SCOPE))
})

afterEach(async () => {
  await page.unmount()
})

describe('F-UIRES-01 U4 行拖拽源（dragstart/faded/ghost）', () => {
  it('dragstart：设自定义 MIME（载荷=paperId）+源行挂 faded 态（.dragging）', async () => {
    await page.render(<LibraryPageWithFolderRows />)
    const r = page.rowByTitle('移动甲文献')
    expect(r).toBeDefined()
    const ev = dragEvent('dragstart', [])
    act(() => {
      r!.dispatchEvent(ev)
    })
    expect(dtOf(ev).setData).toHaveBeenCalledWith(PAPER_DRAG_MIME, 'p1')
    expect((ev as unknown as { dataTransfer: { setDragImage: ReturnType<typeof vi.fn> } }).dataTransfer.setDragImage, 'RR1-6 原生快照抑制（透明 1×1）').toHaveBeenCalledTimes(1)
    expect(r?.classList.contains('dragging'), '源行 faded 0.3').toBe(true)
  })

  it('ghost 跟随：dragover 更新坐标+目标名（题名截断→目标）', async () => {
    await page.render(<LibraryPageWithFolderRows />)
    act(() => {
      page.rowByTitle('移动甲文献')!.dispatchEvent(dragEvent('dragstart', []))
    })
    act(() => {
      document.dispatchEvent(
        Object.assign(new Event('dragover', { bubbles: true }), { clientX: 300, clientY: 200 })
      )
    })
    act(() => {
      page.navRowByLabel('方法工具箱')!.dispatchEvent(dragEvent('dragover', [PAPER_DRAG_MIME]))
    })
    const ghost = page.host()?.querySelector('.lib-drag-ghost')
    expect(ghost).not.toBeNull()
    expect(ghost?.textContent).toContain('移动甲文献')
    expect(ghost?.textContent).toContain('方法工具箱')
  })

  it('题名截断：长题名 ghost 截断（≤12 字符+省略号——TITLE_LIMIT 单源）', async () => {
    byFolder['__main__'] = [scopeSummary('p9', '__main__', '很长的论文标题需要被截断处理的情况甲乙丙丁')]
    await page.render(<LibraryPageWithFolderRows />)
    act(() => {
      page.rowByTitle('很长的论文标题需要被截断处理的情况甲乙丙丁')!.dispatchEvent(dragEvent('dragstart', []))
    })
    act(() => {
      document.dispatchEvent(
        Object.assign(new Event('dragover', { bubbles: true }), { clientX: 10, clientY: 10 })
      )
    })
    const ghost = page.host()?.querySelector('.lib-drag-ghost')
    expect(ghost?.textContent).toContain('…')
    expect((ghost?.textContent ?? '').length).toBeLessThan(30)
  })

  it('dragend：拖拽态全清（faded/ghost/候选高亮离场）', async () => {
    await page.render(<LibraryPageWithFolderRows />)
    const r = page.rowByTitle('移动甲文献')!
    act(() => {
      r.dispatchEvent(dragEvent('dragstart', []))
    })
    act(() => {
      r.dispatchEvent(dragEvent('dragend', []))
    })
    expect(r.classList.contains('dragging')).toBe(false)
    expect(page.host()?.querySelector('.lib-drag-ghost')).toBeNull()
  })
})

describe('F-UIRES-01 U4 拖放目标（左栏行——仅响应内部 MIME）', () => {
  it('文件夹行 dragover：候选高亮（.drop）+「移入 ↩」徽标；虚拟行退役负锚+非目标区拖悬零高亮/投放零写（原「全部文献」=非目标等强替代）', async () => {
    await page.render(<LibraryPageWithFolderRows />)
    act(() => {
      page.rowByTitle('移动甲文献')!.dispatchEvent(dragEvent('dragstart', []))
    })
    act(() => {
      page.navRowByLabel('方法工具箱')!.dispatchEvent(dragEvent('dragover', [PAPER_DRAG_MIME]))
    })
    expect(page.navRowByLabel('方法工具箱')?.classList.contains('drop')).toBe(true)
    expect(page.navRowByLabel('方法工具箱')?.textContent).toContain('移入')
    // [T6.1] 虚拟行退役负锚：「全部文献」行不在左栏（在场即红；真实同名夹不受禁）
    expect(page.navRowByLabel('全部文献'), '虚拟行已退役——在场即红').toBeUndefined()
    // 移出行清候选后，向真实在场的非目标区（列表分隔线）拖悬：零高亮零徽标
    act(() => {
      page.navRowByLabel('方法工具箱')!.dispatchEvent(dragEvent('dragleave', [PAPER_DRAG_MIME]))
    })
    act(() => {
      page.host()?.querySelector('.lib-fn-sep')!.dispatchEvent(dragEvent('dragover', [PAPER_DRAG_MIME]))
    })
    expect(anyNavDrop(), '非目标区拖悬不点亮任何夹行').toBe(false)
    // 非目标区投放=取消：零 moveFolder 零 toast（空白释放取消通道——over 已清）
    await act(async () => {
      page.host()?.querySelector('.lib-fn-sep')!.dispatchEvent(dragEvent('drop', [PAPER_DRAG_MIME]))
    })
    await page.settle()
    expect(stubApi.papers.moveFolder, '非目标区投放零写').not.toHaveBeenCalled()
    expect(toastSpy, '非目标区投放零提示').not.toHaveBeenCalled()
    expect(useLibraryDnd.getState().drag, '投放后拖拽态回 idle').toBeNull()
  })

  it('[F-ALIGN-01 D5] 未归档行零残留：左栏无未归档行（域退役负锚——在场即红）', async () => {
    await page.render(<LibraryPageWithFolderRows />)
    expect(page.navRowByLabel('未归档')).toBeUndefined()
  })

  it('两域判别：OS 文件拖入（types 含 Files 无内部 MIME）左栏行不响应（无高亮零 dropEffect）', async () => {
    await page.render(<LibraryPageWithFolderRows />)
    act(() => {
      page.navRowByLabel('方法工具箱')!.dispatchEvent(dragEvent('dragover', ['Files']))
    })
    expect(page.navRowByLabel('方法工具箱')?.classList.contains('drop'), '文件悬停左栏行不响应').toBe(false)
  })

  it('drop→moveFolder+成功收尾：行离开当前视图→选中清空（folder 视图移至他夹）', async () => {
    // [T6.1] 源行与夹一致（p1 实属当前已核夹主图）；异夹移动后来源夹重取无原篇
    stubApi.library.detail.mockResolvedValue({ ok: true, data: { ...scopeDetail('p1', SCOPE.folderId), title: '移动甲文献' } })
    useLibraryStore.setState({ detailOpen: true })
    await page.render(<LibraryPageWithFolderRows />)
    await act(async () => { page.rowByTitle('移动甲文献')!.click() })
    expect(page.host()?.querySelector('.lib-dr-title')?.textContent).toBe('移动甲文献')
    expect(page.host()?.querySelector('.lib-dr-actions') !== null).toBe(true)
    act(() => {
      page.rowByTitle('移动甲文献')!.dispatchEvent(dragEvent('dragstart', []))
    })
    stubApi.papers.moveFolder.mockResolvedValue({ ok: true, data: { ok: true } })
    byFolder['__main__'] = [] // 真实异夹移动：来源夹重载不再含该篇（假回包=越域整批拒）
    await act(async () => {
      page.navRowByLabel('方法工具箱')!.dispatchEvent(dragEvent('drop', [PAPER_DRAG_MIME]))
    })
    await page.settle()
    expect(stubApi.papers.moveFolder).toHaveBeenCalledWith({ paperId: 'p1', toFolderId: 'f-1' })
    expect(lastListScope(), '收尾重取仍按来源夹（不借 drop 换签范围）').toEqual({ kind: 'folder', folderId: '__main__' })
    expect(page.rowByTitle('移动甲文献'), '来源不再见该篇').toBeUndefined()
    expect(page.host()?.querySelector('.lib-dr-title') === null).toBe(true)
    expect(page.host()?.querySelector('.lib-dr-actions') === null).toBe(true)
    expect(page.host()?.querySelector('.lib-dr-empty')?.textContent).toContain('选中列表中的文献后显示详情')
    expect(useLibraryStore.getState().selectedId, '行离开视图→选中清空+抽屉清空').toBeNull()
    expect(page.host()?.querySelector('.lib-drag-ghost'), 'drop 后拖拽态清').toBeNull()
    // 目标夹实际读回：经生产通道换装至目标夹后，真实读回移动后的篇
    act(() => { installScopeFolder({ ...SCOPE, folderId: 'f-1', folderEpoch: 1 }) })
    byFolder['f-1'] = [scopeSummary('p1', 'f-1', '移动甲文献')]
    await act(async () => {
      void useLibraryStore.getState().load()
    })
    await page.settle()
    expect(page.rowByTitle('移动甲文献'), '目标夹读回：移动后的篇实读在场').toBeDefined()
  })

  it('drop→成功收尾：行仍在视图→选中保持', async () => {
    // [T6.1] 「仍在场」合法观察=同夹幂等移动（INV-88 同值幂等）的真实回包：
    // 异夹假回包（回包行实属他夹）会触发越域整批拒，不可用于证明可见
    await page.render(<LibraryPageWithFolderRows />)
    await act(async () => {
      useLibraryStore.setState({ selectedId: 'p1' })
    })
    act(() => {
      page.rowByTitle('移动甲文献')!.dispatchEvent(dragEvent('dragstart', []))
    })
    stubApi.papers.moveFolder.mockResolvedValue({ ok: true, data: { ok: true } })
    await act(async () => {
      page.navRowByLabel('主图')!.dispatchEvent(dragEvent('drop', [PAPER_DRAG_MIME]))
    })
    await page.settle()
    expect(stubApi.papers.moveFolder).toHaveBeenCalledWith({ paperId: 'p1', toFolderId: '__main__' })
    expect(useLibraryStore.getState().selectedId, '仍在视图→保持').toBe('p1')
    expect(useLibraryStore.getState().error, '同夹回包过响应闭合（零越域拒）').toBeNull()
  })

  it('drag 期目标行消失（folders.changed 后 folderId 不在列表）→no-op+toast「目标文件夹已不存在」', async () => {
    await page.render(<LibraryPageWithFolderRows />)
    act(() => {
      page.rowByTitle('移动甲文献')!.dispatchEvent(dragEvent('dragstart', []))
    })
    act(() => {
      page.navRowByLabel('方法工具箱')!.dispatchEvent(dragEvent('dragover', [PAPER_DRAG_MIME]))
    })
    // 外部删除：folders.changed 后列表不再含 f-1（行消失高亮即清——over 态残留）
    foldersNow = [{ id: '__main__', name: '主图', position: 0, paperCount: 1 }]
    stubApi.folders.list.mockImplementation(async () => ({ ok: true, data: foldersNow }))
    await act(async () => {
      fireFoldersChanged()
    })
    await page.settle()
    expect(page.navRowByLabel('方法工具箱'), '目标行已消失').toBeUndefined()
    // drop 落在左栏容器（stale over 目标 f-1）→no-op+toast「目标文件夹已不存在」
    await act(async () => {
      page.host()?.querySelector('nav.lib-fnav')!.dispatchEvent(dragEvent('drop', [PAPER_DRAG_MIME]))
    })
    await page.settle()
    expect(stubApi.papers.moveFolder).not.toHaveBeenCalled()
    expect(toastSpy).toHaveBeenCalledWith('目标文件夹已不存在', 'info')
  })

  it('RR1-3 空白释放=取消：dragover 行后 dragleave/移至空白 drop→零 IPC 零 toast', async () => {
    await page.render(<LibraryPageWithFolderRows />)
    act(() => {
      page.rowByTitle('移动甲文献')!.dispatchEvent(dragEvent('dragstart', []))
    })
    const target = page.navRowByLabel('方法工具箱')!
    act(() => {
      target.dispatchEvent(dragEvent('dragover', [PAPER_DRAG_MIME]))
    })
    expect(target.classList.contains('drop')).toBe(true)
    // 移出行（dragleave——relatedTarget 在行外）→候选即清
    act(() => {
      target.dispatchEvent(dragEvent('dragleave', [PAPER_DRAG_MIME]))
    })
    expect(target.classList.contains('drop'), 'dragleave 后候选高亮即清').toBe(false)
    // 空白（nav 容器）drop→取消回 idle：零 moveFolder 零 toast
    await act(async () => {
      page.host()?.querySelector('nav.lib-fnav')!.dispatchEvent(dragEvent('drop', [PAPER_DRAG_MIME]))
    })
    await page.settle()
    expect(stubApi.papers.moveFolder).not.toHaveBeenCalled()
    expect(toastSpy).not.toHaveBeenCalled()
    expect(useLibraryDnd.getState().drag).toBeNull()
  })

  it('RR1-3 原处释放=取消：dragover 行后原地 drop 于行自身 stopPropagation 路径外无残留 over 执行（容器 drop 通道=零 IPC）', async () => {
    await page.render(<LibraryPageWithFolderRows />)
    act(() => {
      page.rowByTitle('移动甲文献')!.dispatchEvent(dragEvent('dragstart', []))
    })
    const target = page.navRowByLabel('方法工具箱')!
    act(() => {
      target.dispatchEvent(dragEvent('dragover', [PAPER_DRAG_MIME]))
    })
    act(() => {
      target.dispatchEvent(dragEvent('dragleave', [PAPER_DRAG_MIME]))
    })
    await act(async () => {
      page.host()?.querySelector('nav.lib-fnav')!.dispatchEvent(dragEvent('drop', [PAPER_DRAG_MIME]))
    })
    await page.settle()
    expect(stubApi.papers.moveFolder).not.toHaveBeenCalled()
  })

  it('失败→拒因中文 toast（非静默 no-op）', async () => {
    await page.render(<LibraryPageWithFolderRows />)
    act(() => {
      page.rowByTitle('移动甲文献')!.dispatchEvent(dragEvent('dragstart', []))
    })
    stubApi.papers.moveFolder.mockResolvedValue({
      ok: false,
      error: { code: 'CONFLICT', message: '脉络图编辑保存中，请先完成保存再操作文献归属' }
    })
    await act(async () => {
      page.navRowByLabel('方法工具箱')!.dispatchEvent(dragEvent('drop', [PAPER_DRAG_MIME]))
    })
    await page.settle()
    expect(toastSpy).toHaveBeenCalledWith('脉络图编辑保存中，请先完成保存再操作文献归属', 'error')
  })
})

describe('F-UIRES-01 U4 busy 双重校验+上升沿取消（§2.5）', () => {
  it('busy 期 dragstart 拒启（dnd 零置位+无 faded）', async () => {
    await page.render(<LibraryPageWithFolderRows />)
    act(() => {
      useImportBusyStore.getState().setBusy(true)
    })
    await page.settle()
    const r = page.rowByTitle('移动甲文献')!
    act(() => {
      r.dispatchEvent(dragEvent('dragstart', []))
    })
    expect(r.classList.contains('dragging')).toBe(false)
    expect(useLibraryDnd.getState().drag).toBeNull()
  })

  it('busy 上升沿取消进行中拖拽（高亮/ghost 即清）', async () => {
    await page.render(<LibraryPageWithFolderRows />)
    act(() => {
      page.rowByTitle('移动甲文献')!.dispatchEvent(dragEvent('dragstart', []))
    })
    act(() => {
      page.navRowByLabel('方法工具箱')!.dispatchEvent(dragEvent('dragover', [PAPER_DRAG_MIME]))
    })
    expect(page.host()?.querySelector('.lib-drag-ghost')).not.toBeNull()
    act(() => {
      useImportBusyStore.getState().setBusy(true)
    })
    await page.settle()
    expect(useLibraryDnd.getState().drag, '拖拽态被取消').toBeNull()
    expect(page.host()?.querySelector('.lib-drag-ghost'), 'ghost 即清').toBeNull()
    expect(page.navRowByLabel('方法工具箱')?.classList.contains('drop'), '候选高亮即清').toBe(false)
  })

  it('busy 期 drop 双重校验：零 moveFolder+短路提示', async () => {
    await page.render(<LibraryPageWithFolderRows />)
    act(() => {
      page.rowByTitle('移动甲文献')!.dispatchEvent(dragEvent('dragstart', []))
    })
    act(() => {
      useImportBusyStore.getState().setBusy(true)
    })
    await page.settle()
    await act(async () => {
      page.navRowByLabel('方法工具箱')!.dispatchEvent(dragEvent('drop', [PAPER_DRAG_MIME]))
    })
    await page.settle()
    expect(stubApi.papers.moveFolder).not.toHaveBeenCalled()
  })

  it('两域判别（导入条侧）：内部 MIME dragover 导入条不亮（仅 Files 亮）', async () => {
    await page.render(<LibraryPageWithFolderRows />)
    const bar = page.host()?.querySelector('.lib-dropzone')
    act(() => {
      bar!.dispatchEvent(dragEvent('dragover', [PAPER_DRAG_MIME]))
    })
    expect(bar?.classList.contains('lib-dropzone-dragging'), '内部拖拽不触发导入辉光').toBe(false)
    act(() => {
      bar!.dispatchEvent(dragEvent('dragover', ['Files']))
    })
    expect(bar?.classList.contains('lib-dropzone-dragging'), '文件拖入触发导入辉光').toBe(true)
  })
})

describe.each(['p1', 'p2'])('F-STRUCTGATE-01 移动 p1，%s 打开且未定稿（菜单、行 drop、容器 drop）', (openId) => {
  const hint = openId === 'p1' ? '请先关闭该文献，再移动' : '请先定稿保存，再移动文献'
  beforeEach(() => { useReaderStore.setState({ tabs: { [openId]: makeTab(openId, { unfinalized: true }) }, order: [openId], activeId: openId }) })
  afterEach(() => { useReaderStore.setState({ tabs: {}, order: [], activeId: null }) })
  function clickBtn(scope: string | null, text: string): void {
    const base = scope === null ? page.host()! : page.host()!.querySelector(scope)!
    const el = [...base.querySelectorAll('button')].find((b) => b.textContent?.includes(text))
    if (!(el instanceof HTMLButtonElement)) throw new Error(`按钮缺失：${text}`)
    act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
  }
  async function menuToSub(): Promise<void> {
    act(() => { page.rowByTitle('移动甲文献')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })) })
    await page.settle()
    clickBtn(null, '移动到文件夹')
    await page.settle()
  }
  it('菜单口：U 在拦（零 IPC/选中不动/提示恰一）；菜单照常关', async () => {
    await page.render(<LibraryPageWithFolderRows />)
    await menuToSub()
    clickBtn('[data-testid="paper-move-sub"]', '方法工具箱')
    await page.settle()
    expect(stubApi.papers.moveFolder).not.toHaveBeenCalled()
    expect(toastSpy).toHaveBeenCalledTimes(1)
    expect(toastSpy).toHaveBeenCalledWith(hint, 'info')
    expect(useLibraryStore.getState().selectedId, '目标归属/选中不动').toBeNull()
    expect(page.host()?.querySelector('[data-testid="paper-row-menu"]'), '菜单照常关').toBeNull()
  })
  it('两 DnD 口拦：行 drop 与容器 drop（候选在场）均零 IPC、拖拽照常结束', async () => {
    await page.render(<LibraryPageWithFolderRows />)
    act(() => { page.rowByTitle('移动甲文献')!.dispatchEvent(dragEvent('dragstart', [])) })
    act(() => { page.navRowByLabel('方法工具箱')!.dispatchEvent(dragEvent('dragover', [PAPER_DRAG_MIME])) })
    await act(async () => { page.navRowByLabel('方法工具箱')!.dispatchEvent(dragEvent('drop', [PAPER_DRAG_MIME])) })
    await page.settle()
    expect(stubApi.papers.moveFolder, '行 drop 拦').not.toHaveBeenCalled()
    expect(toastSpy).toHaveBeenCalledWith(hint, 'info')
    expect(useLibraryDnd.getState().drag, '拖拽已结束不保留（ghost 随 drag 清）').toBeNull()
    act(() => { page.rowByTitle('移动甲文献')!.dispatchEvent(dragEvent('dragstart', [])) })
    act(() => { page.navRowByLabel('方法工具箱')!.dispatchEvent(dragEvent('dragover', [PAPER_DRAG_MIME])) })
    await act(async () => { page.host()?.querySelector('nav.lib-fnav')!.dispatchEvent(dragEvent('drop', [PAPER_DRAG_MIME])) })
    await page.settle()
    expect(stubApi.papers.moveFolder, '容器 drop（候选在场）拦').not.toHaveBeenCalled()
    expect(toastSpy).toHaveBeenCalledTimes(2)
    expect(toastSpy).toHaveBeenLastCalledWith(hint, 'info')
  })
})

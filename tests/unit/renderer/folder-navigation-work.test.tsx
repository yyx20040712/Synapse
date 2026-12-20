// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { deferred } from '../../utils/reader-note-raw-gates'
import { makeDetail, makeTab } from '../../utils/factories'
import { createWorkspaceStoreInitialState, useWorkspaceStore } from '../../../src/renderer/features/workspaces/workspace.store'
import { createLibraryStoreInitialState, useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { resetReaderHistoryBackendForTests } from '../../../src/renderer/shared/history/reader-history-backend'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { structuralWriteBlocked } from '../../../src/renderer/app/structural-write-gate'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import type { FolderWork } from '../../../src/shared/history/folder-context'
import {
  api, bootToFolderCurrent, busTotal, clickFolderRow, currentCtx, F_BING, F_JIA, F_YI, host,
  installWorld, JIA_TITLES, listScopes, ok, releaseAllGates, rowTitles, selectCalls,
  selectedFolderIds, settleTurns, stubAppGlobals, unmountApp, waitFor
} from './active-folder-world'

const inspect = api.workspaces.folderWork
const notice = () => host.querySelector('[data-testid="folder-navigation-notice"]')
const facts = (overrides: Partial<FolderWork> = {}): FolderWork => ({
  source: currentCtx(), version: 4, hasHistory: false, hasRecoverableRemount: false, hasInFlight: false, ...overrides
})

// ── [T6.3 增强与离夹] 库域补桩（world 形状之上的应用侧可见域——active-folder-detail
// 同款 makeApiStub 合入法；赋值进 shape 对象对应用不可见）──
const detailStub = vi.fn()
const enrichFetch = vi.fn()
const foldersCreate = vi.fn()
const upsert = vi.fn()
const attach = vi.fn()
makeApiStub({
  library: { ...api.library, detail: detailStub },
  tags: { list: vi.fn(async () => ({ ok: true as const, data: [] })), upsert, attach },
  enrich: { fetch: enrichFetch },
  folders: { ...api.folders, create: foldersCreate }
})

beforeEach(async () => {
  installWorld()
  stubAppGlobals()
  useWorkspaceStore.setState(createWorkspaceStoreInitialState())
  useLibraryStore.setState(createLibraryStoreInitialState())
  resetReaderHistoryBackendForTests()
  await bootToFolderCurrent(F_JIA)
  expect(rowTitles()).toEqual(JIA_TITLES)
  inspect.mockClear()
})

afterEach(async () => {
  await releaseAllGates()
  await unmountApp()
  useReaderStore.setState({ order: [], activeId: null, tabs: {} })
  useNotesStore.setState({ noteByPaper: {} })
  vi.unstubAllGlobals()
})

it.each(['hasHistory', 'hasRecoverableRemount'] as const)('%s 单独在场就地取消，不修改查询、选中、历史或发选择', async (field) => {
  const expected = currentCtx()
  const before = useLibraryStore.getState()
  const calls = selectCalls().length
  const reads = listScopes()
  inspect.mockResolvedValueOnce(ok(facts({ [field]: true })))
  await clickFolderRow(F_YI)
  expect(inspect.mock.calls).toEqual([[{ expected, target: { targetFolderId: F_YI } }]])
  expect(notice()?.textContent).toContain('甲')
  expect(notice()?.textContent).toContain('重做')
  const cancel = notice()?.querySelector('button')
  expect(cancel?.textContent).toBe('取消')
  await act(async () => { cancel?.click() })
  await settleTurns()
  expect(notice() === null).toBe(true)
  expect(selectCalls()).toHaveLength(calls)
  expect(listScopes()).toEqual(reads)
  expect(currentCtx()).toEqual(expected)
  const after = useLibraryStore.getState()
  expect(after.query).toEqual(before.query)
  expect(after.selectedId).toBe(before.selectedId)
  expect(rowTitles()).toEqual(JIA_TITLES)
  expect(busTotal()).toBe(0)
  await clickFolderRow(F_YI)
  expect(selectedFolderIds()).toEqual([F_YI])
  expect(inspect).toHaveBeenCalledTimes(2)
})

it('主端非终态或查询失败仍在来源，既不按空历史直入也不预占目标列表', async () => {
  inspect.mockResolvedValueOnce(ok(facts({ hasInFlight: true }))).mockRejectedValueOnce(new Error('未能读历史'))
  const calls = selectCalls().length
  for (const id of [F_YI, F_BING]) {
    await clickFolderRow(id)
    expect(selectedFolderIds()).toEqual([F_JIA])
    expect(rowTitles()).toEqual(JIA_TITLES)
    expect(useLibraryStore.getState().pendingFolderId).toBeNull()
    expect(selectCalls()).toHaveLength(calls)
  }
  expect(inspect).toHaveBeenCalledTimes(2)
})

it('核查进行中点回甲：不先发乙，不改变原范围，迟到的乙反馈不能弹出', async () => {
  const held = deferred()
  const before = currentCtx()
  const calls = selectCalls().length
  inspect.mockImplementationOnce(async () => {
    await held.promise
    return ok(facts({ hasHistory: true }))
  })
  try {
    await clickFolderRow(F_YI)
    expect(inspect).toHaveBeenCalledTimes(1)
    expect(selectCalls()).toHaveLength(calls)
    await clickFolderRow(F_JIA)
  } finally {
    await act(async () => { held.release() })
  }
  expect(selectCalls()).toHaveLength(calls)
  expect(currentCtx()).toEqual(before)
  expect(notice() === null).toBe(true)
  expect(rowTitles()).toEqual(JIA_TITLES)
})

it('主端返回净值前出现新的总评输入，不能拿旧净值提交选择或补发保存', async () => {
  const held = deferred()
  inspect.mockImplementationOnce(async () => {
    const reply = ok(facts())
    await held.promise
    return reply
  })
  try {
    await clickFolderRow(F_YI)
    expect(inspect).toHaveBeenCalledTimes(1)
    await act(async () => {
      useNotesStore.setState({ noteByPaper: {
        'p-a': { pending: true, contentMd: '后来内容', saving: false, savedAt: null, saveFailed: false }
      } })
    })
  } finally {
    await act(async () => { held.release() })
  }
  expect(useNotesStore.getState().noteByPaper['p-a']?.pending).toBe(true)
  expect(currentCtx().folderId).toBe(F_JIA)
  expect(selectCalls().some((request) => request.targetFolderId === F_YI)).toBe(false)
  expect(rowTitles()).toEqual(JIA_TITLES)
})

it('只读旧标签和单独灰点不拦导航，结构写仍受原保护', async () => {
  await act(async () => {
    useReaderStore.setState({ order: ['p-a'], activeId: 'p-a', tabs: {
      'p-a': makeTab('p-a', { instanceId: 'tab-a', unfinalized: true, editRevision: 2 })
    } })
  })
  expect(structuralWriteBlocked()).toBe(true)
  await clickFolderRow(F_YI)
  expect(currentCtx().folderId).toBe(F_YI)
  expect(inspect).toHaveBeenCalledTimes(1)
  expect(structuralWriteBlocked()).toBe(true)
  expect(useReaderStore.getState().tabs['p-a']?.unfinalized).toBe(true)
})

// ── [T6.3 增强与离夹] 来源库域即时写在途不进入异夹 ──

/** 打开详情动作面（点选甲夹首行→详情抽屉挂载出「增强元数据」钮） */
async function openDetailActions(): Promise<HTMLButtonElement> {
  expect(await waitFor(() => paperRowPresent(JIA_TITLES[0])), '甲夹文献行未就绪').toBe(true)
  await act(async () => {
    ;([...host.querySelectorAll('.lib-row')].find(
      (b) => b.querySelector('.lib-r-title')?.textContent === JIA_TITLES[0]
    ) as HTMLButtonElement | undefined)?.click()
  })
  expect(await waitFor(detailActionsPresent), '详情动作面未出现').toBe(true)
  return [...host.querySelectorAll('button')].find(
    (b): b is HTMLButtonElement => b.textContent === '增强元数据'
  ) as HTMLButtonElement
}

function paperRowPresent(title: string): boolean {
  return [...host.querySelectorAll('.lib-row')].some(
    (b) => b.querySelector('.lib-r-title')?.textContent === title
  )
}

function detailActionsPresent(): boolean {
  return [...host.querySelectorAll('button')].some((b) => b.textContent === '增强元数据')
}

/** 就地确认文案（标量——含来源夹名与等待指引） */
function noticeText(): string {
  return host.querySelector('[data-testid="folder-navigation-notice"]')?.textContent ?? ''
}

/** 本测试补挂的库域桩：详情抽屉显式展开（jsdom 视口 ≤1320 断点默认收起）+详情回包 */
function stubLibraryDetail(id: string): void {
  useLibraryStore.setState({ detailOpen: true })
  detailStub.mockResolvedValue({ ok: true, data: makeDetail({ id, title: JIA_TITLES[0], folderId: F_JIA }) })
}

it('增强在途选异夹：零切换就地出确认，解除后未续切手动进入乙', async () => {
  stubLibraryDetail('p-a')
  let release!: () => void
  enrichFetch.mockImplementationOnce(
    () =>
      new Promise((res) => {
        release = () => res(ok(makeDetail({ id: 'p-a', title: JIA_TITLES[0], folderId: F_JIA })))
      })
  )
  const enrichBtn = await openDetailActions()
  await act(async () => {
    enrichBtn.click()
  })
  expect(enrichFetch, '增强请求已派发').toHaveBeenCalledTimes(1)
  const selects = selectCalls().length
  await clickFolderRow(F_YI)
  expect(selectCalls(), '核查选择未发出').toHaveLength(selects)
  expect(selectedFolderIds(), '实际仍在甲').toEqual([F_JIA])
  expect(rowTitles()).toEqual(JIA_TITLES)
  const text = noticeText()
  expect(text.includes('尚未切换') && text.includes('请等待正在处理的操作完成'), '就地出等待确认').toBe(true)
  await act(async () => {
    release()
  })
  await settleTurns()
  expect(currentCtx().folderId, '解除后未自动续切').toBe(F_JIA)
  expect(selectCalls()).toHaveLength(selects)
  await clickFolderRow(F_YI)
  expect(currentCtx().folderId).toBe(F_YI)
  expect(selectCalls()).toHaveLength(selects + 1)
})

it('标签已创建、挂接未完成时选乙：保留甲篇输入，完成后手动重选才切夹', async () => {
  const tag = { id: 't-flow', name: '径流', color: null }
  const held = deferred()
  await act(async () => { stubLibraryDetail('p-a') })
  upsert.mockResolvedValueOnce(ok(tag))
  attach.mockImplementationOnce(async () => {
    await held.promise
    return ok({ ok: true })
  })
  await openDetailActions()
  const input = host.querySelector<HTMLInputElement>('input[aria-label="新增标签"]')
  if (!input) throw new Error('详情中缺少新增标签输入框')
  const before = selectCalls().length
  try {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, tag.name)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    })
    expect(upsert.mock.calls).toEqual([[{ folderId: F_JIA, name: tag.name }]])
    expect(attach.mock.calls).toEqual([[{ paperId: 'p-a', tagId: tag.id }]])
    await clickFolderRow(F_YI)
    expect(noticeText()).toContain('请等待正在处理的操作完成')
    expect(selectedFolderIds()).toEqual([F_JIA])
    expect(rowTitles()).toEqual(JIA_TITLES)
    expect(input.value).toBe(tag.name)
    expect(selectCalls()).toHaveLength(before)
  } finally {
    await act(async () => { held.release() })
  }
  await settleTurns()
  expect(input.value).toBe('')
  expect(currentCtx().folderId).toBe(F_JIA)
  expect(selectCalls()).toHaveLength(before)
  await act(async () => { notice()?.querySelector('button')?.click() })
  await clickFolderRow(F_YI)
  expect(selectedFolderIds()).toEqual([F_YI])
  expect(selectCalls()).toHaveLength(before + 1)
  expect(attach).toHaveBeenCalledTimes(1)
})

it('新建夹在途选异夹：零切换就地出确认，落定后未续切手动进入乙', async () => {
  let release!: () => void
  foldersCreate.mockImplementationOnce(
    () =>
      new Promise((res) => {
        release = () => res({ ok: true as const, data: { id: 'f-new', name: '新夹' } })
      })
  )
  expect(
    [...host.querySelectorAll('button')].some((b) => b.textContent === '新建文件夹'),
    '新建入口在场'
  ).toBe(true)
  await act(async () => {
    ;([...host.querySelectorAll('button')].find((b) => b.textContent === '新建文件夹'))?.click()
  })
  const nameInput = (): HTMLInputElement | null =>
    host.querySelector('input[aria-label="新文件夹名"]')
  expect(nameInput() !== null, '行内新建输入框在场').toBe(true)
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  await act(async () => {
    setter?.call(nameInput(), '新夹')
    nameInput()?.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => {
    nameInput()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  })
  const selects = selectCalls().length
  await clickFolderRow(F_YI)
  expect(selectCalls(), '核查选择未发出').toHaveLength(selects)
  expect(selectedFolderIds(), '实际仍在甲').toEqual([F_JIA])
  expect(rowTitles()).toEqual(JIA_TITLES)
  const text = noticeText()
  expect(text.includes('尚未切换') && text.includes('请等待正在处理的操作完成'), '就地出等待确认').toBe(true)
  await act(async () => {
    release()
  })
  await settleTurns()
  expect(currentCtx().folderId, '落定后未自动续切').toBe(F_JIA)
  expect(selectCalls()).toHaveLength(selects)
  await clickFolderRow(F_YI)
  expect(currentCtx().folderId).toBe(F_YI)
  expect(selectCalls()).toHaveLength(selects + 1)
})

// @vitest-environment jsdom
/**
 * [RW4/D8 B1] 结构写（快照导入）按权威工作核实——真实 App 组合根→Rail「设置」→
 * 「数据与网络」→「从文件导入快照」。挂载链桩=W7 返工 F8 共享夹具，无隔离档位 mock；
 * 桩只在 IPC 层（api 桩 workspaces.folderWork / snapshot.importFromFile 与课题历史桥 spy）。
 *
 * 同步门只是即时判据。只读参与者非空且无有效凭证时，导入须本次
 * readFolderWork({ expected })（不带 target）之后才开选文件框：
 * - 核实干净→importFromFile 恰一次、零定稿；
 * - 回包前换源或新增未定稿修改→零选文件，不自动重放；
 * - 回包前离开设置页（按钮卸载）→不迟开框；回到设置由用户重新发起才导入；
 * - 核实期间按钮沿用 loading 禁点，连点只核实一次、只选文件一次。
 * 主端事实、版本与来源四元组的判定由共用门件在 readonly-structural-move.test.ts 锁定；
 * 三场景直接放行见真窗 tests/e2e/readonly-structural-write.spec.ts；即时硬拒与无桥拒绝
 * 见 w7-snapshot-gate 两档。
 * 旧版红因：旧门对只读参与者同步拒绝，readFolderWork 零调用——各例先过「本次核实已
 * 发出且入参只有 expected」观察点，再改变输入。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { resetGateCommonEnv, settle, stubApi, toastSpy, toastStoreSpy } from './w7-snapshot-gate-fixture'

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { FolderWorkRequest } from '../../../src/shared/history/folder-context'
import { App } from '../../../src/renderer/app/App'
import { resetTopicFinalizeCoordinatorForTests } from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { createLibraryStoreInitialState, useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { createWorkspaceStoreInitialState, useWorkspaceStore } from '../../../src/renderer/features/workspaces/workspace.store'
import { resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { resetTopicFinalizeIntentsForTests } from '../../../src/renderer/shared/history/topic-finalize-intent-registry'
import { makeTab } from '../../utils/factories'
import { deferred, until, type Deferred } from '../../utils/reader-note-raw-gates'
import { makeFolderContext } from './folder-scope-fixture'
import { CLEAN_FOLDER_WORK, makeFolderWorkBridge } from './local-entry-fixture'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'

const SOURCE = makeFolderContext({ workspaceId: 'default', generation: 'host-gen', folderId: '__main__', folderEpoch: 0 })
const SIDE = 'p-a'
const IMPORT_LABEL = '从文件导入快照'
const IMPORT_REQUIRED = '请先定稿保存，再导入快照'
const inspect = makeApiStub({ workspaces: { ...stubApi.workspaces, folderWork: vi.fn() } }).workspaces.folderWork
const importFile = stubApi.snapshot.importFromFile
/** 课题历史桥 spy：只读观测定稿命令（submit）是否发出。 */
const history = { start: vi.fn(), snapshot: vi.fn(), submit: vi.fn(), acknowledge: vi.fn(), cancel: vi.fn() }
let root: Root | null = null
let host: HTMLDivElement | null = null

/** 两个文案入口（Toast 与 toast-store）合并读数，只取 [文案, 级别] 标量。 */
const prompts = (): Array<[string, string]> =>
  [...toastSpy.mock.calls, ...toastStoreSpy.mock.calls] as Array<[string, string]>

function click(el: HTMLButtonElement | undefined, label: string): void {
  if (!(el instanceof HTMLButtonElement)) throw new Error(`按钮不在场：${label}`)
  act(() => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
}

const importButton = (): HTMLButtonElement | undefined =>
  [...(host?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find((b) => b.textContent?.includes(IMPORT_LABEL))

/** 分类选中是会话态：重开设置页停在「数据与网络」时不重点导航项。 */
async function openImportPanel(): Promise<void> {
  const settings = () =>
    [...(host?.querySelectorAll<HTMLButtonElement>('nav.rail button') ?? [])]
      .find((b) => b.getAttribute('aria-label') === '设置')
  expect(await until(() => settings()?.disabled === false), '侧栏就绪').toBe(true)
  click(settings(), '设置')
  await settle()
  if (importButton() === undefined) {
    const data = [...(host?.querySelectorAll<HTMLButtonElement>('nav.settings-nav button') ?? [])]
      .find((b) => b.textContent?.includes('数据与网络'))
    click(data, '数据与网络')
    await settle()
  }
  expect(await until(() => importButton() !== undefined), '导入钮挂载').toBe(true)
}

async function mountToSettings(): Promise<void> {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => {
    root?.render(<App />)
  })
  await settle()
  await openImportPanel()
}

/** 只读打开旁篇（默认无 U、无待写）。 */
function openReadOnly(paperId: string, unfinalized = false): void {
  useReaderStore.setState({
    tabs: { [paperId]: makeTab(paperId, { folderId: SOURCE.folderId, unfinalized }) },
    order: [paperId],
    activeId: paperId
  })
}

/**
 * 扣住本次核实回包。先过观察点（本次核实已发出、入参只有 expected），再把放行器交给
 * 调用方——调用方改变输入后放行。旧门零调用，在此观察点失败。
 */
async function holdImport(): Promise<Deferred> {
  const held = deferred()
  const bridge = makeFolderWorkBridge(SOURCE, CLEAN_FOLDER_WORK)
  inspect.mockImplementationOnce(async (req: FolderWorkRequest) => {
    await held.promise
    return bridge(req)
  })
  click(importButton(), IMPORT_LABEL)
  const sent = await until(() => inspect.mock.calls.length === 1)
  if (!sent) held.release()
  expect(sent, '本次导入须先核实来源工作').toBe(true)
  expect(inspect.mock.calls).toEqual([[{ expected: SOURCE }]])
  return held
}

function resetDomain(): void {
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  resetLineageSessionsForTests()
  resetTopicHistoryClientForTests()
  resetTopicFinalizeIntentsForTests()
  resetTopicFinalizeCoordinatorForTests()
}

beforeEach(() => {
  resetGateCommonEnv()
  useWorkspaceStore.setState(createWorkspaceStoreInitialState())
  useLibraryStore.setState(createLibraryStoreInitialState())
  resetDomain()
  history.start.mockImplementation(async () => ({
    ok: true as const,
    data: {
      workspaceId: SOURCE.workspaceId,
      acknowledgedRequestId: 0,
      snapshot: {
        status: 'active', generation: SOURCE.generation, version: 0, past: [], future: [],
        currentGeneration: SOURCE.generation, currentVersion: 0
      }
    }
  }))
  window.apiHistoryIsolation = history as unknown as NonNullable<typeof window.apiHistoryIsolation>
  inspect.mockReset()
  inspect.mockImplementation(makeFolderWorkBridge(SOURCE, CLEAN_FOLDER_WORK))
})

afterEach(async () => {
  await act(async () => {
    root?.unmount()
  })
  host?.remove()
  root = null
  host = null
  delete window.apiHistoryIsolation
  resetDomain()
})

describe('RW4/D8 B1 快照导入按权威工作核实（真实 App→设置→导入钮）', () => {
  it('未绑定·只读打开旁篇：本次核实干净→选文件恰一次、零定稿', async () => {
    openReadOnly(SIDE)
    await mountToSettings()
    click(importButton(), IMPORT_LABEL)
    expect(await until(() => importFile.mock.calls.length === 1), '核实后须实发 importFromFile').toBe(true)
    await settle()
    expect(importFile).toHaveBeenCalledTimes(1)
    expect(inspect.mock.calls, '核实恰一且不带 target').toEqual([[{ expected: SOURCE }]])
    expect(importButton()?.disabled, '落定后按钮恢复可点').toBe(false)
    expect(history.submit, '不发定稿').not.toHaveBeenCalled()
    expect(prompts()).not.toContainEqual([IMPORT_REQUIRED, 'info'])
  })

  it.each([
    {
      name: '换到另一夹',
      change: () => useLibraryStore.getState().installActiveContext({ ...SOURCE, folderId: 'f-other', folderEpoch: 1 })
    },
    { name: '旁篇新增未定稿修改', change: () => openReadOnly(SIDE, true) }
  ])('回包前$name：结束本次操作，零选文件', async ({ change }) => {
    openReadOnly(SIDE)
    await mountToSettings()
    const held = await holdImport()
    try {
      await act(async () => {
        change()
      })
    } finally {
      await act(async () => {
        held.release()
      })
    }
    await settle()
    expect(importFile, '不迟开选文件框、不自动重放').not.toHaveBeenCalled()
    expect(inspect).toHaveBeenCalledTimes(1)
  })

  it('回包前离开设置页：卸载后不迟开选文件框；回到设置由用户重新发起才导入', async () => {
    openReadOnly(SIDE)
    await mountToSettings()
    const held = await holdImport()
    try {
      const library = [...(host?.querySelectorAll<HTMLButtonElement>('nav.rail button') ?? [])]
        .find((b) => b.getAttribute('aria-label') === '文献库')
      click(library, '文献库')
      await settle()
      expect(importButton() === undefined, '设置页已卸载').toBe(true)
    } finally {
      await act(async () => {
        held.release()
      })
    }
    await settle()
    expect(importFile, '卸载后不迟开框').not.toHaveBeenCalled()
    await openImportPanel()
    click(importButton(), IMPORT_LABEL)
    expect(await until(() => importFile.mock.calls.length === 1), '重新发起后核实并选文件').toBe(true)
    expect(inspect, '两次各核实一次').toHaveBeenCalledTimes(2)
  })

  it('核实期间按钮忙态禁点：连点只核实一次，回包后只选文件一次', async () => {
    openReadOnly(SIDE)
    await mountToSettings()
    const held = await holdImport()
    expect(importButton()?.disabled, '核实期间 loading 禁点').toBe(true)
    click(importButton(), IMPORT_LABEL)
    await settle()
    expect(inspect, '再点零新核实').toHaveBeenCalledTimes(1)
    await act(async () => {
      held.release()
    })
    expect(await until(() => importFile.mock.calls.length > 0), '回包后选文件').toBe(true)
    await settle()
    expect(importFile).toHaveBeenCalledTimes(1)
  })
})

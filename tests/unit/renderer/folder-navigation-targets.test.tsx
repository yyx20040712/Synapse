// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'
import { makeLineageDb, seedFolder, seedPaper } from '../../utils/lineage-history-db'
import {
  activeView, api, bootToFolderCurrent, busTotal, dblclickRowByTitle, fail, F_JIA, F_YI, folderContext,
  host, installWorld, JIA_TITLES, ok, releaseAllGates, selectedFolderIds, stubAppGlobals, unmountApp, WS_ID
} from './active-folder-world'
import { createActiveFolderScope } from '../../../src/main/services/history/active-folder-scope'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import { createWorkspaceStoreInitialState, useWorkspaceStore } from '../../../src/renderer/features/workspaces/workspace.store'
import { createLibraryStoreInitialState, useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { resetReaderHistoryBackendForTests } from '../../../src/renderer/shared/history/reader-history-backend'
import { takePendingOpenPaper } from '../../../src/renderer/shared/open-paper-bus'
import { locateAnchor } from '../../../src/renderer/features/reader/anchors/anchor-locate'

vi.mock('../../../src/renderer/features/reader/view/ReaderPage', () => ({ ReaderPage: () => <div>阅读器正文</div> }))
const detail = vi.fn()
const open = vi.fn()
makeApiStub({
  library: { ...api.library, detail }, tags: { list: vi.fn(async () => ok([])) },
  reader: { open, listAnnotations: vi.fn(async () => ok([])) }
})

function scene() {
  const { db, repos } = makeLineageDb()
  seedFolder(db, F_JIA, '甲')
  seedFolder(db, F_YI, '乙')
  seedPaper(db, 'p-a', F_JIA)
  const reads = {
    findFolder: (id: string) => repos.folders.findById(id),
    folderIdOfPaper: (id: string) => repos.papers.folderIdOf(id),
    findNoteByPaper: (id: string) => repos.notes.findByPaper(id),
    findAnnotation: (id: string) => repos.annotations.findById(id)
  }
  const coordinator = createTopicHistoryCoordinator({
    withTransaction: (fn) => repos.withTransaction(fn), domainAdapters: new Map(), folderHistoryReads: reads
  })
  const generation = coordinator.newSession(WS_ID).sessionGeneration
  const scope = createActiveFolderScope({
    ...reads, currentWorkspaceId: () => WS_ID, boundWorkspaceId: () => WS_ID, generation: () => generation,
    isGenerationActive: (g) => g === generation, isAssembled: () => true,
    readFolderHistory: (source) => coordinator.readFolderHistory(source)
  })
  folderContext.mockImplementation(async (req) => {
    try { return ok(await scope.handle(req)) } catch (error) { return fail(String(error)) }
  })
  api.workspaces.folderWork.mockImplementation(async (req) => ok(await scope.readWork(req)))
  return {
    close: () => db.close(),
    move: (folder: string) => repos.papers.setFolderId('p-a', folder),
    snapshot: () => coordinator.getSnapshot(generation),
    changes: () => db.prepare('SELECT total_changes() AS writes').get()
  }
}

let world: ReturnType<typeof scene>
beforeEach(async () => {
  installWorld()
  stubAppGlobals()
  resetReaderHistoryBackendForTests()
  world = scene()
  useWorkspaceStore.setState(createWorkspaceStoreInitialState())
  useLibraryStore.setState({ ...createLibraryStoreInitialState(), detailOpen: true })
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  open.mockResolvedValue(ok({ fileName: 'a.pdf', title: JIA_TITLES[0], fileUrl: 'app-file://p-a', lastReadPage: 0 }))
  await bootToFolderCurrent(F_JIA)
  detail.mockResolvedValue(ok({
    ...useLibraryStore.getState().papers[0], tags: [], abstract: '', doi: null, arxivId: null, source: 'local',
    enrichStatus: 'pending', fileUrl: 'app-file://p-a', fileName: 'a.pdf', updatedAt: 't'
  }))
  takePendingOpenPaper()
})

afterEach(async () => {
  await releaseAllGates()
  await unmountApp()
  world.close()
  vi.unstubAllGlobals()
})

it.each(['双击', '详情', '定位'] as const)('实库已移走，目录通知未到：%s 不得显示原篇，恢复实属后正常进入', async (via) => {
  const row = host.querySelector<HTMLElement>('.lib-row')
  if (!row) throw new Error('未见来源文献行')
  await act(async () => { row.click() })
  const button = host.querySelector<HTMLButtonElement>('.lib-dr-btn-primary')
  if (!button) throw new Error('未显示来源详情')
  if (via === '定位') {
    const source = makeTab('p-a', { instanceId: 'i-a' })
    await act(async () => useReaderStore.setState({
      order: ['p-a', 'p-b'], activeId: 'p-b',
      tabs: { 'p-a': { ...source, folderId: F_JIA }, 'p-b': makeTab('p-b', { instanceId: 'i-b' }) }
    }))
  }
  const attempt = async () => {
    if (via === '双击') await dblclickRowByTitle(JIA_TITLES[0])
    if (via === '详情') await act(async () => { button.click() })
    if (via === '定位') await act(async () => { await locateAnchor({ paperId: 'p-a', anchor: null }) })
  }
  const initial = useReaderStore.getState().activeId
  world.move(F_YI)
  const before = world.snapshot()
  const changes = world.changes()
  await attempt()
  expect(useReaderStore.getState().activeId).toBe(initial)
  expect(busTotal()).toBe(0)
  expect(takePendingOpenPaper() === null).toBe(true)
  expect(activeView()).toBe('文献库')
  expect(selectedFolderIds()).toEqual([F_JIA])
  expect(host.textContent?.includes('阅读器正文')).toBe(false)
  expect(open).not.toHaveBeenCalled()
  expect(world.changes()).toEqual(changes)
  expect(world.snapshot()).toEqual(before)
  world.move(F_JIA)
  await attempt()
  expect(useReaderStore.getState().activeId).toBe('p-a')
  if (via !== '定位') expect(open.mock.calls).toEqual([[{ paperId: 'p-a' }]])
})

it('实库已移走，旧行单击不改变选择也不读取详情', async () => {
  const row = host.querySelector<HTMLElement>('.lib-row')
  if (!row) throw new Error('未见来源文献行')
  world.move(F_YI)
  await act(async () => { row.click() })
  expect(useLibraryStore.getState().selectedId).toBeNull()
  expect(detail).not.toHaveBeenCalled()
  world.move(F_JIA)
  await act(async () => { row.click() })
  expect(useLibraryStore.getState().selectedId).toBe('p-a')
  expect(detail.mock.calls).toEqual([[{ paperId: 'p-a' }]])
})

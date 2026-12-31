// @vitest-environment jsdom
import {
  DOOM, MAIN, cleanupRemapFixture, enterGhostConflict, ghostStubs, registry, resetRemapFixture,
  settle, state, stubApi
} from './lineage-remap-test-fixture'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeApiStub, stubApiEvents } from '../../utils/api-client-mock'
import { bindStructureEvents } from '../../../src/renderer/app/structure-events'
import { createLibraryStoreInitialState, useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { resolveGhostFolderDecision } from '../../../src/renderer/features/lineage/conflictResolution'
import { useWorkspaceStore } from '../../../src/renderer/features/workspaces/workspace.store'

const source = { workspaceId: 'default', generation: 'conflict:1', folderId: DOOM, folderEpoch: 1 }
const fallback = { ...source, folderId: MAIN, folderEpoch: 2 }
const resolve = vi.fn(async (_req: unknown) => ({ ok: true, data: fallback }))
const list = vi.fn(async () => ({ ok: true, data: { items: [], total: 0 } }))
makeApiStub({ workspaces: { folderContext: resolve }, library: { list } })
stubApiEvents({ onFoldersChanged: () => () => undefined, onLineageChanged: () => () => undefined })
let off: () => void

beforeEach(async () => {
  await resetRemapFixture()
  ghostStubs()
  useWorkspaceStore.setState({ currentId: source.workspaceId })
  useLibraryStore.setState(createLibraryStoreInitialState())
  useLibraryStore.getState().installActiveContext(source)
  off = bindStructureEvents()
})

afterEach(() => {
  off()
  cleanupRemapFixture()
})

it.each(['discard', 'remap-main-graph'] as const)('原夹失效，%s 只在用户决定和写链结算后核实一次', async (choice) => {
  const { flush } = await enterGhostConflict()
  expect(resolve.mock.calls.length).toBe(0)
  const writes: boolean[] = []
  resolve.mockImplementationOnce(async () => {
    writes.push(registry.entry(DOOM)?.data.flushing ?? false)
    return { ok: true, data: fallback }
  })
  resolveGhostFolderDecision(choice)
  await flush
  await settle()
  expect(resolve.mock.calls).toEqual([[{ kind: 'resolve', workspaceId: 'default' }]])
  expect(writes).toEqual([false])
  expect(useLibraryStore.getState().ctx).toEqual(fallback)
  expect(useLibraryStore.getState().query.folderScope).toEqual({ kind: 'folder', folderId: MAIN })
})

it('改存主图失败不核夹、不丢原操作；原入口重试成功后才校准', async () => {
  const { flush } = await enterGhostConflict()
  stubApi.lineage.upsertFloatingNote.mockRejectedValueOnce(new Error('改存失败'))
  resolveGhostFolderDecision('remap-main-graph')
  await flush
  expect(state().queue.length).toBe(1)
  expect(resolve.mock.calls.length).toBe(0)
  expect(useLibraryStore.getState().ctx).toEqual(source)
  await state().save()
  await settle()
  expect(resolve.mock.calls).toEqual([[{ kind: 'resolve', workspaceId: 'default' }]])
  expect(useLibraryStore.getState().ctx).toEqual(fallback)
})

it('挂起夹的处置不抢占已进入的另一夹，同一订阅仍响应当前夹', async () => {
  const { flush } = await enterGhostConflict()
  const other = { ...source, folderId: 'other', folderEpoch: 2 }
  useLibraryStore.getState().installActiveContext(other)
  resolveGhostFolderDecision('discard')
  await flush
  await settle()
  expect(resolve.mock.calls.length).toBe(0)
  expect(useLibraryStore.getState().ctx).toEqual(other)
  useLibraryStore.getState().installActiveContext({ ...source, folderEpoch: 3 })
  const next = await enterGhostConflict()
  resolveGhostFolderDecision('discard')
  await next.flush
  await settle()
  expect(resolve.mock.calls.length).toBe(1)
})

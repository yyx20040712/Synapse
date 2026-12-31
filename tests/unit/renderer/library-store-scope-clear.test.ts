// @vitest-environment jsdom
/**
 * [F-DBCAMP-01 DB-4 / R1] 标签只属于一个文件夹。切换真实范围时必须移除
 * query.tagIds，否则旧域标签参与 EXISTS 过滤会让新夹看似为空。TagDropdown
 * 以此字段为选中依据。普通筛选不再承担选夹或返回全库的职责（R16）。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LibraryQuery } from '../../../src/shared/models/paper'

const source = { workspaceId: '水环境', generation: 'g-1', folderId: 'f-a', folderEpoch: 1 }
const scope = { kind: 'folder', folderId: source.folderId } as const

async function setup() {
  vi.resetModules()
  const list = vi.fn(async (_query: LibraryQuery) => ({ ok: true as const, data: { items: [], total: 0 } }))
  vi.stubGlobal('window', { api: { library: { list } } })
  const { useLibraryStore } = await import('../../../src/renderer/features/library/library.store')
  const state = useLibraryStore.getState
  state().installActiveContext(source)
  state().setQuery({ tagIds: ['t-1', 't-2'] })
  return { state, list }
}

afterEach(() => { vi.unstubAllGlobals() })

describe('F-DBCAMP-01 DB-4 R1 文献库按已核范围清理标签', () => {
  it('folder→他 folder（值级变更）：tagIds 清空', async () => {
    const { state } = await setup()
    expect(state().query.tagIds).toEqual(['t-1', 't-2'])
    state().installActiveContext({ ...source, folderId: 'f-b', folderEpoch: 2 })
    expect(state().query.tagIds).toBeUndefined()
    expect(state().query.folderScope).toEqual({ kind: 'folder', folderId: 'f-b' })
  })

  it('普通筛选不能退回全库；真实返回主图或再进原夹均清旧域标签', async () => {
    const { state, list } = await setup()
    state().setQuery({ folderScope: { kind: 'all' } })
    expect(state().query.folderScope).toEqual(scope)
    expect(state().query.tagIds).toEqual(['t-1', 't-2'])
    expect(list.mock.calls.length).toBeGreaterThan(0)
    for (const [query] of list.mock.calls) expect(query.folderScope).toEqual(scope)
    state().installActiveContext({ ...source, folderId: '__main__', folderEpoch: 2 })
    expect(state().query.tagIds).toBeUndefined()
    state().setQuery({ tagIds: ['t-9'] })
    expect(state().query.tagIds).toEqual(['t-9'])
    state().installActiveContext({ ...source, folderEpoch: 3 })
    expect(state().query.tagIds).toBeUndefined()
    expect(state().query.folderScope).toEqual(scope)
  })

  it('同值 folderScope 与无 folderScope patch：tagIds 保留', async () => {
    const { state } = await setup()
    state().installActiveContext({ ...source })
    state().setQuery({ folderScope: { ...scope } })
    expect(state().query.tagIds).toEqual(['t-1', 't-2'])
    state().setQuery({ search: '水务' })
    expect(state().query.tagIds).toEqual(['t-1', 't-2'])
  })
})

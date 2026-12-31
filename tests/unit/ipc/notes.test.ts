import { expect, it, vi } from 'vitest'
import { createNotesIpc } from '../../../src/main/ipc/notes'
import { makeIpcDeps } from '../../utils/ipc-deps'
import { guardedDescribe } from '../../utils/guard'

guardedDescribe('SR-IPC-03', 'ipc/notes —— 纯委托装配', () => {
  it('get/save 透传', async () => {
    const notes = {
      get: vi.fn(async () => null),
      save: vi.fn(async () => ({ id: 'n' })) as never
    }
    const ipc = createNotesIpc(makeIpcDeps({ services: { notes: notes as never } }))
    await ipc.get({ paperId: 'p' })
    await ipc.save({ paperId: 'p', contentMd: 'c', expected: { workspaceId: 'default', paperId: 'p', row: null } })
    expect(notes.get).toHaveBeenCalledWith({ paperId: 'p' })
    expect(notes.save).toHaveBeenCalledWith({ paperId: 'p', contentMd: 'c', expected: { workspaceId: 'default', paperId: 'p', row: null } })
  })

  it('返回面无独立 remove（V02a：总评无独立删除入口——remove 回归装配面即红）', () => {
    const ipc = createNotesIpc(
      makeIpcDeps({ services: { notes: { get: async () => null, save: async () => ({ id: 'n' }) } as never } })
    )
    expect('remove' in ipc, 'ipc/notes.remove 回归装配面即红').toBe(false)
  })
})

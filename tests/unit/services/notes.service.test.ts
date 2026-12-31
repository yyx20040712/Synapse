import { expect, it } from 'vitest'
import { createNotesService } from '../../../src/main/services/notes.service'
import type { Repos } from '../../../src/main/db/repos'
import type { Note } from '../../../src/shared/models/note'
import { guardedDescribe } from '../../utils/guard'

const note: Note = {
  id: 'n-1',
  paperId: 'p-1',
  contentMd: '内容',
  createdAt: 't',
  updatedAt: 't'
}

/** 桩 repos（repos 接口同步；service 层是 async；条件写需 withTransaction 桩） */
function stubRepos(over: Record<string, Record<string, unknown>> = {}): Repos {
  const notes = {
    findByPaper: () => null,
    upsert: () => note,
    ...(over.notes ?? {})
  }
  const papers = {
    findById: () => ({ id: 'p-1' }),
    ...(over.papers ?? {})
  }
  const withTransaction = <T>(fn: () => T): T => fn()
  return { notes, papers, withTransaction } as unknown as Repos
}

guardedDescribe('SR-SVC-10', 'notes.service —— get/save（V02a：无独立删除）', () => {
  it('get：无笔记返回 null（合法态）', async () => {
    const svc = createNotesService({ repos: stubRepos() })
    await expect(svc.get({ paperId: 'p-1' })).resolves.toBeNull()
  })

  it('save：合法条件缺篇 CONFLICT/HISTORY_PAPER_MISSING（旧无条件分支 NOT_FOUND 已退役）；缺行命中则 upsert', async () => {
    const repos = stubRepos({ papers: { findById: () => null } })
    const svc = createNotesService({ repos, currentWorkspaceId: () => 'default' })
    await expect(svc.save({ paperId: 'ghost', contentMd: '', expected: { workspaceId: 'default', paperId: 'ghost', row: null } })).rejects.toMatchObject({
      code: 'CONFLICT',
      reason: 'HISTORY_PAPER_MISSING'
    })

    const okSvc = createNotesService({ repos: stubRepos(), currentWorkspaceId: () => 'default' })
    await expect(okSvc.save({ paperId: 'p-1', contentMd: '内容', expected: { workspaceId: 'default', paperId: 'p-1', row: null } })).resolves.toMatchObject({
      id: 'n-1'
    })
  })

  it('返回面无独立 remove（总评只经 save 修改/清空——remove 回归服务面即红）', () => {
    expect('remove' in createNotesService({ repos: stubRepos() }), 'notes.service.remove 回归服务面即红').toBe(false)
  })
})

import { beforeEach, describe, expect, it } from 'vitest'
import { createNotesService } from '../../../src/main/services/notes.service'
import { createRepos } from '../../../src/main/db/repos'
import { createTestDb } from '../../utils/fixtures'
import { seedPaper } from '../../utils/lineage-history-db'
import type { SqliteDb } from '../../../src/main/db/connection'
import type { Repos } from '../../../src/main/db/repos'

const workspace = 'default'
let db: SqliteDb
let repos: Repos
beforeEach(() => {
  db = createTestDb()
  repos = createRepos(db)
  seedPaper(db, 'p-echo')
})

describe('总评初始缺行条件写', () => {
  it('null expected 创建非空行，空正文仍保留物理行并可回写', async () => {
    const svc = createNotesService({ repos, currentWorkspaceId: () => workspace })
    const created = await svc.save({ paperId: 'p-echo', contentMd: 'original', expected: { workspaceId: workspace, paperId: 'p-echo', row: null } })
    expect(created.contentMd).toBe('original')
    const createdRow = repos.notes.findByPaper('p-echo')!
    const undone = await svc.save({
      paperId: 'p-echo',
      contentMd: '',
      expected: { workspaceId: workspace, paperId: 'p-echo', row: createdRow }
    })
    expect(undone.contentMd).toBe('')
    expect(repos.notes.findByPaper('p-echo')).toEqual({ ...createdRow, contentMd: '', updatedAt: undone.updatedAt })
    const redone = await svc.save({
      paperId: 'p-echo',
      contentMd: 'original',
      expected: { workspaceId: workspace, paperId: 'p-echo', row: undone }
    })
    expect(redone.contentMd).toBe('original')
    expect(repos.notes.findByPaper('p-echo')).toEqual({ ...createdRow, contentMd: 'original', updatedAt: redone.updatedAt })
  })
})

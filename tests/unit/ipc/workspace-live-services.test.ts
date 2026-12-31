/** INV-35：主进程只注册一次 IPC。切换课题关闭原库后，同一组处理器必须访问新库。 */
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { createDataLayerContainer, type DataLayer } from '../../../src/main/data-layer.container'
import { openDatabase } from '../../../src/main/db/connection'
import { migrate } from '../../../src/main/db/migrate'
import { createRepos } from '../../../src/main/db/repos'
import { createIpcHandlers } from '../../../src/main/ipc'
import { createAiMemoryManualService } from '../../../src/main/services/ai/ai-memory-manual.service'
import { createFigureStoreService } from '../../../src/main/services/figure-store.service'
import { createFigureTaskService } from '../../../src/main/services/figure-tasks.service'
import { createFileStore } from '../../../src/main/services/import_/file-store'
import { makeIpcDeps } from '../../utils/ipc-deps'
import { seedPaper } from '../../utils/lineage-history-db'

async function openWorld() {
  const root = await mkdtemp(join(tmpdir(), 'synapse-ws-live-'))
  const deps = makeIpcDeps()
  let current: DataLayer
  const container = createDataLayerContainer({
    async assemble(dir) {
      const files = join(dir, 'files')
      await mkdir(files, { recursive: true })
      const db = openDatabase(join(dir, 'synapse.db'))
      migrate(db)
      const repos = createRepos(db)
      const fileStore = createFileStore(files)
      const figureStore = createFigureStoreService({ repos, fileStore })
      const services = {
        ...deps.services,
        figures: createFigureTaskService({ repos, figureStore }),
        aiMemoryManual: createAiMemoryManualService({ repos })
      }
      current = { db, repos, fileStore, services }
      return current
    }
  })
  onTestFinished(async () => {
    container.closeCurrent()
    await rm(root, { recursive: true, force: true })
  })
  await container.assembleInto(join(root, 'a'))
  const a = current!
  const handlers = createIpcHandlers({ ...deps, services: container.services })
  async function switchToB() {
    container.closeCurrent()
    await container.assembleInto(join(root, 'b'))
    expect([a.db.open, current.db.open]).toEqual([false, true])
    return current
  }
  return { handlers, a, switchToB }
}

it('图表：切库后同一篇号只显示新课题的提取任务', async () => {
  const { handlers, a, switchToB } = await openWorld()
  const paperId = 'live'
  seedPaper(a.db, paperId)
  await expect(handlers.figures.list({ paperId })).resolves.toEqual({ figures: [], job: null })
  await expect(handlers.figures.pending({})).resolves.toEqual({ jobs: [] })

  const b = await switchToB()
  seedPaper(b.db, paperId)
  b.services.figures.enqueue([paperId])
  const staleList = vi.spyOn(a.services.figures, 'listForPaper')
  const stalePending = vi.spyOn(a.services.figures, 'listPending')
  await expect(handlers.figures.list({ paperId })).resolves.toEqual({
    figures: [], job: { status: 'pending', excess: 0, failedCount: 0 }
  })
  await expect(handlers.figures.pending({})).resolves.toEqual({ jobs: [{ paperId, sha256: 'sha-live' }] })
  expect(staleList).not.toHaveBeenCalled()
  expect(stalePending).not.toHaveBeenCalled()
})

it('手动记忆：切库后清单和新建操作只读写新课题', async () => {
  const { handlers, a, switchToB } = await openWorld()
  const memory = { scope: 'global', anchorId: null, category: 'user_preference', content: '研究偏好' } as const
  const list = async () => (await handlers.ai_memory.listByScope({ scope: 'global' })).items.map((m) => m.title)
  await a.services.aiMemoryManual.create({ ...memory, title: '甲课题记忆' })
  expect(await list()).toEqual(['甲课题记忆'])

  const b = await switchToB()
  await b.services.aiMemoryManual.create({ ...memory, title: '乙课题记忆' })
  const staleList = vi.spyOn(a.services.aiMemoryManual, 'listByScope')
  const staleCreate = vi.spyOn(a.services.aiMemoryManual, 'create')
  expect(await list()).toEqual(['乙课题记忆'])
  const { item } = await handlers.ai_memory.create({ ...memory, title: '切库后新建' })
  expect(b.repos.aiMemory.getById(item.id)?.title).toBe('切库后新建')
  expect(staleList).not.toHaveBeenCalled()
  expect(staleCreate).not.toHaveBeenCalled()
})

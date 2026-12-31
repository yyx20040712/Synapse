// @vitest-environment node
/**
 * [T6.3-B] 组合根接线：同一 ActiveFolderScope 实例的 requireCurrent 注入协调
 * 器（与 folderHistoryReads 活仓储同批）。沿既有 w7-regular-assembly 在协调器
 * 工厂缝捕获装配输入的验证形态；范围行为本身由 folder-write-source 测试件以
 * 真实协调器覆盖。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAIN_GRAPH_ID } from '../../../src/shared/models/lineage'

type CoordinatorInput = {
  requireCurrent?: (source: { workspaceId: string; generation: string; folderId: string; folderEpoch: number }) => void
  folderHistoryReads?: {
    folderIdOfPaper(paperId: string): string | null
    findFolder(folderId: string): unknown
  }
  folderHistoryReadsPresent: boolean
}

const captured = vi.hoisted(() => ({
  input: null as CoordinatorInput | null
}))

vi.mock('../../../src/main/services/history/topic-history-coordinator', () => ({
  createTopicHistoryCoordinator: (input: CoordinatorInput) => {
    captured.input = {
      requireCurrent: input.requireCurrent,
      folderHistoryReads: input.folderHistoryReads,
      folderHistoryReadsPresent: input.folderHistoryReads !== undefined
    }
    let sessionSeq = 0
    const generations = new Map<string, number>()
    return {
      newSession: (workspaceId: string) => {
        const generation = `gen:${workspaceId}:${++sessionSeq}`
        generations.set(generation, 0)
        return { workspaceId, sessionGeneration: generation }
      },
      getSnapshot: (generation: string) => ({
        status: generations.has(generation) ? 'active' : 'stale',
        generation,
        version: 0,
        past: [],
        future: [],
        currentGeneration: generation,
        currentVersion: 0
      }),
      // 异夹 select 的来源事实读口：facade 会话恒无工作（行为矩阵归
      // folder-write-source 真实协调器覆盖）
      readFolderHistory: () => ({
        version: 0, hasHistory: false, hasRecoverableRemount: false, hasInFlight: false
      }),
      evict: () => undefined
    }
  }
}))

import { createDataLayerContainer } from '../../../src/main/data-layer.container'
import { createRepos } from '../../../src/main/db/repos'
import { assembleTopicHistoryCapability } from '../../../src/main/composition/topic-history-assembly'
import { createTestDb } from '../../utils/fixtures'

describe('组合根装配接线（真实 capability：requireCurrent 同实例注入）', () => {
  let db: ReturnType<typeof createTestDb>
  let closeDb = (): void => undefined

  beforeEach(() => {
    closeDb = (): void => undefined
  })
  afterEach(() => {
    closeDb()
    captured.input = null
  })

  async function assemble(): Promise<Awaited<ReturnType<typeof assembleTopicHistoryCapability>> & {
    repos: ReturnType<typeof createRepos>
  }> {
    db = createTestDb()
    const repos = createRepos(db)
    const container = createDataLayerContainer({
      assemble: async () => ({ db, repos, fileStore: {} as never, services: {} as never })
    })
    await container.assembleInto('ws-dir')
    const capability = assembleTopicHistoryCapability({ currentWorkspaceId: () => '甲', container })
    closeDb = () => {
      db.close()
    }
    return { ...capability, repos }
  }

  it('attachCoordinator 注入 requireCurrent 端口且与 scope 同判据；读口活取真实仓储', async () => {
    const capability = await assemble()
    // 未 attach：捕获输入为空
    expect(captured.input).toBeNull()
    capability.attachCoordinator()
    const input = captured.input
    expect(input).not.toBeNull()
    expect(typeof input!.requireCurrent).toBe('function')
    expect(input!.folderHistoryReadsPresent).toBe(true)
    // 装配主图：resolve 的真实 C 即当前已核上下文（await 同时冲刷容器装配）
    const current = await capability.activeFolderScope.handle({ kind: 'resolve', workspaceId: '甲' })
    expect(current).toMatchObject({ workspaceId: '甲', folderId: MAIN_GRAPH_ID, folderEpoch: 0 })
    // 同一实例判据：当前 C 通过；错代/越界与直接调 scope.requireCurrent 同拒
    expect(() => input!.requireCurrent!(current)).not.toThrow()
    expect(() => capability.activeFolderScope.requireCurrent(current)).not.toThrow()
    const stale = { ...current, folderEpoch: 7 }
    expect(() => input!.requireCurrent!(stale)).toThrow()
    expect(() => capability.activeFolderScope.requireCurrent(stale)).toThrow()
    const foreign = { ...current, folderId: 'folder-ghost' }
    expect(() => input!.requireCurrent!(foreign)).toThrow()
    // folderHistoryReads 活取真实仓储（访问即取当前课题层）
    const folder = capability.repos.folders.create('A')
    const now = new Date().toISOString()
    capability.repos.papers.insert({
      id: 'p-1', file_ref: 'p-1.pdf', sha256: 'sha-p-1', title: 'p-1', authors_json: '[]', year: 2024,
      venue: '', doi: null, arxiv_id: null, abstract: '', source: 'local', enrich_status: 'pending',
      added_at: now, updated_at: now, last_read_page: 0
    })
    capability.repos.papers.setFolderId('p-1', folder.id)
    expect(input!.folderHistoryReads!.folderIdOfPaper('p-1')).toBe(folder.id)
    expect(input!.folderHistoryReads!.findFolder(folder.id)).not.toBeNull()
  })

  it('attach 前注入的闭包在 attach 后生效：scope resolve 后 requireCurrent 放行当次 C', async () => {
    const capability = await assemble()
    capability.attachCoordinator()
    const input = captured.input
    // scope resolve（装配主图）后：注入闭包对当次 C 放行
    const resolved = await capability.activeFolderScope.handle({ kind: 'resolve', workspaceId: '甲' })
    expect(resolved).toMatchObject({ folderId: MAIN_GRAPH_ID, folderEpoch: 0 })
    expect(() => input!.requireCurrent!(resolved)).not.toThrow()
    // 切夹推进序号后旧 C 拒绝（甲乙甲同判据）
    const folderA = capability.repos.folders.create('A')
    const next = await capability.activeFolderScope.handle({
      kind: 'select', expected: resolved, targetFolderId: folderA.id
    })
    expect(next.folderEpoch).toBe(1)
    expect(() => input!.requireCurrent!(resolved)).toThrow()
    expect(() => input!.requireCurrent!(next)).not.toThrow()
  })
})

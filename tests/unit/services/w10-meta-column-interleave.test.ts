/**
 * [W10-MW] updateMeta 列级正向写语义保护矩阵（真库，always-active）。
 *
 * 场景=弹窗旧稿与旁路写交错：开窗 lib.detail 读旧基线→用户只改题名→星标
 * （papers.setStarred，INV-124 域外）/阅读进度（reader.saveProgress）/
 * 真实 enrichPaper（确定性 provider 桩）旁路落库→显式保存题名。矩阵：
 * - A 主格：保存载荷恰含题名（repo spy patch 恰一键 + 实际 SQL SET 恰
 *   title+updated_at——prepare 包装捕获），旁列保持旁路值不被旧表单覆写
 *   （仓外探针 20261209-w10-planning/meta.probe.test.tsx「只提交改题」绿格入仓固化）
 * - B 次序变体：题名先提交、增强后到——增强列落库且题名/非空作者不回覆
 * - C 早期详情延迟交付：旁路写先行、旧 detail 后交付——保存载荷仍只含题名
 * - D 语义边界：显式 venue/IF（0 与 null 是值）各自生效，缺席字段保原值
 * - E 零写：同值 patch 零差异零写——repo 未触、无 UPDATE、updated_at 恒 T0
 * 保护矩阵：对现状预期全绿；判别力由负控变异单独取证（不在本文件）。
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { createTestDb } from '../../utils/fixtures'
import { createRepos } from '../../../src/main/db/repos'
import type { Repos } from '../../../src/main/db/repos'
import { createLibraryService, createPapersService } from '../../../src/main/services/library.service'
import { createReaderService } from '../../../src/main/services/reader.service'
import { createEnrichService } from '../../../src/main/services/enrich/enrich.service'
import type { EnrichedWork, CrossrefProvider } from '../../../src/main/services/enrich/providers/crossref'
import type { OpenalexProvider } from '../../../src/main/services/enrich/providers/openalex'
import type { ArxivProvider } from '../../../src/main/services/enrich/providers/arxiv'
import type { PaperMetaPatch } from '../../../src/shared/models/paper'
import type { SqliteDb } from '../../../src/main/db/connection'

const T0 = '2020-01-01T00:00:00.000Z'
const T_ENRICH = '2026-12-09T00:00:00.000Z'
const P = 'p-1'

/** 离线确定性 openalex 命中（doi null→不走 crossref；无 arxiv_id→不走 arxiv） */
const WORK: EnrichedWork = {
  title: '自动题', authors: ['增强作者'], year: 2022, venue: '自动刊',
  doi: '10.1/自动', abstract: '自动摘要', citedByCount: 39
}

describe('W10-MW updateMeta 列级正向写语义保护矩阵（真库）', () => {
  let db: SqliteDb
  let sqlLog: string[]
  let metaCalls: Array<{ id: string; patch: PaperMetaPatch }>
  let broadcasts: number
  let lib: ReturnType<typeof createLibraryService>
  let papers: ReturnType<typeof createPapersService>
  let reader: ReturnType<typeof createReaderService>
  let enrich: ReturnType<typeof createEnrichService>

  beforeEach(() => {
    db = createTestDb()
    // SQL 捕获面：repo stmt() 调用时才 prepare——包装 db.prepare 即捕获全部实发 SQL 文本
    const sqls: string[] = []
    const holder = db as unknown as { prepare: (sql: string) => unknown }
    const orig = holder.prepare.bind(db)
    holder.prepare = (sql: string) => {
      sqls.push(sql)
      return orig(sql)
    }
    sqlLog = sqls
    metaCalls = []
    const repos = createRepos(db)
    const spied: Repos = {
      ...repos,
      papers: {
        ...repos.papers,
        updateMeta: (id, patch) => {
          metaCalls.push({ id, patch: { ...patch } })
          return repos.papers.updateMeta(id, patch)
        }
      }
    }
    broadcasts = 0
    lib = createLibraryService({
      repos: spied,
      sendFoldersChanged: () => { broadcasts += 1 },
      sendLineageChanged: () => { broadcasts += 1 }
    })
    papers = createPapersService({ repos: spied })
    reader = createReaderService({ repos: spied })
    enrich = createEnrichService({
      repos: spied,
      providers: {
        crossref: { byDoi: async () => null } as CrossrefProvider,
        openalex: { byTitle: async () => ({ ...WORK, arxivId: null }) } as OpenalexProvider,
        arxiv: { byId: async () => null } as ArxivProvider
      },
      contactEmail: () => 't@e.st',
      now: () => T_ENRICH
    })
  })

  function seed(): void {
    db.prepare(
      'INSERT INTO papers (id, file_ref, sha256, title, authors_json, year, venue, doi, abstract, added_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)'
    ).run(P, 'p-1.pdf', 's-1', '原题', '["甲"]', 2024, '', null, '', T0, T0)
  }

  function row(): Record<string, unknown> {
    return db.prepare(
      'SELECT title, authors_json, year, venue, doi, abstract, impact_factor, is_starred, last_read_page, source, enrich_status, cited_by_count, cited_by_fetched_at, cited_by_count_source, updated_at FROM papers WHERE id=?'
    ).get(P) as Record<string, unknown>
  }

  /** 捕获到的 UPDATE papers SET 文本→SET 列名数组（updated_at 同步列含在内） */
  function metaSetCols(): string[][] {
    return sqlLog
      .filter((s) => s.startsWith('UPDATE papers SET'))
      .map((s) => /UPDATE papers SET (.+?) WHERE id = \?/.exec(s)?.[1] ?? '')
      .map((sets) => sets.split(', ').map((c) => c.replace(' = ?', '')))
  }

  it('A 主格：开窗基线→旁路三写→显式保存题名——载荷只含题名，旁列保持旁路值', async () => {
    seed()
    const base = await lib.detail({ paperId: P })
    expect(base.venue).toBe('')
    await papers.setStarred({ paperId: P, starred: true })
    await reader.saveProgress({ paperId: P, page: 19 })
    await enrich.enrichPaper(P)
    sqlLog.length = 0
    const detail = await lib.updateMeta({ paperId: P, patch: { title: '手动题' } })
    expect(detail.title).toBe('手动题')
    expect(metaCalls).toEqual([{ id: P, patch: { title: '手动题' } }])
    expect(metaSetCols()).toEqual([['title', 'updated_at']])
    expect(broadcasts).toBe(2)
    expect(row()).toEqual({
      title: '手动题', authors_json: '["甲"]', year: 2024, venue: '自动刊', doi: '10.1/自动',
      abstract: '自动摘要', impact_factor: null, is_starred: 1, last_read_page: 19,
      source: 'openalex', enrich_status: 'done', cited_by_count: 39,
      cited_by_fetched_at: T_ENRICH, cited_by_count_source: 'openalex', updated_at: expect.any(String)
    })
    expect(row().updated_at).not.toBe(T0)
  })

  it('B 次序变体：题名先提交→增强后到——增强列落库且题名/非空作者不被回覆', async () => {
    seed()
    await lib.updateMeta({ paperId: P, patch: { title: '手动题' } })
    expect(row().title).toBe('手动题')
    await enrich.enrichPaper(P)
    expect(row()).toMatchObject({
      title: '手动题', authors_json: '["甲"]', venue: '自动刊', doi: '10.1/自动',
      abstract: '自动摘要', source: 'openalex', enrich_status: 'done', cited_by_count: 39
    })
  })

  it('C 早期详情延迟交付：旁路写先行、旧 detail 后交付——保存载荷仍只含题名', async () => {
    seed()
    const base = await lib.detail({ paperId: P })
    let release!: () => void
    const gate = new Promise<void>((r) => { release = r })
    const late = (async () => {
      await gate
      return base
    })()
    await papers.setStarred({ paperId: P, starred: true })
    await reader.saveProgress({ paperId: P, page: 19 })
    await enrich.enrichPaper(P)
    release()
    const stale = await late
    expect(stale.venue).toBe('')
    sqlLog.length = 0
    await lib.updateMeta({ paperId: P, patch: { title: '手动题' } })
    expect(metaCalls).toEqual([{ id: P, patch: { title: '手动题' } }])
    expect(metaSetCols()).toEqual([['title', 'updated_at']])
    expect(row()).toMatchObject({ title: '手动题', venue: '自动刊', is_starred: 1, last_read_page: 19 })
  })

  it('D1 显式改期刊与 IF=0：各自生效（零是值），缺席字段保原值', async () => {
    seed()
    db.prepare('UPDATE papers SET venue=?, impact_factor=? WHERE id=?').run('原刊', 3.7, P)
    sqlLog.length = 0
    await lib.updateMeta({ paperId: P, patch: { venue: '新刊', impactFactor: 0 } })
    expect(metaSetCols()).toEqual([['venue', 'impact_factor', 'updated_at']])
    expect(row()).toEqual({
      title: '原题', authors_json: '["甲"]', year: 2024, venue: '新刊', doi: null,
      abstract: '', impact_factor: 0, is_starred: 0, last_read_page: 0, source: 'local',
      enrich_status: 'pending', cited_by_count: null, cited_by_fetched_at: null,
      cited_by_count_source: null, updated_at: expect.any(String)
    })
  })

  it('D2 显式清 IF（null 是值）：IF 落 null，缺席字段保原语义', async () => {
    seed()
    db.prepare('UPDATE papers SET venue=?, impact_factor=? WHERE id=?').run('原刊', 3.7, P)
    sqlLog.length = 0
    await lib.updateMeta({ paperId: P, patch: { impactFactor: null } })
    expect(metaSetCols()).toEqual([['impact_factor', 'updated_at']])
    expect(row()).toMatchObject({ venue: '原刊', impact_factor: null, title: '原题', authors_json: '["甲"]', year: 2024 })
  })

  it('E 零写：同值题名 patch 零差异——repo 未触、无 UPDATE、updated_at 恒 T0', async () => {
    seed()
    sqlLog.length = 0
    await lib.updateMeta({ paperId: P, patch: { title: '原题' } })
    expect(metaCalls).toEqual([])
    expect(metaSetCols()).toEqual([])
    expect(row().updated_at).toBe(T0)
    expect(broadcasts).toBe(0)
  })
})

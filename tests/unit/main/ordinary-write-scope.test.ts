import { describe, expect, it, onTestFinished, vi } from 'vitest'
import type { z } from 'zod'
import { createIpcHandlers } from '../../../src/main/ipc'
import { createImportGate } from '../../../src/main/import-gate'
import { createServices } from '../../../src/main/services'
import { MAIN_GRAPH_ID } from '../../../src/shared/models/lineage'
import { makeIpcDeps } from '../../utils/ipc-deps'
import { makeWorkHarness } from './folder-history-work-harness'

function world() {
  const h = makeWorkHarness()
  onTestFinished(() => {
    h.db.close()
  })
  h.attach()
  const other = h.makeFolder('乙').id
  h.insertPaper('a', MAIN_GRAPH_ID)
  h.insertPaper('b', other)
  // 只替换 HTTP 请求，保留提供方的解析逻辑。默认的 null 会触发响应解析失败。
  const fetchJson = vi.fn(async (_url: string, _schema: z.ZodType): Promise<unknown> => null)
  const services = createServices({
    repos: h.repos, activeFolderScope: h.scope, currentWorkspaceId: () => '甲',
    fileStore: {} as never, importGate: createImportGate(),
    contactEmail: () => '', http: { fetchJson, fetchText: async () => '' },
    aiSensorRootDir: 'sensor', zcodeBaseDir: 'code', templateDir: 'templates'
  })
  const api = createIpcHandlers(makeIpcDeps({ services }))
  return { ...h, api, services, other, fetchJson }
}

/** 目标不在当前范围=NOT_FOUND（既有码——写队列保留队首，不走 CONFLICT 丢弃） */
const missing = { code: 'NOT_FOUND' }
/** 合法领域 CONFLICT：历史 requireCurrent 原判据与 GHOST_FOLDER 询问保持原样 */
const conflict = { code: 'CONFLICT' }

/** 同步拒因提取（DomainError.code；无错误=哨兵串） */
async function codeOf(run: () => unknown): Promise<string> {
  try {
    await run()
  } catch (e) {
    return (e as { code?: string }).code ?? ''
  }
  return '无错误'
}

describe('普通写的生产装配：在实际来源内写，结构操作另核目标', () => {
  it('核夹前不写；本夹可移动到旁夹，旧行不能再改标题、星标、删除或移回', async () => {
    const { api, repos, resolve, other } = world()
    await expect(api.papers.setStarred({ paperId: 'a', starred: true })).rejects.toMatchObject(missing)
    expect(repos.papers.detailById('a')?.isStarred).toBe(false)
    await resolve('甲')
    await api.papers.setStarred({ paperId: 'a', starred: true })
    await api.papers.moveFolder({ paperId: 'a', toFolderId: other })
    expect(repos.lineage.nodeByPaperId('a')?.folderId).toBe(other)
    await expect(api.library.updateMeta({ paperId: 'a', patch: { title: '覆盖' } })).rejects.toMatchObject(missing)
    await expect(api.papers.setStarred({ paperId: 'a', starred: false })).rejects.toMatchObject(missing)
    await expect(api.papers.delete({ paperId: 'a' })).rejects.toMatchObject(missing)
    await expect(api.papers.moveFolder({ paperId: 'a', toFolderId: MAIN_GRAPH_ID })).rejects.toMatchObject(missing)
    expect(repos.papers.detailById('a')).toMatchObject({ title: 'a', folderId: other, isStarred: true })
  })

  it('旁夹篇即使具有正确写前值也不能改标注和总评；同夹仍可首写与幂等删除', async () => {
    const h = world()
    const { api, repos, other } = h
    const main = await h.resolve('甲')
    const paperId = 'b'
    const note = { paperId, contentMd: '正文', expected: { workspaceId: '甲', paperId, row: null } }
    const row = repos.annotations.insert(paperId, h.annotationInput('原文'))
    const expected = { workspaceId: '甲', paperId, annotationId: row.id, row }
    await expect(api.notes.save(note)).rejects.toMatchObject(missing)
    await expect(api.reader.updateAnnotation({ annotation: { ...row, comment: '覆盖' }, expected })).rejects.toMatchObject(missing)
    await expect(api.reader.deleteAnnotation({ annotationId: row.id, expected })).rejects.toMatchObject(missing)
    expect(repos.notes.findByPaper(paperId)).toBeNull()
    expect(repos.annotations.findById(row.id)?.comment).toBe('原文')
    await h.select(main, other)
    await api.notes.save(note)
    expect(repos.notes.findByPaper(paperId)?.contentMd).toBe('正文')
    await api.reader.deleteAnnotation({ annotationId: row.id, expected })
    await api.reader.deleteAnnotation({ annotationId: row.id, expected: { ...expected, row: null } })
    expect(repos.annotations.findById(row.id)).toBeNull()
  })

  it('两个对象同属旁夹也不能挂接、改名、合并或删除；切入原夹后可正常写', async () => {
    const h = world()
    const { api, repos, other } = h
    const main = await h.resolve('甲')
    const first = repos.tags.upsertByName(other, '第一')
    const second = repos.tags.upsertByName(other, '第二')
    const attach = { tagId: first.id, paperId: 'b' }
    await expect(api.tags.attach(attach)).rejects.toMatchObject(missing)
    await expect(api.tags.rename({ tagId: first.id, name: '新名' })).rejects.toMatchObject(missing)
    await expect(api.tags.merge({ sourceId: first.id, targetId: second.id })).rejects.toMatchObject(missing)
    await expect(api.tags.delete({ tagId: second.id })).rejects.toMatchObject(missing)
    expect(repos.tags.findById(first.id)?.name).toBe('第一')
    expect(repos.tags.findById(second.id)?.name).toBe('第二')
    expect(repos.tags.isAttached('b', first.id)).toBe(false)
    await h.select(main, other)
    await api.tags.attach(attach)
    expect(repos.tags.isAttached('b', first.id)).toBe(true)
  })

  it.each(['悬浮笔记', '色行名'])('在主图保存%s只核一次主图实存', async (kind) => {
    const { api, repos, resolve } = world()
    await resolve('甲')
    const read = vi.spyOn(repos.folders, 'findById')
    const folderId = MAIN_GRAPH_ID
    if (kind === '悬浮笔记') {
      const saved = await api.lineage.upsertFloatingNote({ folderId, content: '主图正文', x: 1, y: 2 })
      expect(repos.lineageHistory.getFloatingNote(saved.id)?.content).toBe('主图正文')
    } else {
      await api.lineage.upsertLineTypes({ folderId, names: ['甲', '乙', '丙', '丁', '戊', '己'] })
      expect(repos.lineage.getLineTypeNames(folderId)[0]).toBe('甲')
    }
    expect(read.mock.calls).toEqual([[folderId]])
  })

  it('改边只核一次共用端点，保留旧端点和新端点的归属检查', async () => {
    const { api, repos, resolve } = world()
    await resolve('甲')
    const node = (slot: number) => repos.lineage.upsertNode({
      paperId: null, title: `节点${slot}`, folderId: MAIN_GRAPH_ID, year: 2024, month: 1, slot, x: null, y: null
    }).id
    const from = node(1), oldTo = node(2), to = node(3)
    const { id } = repos.lineage.upsertEdge({ fromNode: from, toNode: oldTo, label: '原连线' })
    const read = vi.spyOn(repos.lineageHistory, 'getNode')
    await api.lineage.upsertEdge({ id, from, to })
    expect(repos.lineageHistory.getEdge(id)?.toNode).toBe(to)
    expect(read.mock.calls).toEqual([[from], [oldTo], [to]])
  })

  it('图写核已存实体和边两端，不能借本夹端点改写旁夹旧边或同 ID 笔记', async () => {
    const h = world()
    const { api, repos, other } = h
    await h.resolve('甲')
    function node(folderId: string, title: string, slot: number) {
      return repos.lineage.upsertNode({ paperId: null, title, folderId, year: 2024, month: 1, slot, x: null, y: null }).id
    }
    const a1 = node(MAIN_GRAPH_ID, '甲一', 1), a2 = node(MAIN_GRAPH_ID, '甲二', 2)
    const b1 = node(other, '乙一', 1), b2 = node(other, '乙二', 2)
    const old = repos.lineage.upsertEdge({ fromNode: b1, toNode: b2, label: '乙连线' })
    const note = repos.floatingNotes.upsert({ folderId: other, content: '原文', x: 3, y: 7 })
    await expect(api.lineage.patchNode({ id: b1, title: '覆盖' })).rejects.toMatchObject(missing)
    await expect(api.lineage.removeNode({ id: b2 })).rejects.toMatchObject(missing)
    await expect(api.lineage.upsertEdge({ id: old.id, from: a1, to: a2 })).rejects.toMatchObject(missing)
    await expect(api.lineage.removeEdge({ id: old.id })).rejects.toMatchObject(missing)
    await expect(api.lineage.upsertFloatingNote({ id: note.id, folderId: MAIN_GRAPH_ID, x: 3, y: 7, content: '覆盖' })).rejects.toMatchObject(missing)
    await expect(api.lineage.removeFloatingNote({ id: note.id })).rejects.toMatchObject(missing)
    expect(repos.lineageHistory.getNode(b1)?.title).toBe('乙一')
    expect(repos.lineageHistory.getEdge(old.id)).toEqual(old)
    expect(repos.lineageHistory.getFloatingNote(note.id)).toEqual(note)
    const local = await api.lineage.upsertEdge({ from: a1, to: a2 })
    expect(repos.lineageHistory.getEdge(local.id)?.fromNode).toBe(a1)
  })

  it('增强出网前就拒绝旁夹目标', async () => {
    const { api, fetchJson, resolve } = world()
    await resolve('甲')
    await expect(api.enrich.fetch({ paperId: 'b' })).rejects.toMatchObject(missing)
    expect(fetchJson).not.toHaveBeenCalled()
  })

  it('原夹往返后，迟到的增强失败也不能写入新一轮', async () => {
    const h = world()
    const main = await h.resolve('甲')
    const { api, fetchJson, repos } = h
    let fail!: (e: Error) => void
    fetchJson.mockReturnValueOnce(new Promise<null>((_, reject) => { fail = reject }))
    const request = api.enrich.fetch({ paperId: 'a' })
    expect(fetchJson).toHaveBeenCalledTimes(1)
    const next = await h.select(main, h.other)
    await h.select(next, MAIN_GRAPH_ID)
    fail(new Error('无可用结果'))
    await expect(request).rejects.toMatchObject(conflict)
    expect(repos.papers.findById('a')?.enrich_status).toBe('pending')
  })

  it('原夹往返后，迟到的无效响应不能覆盖增强状态；新请求解析失败仍记录 failed', async () => {
    const h = world()
    const main = await h.resolve('甲')
    const { api, fetchJson, repos } = h
    let settle!: (v: null) => void
    fetchJson.mockReturnValueOnce(new Promise<null>((resolve) => { settle = resolve }))
    const request = api.enrich.fetch({ paperId: 'a' })
    const next = await h.select(main, h.other)
    await h.select(next, MAIN_GRAPH_ID)
    settle(null)
    await expect(request).rejects.toMatchObject(conflict)
    expect(repos.papers.findById('a')?.enrich_status).toBe('pending')
    // 原夹重试时，只有新请求可以把 pending 改为 failed。
    await api.enrich.fetch({ paperId: 'a' })
    expect(repos.papers.findById('a')?.enrich_status).toBe('failed')
  })

  it('原夹往返后，迟到的真实命中同样零写；同值新请求命中落 done 且被引实读', async () => {
    const h = world()
    const main = await h.resolve('甲')
    const { api, fetchJson, repos } = h
    // 真实可识别命中桩：经真实 openalex provider 的 zod 校验与标题相似度门（零出网）
    const hit = {
      results: [{
        display_name: 'Alpha 命中',
        publication_year: 2021,
        authorships: [{ author: { display_name: '张三' } }, { author: { display_name: '李四' } }],
        primary_location: { source: { display_name: '命中期刊' }, arxiv_id: null },
        doi: 'https://doi.org/10.1000/hit.2021',
        cited_by_count: 42,
        abstract_inverted_index: { 命中: [0], 摘要: [1] }
      }]
    }
    fetchJson.mockImplementation(async () => hit)
    let settle!: (v: unknown) => void
    fetchJson.mockReturnValueOnce(new Promise<unknown>((resolve) => { settle = resolve }))
    const request = api.enrich.fetch({ paperId: 'a' })
    expect(fetchJson.mock.calls[0]?.[0]).toBe('https://api.openalex.org/works?search=a&per-page=5')
    const next = await h.select(main, h.other)
    await h.select(next, MAIN_GRAPH_ID)
    settle(hit)
    await expect(request).rejects.toMatchObject(conflict)
    // 迟到命中零写：元数据各字段、来源、状态与被引缓存三列全部保持请求前原值
    const stale = repos.papers.findById('a')
    expect(stale?.title).toBe('a')
    expect(stale?.authors_json).toBe('[]')
    expect(stale?.year).toBe(2024)
    expect(stale?.venue).toBe('')
    expect(stale?.doi).toBeNull()
    expect(stale?.abstract).toBe('')
    expect(stale?.source).toBe('local')
    expect(stale?.enrich_status).toBe('pending')
    expect(stale?.cited_by_count).toBeNull()
    expect(stale?.cited_by_fetched_at).toBeNull()
    expect(stale?.cited_by_count_source).toBeNull()
    expect(fetchJson).toHaveBeenCalledTimes(1)
    // 用相同响应重试，确认提供方确实能识别命中，并写入元数据和被引数。
    const detail = await api.enrich.fetch({ paperId: 'a' })
    expect(fetchJson).toHaveBeenCalledTimes(2)
    expect(fetchJson.mock.calls[1]?.[0]).toBe('https://api.openalex.org/works?search=a&per-page=5')
    const row = repos.papers.findById('a')
    expect(row?.source).toBe('openalex')
    expect(row?.enrich_status).toBe('done')
    expect(row?.authors_json).toBe('["张三","李四"]')
    expect(row?.venue).toBe('命中期刊')
    expect(row?.doi).toBe('10.1000/hit.2021')
    expect(row?.abstract).toBe('命中 摘要')
    expect(row?.year).toBe(2024)
    expect(row?.cited_by_count).toBe(42)
    expect(row?.cited_by_count_source).toBe('openalex')
    expect(typeof row?.cited_by_fetched_at).toBe('string')
    // 返回值实读与库内一致：被引数经 detail 通道真读 42，时间戳非空
    expect(detail.source).toBe('openalex')
    expect(detail.enrichStatus).toBe('done')
    expect(detail.authors).toEqual(['张三', '李四'])
    expect(detail.venue).toBe('命中期刊')
    expect(detail.doi).toBe('10.1000/hit.2021')
    expect(detail.abstract).toBe('命中 摘要')
    expect(detail.citedByCount).toBe(42)
    expect(detail.citedByCountSource).toBe('openalex')
    expect(detail.citedByFetchedAt).toBe(row?.cited_by_fetched_at)
  })

  it('原夹确已消失：残稿改存主图放行并保护旁夹同 ID 行，缺行删除幂等', async () => {
    const h = world()
    const { api, repos, other } = h
    const main = await h.resolve('甲')
    const jia = h.makeFolder('甲夹')
    await h.select(main, jia.id)
    const draft = repos.floatingNotes.upsert({ folderId: jia.id, content: '残稿', x: 1, y: 2 })
    const temp = repos.floatingNotes.upsert({ folderId: jia.id, content: '将级联', x: 5, y: 6 })
    const side = repos.floatingNotes.upsert({ folderId: other, content: '旁夹行', x: 3, y: 4 })
    // 原夹在场：改存主图与主图色行都拒（目标不在当前范围）
    await expect(api.lineage.upsertFloatingNote({ id: draft.id, folderId: MAIN_GRAPH_ID, x: 1, y: 2, content: '改存' })).rejects.toMatchObject(missing)
    await expect(api.lineage.upsertLineTypes({ folderId: MAIN_GRAPH_ID, names: ['甲', '甲', '甲', '甲', '甲', '甲'] })).rejects.toMatchObject(missing)
    // 原夹消失：同夹保存先遇 GHOST_FOLDER 询问（保留原拒因），不静默改道
    repos.folders.remove(jia.id)
    await expect(api.lineage.upsertFloatingNote({ folderId: jia.id, content: '残稿二', x: 1, y: 2 })).rejects.toMatchObject({ code: 'CONFLICT', reason: 'GHOST_FOLDER' })
    // 改存主图：原夹行已随级联消失→按原 id 落主图；旁夹同 ID 行不能借道覆盖
    await api.lineage.upsertFloatingNote({ id: draft.id, folderId: MAIN_GRAPH_ID, x: 1, y: 2, content: '改存' })
    expect(repos.floatingNotes.listAll()).toContainEqual(expect.objectContaining({ id: draft.id, folderId: MAIN_GRAPH_ID, content: '改存' }))
    await expect(api.lineage.upsertFloatingNote({ id: side.id, folderId: MAIN_GRAPH_ID, x: 3, y: 4, content: '覆盖' })).rejects.toMatchObject(missing)
    expect(repos.floatingNotes.listAll()).toContainEqual(expect.objectContaining({ id: side.id, folderId: other, content: '旁夹行' }))
    // 同队色行随改存挂主图
    await api.lineage.upsertLineTypes({ folderId: MAIN_GRAPH_ID, names: ['甲', '甲', '甲', '甲', '甲', '甲'] })
    // 缺行删除幂等：原夹级联消失的行（未改存的 temp）按缺行放行；现存旁夹行删除仍拒
    await expect(api.lineage.removeFloatingNote({ id: temp.id })).resolves.toMatchObject({ ok: true })
    await expect(api.lineage.removeNode({ id: '缺节点' })).resolves.toMatchObject({ ok: true })
    await expect(api.lineage.removeEdge({ id: '缺边' })).resolves.toMatchObject({ ok: true })
    await expect(api.lineage.removeFloatingNote({ id: side.id })).rejects.toMatchObject(missing)
    expect(repos.floatingNotes.listAll()).toContainEqual(expect.objectContaining({ id: side.id }))
  })

  it('生产 beginImport：挑件前固定已安装原 C，等待后复核原身份，未安装即拒', async () => {
    const h = world()
    const { services } = h
    // 未安装范围：入口即拒，不进入等待后的写
    await expect(codeOf(() => services.beginImport(MAIN_GRAPH_ID))).resolves.toBe('NOT_FOUND')
    const main = await h.resolve('甲')
    // 挑件前固定原 C；跨等待复核仍指原身份——切夹后旧闭包按 requireCurrent 原判据拒
    const fixed = services.beginImport(MAIN_GRAPH_ID)
    await expect(codeOf(fixed)).resolves.toBe('无错误')
    await h.select(main, h.other)
    await expect(codeOf(fixed)).resolves.toBe('CONFLICT')
    await expect(codeOf(fixed)).resolves.toBe('CONFLICT')
    // 新请求采用刚切入的夹；指定不存在的落点在入口即拒绝。
    const refixed = services.beginImport(h.other)
    await expect(codeOf(refixed)).resolves.toBe('无错误')
    await expect(codeOf(() => services.beginImport('缺夹'))).resolves.toBe('NOT_FOUND')
  })
})

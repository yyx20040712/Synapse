/**
 * [F-STRUCTGATE-01 ②] updateMeta 真实变更判据+提交后双播锁定测试（真库）。
 *
 * 判据矩阵（§3）：存在的 paper 同一同步事务内 P=论文可写七列差集
 * （library-meta-diff 单源）、N=已有节点且请求年月实变节点组键；仅
 * (P∨N)∧提交成功 发 folders.changed→lineage.changed 各恰一次（序列严格
 * [F,L]，回调时 db.inTransaction===false 且库中已是终值，两次调用序在
 * service resolve 前）。noop（非空同值/同内容新引用 authors/同 null/同月
 * 同组/仅 month 无节点）零写零时戳零 slot 动零广播；失败（缺篇/节点写抛
 * ——paper 已写之后/提交前异常）零广播两表无半写；pending 先于空 patch、
 * 存在性与真实写。时点判定不靠毫秒跨变或延时：种子时戳恒 T0，写=时戳离开
 * T0、不写=恒 T0。always-active（不经 guardedDescribe）。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createRepos } from '../../../src/main/db/repos'
import { createLibraryService } from '../../../src/main/services/library.service'
import type { LibraryServiceDeps } from '../../../src/main/services/library.service'
import { createTestDb } from '../../utils/fixtures'
import type { SqliteDb } from '../../../src/main/db/connection'

const T0 = '2020-01-01T00:00:00.000Z'
const NODE_TITLE = '独立节点题（不随 papers.title 改写）'

interface Frame {
  ch: 'F' | 'L'
  inTx: boolean
  titleAtSend: string | undefined
  monthAtSend: number | null | undefined
}

interface Case {
  name: string
  /** 种子覆盖（缺省：title 原题/authors [甲]/year 2024/venue 原刊/doi 10.0/a/abstract 原摘要/IF 3.7） */
  paper?: { title?: string; year?: number | null; venue?: string; doi?: string | null; impact?: number | null }
  /** 提供即建节点（节点 year/month；slot 缺省 1） */
  node?: { year: number | null; month: number | null }
  patch: Record<string, unknown>
  paperWrite: boolean
  nodeWrite: boolean
  broadcast: boolean
}

const CASES: Case[] = [
  // 七字段 noop 面（同值不播不刷时戳）
  { name: '同值 title', patch: { title: '原题' }, paperWrite: false, nodeWrite: false, broadcast: false },
  { name: '同内容新引用 authors', patch: { authors: ['甲'] }, paperWrite: false, nodeWrite: false, broadcast: false },
  { name: '同值 year 数字', patch: { year: 2024 }, paperWrite: false, nodeWrite: false, broadcast: false },
  { name: '同值 year null', paper: { year: null }, patch: { year: null }, paperWrite: false, nodeWrite: false, broadcast: false },
  { name: '同值 venue', patch: { venue: '原刊' }, paperWrite: false, nodeWrite: false, broadcast: false },
  { name: '同值 doi null', paper: { doi: null }, patch: { doi: null }, paperWrite: false, nodeWrite: false, broadcast: false },
  { name: 'doi 清除（值→null）', patch: { doi: null }, paperWrite: true, nodeWrite: false, broadcast: true },
  { name: '同值 abstract', patch: { abstract: '原摘要' }, paperWrite: false, nodeWrite: false, broadcast: false },
  { name: '同值 impactFactor', patch: { impactFactor: 3.7 }, paperWrite: false, nodeWrite: false, broadcast: false },
  { name: 'impactFactor 清除（3.7→null）', patch: { impactFactor: null }, paperWrite: true, nodeWrite: false, broadcast: true },
  { name: 'impactFactor 数值零是值（null→0）', paper: { impact: null }, patch: { impactFactor: 0 }, paperWrite: true, nodeWrite: false, broadcast: true },
  // 变值面
  { name: '变序 authors（纯 paper 写）', patch: { authors: ['乙', '甲'] }, paperWrite: true, nodeWrite: false, broadcast: true },
  { name: '变值 title（纯 paper 写）', patch: { title: '新题' }, paperWrite: true, nodeWrite: false, broadcast: true },
  // 节点面（month 不在 papers 表）
  { name: 'month-only 无节点：零写零播（不补建节点）', patch: { month: 9 }, paperWrite: false, nodeWrite: false, broadcast: false },
  { name: 'month-only 同月：节点不动零播', node: { year: 2024, month: 7 }, patch: { month: 7 }, paperWrite: false, nodeWrite: false, broadcast: false },
  { name: 'month-only 变月：纯节点写一播（论文时戳不动）', node: { year: 2024, month: 7 }, patch: { month: 9 }, paperWrite: false, nodeWrite: true, broadcast: true },
  { name: 'year 已等论文但节点年不同：纯节点写', node: { year: 2023, month: null }, patch: { year: 2024 }, paperWrite: false, nodeWrite: true, broadcast: true },
  { name: 'paper 与节点同改：仍恰一次 [F,L]', node: { year: 2024, month: 7 }, patch: { title: '新题', year: 2025 }, paperWrite: true, nodeWrite: true, broadcast: true }
]

function seedPaper(db: SqliteDb, c: Case): void {
  // 显式 null 是值（year/doi/impact 的 null 种子≠缺席——?? 会把 null 吞成缺省）
  const year = c.paper?.year !== undefined ? c.paper.year : 2024
  const doi = c.paper?.doi !== undefined ? c.paper.doi : '10.0/a'
  const impact = c.paper?.impact !== undefined ? c.paper.impact : 3.7
  db.prepare(
    'INSERT INTO papers (id, file_ref, sha256, title, authors_json, year, venue, doi, abstract, impact_factor, added_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)'
  ).run(
    'p-1', 'a.pdf', 's-1', c.paper?.title ?? '原题', '["甲"]', year,
    c.paper?.venue ?? '原刊', doi, '原摘要', impact, T0, T0
  )
}

describe('F-STRUCTGATE-01 ② updateMeta 变更判据+提交后双播（真库）', () => {
  let db: SqliteDb
  let frames: Frame[]
  let svc: ReturnType<typeof createLibraryService>

  beforeEach(() => {
    db = createTestDb()
    frames = []
    const record = (ch: 'F' | 'L'): void => {
      const row = db.prepare('SELECT title FROM papers WHERE id=?').get('p-1') as { title: string } | undefined
      const node = db.prepare('SELECT month FROM lineage_nodes WHERE paper_id=?').get('p-1') as { month: number | null } | undefined
      frames.push({
        ch,
        inTx: db.inTransaction,
        titleAtSend: row?.title,
        monthAtSend: node?.month ?? null
      })
    }
    svc = createLibraryService({
      repos: createRepos(db),
      sendFoldersChanged: () => record('F'),
      sendLineageChanged: () => record('L')
    })
  })

  const paperStamp = (): string =>
    (db.prepare('SELECT updated_at FROM papers WHERE id=?').get('p-1') as { updated_at: string }).updated_at
  const nodeRow = (): { year: number | null; month: number | null; slot: number | null; updated_at: string } | undefined =>
    db.prepare('SELECT year, month, slot, updated_at FROM lineage_nodes WHERE paper_id=?').get('p-1') as
      | { year: number | null; month: number | null; slot: number | null; updated_at: string }
      | undefined

  for (const c of CASES) {
    it(`${c.name} → paper写=${c.paperWrite} node写=${c.nodeWrite} 广播=${c.broadcast}`, async () => {
      seedPaper(db, c)
      if (c.node !== undefined) {
        const repos = createRepos(db)
        repos.lineage.upsertNode({ paperId: 'p-1', title: NODE_TITLE, year: c.node.year, month: c.node.month, x: null, y: null, slot: 1 })
        db.prepare('UPDATE lineage_nodes SET updated_at=? WHERE paper_id=?').run(T0, 'p-1')
      }
      const finalTitle = typeof c.patch.title === 'string' ? c.patch.title : (c.paper?.title ?? '原题')
      const finalMonth = typeof c.patch.month === 'number' ? c.patch.month : (c.node?.month ?? null)

      await expect(svc.updateMeta({ paperId: 'p-1', patch: c.patch })).resolves.toMatchObject({ id: 'p-1' })

      if (c.broadcast) {
        expect(frames.map((f) => f.ch), '序列严格 [F,L]').toEqual(['F', 'L'])
        for (const f of frames) {
          expect(f.inTx, '事务提交后才通知').toBe(false)
          expect(f.titleAtSend, 'F 时库中已是终值题名').toBe(finalTitle)
          expect(f.monthAtSend, 'F 时库中已是终值月框').toBe(finalMonth)
        }
      } else {
        expect(frames, '无变更零广播').toEqual([])
      }
      expect(paperStamp() === T0).toBe(!c.paperWrite)
      const node = nodeRow()
      if (c.node !== undefined) {
        expect(node).toBeDefined()
        if (c.nodeWrite) {
          expect(node?.updated_at === T0).toBe(false)
          expect([node?.year, node?.month]).toEqual([typeof c.patch.year === 'number' ? c.patch.year : c.node.year, finalMonth])
        } else {
          expect(node?.updated_at).toBe(T0)
          expect([node?.year, node?.month, node?.slot]).toEqual([c.node.year, c.node.month, 1])
        }
      } else {
        expect(node, '无节点面不补建').toBeUndefined()
      }
    })
  }

  it('完全空 patch：存在性早退返回现状，零广播零写（判据先于一切写面）', async () => {
    seedPaper(db, { name: '', patch: {}, paperWrite: false, nodeWrite: false, broadcast: false })
    await expect(svc.updateMeta({ paperId: 'p-1', patch: {} })).resolves.toMatchObject({ id: 'p-1', title: '原题' })
    expect(frames).toEqual([])
    expect(paperStamp()).toBe(T0)
    await expect(svc.updateMeta({ paperId: 'ghost', patch: {} })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })
})

describe('F-STRUCTGATE-01 ② updateMeta 失败与 pending 优先级（真库）', () => {
  it('缺篇：NOT_FOUND 零广播零写', async () => {
    const db = createTestDb()
    const frames: Frame[] = []
    const svc = createLibraryService({
      repos: createRepos(db),
      sendFoldersChanged: () => frames.push({ ch: 'F', inTx: false, titleAtSend: '', monthAtSend: null }),
      sendLineageChanged: () => frames.push({ ch: 'L', inTx: false, titleAtSend: '', monthAtSend: null })
    })
    await expect(svc.updateMeta({ paperId: 'ghost', patch: { title: '新题' } })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    const rows = db.prepare('SELECT COUNT(*) c FROM papers').get() as { c: number }
    expect(rows.c).toBe(0)
    expect(frames).toEqual([])
  })

  it('节点写抛错（paper 已写之后）：事务回滚零广播两表无半写', async () => {
    const db = createTestDb()
    const frames: Frame[] = []
    const repos = createRepos(db)
    db.prepare('INSERT INTO papers (id, file_ref, sha256, title, year, added_at, updated_at) VALUES (?,?,?,?,?,?,?)').run('p-1', 'a.pdf', 's-1', '原题', 2024, T0, T0)
    repos.lineage.upsertNode({ paperId: 'p-1', title: NODE_TITLE, year: 2024, month: 7, x: null, y: null, slot: 1 })
    const boom = new Error('节点写炸')
    const svc = createLibraryService({
      repos: { ...repos, lineage: { ...repos.lineage, upsertNode: () => { throw boom } } } as unknown as LibraryServiceDeps['repos'],
      sendFoldersChanged: () => frames.push({ ch: 'F', inTx: db.inTransaction, titleAtSend: '', monthAtSend: null }),
      sendLineageChanged: () => frames.push({ ch: 'L', inTx: db.inTransaction, titleAtSend: '', monthAtSend: null })
    })
    await expect(svc.updateMeta({ paperId: 'p-1', patch: { title: '新题', year: 2025 } })).rejects.toThrow('节点写炸')
    expect((db.prepare('SELECT title FROM papers WHERE id=?').get('p-1') as { title: string }).title).toBe('原题')
    expect((db.prepare('SELECT year FROM lineage_nodes WHERE paper_id=?').get('p-1') as { year: number }).year).toBe(2024)
    expect(frames).toEqual([])
  })

  it('提交前异常（详情读抛）：事务回滚零广播无半写', async () => {
    const db = createTestDb()
    const frames: Frame[] = []
    const repos = createRepos(db)
    db.prepare('INSERT INTO papers (id, file_ref, sha256, title, year, added_at, updated_at) VALUES (?,?,?,?,?,?,?)').run('p-1', 'a.pdf', 's-1', '原题', 2024, T0, T0)
    const boom = new Error('详情读炸')
    const svc = createLibraryService({
      repos: { ...repos, papers: { ...repos.papers, detailById: () => { throw boom } } } as unknown as LibraryServiceDeps['repos'],
      sendFoldersChanged: () => frames.push({ ch: 'F', inTx: db.inTransaction, titleAtSend: '', monthAtSend: null }),
      sendLineageChanged: () => frames.push({ ch: 'L', inTx: db.inTransaction, titleAtSend: '', monthAtSend: null })
    })
    await expect(svc.updateMeta({ paperId: 'p-1', patch: { title: '新题' } })).rejects.toThrow('详情读炸')
    expect((db.prepare('SELECT title FROM papers WHERE id=?').get('p-1') as { title: string }).title).toBe('原题')
    expect(frames).toEqual([])
  })

  it('pending 先于空 patch/存在性/真实写：CONFLICT 零广播零写', async () => {
    const db = createTestDb()
    const frames: Frame[] = []
    const repos = createRepos(db)
    db.prepare('INSERT INTO papers (id, file_ref, sha256, title, year, added_at, updated_at) VALUES (?,?,?,?,?,?,?)').run('p-1', 'a.pdf', 's-1', '原题', 2024, T0, T0)
    const svc = createLibraryService({
      repos,
      lineagePending: () => true,
      sendFoldersChanged: () => frames.push({ ch: 'F', inTx: db.inTransaction, titleAtSend: '', monthAtSend: null }),
      sendLineageChanged: () => frames.push({ ch: 'L', inTx: db.inTransaction, titleAtSend: '', monthAtSend: null })
    })
    await expect(svc.updateMeta({ paperId: 'p-1', patch: {} })).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(svc.updateMeta({ paperId: 'ghost', patch: { title: 'x' } })).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(svc.updateMeta({ paperId: 'p-1', patch: { title: '新题' } })).rejects.toMatchObject({ code: 'CONFLICT' })
    expect((db.prepare('SELECT title FROM papers WHERE id=?').get('p-1') as { title: string }).title).toBe('原题')
    expect((db.prepare('SELECT updated_at FROM papers WHERE id=?').get('p-1') as { updated_at: string }).updated_at).toBe(T0)
    expect(frames).toEqual([])
    expect(vi.isMockFunction(svc.updateMeta)).toBe(false)
  })
})

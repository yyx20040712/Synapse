/**
 * [UI02-6 月内占槽数据与历史·存储块] 入组路径的槽位归一（真库）：改年月（library.updateMeta）、
 * 移夹（papers/moveFolder）、导入建节点（import.service）与移出/删除。
 * 依据：docs/design/2026-12-14_folder-workflow-requirements.md「月内落槽」（手动行列与空位
 * 保留、重开不改写布局）；docs/superpowers/plans/2026-12-14-folder-workflow.md「整体界面
 * 改造与专项验收」第 6 项。本件只锁存储面。
 *
 * 规则（always-active，裸 describe）：
 * - 入组（组变或新建节点）：slot=目标组 max+1，slotWidth=目标组现行槽宽；目标组是自动组
 *   或空组时为 null（原手调宽不随行）。同组：保留。
 * - 移出/删除不紧缩：余下成员的 slot 与槽宽不动，空位保留；后续入组仍取 max+1。
 * - 库即时写（改年月、移夹、导入、删除）不进撤销历史；其与手调月组撤销的冲突归
 *   lineage-slot-width-history.test.ts。
 */
import { widthOf, readGrid, type Cell } from '../../utils/lineage-slot-grid'
import { afterAll, describe, expect, it } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createImportService } from '../../../src/main/services/import_/import.service'
import { createFileStore } from '../../../src/main/services/import_/file-store'
import { createLineageService, type LineageService } from '../../../src/main/services/lineage/lineage.service'
import { createLibraryService, createPapersService } from '../../../src/main/services/library.service'
import type { LineageNode } from '../../../src/shared/models/lineage'
import { createTinyPdf } from '../../utils/pdf-factory'
import { makeLineageDb, seedPaper, type Db, type Repos } from '../../utils/lineage-history-db'


interface Rig {
  db: Db
  repos: Repos
  svc: LineageService
  library: ReturnType<typeof createLibraryService>
  papers: ReturnType<typeof createPapersService>
  /** 图一（建为空图）、图二 */
  f1: string
  f2: string
  a: LineageNode
  b: LineageNode
  c: LineageNode
  x: LineageNode
  y: LineageNode
  /** 按节点 id 读回服务器行 */
  node: (id: string) => LineageNode
  /** 指定夹与年月组的格表（按 slot 升序） */
  grid: (year: number | null, month: number | null, folderId?: string) => Cell[]
}

const MAIN = '__main__'
const dirs: string[] = []
afterAll(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true })
})

/** [slot, 槽宽] 二元组（节点缺席=测试前置不成立，直接抛） */
const slotWidth = (n: LineageNode | null): [number | null, number | null] => {
  if (n === null) throw new Error('前置：节点应在场')
  return [n.slot, widthOf(n)]
}

/** 主图：2020 年 3 月组 甲乙丙（自动，slot 0/1/2）、2021 年 3 月组 戊、2022 年 3 月组 己 */
function makeRig(): Rig {
  const { db, repos } = makeLineageDb()
  const svc = createLineageService({ repo: repos.lineage })
  const f1 = repos.folders.create('图一').id
  const f2 = repos.folders.create('图二').id
  const node = (paperId: string, title: string, year: number | null, month: number | null, slot: number, folderId = MAIN): LineageNode => {
    seedPaper(db, paperId, folderId)
    return repos.lineage.upsertNode({ paperId, title, year, x: null, y: null, month, slot, folderId })
  }
  const grid = (year: number | null, month: number | null, folderId = MAIN): Cell[] =>
    readGrid(repos, folderId, year, month)
  return {
    db,
    repos,
    svc,
    library: createLibraryService({ repos }),
    papers: createPapersService({ repos }),
    f1,
    f2,
    a: node('p-a', '甲', 2020, 3, 0),
    b: node('p-b', '乙', 2020, 3, 1),
    c: node('p-c', '丙', 2020, 3, 2),
    x: node('p-x', '戊', 2021, 3, 0),
    y: node('p-y', '己', 2022, 3, 0),
    node: (id) => repos.lineage.listGraph().nodes.find((n) => n.id === id)!,
    grid
  }
}

/** 首拖整组（main 写入口）：逐卡 service.patchNode(id,{slot,slotWidth}) */
const land = (rig: Rig, cards: Array<[LineageNode, number]>, width: number | null): void => {
  for (const [n, slot] of cards) rig.svc.patchNode(n.id, { slot, slotWidth: width })
}

describe('改年月入组（library.updateMeta）', () => {
  it('移入手调月组：落目标组 max+1 并采纳月组槽宽；再入一卡仍取 max+1', async () => {
    const rig = makeRig()
    land(rig, [[rig.a, 0], [rig.b, 1], [rig.c, 4]], 528)
    await rig.library.updateMeta({ paperId: 'p-x', patch: { year: 2020, month: 3 } })
    expect(rig.grid(2020, 3)).toEqual([
      ['甲', 0, 528],
      ['乙', 1, 528],
      ['丙', 4, 528],
      ['戊', 5, 528]
    ])
    expect(rig.grid(2021, 3)).toEqual([])
    await rig.library.updateMeta({ paperId: 'p-y', patch: { year: 2020, month: 3 } })
    expect(rig.grid(2020, 3).at(-1)).toEqual(['己', 6, 528])
    rig.db.close()
  })

  it('移入自动月组：原手调宽不随行（=自动），落 max+1；同值年月与只改题名不动节点的槽位与槽宽', async () => {
    const rig = makeRig()
    land(rig, [[rig.a, 0], [rig.b, 1], [rig.c, 4]], 528)
    await rig.library.updateMeta({ paperId: 'p-x', patch: { year: 2020, month: 3 } })
    expect(widthOf(rig.node(rig.x.id))).toBe(528)
    await rig.library.updateMeta({ paperId: 'p-x', patch: { month: 5 } })
    expect(rig.node(rig.x.id)).toMatchObject({ year: 2020, month: 5, slot: 1 })
    expect(widthOf(rig.node(rig.x.id))).toBeNull()
    // 同值年月：节点不重写（时戳、槽位、槽宽均不变）
    const before = rig.node(rig.x.id)
    await rig.library.updateMeta({ paperId: 'p-x', patch: { year: 2020, month: 5 } })
    expect(rig.node(rig.x.id)).toEqual(before)
    // 只改题名：文献题名变，节点不动
    const detail = await rig.library.updateMeta({ paperId: 'p-x', patch: { title: '新题名' } })
    expect(detail.title).toBe('新题名')
    expect(rig.node(rig.x.id)).toEqual(before)
    // 源手调月组其余成员不动
    expect(rig.grid(2020, 3)).toEqual([
      ['甲', 0, 528],
      ['乙', 1, 528],
      ['丙', 4, 528]
    ])
    rig.db.close()
  })
})

describe('移夹（papers/moveFolder）', () => {
  it('节点随迁落目标夹同年月组 max+1 并沿其槽宽（手调组采纳、自动组=自动）；无节点的文献自动入图同规则', async () => {
    const rig = makeRig()
    const { db, repos, f1, f2 } = rig
    const inF2 = (paperId: string, title: string, year: number | null, slot: number): LineageNode => {
      seedPaper(db, paperId, f2)
      return repos.lineage.upsertNode({ paperId, title, year, x: null, y: null, month: year === null ? null : 3, slot, folderId: f2 })
    }
    const geng = inF2('p-g', '庚', 2020, 0)
    const xin = inF2('p-h', '辛', 2020, 2)
    const ren = inF2('p-i', '壬', null, 3)
    land(rig, [[geng, 0], [xin, 2]], 428)
    rig.svc.patchNode(ren.id, { slotWidth: 628 })
    // 甲（主图组自动）移入图二手调组：max(2)+1=3、采纳 428
    await rig.papers.moveFolder({ paperId: 'p-a', toFolderId: f2 })
    expect(rig.node(rig.a.id)).toMatchObject({ folderId: f2, year: 2020, month: 3, slot: 3 })
    expect(widthOf(rig.node(rig.a.id))).toBe(428)
    // 乙（主图组先手调 528）移入图一空组：slot 1、宽=自动（原手调宽不随行）
    rig.svc.patchNode(rig.b.id, { slotWidth: 528 })
    await rig.papers.moveFolder({ paperId: 'p-b', toFolderId: f1 })
    expect(rig.node(rig.b.id)).toMatchObject({ folderId: f1, year: 2020, month: 3, slot: 1 })
    expect(widthOf(rig.node(rig.b.id))).toBeNull()
    // 无节点的文献（year=NULL）移入图二：自动入图落未定年月组 max(3)+1=4、采纳 628
    seedPaper(db, 'p-bare', MAIN)
    await rig.papers.moveFolder({ paperId: 'p-bare', toFolderId: f2 })
    const bare = repos.lineage.nodeByPaperId('p-bare')!
    expect([bare.folderId, bare.year, bare.month, bare.slot, widthOf(bare)]).toEqual([f2, null, null, 4, 628])
    expect(rig.grid(2020, 3, f2)).toEqual([
      ['庚', 0, 428],
      ['辛', 2, 428],
      ['甲', 3, 428]
    ])
    expect(rig.grid(null, null, f2)).toEqual([
      ['壬', 3, 628],
      ['文献p-bare', 4, 628]
    ])
    db.close()
  })
})

describe('导入建节点（import.service）', () => {
  it('落目标夹的年组（month=null）：组已手调则取 max+1 并采纳其宽；自动夹=自动', async () => {
    const rig = makeRig()
    const dir = await mkdtemp(join(tmpdir(), 'sw-import-'))
    dirs.push(dir)
    await writeFile(join(dir, 'one.pdf'), createTinyPdf())
    await writeFile(join(dir, 'two.pdf'), createTinyPdf('SECOND DOC'))
    await writeFile(join(dir, 'three.pdf'), createTinyPdf('THIRD DOC'))
    seedPaper(rig.db, 'p-i', rig.f2)
    const ren = rig.repos.lineage.upsertNode({ paperId: 'p-i', title: '壬', year: 2024, x: null, y: null, month: null, slot: 3, folderId: rig.f2 })
    rig.svc.patchNode(ren.id, { slotWidth: 628 })
    const importer = createImportService({
      repos: rig.repos,
      fileStore: createFileStore(join(dir, 'managed')),
      gate: { enter: () => undefined, exit: () => undefined },
      extractMeta: async () => ({ title: '', authors: [], year: 2024, doi: null, arxivId: null })
    })
    const first = await importer.importFiles([join(dir, 'one.pdf'), join(dir, 'two.pdf')], rig.f2)
    expect(first.imported).toHaveLength(2)
    expect(first.imported.map((s) => slotWidth(rig.repos.lineage.nodeByPaperId(s.id)))).toEqual([
      [4, 628],
      [5, 628]
    ])
    expect(rig.grid(2024, null, rig.f2).map((cell) => cell[0])).toEqual(['壬', 'one', 'two'])
    const second = await importer.importFiles([join(dir, 'three.pdf')], rig.f1)
    const auto = rig.repos.lineage.nodeByPaperId(second.imported[0]!.id)!
    expect([auto.folderId, auto.year, auto.month, auto.slot, widthOf(auto)]).toEqual([rig.f1, 2024, null, 1, null])
    rig.db.close()
  })
})

describe('移出/删除不紧缩', () => {
  it('手调月组删卡或移出后余下成员的 slot 与槽宽不动、空位保留；后续入组仍取 max+1', async () => {
    const rig = makeRig()
    land(rig, [[rig.a, 0], [rig.b, 1], [rig.c, 4]], 528)
    // 删乙（papers.delete 级联删节点）：空位 1 出现，甲丙不动
    await rig.papers.delete({ paperId: 'p-b' })
    expect(rig.grid(2020, 3)).toEqual([
      ['甲', 0, 528],
      ['丙', 4, 528]
    ])
    // 入组取 max(4)+1=5，不回填空位 1~3
    await rig.library.updateMeta({ paperId: 'p-x', patch: { year: 2020, month: 3 } })
    expect(rig.grid(2020, 3)).toEqual([
      ['甲', 0, 528],
      ['丙', 4, 528],
      ['戊', 5, 528]
    ])
    // 移出丙（改到别的月组）：余下成员不动；丙入空自动组=自动
    await rig.library.updateMeta({ paperId: 'p-c', patch: { month: 5 } })
    expect(rig.grid(2020, 3)).toEqual([
      ['甲', 0, 528],
      ['戊', 5, 528]
    ])
    expect(rig.grid(2020, 5)).toEqual([['丙', 1, null]])
    // 再入组：max(5)+1=6
    await rig.library.updateMeta({ paperId: 'p-y', patch: { year: 2020, month: 3 } })
    expect(rig.grid(2020, 3)).toEqual([
      ['甲', 0, 528],
      ['戊', 5, 528],
      ['己', 6, 528]
    ])
    rig.db.close()
  })
})

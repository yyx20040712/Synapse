/**
 * [UI02-6 月内占槽数据与历史·存储块] 快照面的 slot_width 列（真库）。
 * 依据：docs/design/2026-12-14_folder-workflow-requirements.md「月内落槽」（重开与跨库
 * 交换后手动行列不变）；docs/superpowers/plans/2026-12-14-folder-workflow.md「整体界面
 * 改造与专项验收」第 6 项。本件只锁存储面。
 *
 * 锁定面（always-active，裸 describe）：
 * - TABLE_SPECS 的 lineage_nodes 列集=迁移终态全列且含 slot_width（导出/导入列清单单源）。
 * - 导出行携 slot_width（手调=值，自动=NULL）；导入写面的插入与冲突更新都按入站全列
 *   落 slot_width（含改回 NULL）。
 * - 导出→导入往返保真：接收库读回的格号与槽宽与发送库一致；两侧卷版本=迁移链尾。
 */
import { widthOf, readGrid as grid, type Cell } from '../../utils/lineage-slot-grid'
import { describe, expect, it } from 'vitest'
import { createImportSnapshotRepo } from '../../../src/main/db/repos/import-snapshot.repo'
import { createSnapshotRepo, TABLE_SPECS } from '../../../src/main/db/repos/snapshot.repo'
import { createLineageService } from '../../../src/main/services/lineage/lineage.service'
import type { LineageNode } from '../../../src/shared/models/lineage'
import { makeLineageDb, seedPaper, type Db, type Repos } from '../../utils/lineage-history-db'
import { exportVol, importVol, makeSnapshotSide, pair } from '../../utils/snapshot-lineage-sides'

interface Rig {
  db: Db
  repos: Repos
  a: LineageNode
  b: LineageNode
}

const TAIL = 30
const OWNER_X = '5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a8b'
const OWNER_Y = '6f7a8b9c-0d1e-4f2a-9b3c-4d5e6f7a8b9c'
/** 主图 2020 年 3 月组的手调排布：丙落第二行右槽，空位 2、3 */
const MANUAL: Cell[] = [
  ['甲', 0, 528],
  ['乙', 1, 528],
  ['丙', 4, 528]
]


/** 甲（手调：格 4、槽宽 528）与乙（自动：格 1） */
function makeRig(): Rig {
  const { db, repos } = makeLineageDb()
  const svc = createLineageService({ repo: repos.lineage })
  const node = (paperId: string, title: string, slot: number): LineageNode => {
    seedPaper(db, paperId)
    return repos.lineage.upsertNode({ paperId, title, year: 2020, x: null, y: null, month: 3, slot })
  }
  const a = node('p-a', '甲', 0)
  const b = node('p-b', '乙', 1)
  svc.patchNode(a.id, { slot: 4, slotWidth: 528 })
  return { db, repos, a, b }
}

/** 三卡手调月组（经 main 写入口逐卡落位） */
function manualSide(owner: string) {
  const side = makeSnapshotSide(owner)
  const svc = createLineageService({ repo: side.repos.lineage })
  const titles = ['甲', '乙', '丙']
  const nodes = titles.map((title, slot) => {
    seedPaper(side.db, `p-${slot}`)
    return side.repos.lineage.upsertNode({ paperId: `p-${slot}`, title, year: 2020, x: null, y: null, month: 3, slot })
  })
  for (const [n, slot] of nodes.map((n, i) => [n, MANUAL[i]![1]] as const)) {
    svc.patchNode(n.id, { slot, slotWidth: 528 })
  }
  return side
}

describe('快照面的 slot_width', () => {
  it('TABLE_SPECS 的 lineage_nodes 列集=迁移终态全列且含 slot_width；导出行键集=列集，手调行携值、自动行为 NULL', () => {
    const rig = makeRig()
    const spec = TABLE_SPECS.find((s) => s.table === 'lineage_nodes')!
    const columns = (rig.db.prepare('PRAGMA table_info(lineage_nodes)').all() as Array<{ name: string }>).map((c) => c.name)
    expect(spec.columns).toContain('slot_width')
    expect([...spec.columns].sort()).toEqual([...columns].sort())
    const rows = createSnapshotRepo(rig.db).readExportTables().lineage_nodes
    expect(rows).toHaveLength(2)
    for (const row of rows) expect(Object.keys(row).sort()).toEqual([...spec.columns].sort())
    expect(rows.find((r) => r.id === rig.a.id)!.slot_width).toBe(528)
    expect(rows.find((r) => r.id === rig.b.id)!.slot_width).toBeNull()
    rig.db.close()
  })

  it('导入写面：入站 slot_width 落库（插入分支）；冲突更新分支随入站全列刷新（改值、改回 NULL）；readRow 与 lineage 读面回读', () => {
    const src = makeRig()
    const exported = createSnapshotRepo(src.db).readExportTables().lineage_nodes
    const rowOf = (id: string) => exported.find((r) => r.id === id)!
    const { db: dst, repos: dstRepos } = makeLineageDb()
    seedPaper(dst, 'p-a')
    seedPaper(dst, 'p-b')
    const imp = createImportSnapshotRepo(dst)
    imp.upsertRow('lineage_nodes', rowOf(src.a.id))
    expect(imp.readRow('lineage_nodes', { id: src.a.id })).toMatchObject({ id: src.a.id, slot: 4, slot_width: 528 })
    imp.upsertRow('lineage_nodes', { ...rowOf(src.a.id), slot_width: null, updated_at: '2999-01-01T00:00:00.000Z' })
    expect(imp.readRow('lineage_nodes', { id: src.a.id })!.slot_width).toBeNull()
    imp.upsertRow('lineage_nodes', { ...rowOf(src.a.id), slot_width: 628, updated_at: '2999-01-02T00:00:00.000Z' })
    expect(imp.readRow('lineage_nodes', { id: src.a.id })!.slot_width).toBe(628)
    expect(widthOf(dstRepos.lineage.nodeByPaperId('p-a')!)).toBe(628)
    imp.upsertRow('lineage_nodes', rowOf(src.b.id))
    expect(imp.readRow('lineage_nodes', { id: src.b.id })!.slot_width).toBeNull()
    expect(widthOf(dstRepos.lineage.nodeByPaperId('p-b')!)).toBeNull()
    src.db.close()
    dst.close()
  })

  it('导出→导入往返保真：接收库读回的格号与槽宽与发送库一致（含两个空位）；两侧卷版本=迁移链尾', () => {
    const x = manualSide(OWNER_X)
    const y = makeSnapshotSide(OWNER_Y)
    expect(grid(x.repos)).toEqual(MANUAL)
    const bytes = exportVol(x)
    pair(y, x)
    const res = importVol(y, bytes)
    expect(res.outcome).toBe('applied')
    expect(res.noop).toBeUndefined()
    expect(grid(y.repos)).toEqual(grid(x.repos))
    expect(grid(y.repos)).toEqual(MANUAL)
    expect([x.repos.snapshot.readSchemaVersion(), y.repos.snapshot.readSchemaVersion()]).toEqual([TAIL, TAIL])
    x.db.close()
    y.db.close()
  })
})

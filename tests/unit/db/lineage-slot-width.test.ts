/**
 * [UI02-6 月内占槽数据与历史·存储块] 迁移 029_lineage_slot_width 真库测试。
 * 依据：docs/design/2026-12-14_folder-workflow-requirements.md「月内落槽」（手动行列与
 * 空位保留、重开不改写布局）；docs/superpowers/plans/2026-12-14-folder-workflow.md
 * 「整体界面改造与专项验收」第 6 项。本件只锁存储面；拖放意图、预览与走线不在本件。
 *
 * 锁定面（always-active，裸 describe）：
 * - 链尾：新库 26→27→28→29→30；自 26/27/28 起的旧库只补其后各件；重开零应用。
 * - 列：lineage_nodes.slot_width INTEGER 可空无默认，追加在原 13 列之后；表、索引、
 *   触发器对象面与 v28 库一致，外键无违例。
 * - 旧 028 库真实行升级（文件库关库重开=升级路径）：各行 month/slot/folder_id 与时戳
 *   原样（原库不改序，旧版删除遗留的序号空缺不补），slot_width 全 NULL（=自动组缺省），
 *   读回序不变；写入槽宽后再重开仍在，再次迁移零应用。
 */
import { afterAll, describe, expect, it } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase, type SqliteDb } from '../../../src/main/db/connection'
import { MIGRATIONS, migrate, readUserVersion } from '../../../src/main/db/migrate'
import { createLineageRepo } from '../../../src/main/db/repos/lineage.repo'
import { widthOf } from '../../utils/lineage-slot-grid'

const TAIL = 30
const COLUMN = 'slot_width'
/** 026 基线 lineage_nodes 既有 13 列（物理序） */
const V28_COLUMNS = ['id', 'paper_id', 'title', 'core_idea', 'year', 'x', 'y', 'created_at', 'updated_at', 'tags', 'month', 'slot', 'folder_id']
/** 升级前后逐行比对的列（v28/v29 两态都存在的列） */
const ROW_COLUMNS = 'id, paper_id, title, year, x, y, month, slot, folder_id, created_at, updated_at'
const dirs: string[] = []
afterAll(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true })
})

const upTo = (version: number) => MIGRATIONS.filter((m) => m.version <= version)
const span = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)
const namesOf = (db: SqliteDb, kind: 'table' | 'index' | 'trigger'): string[] =>
  (db.prepare(`SELECT name FROM sqlite_master WHERE type='${kind}' ORDER BY name`).all() as Array<{ name: string }>).map((r) => r.name)
const cellsOf = (db: SqliteDb) =>
  createLineageRepo(db).listGraph().nodes.map((n) => [n.id, n.slot, widthOf(n)])

describe('迁移 029_lineage_slot_width：链尾', () => {
  it('新库 appliedVersions=[26,27,28,29,30]、user_version=30；迁移清单五件，第四件=lineage_slot_width', () => {
    const db = openDatabase(':memory:')
    const r = migrate(db)
    expect(r.appliedVersions).toEqual([26, 27, 28, 29, TAIL])
    expect([r.currentVersion, readUserVersion(db)]).toEqual([TAIL, TAIL])
    expect(MIGRATIONS.map((m) => [m.version, m.name])).toEqual([
      [26, 'baseline'],
      [27, 'lineage_meta_folder'],
      [28, 'deletion_log_write_guard'],
      [29, 'lineage_slot_width'],
      [TAIL, 'annotation_parts']
    ])
    db.close()
  })

  it.each([26, 27, 28])('旧库自 v%s 升级：只应用其后各件、链尾 30；再次迁移零应用', (start) => {
    const db = openDatabase(':memory:')
    migrate(db, upTo(start))
    expect(readUserVersion(db), '前置：升级前真实链尾').toBe(start)
    const r = migrate(db)
    expect(r.appliedVersions).toEqual(span(start + 1, TAIL))
    expect([r.currentVersion, readUserVersion(db)]).toEqual([TAIL, TAIL])
    expect(migrate(db).appliedVersions).toEqual([])
    db.close()
  })
})

describe('迁移 029_lineage_slot_width：列与对象面', () => {
  it('slot_width INTEGER 可空无默认非主键，位于原 13 列之后；表/索引/触发器与 v28 库一致；外键无违例', () => {
    const db = openDatabase(':memory:')
    migrate(db)
    expect(readUserVersion(db), '前置：链尾 30').toBe(TAIL)
    const info = db.prepare('PRAGMA table_info(lineage_nodes)').all() as Array<{
      cid: number
      name: string
      type: string
      notnull: number
      dflt_value: unknown
      pk: number
    }>
    expect(info.map((c) => c.name)).toEqual([...V28_COLUMNS, COLUMN])
    expect(info.find((c) => c.name === COLUMN)).toMatchObject({ type: 'INTEGER', notnull: 0, dflt_value: null, pk: 0 })
    const old = openDatabase(':memory:')
    migrate(old, upTo(28))
    for (const kind of ['table', 'index', 'trigger'] as const) {
      expect(namesOf(db, kind), kind).toEqual(namesOf(old, kind))
    }
    old.close()
    expect(db.pragma('foreign_key_check')).toEqual([])
    // 不带新列的写入（旧形态 INSERT）落 NULL
    db.prepare(`INSERT INTO lineage_nodes (id, title, created_at, updated_at) VALUES ('n-legacy', '旧写', 't', 't')`).run()
    expect(db.prepare('SELECT slot_width FROM lineage_nodes WHERE id = ?').get('n-legacy')).toEqual({ slot_width: null })
    db.close()
  })
})

describe('迁移 029_lineage_slot_width：旧 028 库真实行升级', () => {
  it('文件库关库重开=升级：各行 month/slot/folder_id 与时戳原样、slot_width 全 NULL、读回序不变；写入槽宽后重开仍在、再迁移零应用', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sw-029-'))
    dirs.push(dir)
    const path = join(dir, 'v28.db')
    let db = openDatabase(path)
    migrate(db, upTo(28))
    expect(readUserVersion(db), '前置：升级前真实链尾 28').toBe(28)
    db.prepare(`INSERT INTO collections (id, name, position) VALUES ('f-a', '夹甲', 1)`).run()
    const paper = (id: string, folderId: string) =>
      db
        .prepare(
          `INSERT INTO papers (id, file_ref, sha256, title, year, added_at, updated_at, folder_id)
           VALUES (?, ?, ?, ?, 2020, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', ?)`
        )
        .run(id, `f/${id}.pdf`, `sha-${id}`, `文献${id}`, folderId)
    paper('p-a', '__main__')
    paper('p-b', '__main__')
    paper('p-c', '__main__')
    paper('p-d', 'f-a')
    const node = (id: string, paperId: string, year: number | null, month: number | null, slot: number | null, folderId: string) =>
      db
        .prepare(
          `INSERT INTO lineage_nodes (id, paper_id, title, year, x, y, month, slot, folder_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, NULL, NULL, ?, ?, ?, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`
        )
        .run(id, paperId, `节点${id}`, year, month, slot, folderId)
    // 主图三月组含旧版删除遗留的序号空缺（0 与 4，1~3 空）；另有未定月组与别夹同年月组
    node('n-a', 'p-a', 2020, 3, 0, '__main__')
    node('n-b', 'p-b', 2020, 3, 4, '__main__')
    node('n-c', 'p-c', 2020, null, 1, '__main__')
    node('n-d', 'p-d', 2021, 3, 2, 'f-a')
    db.prepare(
      `INSERT INTO lineage_edges (id, from_node, to_node, label, created_at, updated_at)
       VALUES ('e-ab', 'n-a', 'n-b', '', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`
    ).run()
    const rowsBefore = db.prepare(`SELECT ${ROW_COLUMNS} FROM lineage_nodes ORDER BY id`).all()
    // 028 库尚无 slot_width 列——新 repo 的显式列读面在此不可用；读回序按 repo
    // 基础序（created_at,rowid）用既有列直查留证，升级后再用新 repo 比对
    const orderBefore = (db.prepare('SELECT id FROM lineage_nodes ORDER BY created_at, rowid').all() as Array<{ id: string }>).map(
      (r) => r.id
    )
    db.close()

    // 重开=升级
    db = openDatabase(path)
    const r = migrate(db)
    expect(r.appliedVersions, '只补 029 和 030').toEqual([29, TAIL])
    expect(readUserVersion(db)).toBe(TAIL)
    expect(db.prepare(`SELECT ${ROW_COLUMNS} FROM lineage_nodes ORDER BY id`).all(), '原库不改序').toEqual(rowsBefore)
    expect(db.prepare('SELECT COUNT(*) AS c FROM lineage_nodes WHERE slot_width IS NOT NULL').get()).toEqual({ c: 0 })
    const repo = createLineageRepo(db)
    expect(cellsOf(db)).toEqual([
      ['n-a', 0, null],
      ['n-b', 4, null],
      ['n-c', 1, null],
      ['n-d', 2, null]
    ])
    expect(repo.listGraph().nodes.map((n) => n.id), '读回序不变').toEqual(orderBefore)
    expect(repo.listGraph().edges.map((e) => e.id)).toEqual(['e-ab'])
    // 写入手调槽宽（repo 全行替换）后回读
    const { createdAt: _c, updatedAt: _u, ...rest } = repo.nodeByPaperId('p-a')!
    repo.upsertNode({ ...rest, slotWidth: 528 })
    expect(widthOf(repo.nodeByPaperId('p-a')!)).toBe(528)
    db.close()

    // 再重开：槽宽仍在、迁移零应用
    db = openDatabase(path)
    expect(migrate(db).appliedVersions).toEqual([])
    expect(readUserVersion(db)).toBe(TAIL)
    expect(cellsOf(db)).toEqual([
      ['n-a', 0, 528],
      ['n-b', 4, null],
      ['n-c', 1, null],
      ['n-d', 2, null]
    ])
    db.close()
  })
})

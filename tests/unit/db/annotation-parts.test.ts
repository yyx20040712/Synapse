/**
 * 多段标注·存储面（真库）：迁移 030_annotation_parts 与 annotations.repo 读写。
 * 依据：docs/superpowers/plans/2026-12-23-reading-and-notes.md「RW2 核实数据和历史」
 * （旧库升级后既有单段行不变、写批注不改锚）；docs/adr/0019-selection-feedback-native-route.md
 * 「几何与锚定」第 5 条（版本 1 记至少两个有间隔的页内 UTF-16 半开区间，顶层偏移与
 * 前后文只对应首段，顶层引文为各段直接相接）；需求 R26（升级不批量改写原标注，不为
 * 旧程序和旧包做兼容）。分段结构与一致性规则的单源是 src/shared/models/annotation.ts，
 * 本件只锁库与仓储面。
 *
 * 锁定面（always-active，裸 describe）：
 * - 链尾：新库 26→30；迁移清单第五件=30 annotation_parts；再迁移零应用。
 * - 列：annotations.multi_anchor_json TEXT 可空无默认，位于原 15 列之后；表/索引/触发器
 *   对象面与 v29 库一致；030 半途失败时列与 user_version 一并回滚。
 * - 升级：v29 文件库关库重开只补 [30]；旧行逐列与时戳原样、新列全 NULL，repo 回读省略
 *   multiAnchor 键。
 * - 读写：新行的 multi_anchor_json 是分段结构的 JSON 文本，经 findById、listByPaper、
 *   search 回读；FTS 只索引各段直接相接的引文；旧形态行为 SQL NULL；update 只接受
 *   comment、color、updatedAt，定位字段不参与更新，读回原锚。
 */
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase, type SqliteDb } from '../../../src/main/db/connection'
import { MIGRATIONS, migrate, readUserVersion } from '../../../src/main/db/migrate'
import { createAnnotationsRepo, type AnnotationsRepo } from '../../../src/main/db/repos/annotations.repo'
import type { Annotation, AnnotationInput, MultiAnchor } from '../../../src/shared/models/annotation'
import { multiInput } from '../../utils/annotation-parts'
import { adjacentColumnInput, columnInput } from '../../utils/annotation-column'
import { createTestDb } from '../../utils/fixtures'
import { seedPaper } from '../../utils/lineage-history-db'

const TAIL = 30
const COLUMN = 'multi_anchor_json'
/** 026 基线 annotations 的 15 列（物理序） */
const V29_COLUMNS = [
  'id', 'paper_id', 'page', 'kind', 'color', 'quote_text', 'prefix_text', 'suffix_text',
  'start_offset', 'end_offset', 'rects_json', 'sort_key', 'comment', 'created_at', 'updated_at'
]
/** 文字层「甲X乙Y丙」中的三段；X、Y 属对栏，不在引文内 */
const MULTI = multiInput().multiAnchor!
const PARTS = MULTI.parts

const singleInput = (): AnnotationInput => ({
  page: 3, kind: 'note', color: 'red', quoteText: '单段引文', prefixText: '前', suffixText: '后',
  startOffset: 20, endOffset: 24, rects: [{ page: 3, x: 0.5, y: 0.6, w: 0.2, h: 0.02 }], comment: '单段评论'
})

const upTo = (version: number) => MIGRATIONS.filter((m) => m.version <= version)
const namesOf = (db: SqliteDb, kind: 'table' | 'index' | 'trigger'): string[] =>
  (db.prepare('SELECT name FROM sqlite_master WHERE type = ? ORDER BY name').all(kind) as Array<{ name: string }>)
    .map(r => r.name)
const columnInfo = (db: SqliteDb): Array<{ name: string; type: string; notnull: number; dflt_value: unknown; pk: number }> =>
  db.prepare('PRAGMA table_info(annotations)').all() as Array<{
    name: string
    type: string
    notnull: number
    dflt_value: unknown
    pk: number
  }>
/** annotations.multi_anchor_json 原始列值（旧形态行=SQL NULL，多段行=JSON 文本） */
const rawAnchor = (db: SqliteDb, id: string): unknown =>
  (db.prepare('SELECT multi_anchor_json FROM annotations WHERE id = ?').get(id) as { multi_anchor_json: unknown })
    .multi_anchor_json

const dirs: string[] = []
afterAll(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true })
})

describe('迁移 030_annotation_parts：链尾与列', () => {
  it('新库 appliedVersions=[26,27,28,29,30]、user_version=30；迁移清单第五件=30 annotation_parts；再迁移零应用', () => {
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
    expect(migrate(db).appliedVersions).toEqual([])
    db.close()
  })

  it('multi_anchor_json TEXT 可空无默认非主键，位于原 15 列之后；表/索引/触发器与 v29 库一致；外键无违例；旧形态 INSERT 落 NULL', () => {
    const db = openDatabase(':memory:')
    migrate(db)
    const info = columnInfo(db)
    expect(info.map((c) => c.name)).toEqual([...V29_COLUMNS, COLUMN])
    expect(info.find((c) => c.name === COLUMN)).toMatchObject({ type: 'TEXT', notnull: 0, dflt_value: null, pk: 0 })
    const old = openDatabase(':memory:')
    migrate(old, upTo(29))
    for (const kind of ['table', 'index', 'trigger'] as const) {
      expect(namesOf(db, kind), kind).toEqual(namesOf(old, kind))
    }
    old.close()
    expect(db.pragma('foreign_key_check')).toEqual([])
    seedPaper(db, 'p-1')
    db.prepare(
      `INSERT INTO annotations (id, paper_id, page, kind, sort_key, created_at, updated_at)
       VALUES ('an-legacy', 'p-1', 0, 'highlight', '0:0', 't', 't')`
    ).run()
    expect(db.prepare('SELECT multi_anchor_json FROM annotations WHERE id = ?').get('an-legacy')).toEqual({
      multi_anchor_json: null
    })
    db.close()
  })

  it('回滚：030 半途失败→抛错、user_version 停在 29、multi_anchor_json 不残留；其后正常迁移完整应用 [30]', () => {
    const db = openDatabase(':memory:')
    migrate(db, upTo(29))
    const real = MIGRATIONS.find((m) => m.version === TAIL)
    expect(real, '前置：链上有 030 annotation_parts').toMatchObject({ version: TAIL, name: 'annotation_parts' })
    // 真实 030 的 SQL 之后接一条坏语句：列已加、版本未写即失败
    const broken = [...upTo(29), { ...real!, sql: `${real!.sql}\nCREATE TABLE rollback_probe_ap (x;` }]
    expect(() => migrate(db, broken)).toThrow()
    expect([readUserVersion(db), columnInfo(db).map((c) => c.name)], '列与版本一并回滚').toEqual([29, V29_COLUMNS])
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'rollback_probe_ap'").all()).toEqual([])
    expect(migrate(db).appliedVersions).toEqual([TAIL])
    expect(columnInfo(db).map((c) => c.name)).toEqual([...V29_COLUMNS, COLUMN])
    db.close()
  })
})

describe('迁移 030_annotation_parts：旧 v29 文件库升级', () => {
  it('关库重开=升级：只补 [30]；旧行逐列与时戳原样、新列全 NULL（不回写）、回读省略 multiAnchor 键；其后写入的多段行重开仍在、再迁移零应用', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ap-030-'))
    dirs.push(dir)
    const path = join(dir, 'v29.db')
    let db = openDatabase(path)
    migrate(db, upTo(29))
    expect(readUserVersion(db), '前置：升级前真实链尾').toBe(29)
    seedPaper(db, 'p-1')
    const insertLegacy = (id: string, page: number, kind: string, comment: string) =>
      db.prepare(
        `INSERT INTO annotations (${V29_COLUMNS.join(', ')})
         VALUES (?, 'p-1', ?, ?, 'green', ?, '', '', 7, 10, ?, ?, ?, '2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z')`
      ).run(
        id,
        page,
        kind,
        `旧引文${id}`,
        JSON.stringify([{ page, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }]),
        `${page}:00000007`,
        comment
      )
    insertLegacy('an-1', 2, 'underline', '既有评论甲')
    insertLegacy('an-2', 5, 'note', '既有评论乙')
    const rowsBefore = db.prepare(`SELECT ${V29_COLUMNS.join(', ')} FROM annotations ORDER BY id`).all()
    db.close()

    // 重开=升级
    db = openDatabase(path)
    const r = migrate(db)
    expect(r.appliedVersions, '只补 030').toEqual([TAIL])
    expect(r.currentVersion).toBe(TAIL)
    expect(db.prepare('SELECT id, multi_anchor_json FROM annotations ORDER BY id').all(), '旧行新列全 NULL').toEqual([
      { id: 'an-1', multi_anchor_json: null },
      { id: 'an-2', multi_anchor_json: null }
    ])
    expect(db.prepare(`SELECT ${V29_COLUMNS.join(', ')} FROM annotations ORDER BY id`).all(), '旧行逐列与时戳原样').toEqual(
      rowsBefore
    )
    const repo = createAnnotationsRepo(db)
    const legacyRow = {
      id: 'an-1',
      paperId: 'p-1',
      page: 2,
      kind: 'underline',
      color: 'green',
      quoteText: '旧引文an-1',
      prefixText: '',
      suffixText: '',
      startOffset: 7,
      endOffset: 10,
      rects: [{ page: 2, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }],
      comment: '既有评论甲',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z'
    }
    expect(repo.findById('an-1'), '旧行回读省略 multiAnchor 键').toStrictEqual(legacyRow)
    expect(repo.search('p-1', '既有评论甲').map((row) => row.id), '升级后旧行仍可检索').toEqual(['an-1'])
    const multi = repo.insert('p-1', multiInput())
    db.close()

    db = openDatabase(path)
    expect(migrate(db).appliedVersions, '再迁移零应用').toEqual([])
    const reopened = createAnnotationsRepo(db)
    expect(reopened.findById(multi.id)).toEqual(multi)
    expect(reopened.findById('an-1'), '旧行未被回写').toStrictEqual(legacyRow)
    expect(reopened.search('p-1', '甲乙丙').map((row) => row.id)).toEqual([multi.id])
    db.close()
  })
})

it('文件库重开按阅读首段排序，保留倒置和相邻两种组界，不改连续锚和版本 1', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'synapse-columns-'))
  dirs.push(dir)
  const path = join(dir, 'columns.db')
  let db = openDatabase(path)
  try {
    migrate(db)
    seedPaper(db, 'p-1')
    seedPaper(db, 'p-2')
    const repo = createAnnotationsRepo(db)
    const legacy = repo.insert('p-2', multiInput())
    const single = repo.insert('p-1', {
      ...singleInput(), page: 0, startOffset: 3, endOffset: 4, quoteText: '甲',
      prefixText: '左甲右', suffixText: '左乙右乙', rects: [{ page: 0, x: 0.7, y: 0.1, w: 0.1, h: 0.02 }]
    })
    const reversed = repo.insert('p-1', columnInput())
    const adjacent = repo.insert('p-2', adjacentColumnInput())
    db.close()
    db = openDatabase(path)
    expect(migrate(db).appliedVersions).toEqual([])
    const reopened = createAnnotationsRepo(db)
    // 右甲起点 2 < 单段起点 3 < 左乙起点 4；按最小偏移会颠倒这两条。
    expect(reopened.listByPaper('p-1')).toStrictEqual([single, reversed])
    expect(reopened.findById(reversed.id)).toMatchObject(columnInput())
    expect(reopened.findById(adjacent.id)).toStrictEqual(adjacent)
    expect(rawAnchor(db, adjacent.id)).toBe(JSON.stringify(adjacentColumnInput().multiAnchor))
    expect(rawAnchor(db, reversed.id)).toBe(JSON.stringify(columnInput().multiAnchor))
    expect(rawAnchor(db, single.id)).toBeNull()
    expect(reopened.findById(legacy.id)).toStrictEqual(legacy)
    expect(rawAnchor(db, legacy.id)).toBe(JSON.stringify(MULTI))
  } finally {
    if (db.open) db.close()
  }
})

describe('annotations.repo：多段行与旧形态行读写', () => {
  let db: SqliteDb
  let repo: AnnotationsRepo
  beforeEach(() => {
    db = createTestDb()
    seedPaper(db, 'p-1')
    repo = createAnnotationsRepo(db)
  })
  afterEach(() => {
    db.close()
  })

  it('多段行写入后，findById 与 listByPaper 回读同一分段结构（各段真实偏移与上下文）；顶层定位=首段、引文=各段直接相接；DB 列存该结构的 JSON 文本', () => {
    const a = repo.insert('p-1', multiInput())
    expect(a.multiAnchor).toEqual(MULTI)
    expect(a).toMatchObject({ page: 0, startOffset: 0, endOffset: 1, prefixText: '', suffixText: 'X乙Y丙', quoteText: '甲乙丙' })
    expect(repo.findById(a.id)?.multiAnchor).toEqual(MULTI)
    expect(repo.listByPaper('p-1').map((row) => row.multiAnchor)).toEqual([MULTI])
    expect(JSON.parse(rawAnchor(db, a.id) as string)).toEqual(MULTI)
  })

  it('旧形态行（无 multiAnchor）：列为 SQL NULL，findById、listByPaper、search 回读都省略 multiAnchor 键；与多段行同篇并存互不串扰，经 update 仍为 NULL', () => {
    const multi = repo.insert('p-1', multiInput())
    const legacy = repo.insert('p-1', singleInput())
    expect(repo.findById(multi.id)?.multiAnchor).toEqual(MULTI)
    expect(rawAnchor(db, legacy.id), '旧形态列为 SQL NULL').toBeNull()
    expect(typeof rawAnchor(db, multi.id), '多段列为 JSON 文本').toBe('string')
    const views = [repo.findById(legacy.id), repo.listByPaper('p-1').find((row) => row.id === legacy.id), repo.search(null, '单段评论')[0]]
    for (const view of views) {
      expect(view).toMatchObject({ id: legacy.id, comment: '单段评论' })
      expect('multiAnchor' in view!).toBe(false)
    }
    expect(repo.listByPaper('p-1').map((row) => [row.id, row.multiAnchor?.version ?? null])).toEqual([
      [multi.id, 1],
      [legacy.id, null]
    ])
    const resaved = repo.update({ ...legacy, comment: '改后评论' })
    expect(rawAnchor(db, legacy.id), '旧形态行经 update 仍为 NULL').toBeNull()
    expect(resaved !== null && 'multiAnchor' in resaved).toBe(false)
  })

  it('FTS 只索引各段直接相接的引文：「甲乙丙」与短词「乙丙」命中并回读 multiAnchor；段间对栏原文「甲X乙」「乙Y丙」不命中', () => {
    const a = repo.insert('p-1', multiInput())
    expect(repo.search('p-1', '甲乙丙')).toMatchObject([{ id: a.id, multiAnchor: MULTI }])
    const ids = (q: string) => repo.search('p-1', q).map((row) => row.id)
    expect(ids('乙丙')).toEqual([a.id])
    expect(ids('甲X乙')).toEqual([])
    expect(ids('乙Y丙')).toEqual([])
  })

  it('update 只写 comment、color、updatedAt：三个读面与 FTS 随之变化，multiAnchor、顶层定位与 rects 保持', () => {
    const a = repo.insert('p-1', multiInput())
    const at = '2999-01-02T03:04:05.000Z'
    const expected: Annotation = { ...a, comment: '补充说明', color: 'green', updatedAt: at }
    const saved = repo.update(expected)
    expect(saved).toEqual(expected)
    expect(saved?.multiAnchor).toEqual(MULTI)
    expect(repo.findById(a.id)).toEqual(expected)
    expect(repo.listByPaper('p-1')).toEqual([expected])
    expect(repo.search('p-1', '补充说明'), 'FTS 跟随评论').toEqual([expected])
    expect(repo.search('p-1', '甲乙丙'), '引文索引不变').toEqual([expected])
    expect(JSON.parse(rawAnchor(db, a.id) as string)).toEqual(MULTI)
  })

  const SHIFTED: MultiAnchor = { version: 1, parts: [PARTS[0]!, PARTS[1]!, { ...PARTS[2]!, suffixText: 'Y' }] }
  const ANCHOR_EDITS: Array<[string, (a: Annotation) => Annotation]> = [
    ['改末段上下文', (a) => ({ ...a, multiAnchor: SHIFTED })],
    ['去掉 multiAnchor', ({ multiAnchor: _dropped, ...rest }) => rest],
    ['改顶层偏移', (a) => ({ ...a, startOffset: 1, endOffset: 2 })],
    ['改引文', (a) => ({ ...a, quoteText: '甲X乙Y丙' })],
    ['改页码', (a) => ({ ...a, page: 1 })],
    ['改矩形', (a) => ({ ...a, rects: [{ page: 0, x: 0.2, y: 0.2, w: 0.04, h: 0.02 }] })]
  ]

  it.each(ANCHOR_EDITS)('更新列不含锚（%s）：仓库返回值和持久化行都保留原定位', (label, edit) => {
    const a = repo.insert('p-1', multiInput())
    const before = repo.findById(a.id)
    expect(before?.multiAnchor, label).toEqual(MULTI)
    expect(repo.update(edit(a)), label).toEqual(before)
    expect(repo.findById(a.id), label).toEqual(before)
  })
})

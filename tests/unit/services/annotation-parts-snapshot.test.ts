/**
 * 多段标注·快照面（真库）：multi_anchor_json 随 annotations 行导出与导入，导入在业务写
 * 之前严格校验。依据：docs/superpowers/plans/2026-12-23-reading-and-notes.md「RW2 核实
 * 数据和历史」（新版快照逐段往返、异常卷不改业务数据、不为旧程序和旧包另做兼容）；
 * 规则单源=src/shared/models/annotation.ts（分段结构；带 multiAnchor 的行顶层偏移与前后文
 * 只对应首段、顶层引文为各段直接相接、矩形非空且与行页码同页）。拒收码沿用既有协议。
 *
 * 锁定面（always-active，裸 describe）：
 * - TABLE_SPECS 的 annotations 列集=迁移终态全列且含 multi_anchor_json（导出/导入列清单
 *   单源）；导出行键集=列集：多段行=分段 JSON 文本，旧形态行=NULL。
 * - 导出→导入逐段保真；评论经快照更新后锚不变；同内容次轮零冲突；两侧卷版本=链尾 30。
 * - 持发送端密钥自签卷（既有 import-snapshot.service.test 构造法）：合法多段行放行作
 *   对照；分段结构、与同行顶层字段、页码、矩形任一不符即整卷 struct_invalid，接收库的
 *   业务行、FTS、水位与导入日志逐项不变；旧卷行形态（缺该键）同样拒收；超前卷（31）
 *   拒收 schema_newer。
 */
import { describe, expect, it } from 'vitest'
import { buildEnvelope, envelopeToBytes, type ExportPayload } from '../../../src/main/services/snapshot/envelope.codec'
import { createSnapshotRepo, TABLE_SPECS } from '../../../src/main/db/repos/snapshot.repo'
import { escapeFtsQuery } from '../../../src/main/db/fts'
import type { AnnotationInput } from '../../../src/shared/models/annotation'
import { annotationInputSchema, type Annotation } from '../../../src/shared/models/annotation'
import { multiInput } from '../../utils/annotation-parts'
import { columnInput } from '../../utils/annotation-column'
import { seedPaper } from '../../utils/lineage-history-db'
import {
  exportVol,
  importVol,
  makeSnapshotSide,
  pair,
  syncKeyOf,
  type SnapshotSide
} from '../../utils/snapshot-lineage-sides'

const TAIL = 30
const COLUMN = 'multi_anchor_json'
const OWNER_X = '7a1c3e5f-0b2d-4c6e-8f0a-2b4d6f8a0c1e'
const OWNER_Y = '9b2d4f6a-1c3e-4d7f-9a1b-3c5e7f9b1d2f'
const AT = '2026-01-02T03:04:05.000Z'
/** 缺陷卷里标注行的专有评论：一旦落库即可在 FTS 检出 */
const BAD_COMMENT = '坏卷专有评论'
const TABLES = [
  'papers', 'collections', 'tags', 'paper_tags', 'notes', 'annotations',
  'lineage_nodes', 'lineage_edges', 'lineage_graph_meta', 'floating_notes'
]
/** 文字层「甲X乙Y丙」中的三段；X、Y 属对栏，不在引文内 */
const MULTI = multiInput().multiAnchor!
const PARTS = MULTI.parts
const RECT = (page: number, y: number): { page: number; x: number; y: number; w: number; h: number } => ({
  page, x: 0.1, y, w: 0.04, h: 0.02
})
type Row = Record<string, unknown>

const singleInput = (): AnnotationInput => ({
  page: 2, kind: 'underline', color: 'blue', quoteText: '单段引文', prefixText: '', suffixText: '',
  startOffset: 3, endOffset: 7, rects: [], comment: '单段评论'
})

const paperRow = (id: string): Row => ({
  id, file_ref: `f/${id}.pdf`, sha256: `sha-${id}`, title: `文献${id}`, authors_json: '[]', year: 2026, venue: '',
  doi: null, arxiv_id: null, abstract: '', source: 'manual', enrich_status: 'manual',
  added_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z', last_read_page: 0,
  cited_by_count: 0, cited_by_fetched_at: null, cited_by_count_source: null, folder_id: '__main__',
  impact_factor: null, is_starred: 0
})

/** 多段 annotations 行：列值手写，不经 repo 产物 */
const anchorRow = (over: Row = {}): Row => ({
  id: 'an-1', paper_id: 'p-1', page: 0, kind: 'highlight', color: 'yellow', quote_text: '甲乙丙', prefix_text: '',
  suffix_text: 'X乙Y丙', start_offset: 0, end_offset: 1, rects_json: JSON.stringify([RECT(0, 0.1), RECT(0, 0.2), RECT(0, 0.3)]),
  sort_key: '0:00000000', comment: '', created_at: '2026-01-01T00:00:00.000Z', updated_at: AT,
  multi_anchor_json: JSON.stringify(MULTI), ...over
})

/** 缺陷卷里的标注行：新文献、新标注，评论带专有词 */
const badRow = (over: Row = {}): Row => anchorRow({ id: 'an-bad', paper_id: 'p-bad', comment: BAD_COMMENT, ...over })

/** 旧卷行形态：缺 multi_anchor_json 键 */
function oldShapeRow(): Row {
  const { multi_anchor_json: _dropped, ...rest } = badRow()
  return rest
}

function payload(annotations: Row[], papers: Row[]): ExportPayload {
  const data: Record<string, Row[]> = Object.fromEntries(TABLES.map((table) => [table, [] as Row[]]))
  data.papers = papers
  data.annotations = annotations
  return { data, deletions: [], pdf_refs: [] }
}

/** 持发送端密钥自签卷；卷版本缺省=发送库链尾（与真实导出一致） */
function forged(
  sender: SnapshotSide,
  annotations: Row[],
  papers: Row[],
  snapshotSeq: number,
  schemaVersion = sender.repos.snapshot.readSchemaVersion()
): Buffer {
  return envelopeToBytes(
    buildEnvelope({
      syncKey: syncKeyOf(sender),
      schemaVersion,
      snapshotSeq,
      ownerId: sender.owner,
      payload: payload(annotations, papers),
      makeNonce: () => Buffer.from(String(snapshotSeq).padStart(12, '0'), 'utf8')
    })
  )
}

/** 接收库受保护面：业务行、FTS 已索引文档与可检词、该源水位与该卷导入日志 */
function guardedFace(y: SnapshotSide, seq: number): {
  papers: string[]
  annotations: string[]
  indexed: number[]
  fts: number[][]
  recvSeq: number
  logged: string | null
} {
  const ids = (sql: string): string[] => (y.db.prepare(sql).all() as Array<{ id: string }>).map((r) => r.id).sort()
  const match = (phrase: string): number[] =>
    (y.db.prepare('SELECT rowid AS id FROM annotations_fts WHERE annotations_fts MATCH ?').all(escapeFtsQuery(phrase)) as Array<{
      id: number
    }>).map((r) => r.id)
  return {
    papers: ids('SELECT id FROM papers'),
    annotations: ids('SELECT id FROM annotations'),
    indexed: (y.db.prepare('SELECT id FROM annotations_fts_docsize ORDER BY id').all() as Array<{ id: number }>).map(
      (r) => r.id
    ),
    fts: [match('甲乙丙'), match(BAD_COMMENT)],
    recvSeq: y.repos.importSnapshot.getRecvSeq(OWNER_X),
    logged: y.repos.importSnapshot.getImportLog(OWNER_X, seq)
  }
}

/** 配对双库，接收库先导入一卷合法多段行：后续拒收须归因于具体缺陷，而不是一律拒收 */
function pairedWithControl(): { x: SnapshotSide; y: SnapshotSide } {
  const x = makeSnapshotSide(OWNER_X)
  const y = makeSnapshotSide(OWNER_Y)
  pair(y, x)
  const res = importVol(y, forged(x, [anchorRow()], [paperRow('p-1')], 1))
  expect(res, '合法多段行应放行').toMatchObject({ outcome: 'applied', stats: { inserted: 2 } })
  expect(y.repos.annotations.findById('an-1')?.multiAnchor, '接收库按分段回读').toEqual(MULTI)
  return { x, y }
}

/** 逐卷导入缺陷行（seq 自 2 递增）：整卷 struct_invalid，受保护面逐项不变 */
function expectRejected(x: SnapshotSide, y: SnapshotSide, defects: Array<[string, Row]>): void {
  defects.forEach(([label, row], i) => {
    const seq = i + 2
    const before = guardedFace(y, seq)
    const res = importVol(y, forged(x, [row], [paperRow('p-bad')], seq))
    expect(res, label).toMatchObject({ outcome: 'rejected', reason: 'struct_invalid', snapshotSeq: seq })
    expect(guardedFace(y, seq), `${label}：业务行、FTS、水位与导入日志不变`).toEqual(before)
  })
}

/** P4a 跨栏夹具：合法 v2 输入经协议入口解析，X 真插、真导出→真导入作阳性对照 */
function crossColumnPair(): { x: SnapshotSide; y: SnapshotSide; row: Annotation; exportedRow: Row } {
  const x = makeSnapshotSide(OWNER_X)
  const y = makeSnapshotSide(OWNER_Y)
  pair(y, x)
  seedPaper(x.db, 'p-1')
  const row = x.repos.annotations.insert('p-1', annotationInputSchema.parse(columnInput()))
  const exportedRow = createSnapshotRepo(x.db).readExportTables().annotations.find((item) => item.id === row.id)!
  expect(importVol(y, exportVol(x)), '合法跨栏行应放行').toMatchObject({
    outcome: 'applied', stats: { inserted: 2, a7Conflicts: 0 }
  })
  return { x, y, row, exportedRow }
}

/** 组界错误变体单源：parts 与合法卷同源，仅改组界；undefined=缺字段 */
const boundsJson = (columnBreak: number | undefined): string =>
  JSON.stringify({ ...columnInput().multiAnchor!, columnBreak })

describe('快照面的 multi_anchor_json', () => {
  it('TABLE_SPECS 的 annotations 列集=迁移终态全列且含 multi_anchor_json；导出行键集=列集：多段行=分段 JSON 文本，旧形态行=NULL', () => {
    const x = makeSnapshotSide(OWNER_X)
    seedPaper(x.db, 'p-1')
    const multi = x.repos.annotations.insert('p-1', multiInput())
    const legacy = x.repos.annotations.insert('p-1', singleInput())
    const spec = TABLE_SPECS.find((s) => s.table === 'annotations')!
    const columns = (x.db.prepare('PRAGMA table_info(annotations)').all() as Array<{ name: string }>).map((c) => c.name)
    expect(spec.columns).toContain(COLUMN)
    expect([...spec.columns].sort()).toEqual([...columns].sort())
    const rows = createSnapshotRepo(x.db).readExportTables().annotations
    expect(rows).toHaveLength(2)
    for (const row of rows) expect(Object.keys(row).sort()).toEqual([...spec.columns].sort())
    expect(JSON.parse(rows.find((row) => row.id === multi.id)![COLUMN] as string)).toEqual(MULTI)
    expect(rows.find((row) => row.id === legacy.id)![COLUMN]).toBeNull()
    x.db.close()
  })

  it('导出→导入保真：多段行逐段、顶层定位与时戳一致，列文本逐字节相同；旧形态行（NULL、空矩形）不带回 multiAnchor；评论经快照更新后锚不变；同内容次轮零冲突；两侧卷版本=30', () => {
    const x = makeSnapshotSide(OWNER_X)
    const y = makeSnapshotSide(OWNER_Y)
    pair(y, x)
    seedPaper(x.db, 'p-1')
    const multi = x.repos.annotations.insert('p-1', multiInput())
    const legacy = x.repos.annotations.insert('p-1', singleInput())
    const exported = createSnapshotRepo(x.db).readExportTables().annotations
    const exportedAnchor = exported.find((row) => row.id === multi.id)![COLUMN]
    expect(exported.find((row) => row.id === legacy.id)![COLUMN], '旧形态行导出为 NULL').toBeNull()
    expect(JSON.parse(exportedAnchor as string)).toEqual(MULTI)
    expect(importVol(y, exportVol(x)).stats).toMatchObject({ inserted: 3, a7Conflicts: 0 })
    expect(y.repos.annotations.findById(multi.id)).toEqual(multi)
    const legacyOnY = y.repos.annotations.findById(legacy.id)
    expect(legacyOnY).toEqual(legacy)
    expect(legacyOnY !== null && 'multiAnchor' in legacyOnY, '旧形态行不带回 multiAnchor 键').toBe(false)
    expect(y.db.prepare('SELECT multi_anchor_json FROM annotations WHERE id = ?').get(multi.id)).toEqual({
      multi_anchor_json: exportedAnchor
    })
    expect(y.repos.annotations.search('p-1', '甲乙丙').map((row) => row.id)).toEqual([multi.id])

    const edited = x.repos.annotations.update({ ...multi, comment: '经快照同步的评论', updatedAt: '2999-01-01T00:00:00.000Z' })
    expect(importVol(y, exportVol(x)).stats, '评论经快照更新').toMatchObject({ updated: 1, a7Conflicts: 0 })
    expect(y.repos.annotations.findById(multi.id)).toEqual(edited)
    expect(importVol(y, exportVol(x)).stats, '同内容次轮零冲突').toMatchObject({
      inserted: 0, updated: 0, skippedStale: 0, a7Conflicts: 0
    })
    expect([x.repos.snapshot.readSchemaVersion(), y.repos.snapshot.readSchemaVersion()]).toEqual([TAIL, TAIL])
    x.db.close()
    y.db.close()
  })

  it('分段结构不符即整卷拒收：非 JSON 文本、版本号非 1、不足两段、段长与引文不符、两段相连、多余键；旧卷行形态（缺该键）同样拒收', () => {
    const { x, y } = pairedWithControl()
    expectRejected(x, y, [
      ['非 JSON 文本', badRow({ multi_anchor_json: '{version:1' })],
      ['版本号 2', badRow({ multi_anchor_json: JSON.stringify({ ...MULTI, version: 2 }) })],
      ['只有一段', badRow({ multi_anchor_json: JSON.stringify({ version: 1, parts: [PARTS[0]] }) })],
      ['段长与引文不符', badRow({
        multi_anchor_json: JSON.stringify({ version: 1, parts: [PARTS[0], { ...PARTS[1], endOffset: 4 }, PARTS[2]] })
      })],
      ['两段相连', badRow({
        quote_text: '甲X丙',
        multi_anchor_json: JSON.stringify({
          version: 1,
          parts: [PARTS[0], { startOffset: 1, endOffset: 2, quoteText: 'X', prefixText: '', suffixText: '乙Y丙' }, PARTS[2]]
        })
      })],
      ['多余键', badRow({ multi_anchor_json: JSON.stringify({ ...MULTI, extra: 1 }) })],
      ['缺 multi_anchor_json 键（旧卷行形态）', oldShapeRow()]
    ])
    x.db.close()
    y.db.close()
  })

  it('与同行顶层字段不符即整卷拒收：偏移或前后文不等于首段、引文不是各段直接相接（并入段间对栏原文、漏段）', () => {
    const { x, y } = pairedWithControl()
    expectRejected(x, y, [
      ['起点偏移≠首段', badRow({ start_offset: 1 })],
      ['终点偏移≠首段', badRow({ end_offset: 5 })],
      ['前文≠首段', badRow({ prefix_text: '甲' })],
      ['后文≠首段', badRow({ suffix_text: '' })],
      ['引文并入段间对栏原文', badRow({ quote_text: '甲X乙Y丙' })],
      ['引文漏段', badRow({ quote_text: '甲丙' })]
    ])
    x.db.close()
    y.db.close()
  })

  it('页码或矩形不一致即整卷拒收：页码≠矩形页、矩形跨页、矩形为空、零宽矩形、矩形非 JSON、矩形元素不符', () => {
    const { x, y } = pairedWithControl()
    expectRejected(x, y, [
      ['页码≠矩形页', badRow({ page: 1 })],
      ['矩形跨页', badRow({ rects_json: JSON.stringify([RECT(0, 0.1), RECT(1, 0.2)]) })],
      ['矩形为空', badRow({ rects_json: '[]' })],
      ['零宽矩形', badRow({ rects_json: JSON.stringify([{ page: 0, x: 0.1, y: 0.1, w: 0, h: 0.02 }]) })],
      ['矩形非 JSON', badRow({ rects_json: '[{' })],
      ['矩形元素不符', badRow({ rects_json: '[{"page":0,"x":"左","y":0.1,"w":0.04,"h":0.02}]' })]
    ])
    x.db.close()
    y.db.close()
  })

  it('卷版本：与本库同链尾（30）的自签卷放行并落多段行；超前卷（31）拒收 schema_newer，业务行、FTS、水位与导入日志不动', () => {
    const x = makeSnapshotSide(OWNER_X)
    const y = makeSnapshotSide(OWNER_Y)
    pair(y, x)
    expect(importVol(y, forged(x, [anchorRow()], [paperRow('p-1')], 1, TAIL))).toMatchObject({
      outcome: 'applied',
      stats: { inserted: 2 }
    })
    expect(y.repos.annotations.findById('an-1')?.multiAnchor).toEqual(MULTI)
    const before = guardedFace(y, 2)
    expect(importVol(y, forged(x, [anchorRow()], [paperRow('p-1')], 2, TAIL + 1))).toMatchObject({
      outcome: 'rejected',
      reason: 'schema_newer',
      ownerId: OWNER_X,
      snapshotSeq: 2
    })
    expect(guardedFace(y, 2)).toEqual(before)
    x.db.close()
    y.db.close()
  })

  it('合法跨栏卷真库→另一库保真：整行与原始输入等价（组界、上下文、矩形、批注、时戳），列文本逐字节相同且 FTS 可检', () => {
    const { x, y, row, exportedRow } = crossColumnPair()
    const input = annotationInputSchema.parse(columnInput())
    expect(JSON.parse(exportedRow[COLUMN] as string), '导出列=合法 v2 锚（组界与阅读序原段）').toEqual({
      version: 2, columnBreak: 1, parts: input.multiAnchor!.parts
    })
    expect(input.startOffset, '阅读首段=左乙[4,6)，非页内最小偏移段右甲[2,4)').toBe(4)
    const onX = x.repos.annotations.findById(row.id)!
    expect(onX).toEqual({ ...input, id: row.id, paperId: 'p-1', createdAt: row.createdAt, updatedAt: row.updatedAt })
    expect(y.repos.annotations.findById(row.id)).toEqual(onX)
    expect(y.db.prepare('SELECT multi_anchor_json FROM annotations WHERE id = ?').get(row.id)).toEqual({
      multi_anchor_json: exportedRow[COLUMN]
    })
    expect(y.repos.annotations.search('p-1', '左乙右甲').map((item) => item.id)).toEqual([row.id])
    x.db.close()
    y.db.close()
  })

  it('组界错误卷整卷拒收：合法跨栏行先放行作对照，坏卷拒收后业务行、FTS、水位与导入日志逐项不变', () => {
    const { x, y, row, exportedRow } = crossColumnPair()
    const onX = x.repos.annotations.findById(row.id)!
    const defectRow = (multiAnchorJson: string): Row => ({
      ...exportedRow, id: 'an-bad', paper_id: 'p-bad', comment: BAD_COMMENT, multi_anchor_json: multiAnchorJson
    })
    expectRejected(x, y, [
      ['组界为零', defectRow(boundsJson(0))],
      ['组界=段数（越界）', defectRow(boundsJson(2))],
      ['组界非整数', defectRow(boundsJson(1.5))],
      ['仅版本号缺组界', defectRow(boundsJson(undefined))]
    ])
    expect(y.repos.annotations.findById(row.id), '对照行仍在库且内容不变：拒收归因于组界缺陷').toEqual(onX)
    x.db.close()
    y.db.close()
  })
})

/**
 * [SR-DB-02] annotations.repo —— annotations 表仓储（已完成）
 *
 * ── 行为层 ──
 * - 标注 CRUD + 按文献列出（按 page、sort_key 稳定排序）
 * - quote/comment 的 FTS 搜索（阅读器内搜高亮/评论）
 * - [RW2 核实数据和历史] 多段引文（迁移 030）：multiAnchor 落 multi_anchor_json 列
 *   （JSON 文本）；无分段的行该列为 SQL NULL，读面省略 multiAnchor 键
 *
 * ── 接口层 ──
 * - export interface AnnotationsRepo：
 *     insert(paperId: string, input: AnnotationInput): Annotation   // id/时间戳在此生成
 *     update(annotation: Annotation): Annotation | null              // 只写 comment/color/updated_at，返回实读行
 *     delete(id: string): boolean                                    // 影响行数>0
 *     listByPaper(paperId: string): Annotation[]                     // ORDER BY page, sort_key
 *     search(paperId: string | null, q: string): Annotation[]        // FTS；paperId 可选过滤
 *     countByPaper(paperId: string): number
 *
 * ── 架构层 ──
 * - 依赖：db/connection、db/fts 转义、shared/models/annotation
 * - rects 与 DB 列 rects_json、multiAnchor 与 DB 列 multi_anchor_json 的编解码在此封装
 *   （JSON.parse/stringify + zod 校验）
 * - SQL 一律预编译参数化；FTS 输入必须经 escapeFtsQuery
 * - search 策略与 papers.repo 一致：trigram 分词器无法命中 <3 字符的查询
 *   （如 2 字中文"漏损"），故 q.trim().length >= 3 走 FTS MATCH，更短走
 *   LIKE 兜底（% 与 _ 用 ESCAPE '\' 转义，参数绑定）
 * - update 写列收窄为 comment、color、updated_at（WHERE id = ?）：锚字段（page、引文、
 *   偏移、前后文、rects、multiAnchor、kind、paper_id、created_at）不经本入口修改。
 *   载荷与库内行的锚是否一致由上游条件写裁决（reader-write-guard），本层不重复读库
 *   校验，返回库内实读行
 *
 * ── 生命周期层 ──
 * - 不做：跨实体级联（外键 ON DELETE CASCADE 已由 schema 保证）；
 *   FTS 索引由 schema 触发器自动同步，仓储层无需手动维护
 *
 * ── 文化层 ──
 * - 测试：tests/unit/db/repos/annotations.repo.test.ts（已锁定）、
 *   tests/unit/db/annotation-parts.test.ts（多段行读写）
 * - UUID 用 crypto.randomUUID()；时间戳 new Date().toISOString()（UTC）
 */
import {
  annotationRectSchema,
  multiAnchorSchema,
  type Annotation,
  type AnnotationColor,
  type AnnotationInput,
  type AnnotationKind,
  type MultiAnchor
} from '../../../shared/models/annotation'
import type { SqliteDb } from '../connection'
import { escapeFtsQuery } from '../fts'

/** 表行形状（rects_json/multi_anchor_json 为原始 JSON 字符串列；kind/color 值域由 CHECK 约束保证） */
interface AnnotationRow {
  id: string
  paper_id: string
  page: number
  kind: AnnotationKind
  color: AnnotationColor
  quote_text: string
  prefix_text: string
  suffix_text: string
  start_offset: number
  end_offset: number
  rects_json: string
  sort_key: string
  comment: string
  created_at: string
  updated_at: string
  /** [迁移 030] 多段引文 JSON 文本；无分段=SQL NULL */
  multi_anchor_json: string | null
}

export interface AnnotationsRepo {
  /** 条件写事务内窄查行；不承载列表语义。 */
  findById(id: string): Annotation | null
  insert(paperId: string, input: AnnotationInput): Annotation
  /** 只写 comment/color/updated_at；锚字段取库内现值；目标缺席=null */
  update(annotation: Annotation): Annotation | null
  delete(id: string): boolean
  listByPaper(paperId: string): Annotation[]
  search(paperId: string | null, q: string): Annotation[]
  countByPaper(paperId: string): number
}

/**
 * sort_key："页码:序号"。序号取页内起始偏移（8 位零填充），字典序即数值序，
 * 同页多标注按文档位置稳定排序，与索引 idx_annotations_paper(paper_id, page, sort_key) 对齐。
 * 多段标注的起始偏移只对应首段，排序仍按首段起点。
 */
function buildSortKey(page: number, startOffset: number): string {
  return `${page}:${String(startOffset).padStart(8, '0')}`
}

/** LIKE 通配符转义（% 与 _ 及转义符自身），配合 ESCAPE '\' 子句使用 */
function escapeLike(input: string): string {
  return input.replace(/[\\%_]/g, (c) => `\\${c}`)
}

/** multiAnchor → multi_anchor_json 列值；无分段=SQL NULL */
function anchorColumn(anchor: MultiAnchor | undefined): string | null {
  return anchor === undefined ? null : JSON.stringify(anchor)
}

/** multi_anchor_json 列 → multiAnchor；NULL（无分段）=省略该键。文本经 zod 校验（损坏数据当场暴露，与 rects 同口径） */
function multiAnchorOf(json: string | null): MultiAnchor | undefined {
  return json === null ? undefined : multiAnchorSchema.parse(JSON.parse(json))
}

/** 表行 → 领域模型；rects_json/multi_anchor_json 解析后经 zod 校验（损坏数据当场暴露而非静默吞掉） */
function toAnnotation(row: AnnotationRow): Annotation {
  const parsed: unknown = JSON.parse(row.rects_json)
  const multiAnchor = multiAnchorOf(row.multi_anchor_json)
  return {
    id: row.id,
    paperId: row.paper_id,
    page: row.page,
    kind: row.kind,
    color: row.color,
    quoteText: row.quote_text,
    prefixText: row.prefix_text,
    suffixText: row.suffix_text,
    startOffset: row.start_offset,
    endOffset: row.end_offset,
    rects: annotationRectSchema.array().parse(parsed),
    comment: row.comment,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(multiAnchor === undefined ? {} : { multiAnchor })
  }
}

export function createAnnotationsRepo(db: SqliteDb): AnnotationsRepo {
  // 全部语句工厂期一次性预编译；SELECT 用显式列名（002 迁移加列不受影响）
  const stmtInsert = db.prepare(`
    INSERT INTO annotations (
      id, paper_id, page, kind, color, quote_text, prefix_text, suffix_text,
      start_offset, end_offset, rects_json, sort_key, comment, multi_anchor_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const stmtGetById = db.prepare(`
    SELECT id, paper_id, page, kind, color, quote_text, prefix_text, suffix_text,
           start_offset, end_offset, rects_json, sort_key, comment, multi_anchor_json, created_at, updated_at
    FROM annotations WHERE id = ?
  `)
  const stmtGetByIdOnly = db.prepare(`
    SELECT id, paper_id, page, kind, color, quote_text, prefix_text, suffix_text,
           start_offset, end_offset, rects_json, sort_key, comment, multi_anchor_json,
           created_at, updated_at
    FROM annotations WHERE id = ?
  `)
  // 写列收窄：锚字段不经本入口修改（载荷与库内行是否一致由上游条件写裁决）
  const stmtUpdate = db.prepare(`
    UPDATE annotations SET comment = ?, color = ?, updated_at = ? WHERE id = ?
  `)
  const stmtDelete = db.prepare('DELETE FROM annotations WHERE id = ?')
  const stmtListByPaper = db.prepare(`
    SELECT id, paper_id, page, kind, color, quote_text, prefix_text, suffix_text,
           start_offset, end_offset, rects_json, sort_key, comment, multi_anchor_json, created_at, updated_at
    FROM annotations WHERE paper_id = ? ORDER BY page, sort_key
  `)
  const stmtCountByPaper = db.prepare(
    'SELECT COUNT(*) AS n FROM annotations WHERE paper_id = ?'
  )
  // FTS 路径（external content 表，rowid 关联源表；quote/comment 由触发器同步）
  const stmtSearchFtsAll = db.prepare(`
    SELECT a.id, a.paper_id, a.page, a.kind, a.color, a.quote_text, a.prefix_text, a.suffix_text,
           a.start_offset, a.end_offset, a.rects_json, a.sort_key, a.comment, a.multi_anchor_json,
           a.created_at, a.updated_at
    FROM annotations_fts JOIN annotations a ON a.rowid = annotations_fts.rowid
    WHERE annotations_fts MATCH ? ORDER BY a.page, a.sort_key
  `)
  const stmtSearchFtsPaper = db.prepare(`
    SELECT a.id, a.paper_id, a.page, a.kind, a.color, a.quote_text, a.prefix_text, a.suffix_text,
           a.start_offset, a.end_offset, a.rects_json, a.sort_key, a.comment, a.multi_anchor_json,
           a.created_at, a.updated_at
    FROM annotations_fts JOIN annotations a ON a.rowid = annotations_fts.rowid
    WHERE annotations_fts MATCH ? AND a.paper_id = ? ORDER BY a.page, a.sort_key
  `)
  // LIKE 兜底（短查询走源表 quote_text/comment 子串匹配）
  const stmtSearchLikeAll = db.prepare(`
    SELECT id, paper_id, page, kind, color, quote_text, prefix_text, suffix_text,
           start_offset, end_offset, rects_json, sort_key, comment, multi_anchor_json, created_at, updated_at
    FROM annotations
    WHERE quote_text LIKE ? ESCAPE '\\' OR comment LIKE ? ESCAPE '\\'
    ORDER BY page, sort_key
  `)
  const stmtSearchLikePaper = db.prepare(`
    SELECT id, paper_id, page, kind, color, quote_text, prefix_text, suffix_text,
           start_offset, end_offset, rects_json, sort_key, comment, multi_anchor_json, created_at, updated_at
    FROM annotations
    WHERE (quote_text LIKE ? ESCAPE '\\' OR comment LIKE ? ESCAPE '\\') AND paper_id = ?
    ORDER BY page, sort_key
  `)

  return {
    findById(id) {
      const row = stmtGetByIdOnly.get(id) as AnnotationRow | undefined
      return row === undefined ? null : toAnnotation(row)
    },
    insert(paperId, input) {
      const id = crypto.randomUUID()
      const now = new Date().toISOString()
      stmtInsert.run(
        id,
        paperId,
        input.page,
        input.kind,
        input.color,
        input.quoteText,
        input.prefixText,
        input.suffixText,
        input.startOffset,
        input.endOffset,
        JSON.stringify(input.rects),
        buildSortKey(input.page, input.startOffset),
        input.comment,
        anchorColumn(input.multiAnchor),
        now,
        now
      )
      return {
        id,
        paperId,
        page: input.page,
        kind: input.kind,
        color: input.color,
        quoteText: input.quoteText,
        prefixText: input.prefixText,
        suffixText: input.suffixText,
        startOffset: input.startOffset,
        endOffset: input.endOffset,
        rects: input.rects.map((r) => ({ ...r })),
        comment: input.comment,
        createdAt: now,
        updatedAt: now,
        // 与 rects 同口径：回显不与调用方输入共享可变分段
        ...(input.multiAnchor === undefined ? {} : { multiAnchor: structuredClone(input.multiAnchor) })
      }
    },

    update(annotation) {
      const result = stmtUpdate.run(
        annotation.comment,
        annotation.color,
        annotation.updatedAt,
        annotation.id
      )
      if (result.changes === 0) return null
      const row = stmtGetById.get(annotation.id) as AnnotationRow | undefined
      return row === undefined ? null : toAnnotation(row)
    },

    delete(id) {
      return stmtDelete.run(id).changes > 0
    },

    listByPaper(paperId) {
      return (stmtListByPaper.all(paperId) as AnnotationRow[]).map(toAnnotation)
    },

    search(paperId, q) {
      const trimmed = q.trim()
      if (trimmed === '') return []
      if (trimmed.length >= 3) {
        const match = escapeFtsQuery(trimmed)
        const rows =
          paperId === null
            ? (stmtSearchFtsAll.all(match) as AnnotationRow[])
            : (stmtSearchFtsPaper.all(match, paperId) as AnnotationRow[])
        return rows.map(toAnnotation)
      }
      const pattern = `%${escapeLike(trimmed)}%`
      const rows =
        paperId === null
          ? (stmtSearchLikeAll.all(pattern, pattern) as AnnotationRow[])
          : (stmtSearchLikePaper.all(pattern, pattern, paperId) as AnnotationRow[])
      return rows.map(toAnnotation)
    },

    countByPaper(paperId) {
      const row = stmtCountByPaper.get(paperId) as { n: number }
      return row.n
    }
  }
}

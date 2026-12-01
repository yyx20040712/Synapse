/**
 * W7a 删除足迹 repo（F-UNDOHIST-02）：删除事务内第一条 DELETE 前的按根实读
 * （计划 Q3 表逐根），供 history-delete-boundary 转不可变实体键。只在隔离
 * 课题历史构建装配（bootstrap 组合根——常规根零创建零 prepare）。静态预编译
 * +参数绑定（repo 纪律）；本 repo 不入 Repos 受锁字面量（隔离专用，工厂由
 * bootstrap 直用）；边读取按单个将删节点绑定（from/to 任一端），去重与键
 * 构造归边界件。SELECT 显式列（防形状漂移）。
 */
import type { SqliteDb } from '../connection'

/** 篇根实读行（根必须实在——NOT_FOUND 不生成计划）。 */
export interface DeletePaperRootRow {
  id: string
  sha256: string
  fileRef: string
}

/** paper_tags 二元挂接行（篇删按 paper 取、夹删按 tag 取实际挂接）。 */
export interface DeletePaperTagRow {
  paperId: string
  tagId: string
}

/** 边行（edgeId 去重与有序 pair 的实读源）。 */
export interface DeleteEdgeRow {
  id: string
  fromNode: string
  toNode: string
}

export interface HistoryDeleteFootprintRepo {
  paperRoot(paperId: string): DeletePaperRootRow | null
  folderRoot(folderId: string): { id: string } | null
  nodeIdsByPaper(paperId: string): string[]
  annotationIdsByPaper(paperId: string): string[]
  noteIdsByPaper(paperId: string): string[]
  paperTagRowsByPaper(paperId: string): DeletePaperTagRow[]
  /** 夹内文献 id 清单（逐篇复用 P 路的遍历源）。 */
  paperIdsByFolder(folderId: string): string[]
  /** 按夹取全部图节点——含 paper_id IS NULL 的主题节点（单按篇会漏）。 */
  nodeIdsByFolder(folderId: string): string[]
  floatingNoteIdsByFolder(folderId: string): string[]
  /** 夹属标签定义行（DDL tags.folder_id CASCADE——夹删随灭）。 */
  tagIdsByFolder(folderId: string): string[]
  /** 所删 tag 的实际挂接（含潜在异篇挂接——异篇不当删键，键构造归边界件）。 */
  paperTagRowsByTag(tagId: string): DeletePaperTagRow[]
  /** keyed 色行名 meta 行存在性（存在才登记 graph-meta 键）。 */
  graphMetaRowExists(key: string): boolean
  /** 触及节点的边（两端任一命中——对端存活与否由边界件不放进删键）。 */
  edgesTouchingNode(nodeId: string): DeleteEdgeRow[]
}

export function createHistoryDeleteFootprintRepo(db: SqliteDb): HistoryDeleteFootprintRepo {
  const paperRootStmt = db.prepare('SELECT id, sha256, file_ref FROM papers WHERE id = ?')
  const folderRootStmt = db.prepare('SELECT id FROM collections WHERE id = ?')
  const nodesByPaperStmt = db.prepare('SELECT id FROM lineage_nodes WHERE paper_id = ?')
  const annotationsByPaperStmt = db.prepare('SELECT id FROM annotations WHERE paper_id = ?')
  const notesByPaperStmt = db.prepare('SELECT id FROM notes WHERE paper_id = ?')
  const paperTagsByPaperStmt = db.prepare('SELECT paper_id, tag_id FROM paper_tags WHERE paper_id = ?')
  const paperIdsByFolderStmt = db.prepare('SELECT id FROM papers WHERE folder_id = ?')
  const nodesByFolderStmt = db.prepare('SELECT id FROM lineage_nodes WHERE folder_id = ?')
  const floatingByFolderStmt = db.prepare('SELECT id FROM floating_notes WHERE folder_id = ?')
  const tagsByFolderStmt = db.prepare('SELECT id FROM tags WHERE folder_id = ?')
  const paperTagsByTagStmt = db.prepare('SELECT paper_id, tag_id FROM paper_tags WHERE tag_id = ?')
  const graphMetaExistsStmt = db.prepare('SELECT 1 AS one FROM lineage_graph_meta WHERE key = ? LIMIT 1')
  const edgesByNodeStmt = db.prepare(
    'SELECT id, from_node, to_node FROM lineage_edges WHERE from_node = ? OR to_node = ?'
  )
  const ids = (rows: unknown): string[] => (rows as Array<{ id: string }>).map((row) => row.id)
  return {
    paperRoot(paperId) {
      const row = paperRootStmt.get(paperId) as
        | { id: string; sha256: string; file_ref: string }
        | undefined
      return row === undefined ? null : { id: row.id, sha256: row.sha256, fileRef: row.file_ref }
    },
    folderRoot(folderId) {
      const row = folderRootStmt.get(folderId) as { id: string } | undefined
      return row === undefined ? null : { id: row.id }
    },
    nodeIdsByPaper(paperId) {
      return ids(nodesByPaperStmt.all(paperId))
    },
    annotationIdsByPaper(paperId) {
      return ids(annotationsByPaperStmt.all(paperId))
    },
    noteIdsByPaper(paperId) {
      return ids(notesByPaperStmt.all(paperId))
    },
    paperTagRowsByPaper(paperId) {
      return (paperTagsByPaperStmt.all(paperId) as Array<{ paper_id: string; tag_id: string }>).map(
        (row) => ({ paperId: row.paper_id, tagId: row.tag_id })
      )
    },
    paperIdsByFolder(folderId) {
      return ids(paperIdsByFolderStmt.all(folderId))
    },
    nodeIdsByFolder(folderId) {
      return ids(nodesByFolderStmt.all(folderId))
    },
    floatingNoteIdsByFolder(folderId) {
      return ids(floatingByFolderStmt.all(folderId))
    },
    tagIdsByFolder(folderId) {
      return ids(tagsByFolderStmt.all(folderId))
    },
    paperTagRowsByTag(tagId) {
      return (paperTagsByTagStmt.all(tagId) as Array<{ paper_id: string; tag_id: string }>).map(
        (row) => ({ paperId: row.paper_id, tagId: row.tag_id })
      )
    },
    graphMetaRowExists(key) {
      return graphMetaExistsStmt.get(key) !== undefined
    },
    edgesTouchingNode(nodeId) {
      return (edgesByNodeStmt.all(nodeId, nodeId) as Array<{ id: string; from_node: string; to_node: string }>).map(
        (row) => ({ id: row.id, fromNode: row.from_node, toNode: row.to_node })
      )
    }
  }
}

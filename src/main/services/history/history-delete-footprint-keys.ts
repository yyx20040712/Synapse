/**
 * W7a 删除足迹键构建（F-UNDOHIST-02；history-delete-boundary 的纯函数半件，
 * 拆件不删注释——行数预算靠拆件达成）。把删除事务内的实读行转不可变
 * entityDeps 键：篇 P 路与夹 F 路逐根展开（计划 Q3 表），键一律 entityKeySetId
 * 去重保序；边=以真实将删节点集合查 lineage_edges，去重 edgeId、登记有序
 * pair，不把存活对端放进删键。纯读转换，不开事务、不做写判定。
 */
import {
  edgePairKey,
  entityKeySetId,
  paperTagKey,
  singleKindKey,
  type TopicEntityKey
} from '../../../shared/history/topic-entity-deps'
import type { HistoryDeleteFootprintRepo } from '../../db/repos/history-delete-footprint.repo'
import { lineTypeNamesKey } from '../../db/repos/lineage.repo'

/** 键数组与键对象逐层冻结（提交后只执行无失败安装）。 */
export function freezeKeys(keys: TopicEntityKey[]): readonly TopicEntityKey[] {
  for (const key of keys) Object.freeze(key)
  return Object.freeze(keys)
}

/** 按 entityKeySetId 去重的收集器（保序——同键只登记一次）。 */
function keyCollector() {
  const keys: TopicEntityKey[] = []
  const seen = new Set<string>()
  return {
    push(key: TopicEntityKey): void {
      const id = entityKeySetId(key)
      if (seen.has(id)) return
      seen.add(id)
      keys.push(key)
    },
    keys
  }
}

/** 边足迹：以真实将删节点集合查边——去重 edgeId、登记有序 pair；不把存活
 *  对端放进删键（对端节点键只来自各自的删除路）。已撤出库的边无行——合成
 *  历史单元按其声明的 node/edge-pair 键与 N 相交照样命中（清除侧语义）。 */
function collectEdges(repo: HistoryDeleteFootprintRepo, doomedNodes: ReadonlySet<string>, push: (key: TopicEntityKey) => void): void {
  const seenEdges = new Set<string>()
  for (const nodeId of doomedNodes) {
    for (const edge of repo.edgesTouchingNode(nodeId)) {
      if (seenEdges.has(edge.id)) continue
      seenEdges.add(edge.id)
      push(singleKindKey('edge', edge.id))
      push(edgePairKey(edge.fromNode, edge.toNode))
    }
  }
}

/** 篇 P 路（夹删逐篇复用）：paper+节点+批注（comment 同 id）+笔记+实际挂接；
 *  命中的节点计入将删集合（边的查询输入）。不把同夹其他篇或图 F 放进 P 的
 *  删键。 */
function collectPaperKeys(repo: HistoryDeleteFootprintRepo, paperId: string, doomedNodes: Set<string>, push: (key: TopicEntityKey) => void): void {
  push(singleKindKey('paper', paperId))
  for (const id of repo.nodeIdsByPaper(paperId)) {
    push(singleKindKey('node', id))
    doomedNodes.add(id)
  }
  for (const id of repo.annotationIdsByPaper(paperId)) {
    push(singleKindKey('annotation', id))
    push(singleKindKey('comment', id))
  }
  for (const id of repo.noteIdsByPaper(paperId)) push(singleKindKey('note', id))
  for (const row of repo.paperTagRowsByPaper(paperId)) push(paperTagKey(row.paperId, row.tagId))
}

/** 夹 F 路：folder+graph(F)→逐篇 P 路→按 folder_id 取全部节点（含
 *  paper_id IS NULL 的主题节点——单按篇会漏）→悬浮笔记→夹属标签定义（真删
 *  非 tags 全库清空）→所删 tag 的实际挂接（含潜在异篇挂接，不把该篇当删键）
 *  →存在的 lineTypeNamesKey(F) meta→边。 */
function collectFolderKeys(repo: HistoryDeleteFootprintRepo, folderId: string): TopicEntityKey[] {
  const collector = keyCollector()
  const push = (key: TopicEntityKey): void => collector.push(key)
  const doomedNodes = new Set<string>()
  push(singleKindKey('folder', folderId))
  push(singleKindKey('graph', folderId))
  for (const paperId of repo.paperIdsByFolder(folderId)) collectPaperKeys(repo, paperId, doomedNodes, push)
  for (const id of repo.nodeIdsByFolder(folderId)) {
    push(singleKindKey('node', id))
    doomedNodes.add(id)
  }
  for (const id of repo.floatingNoteIdsByFolder(folderId)) push(singleKindKey('floating-note', id))
  for (const tagId of repo.tagIdsByFolder(folderId)) {
    push(singleKindKey('tag', tagId))
    for (const row of repo.paperTagRowsByTag(tagId)) push(paperTagKey(row.paperId, row.tagId))
  }
  const metaKey = lineTypeNamesKey(folderId)
  if (repo.graphMetaRowExists(metaKey)) push(singleKindKey('graph-meta', metaKey))
  collectEdges(repo, doomedNodes, push)
  return collector.keys
}

/** 篇删冻结键（删除事务内第一条 DELETE 前调用——根必须实在由调用方先行
 *  paperRoot 核验）。 */
export function paperDeleteKeys(repo: HistoryDeleteFootprintRepo, paperId: string): readonly TopicEntityKey[] {
  const doomedNodes = new Set<string>()
  const collector = keyCollector()
  collectPaperKeys(repo, paperId, doomedNodes, (key) => collector.push(key))
  collectEdges(repo, doomedNodes, (key) => collector.push(key))
  return collector.keys
}

/** 夹删冻结键（同上——folderRoot 核验由调用方先行）。 */
export function folderDeleteKeys(repo: HistoryDeleteFootprintRepo, folderId: string): readonly TopicEntityKey[] {
  return collectFolderKeys(repo, folderId)
}

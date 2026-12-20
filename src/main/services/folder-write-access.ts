import type { Repos } from '../db/repos'
import { MAIN_GRAPH_ID } from '../../shared/models/lineage'
import type { FolderContext } from '../../shared/history/folder-context'
import type { ActiveFolderScope } from './history/active-folder-scope'
import { DomainError } from './shared/domain-error'

/**
 * [T6.3] 普通写在主端接纳时按已安装范围核实际归属。目标不在当前范围一律既有
 * NOT_FOUND（未安装/过期的范围同义）：图写队列按系统型失败保留队首重试，不走
 * INV-84 CONFLICT 丢弃；合法领域 CONFLICT（边守卫、标签占用等）与 GHOST_FOLDER
 * 仍由原服务发出。全局历史 requireCurrent/select 原样复用不改——跨等待写（增强、
 * 导入、快照）用闭包固定原来源复核。缺行删除幂等：先实读，缺行仅核已安装身份
 * 即交原幂等方法；现存他夹行不放开。原夹确已消失时残稿/同队色行可改存主图
 * （改存保护旁夹同 ID 行），同夹保存仍先遇 GHOST_FOLDER 询问。
 */
export function createFolderWriteAccess(scope: ActiveFolderScope, repos: Repos) {
  const graph = repos.lineageHistory

  /** 目标不在当前范围（NOT_FOUND——写队列保留队首，重新选择后重试） */
  const notInScope = (message: string): DomainError => new DomainError('NOT_FOUND', message)

  // 缺行仍由原业务入口判定（含幂等删除）。存在但属旁夹的行不能交给写入方。
  function check(folderId: string, owner: string | null | undefined): void {
    if (owner != null && owner !== folderId) {
      throw notInScope('写入对象不在当前文件夹，请重新选择')
    }
  }

  /** 已安装范围：未安装/过期的 CONFLICT 折叠为 NOT_FOUND（历史面原判据不动） */
  function installed(): FolderContext {
    try {
      return scope.installedSource()
    } catch (e) {
      if (e instanceof DomainError && e.code === 'CONFLICT') {
        throw notInScope('写入对象不在当前文件夹，请先核实当前文件夹')
      }
      throw e
    }
  }

  /** 已安装且来源夹在场（实存行写与等待前固定来源用）。来源夹已消失=NOT_FOUND */
  function current(): FolderContext {
    const source = installed()
    if (!repos.folders.findById(source.folderId)) throw notInScope('来源文件夹已不存在')
    return source
  }

  function paper(paperId: string): void {
    check(current().folderId, repos.papers.folderIdOf(paperId))
  }

  /**
   * [T6.4 去重] reader 普通总评/标注条件写的篇归属核：reader-write-guard 已以
   * 一次 folderIdOf 判过缺篇并给出实夹，这里只核已安装范围、来源夹在场并比对
   * 归属，不再实读。库域（library/papers/folders）仍走 paper。
   */
  function paperFolder(folderId: string): void {
    check(current().folderId, folderId)
  }

  function attachment(tagFolder: string | undefined, paperId: string): void {
    const { folderId } = current()
    check(folderId, tagFolder)
    check(folderId, repos.papers.folderIdOf(paperId))
  }

  type NodeRow = NonNullable<ReturnType<typeof graph.getNode>>

  /** 实存节点行核对（含带篇端点归属——图写核边两端与同图宿主） */
  function checkNodeRow(folderId: string, row: NodeRow): void {
    check(folderId, row.folderId)
    if (row.paperId !== null) check(folderId, repos.papers.folderIdOf(row.paperId))
  }

  /** 边端点核对：缺行放行（新端点由边守卫先核存在），实存行核归属 */
  function checkNode(folderId: string, id: string): void {
    const row = graph.getNode(id)
    if (row !== null) checkNodeRow(folderId, row)
  }

  /** removeNode/patchNode：先实读——缺行仅核已安装身份交原幂等方法，现存行核归属 */
  function nodeRemove(id: string): void {
    const row = graph.getNode(id)
    if (!row) {
      installed()
      return
    }
    checkNodeRow(current().folderId, row)
  }

  /** upsert/remove 边：旧边核两端归属、新端点核本夹；removeEdge 缺边仅核已安装身份 */
  function edge(id: string | undefined, from?: string, to?: string): void {
    const old = id === undefined ? null : graph.getEdge(id)
    if (old === null && from === undefined) {
      installed()
      return
    }
    const { folderId } = current()
    const endpoints = new Set(old ? [old.fromNode, old.toNode] : [])
    if (from !== undefined && to !== undefined) endpoints.add(from).add(to)
    for (const nodeId of endpoints) checkNode(folderId, nodeId)
  }

  /** removeNote：先实读——缺行仅核已安装身份；现存行核归属（不放开现存他夹删除） */
  function noteRemove(id: string): void {
    const row = graph.getFloatingNote(id)
    if (!row) {
      installed()
      return
    }
    check(current().folderId, row.folderId)
  }

  function saveNote(target: string, id?: string): void {
    const { folderId } = installed()
    // 同夹保存由悬浮笔记服务核实目标，只有跨夹改存才另查原夹是否消失。
    if (target === MAIN_GRAPH_ID && folderId !== target && !repos.folders.findById(folderId)) {
      // 原夹确已消失：残稿改存主图（GHOST_FOLDER 询问 remap）。同 ID 行属现存
      // 旁夹=拒；属原夹（行已随级联消失）或不在=放行
      const row = id === undefined ? null : graph.getFloatingNote(id)
      if (row !== null && row.folderId !== folderId) check(MAIN_GRAPH_ID, row.folderId)
      return
    }
    check(folderId, target)
    if (id !== undefined) check(target, graph.getFloatingNote(id)?.folderId)
  }

  function lineNames(target: string): void {
    const { folderId } = installed()
    // 原夹确已消失：同队色行随改存挂主图（'__main__' 播种行恒在场）；其余目标
    // 按已安装范围核且须实存
    if (target === MAIN_GRAPH_ID && !repos.folders.findById(folderId)) return
    check(folderId, target)
    if (target !== MAIN_GRAPH_ID && !repos.folders.findById(target)) throw notInScope('目标文件夹已不存在')
  }

  /** [T6.3] 主端等待前固定已安装原来源与合法根落点；返回闭包在有效回执、扫描、
   *  写事务前复核原身份（requireCurrent 原判据），不在等待结束后重抓新身份。
   *  根落点实核（跨夹合法目标只核在场不核归属）；子夹集合随扫描产物合法。 */
  function beginImport(target?: string): () => void {
    const source = current()
    const root = target ?? source.folderId
    const rootOk = (): void => {
      if (root !== source.folderId && !repos.folders.findById(root)) {
        throw notInScope('目标文件夹已不存在')
      }
    }
    rootOk()
    return () => {
      scope.requireCurrent(source)
      rootOk()
    }
  }

  return {
    paper,
    paperFolder,
    attachment,
    detach(tagId: string, paperId: string) {
      attachment(repos.tags.findById(tagId)?.folderId, paperId)
    },
    folder(id: string) { check(current().folderId, id) },
    node: nodeRemove,
    edge,
    note: noteRemove,
    saveNote,
    lineNames,
    beginImport,
    beginEnrichment(id: string) {
      const source = current()
      check(source.folderId, repos.papers.folderIdOf(id))
      return () => {
        scope.requireCurrent(source)
        check(source.folderId, repos.papers.folderIdOf(id))
      }
    }
  }
}

export type FolderWriteAccess = ReturnType<typeof createFolderWriteAccess>

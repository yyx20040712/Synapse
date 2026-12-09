/**
 * [W10-SG] lineage-star-projection —— 图卡/侧板接收投影（星标协议读端之二，与库端
 * SL 互不 import、语义同构但绑图身份；w10-impl-plan §3 SG）。订阅 S0 按键通知：
 * 1. 跨页投影——库发起（origin=library）的 settled(confirmed)/adopted 命中「已有
 *    entry」内相符 paperId 的节点仅更新 isStarred（挂起图与侧板 SideCapRow 同一节点
 *    数据面）；未建图不 ensure（星标不建图/不后台强取——只遍历现有会话）；lineage
 *    起源的乐观/回滚/核实已由 S0 来源面（lineage-paper-star 按原 entry 准入）承担，
 *    本件不重复应用。绑定原 entry/代际：intent 时捕获 (entry,nodeId,身份戳) 对，落
 *    值前经唯一准入 admitWriteback 复核——换代/删除后旧回执丢回写、不触碰新 entry；
 *    写经 registry.writeEntry 单一写路径（nodes-only patch——H/R/Q/U/editRevision/
 *    needsReload 不动=无全图刷新）。
 * 2. 读合并水位——graph 读起步（loader issue）捕获 graphStarWatermark；交付
 *    （applyKeyed 身份准入后）只对「起步后被写命中」键改写 isStarred（在途无核实值
 *    保节点现显值，其余字段照原读门采用）。记录按课题会话隔离（首见新 workspace 清
 *    旧键与身份对）。安装点=lineage.store 模块装配（可卸读端：撤 install+loader 两
 *    处接缝=SG 整体退役）。
 */
import { subscribePaperStarWrites, type PaperStarWriteEvent } from '../../shared/paper-star-write'
import { currentReaderHistoryWorkspaceId } from '../../shared/history/reader-history-backend'
import type { LineageRegistry, SessionEntry } from './lineage-session-registry'
import { admitWriteback, captureStamp, targetOf, type SessionStamp } from './lineage-writeback-admission'
import type { LineageNode } from '@shared/models/lineage'

/** 每键星标写记录：seq=本窗全局写序（水位判据）；starred=已核实值（undefined=在途未落定） */
type StarNote = { seq: number; workspace: string; starred?: boolean }

/** intent 时捕获的身份对（entry＋相符节点 id＋发起时身份戳——落值前经 admitWriteback 复核） */
type StarPair = { entry: SessionEntry; nodeIds: string[]; stamp: SessionStamp }

let writeSeq = 0
let activeWs = ''
const notes = new Map<string, StarNote>()
const pairs = new Map<string, StarPair[]>()

/** 记一笔本窗星标写（新课题会话首事件=清旧键记录与身份对：随会话生命周期释放） */
function noteKey(workspace: string, paperId: string, starred?: boolean): void {
  if (workspace !== activeWs) {
    notes.clear()
    pairs.clear()
    activeWs = workspace
  }
  writeSeq += 1
  notes.set(paperId, { seq: writeSeq, workspace, starred })
}

/** 读起步水位（loader issue 捕获——读撞在途写不能靠身份键单独过关的判据基线） */
export function graphStarWatermark(): number {
  return writeSeq
}

/** 读交付合并（loader applyKeyed 准入后调用——绑定原 entry/代际）：只对起步后被本窗
 *  星标写命中的键改写 isStarred（值=已核实投影；在途键保节点现显值——乐观值不被旧
 *  读盖回），其余字段不动 */
export function mergeGraphStarProjection(nodes: LineageNode[], watermark: number, current: LineageNode[]): LineageNode[] {
  const ws = currentReaderHistoryWorkspaceId()
  return nodes.map((n) => {
    if (n.paperId === null) return n
    const note = notes.get(n.paperId)
    if (note === undefined || note.seq <= watermark) return n
    if (ws !== '' && note.workspace !== ws) return n
    const starred = note.starred ?? current.find((c) => c.id === n.id)?.isStarred
    if (starred === undefined || starred === n.isStarred) return n
    return { ...n, isStarred: starred }
  })
}

/** 捕获现有会话内相符 paperId 的身份对（只遍历已注册会话——未建图不 ensure 不强取） */
function capturePairs(reg: Pick<LineageRegistry, 'sessions' | 'isAlive'>, paperId: string): StarPair[] {
  const out: StarPair[] = []
  for (const entry of reg.sessions()) {
    if (!reg.isAlive(entry)) continue
    const nodeIds = entry.data.nodes.filter((n) => n.paperId === paperId).map((n) => n.id)
    if (nodeIds.length === 0) continue
    out.push({ entry, nodeIds, stamp: captureStamp(entry.data) })
  }
  return out
}

/** 按身份对落值：admitWriteback 复核（换代/删除=丢回写）；nodes-only patch 仅改相符
 *  节点 isStarred（同值已显=零写——不产生无意义重渲染） */
function applyPairs(reg: Pick<LineageRegistry, 'isAlive' | 'writeEntry'>, list: StarPair[], starred: boolean): void {
  for (const p of list) {
    if (!admitWriteback(targetOf(p.entry.data, reg.isAlive(p.entry)), p.stamp)) continue
    if (p.entry.data.nodes.every((n) => !p.nodeIds.includes(n.id) || n.isStarred === starred)) continue
    reg.writeEntry(p.entry, {
      nodes: p.entry.data.nodes.map((n) => (p.nodeIds.includes(n.id) ? { ...n, isStarred: starred } : n))
    })
  }
}

/** 采用值解析：adopted=批末核实权威值（无 origin——两向写相交的批末统一采用）；
 *  settled 仅 origin=library 的 confirmed（lineage 起源由 S0 来源面承担，不重复
 *  应用）；rolled-back/dropped/unverified 不落值 */
function adoptedValue(e: PaperStarWriteEvent): boolean | undefined {
  if (e.kind === 'adopted') return e.starred
  return e.kind === 'settled' && e.outcome === 'confirmed' && e.origin === 'library' ? e.starred : undefined
}

/** 安装图侧接收器（SG 读端，返回退订）：intent 记水位并捕获身份对；confirmed(library)/
 *  adopted 记核实值并按身份对就地更新节点。registry 窄口由装配方注入（本簇回边仅类型
 *  ——免运行时模块环，沿 DragBridge 注入先例） */
export function installLineageStarProjection(reg: Pick<LineageRegistry, 'sessions' | 'isAlive' | 'writeEntry'>): () => void {
  return subscribePaperStarWrites((e) => {
    if (e.kind === 'intent') {
      noteKey(e.workspace, e.paperId)
      pairs.set(e.paperId, capturePairs(reg, e.paperId))
      return
    }
    const starred = adoptedValue(e)
    if (starred === undefined) return
    noteKey(e.workspace, e.paperId, starred)
    const list = pairs.get(e.paperId)
    if (list !== undefined) applyPairs(reg, list, starred)
  })
}

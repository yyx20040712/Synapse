/**
 * [W10-SL] library-star-projection —— 库行/菜单接收投影（星标协议读端之一，与图端
 * SG 互不 import；w10-impl-plan §3 SL）。订阅 S0 按键通知（shared/paper-star-write），
 * 承担两件事：
 * 1. settled(confirmed)/adopted 命中已加载库行→就地 patchPaperStarred（跨页投影：图发起
 *    origin=lineage 的结算同样命中；行不在场=patch 零操作——不在结果中的键不新建行，
 *    筛掉/删掉/换课题同 id 不补行不写错对象）。rolled-back/dropped 不落值：前者原显示已由
 *    S0 来源面恢复、后者=旧 r 或键失效（S0 合同），二者 DB/显示真值都不由本件采用；
 *    unverified（核实读失败）不确认猜值。
 * 2. 读合并水位：每键记录本窗最近星标写（writeSeq 全局单调）。library.store.load 读起步
 *    捕获 starWatermark，交付时只对「起步后被写命中」的键改写 isStarred——读撞在途写不能
 *    靠 loadSeq 单独过关（§2 普通列表/graph 读行）；在途无核实值（intent）保当前行显示，
 *    其余字段照常采用，不丢弃整份读、不复活被过滤论文。记录按课题会话隔离：事件流首次见
 *    新 workspace 即清旧键记录（记录随会话生命周期释放），合并侧再按 workspace 门禁。
 * 安装点=library.store 模块装配（可卸读端：撤 install 调用+load 合并两处=SL 整体退役）。
 */
import { subscribePaperStarWrites } from '../../shared/paper-star-write'
import { currentReaderHistoryWorkspaceId } from '../../shared/history/reader-history-backend'
import type { PaperSummary } from '@shared/models/paper'

/** 每键星标写记录：seq=本窗全局写序（水位判据）；starred=已核实值（undefined=在途未落定） */
interface StarNote {
  seq: number
  workspace: string
  starred?: boolean
}

let writeSeq = 0
let activeWs = ''
const notes = new Map<string, StarNote>()

/** 记一笔本窗星标写（新课题会话首事件=清旧键记录：记录随会话生命周期释放） */
function noteKey(workspace: string, paperId: string, starred?: boolean): void {
  if (workspace !== activeWs) {
    notes.clear()
    activeWs = workspace
  }
  writeSeq += 1
  notes.set(paperId, { seq: writeSeq, workspace, starred })
}

/** 读起步水位（library.store.load 读起步捕获——读撞在途写的判据基线） */
export function starWatermark(): number {
  return writeSeq
}

/** 读交付合并：只对起步后被本窗星标写命中的键改写 isStarred（值=已核实投影；在途键保
 *  当前行显示——乐观值不被旧读盖回），其余字段照常采用；记录属他课题会话不采用 */
export function mergeStarProjection(
  items: PaperSummary[],
  watermark: number,
  current: PaperSummary[]
): PaperSummary[] {
  const ws = currentReaderHistoryWorkspaceId()
  return items.map((item) => {
    const note = notes.get(item.id)
    if (note === undefined || note.seq <= watermark) return item
    if (ws !== '' && note.workspace !== ws) return item
    const starred = note.starred ?? current.find((p) => p.id === item.id)?.isStarred ?? item.isStarred
    return starred === item.isStarred ? item : { ...item, isStarred: starred }
  })
}

/** 安装接收器（SL 读端，返回退订）：intent 记水位、confirmed/adopted 记核实值并就地
 *  更新已加载行；patch 只重映射现有行（不在行中的键零操作=不补行） */
export function installLibraryStarProjection(patch: (paperId: string, starred: boolean) => void): () => void {
  return subscribePaperStarWrites((e) => {
    if (e.kind === 'intent') {
      noteKey(e.workspace, e.paperId)
      return
    }
    const starred =
      e.kind === 'adopted' ? e.starred : e.kind === 'settled' && e.outcome === 'confirmed' ? e.starred : undefined
    if (starred === undefined) return
    noteKey(e.workspace, e.paperId, starred)
    patch(e.paperId, starred)
  })
}

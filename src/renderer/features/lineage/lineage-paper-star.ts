/**
 * [W10-S0] lineage-paper-star —— 图入口星标命令域件（自 lineage.store 迁出：
 * store 300 行预算不再内联第二职责；timeline-interactions/SideCapRow→
 * LineagePage→lineage.store.toggleNodeStar 原调用链与签名不变，本件=原 entry
 * 捕获、乐观翻转与 toast 的实现单点，IPC 派发/结算收口=shared/paper-star-write）。
 *
 * ── 行为层 ──
 * - 星标=非撤销维度：不 editUnit/不入队（乐观翻转→papers.setStarred 明确设值；
 *   失败回滚+toast——toast 面=toast-store 原面，每来源保留原错误提示）
 * - 闭包寻址发起时所属的会话＋捕获身份戳（captureStamp——回炉 W-B2·R-W5 原语义）：
 *   失败回滚与批末核实采用经脉络域唯一准入函数 admitWriteback（§2.6 #43）——
 *   回执到达时会话已被替换/换代则丢弃，不写该键下的新会话
 */
import { showToast } from '../../shared/ui/toast-store'
import { submitPaperStarIntent } from '../../shared/paper-star-write'
import { lineageRegistry } from './lineage-session-registry'
import { admitWriteback, captureStamp, targetOf } from './lineage-writeback-admission'

/** 图入口星标载荷（节点快照——调用面 Timeline/Panel 判 paperId，store 不做节点查表） */
export interface LineageStarTarget {
  id: string
  paperId: string
  isStarred?: boolean
}

export async function toggleLineagePaperStar(target: LineageStarTarget): Promise<void> {
  const entry = lineageRegistry.ensure(lineageRegistry.activeFolder())
  const stamp = captureStamp(entry.data)
  const nodeId = target.id
  const displayed = (): boolean | undefined =>
    lineageRegistry.isAlive(entry) ? entry.data.nodes.find((n) => n.id === nodeId)?.isStarred : undefined
  const flipNode = (starred: boolean | undefined): void =>
    lineageRegistry.writeEntry(entry, {
      nodes: entry.data.nodes.map((n) => (n.id === nodeId ? { ...n, isStarred: starred } : n))
    })
  await submitPaperStarIntent({
    paperId: target.paperId,
    requested: target.isStarred !== true,
    prev: displayed() ?? target.isStarred,
    source: {
      id: `lineage:${entry.key}:${nodeId}`,
      origin: 'lineage',
      displayed,
      admits: () => admitWriteback(targetOf(entry.data, lineageRegistry.isAlive(entry)), stamp),
      apply: flipNode,
      notifyFailure: (message) => showToast(message, 'error')
    },
    flip: flipNode
  })
}

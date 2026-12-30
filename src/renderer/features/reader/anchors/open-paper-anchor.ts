// b3: P7-H
/**
 * open-paper-anchor —— 总线打开请求的消费侧定路由（LG-04 接缝落地）。
 *
 * 接缝双向锚定声明（跨视图锚递达，主控裁决路径 A）：本行+LineageSidePanel 头注
 * +open-paper-bus 头注——OPEN_PAPER_EVENT detail 增可选 anchor 字段（bus 载荷
 * 扩），本模块是阅读器侧唯一消费点。
 * - 带原文锚 → locateAnchor（INV-20 单入口：等就绪、三层降级、exact 层
 *   data-annotation-id 闪烁及页级/篇级降级提示都归它）。
 * - 无 anchor → 只消费通知。T6.2 的核准提交段已同步准备实例，并且负责报告
 *   打开失败（INV-02）。惰性挂载可能晚于首次失败，不能把挂载当作显式重试。
 *
 * [F-UIRES-03 B2] 侧板片段回查不再发 AI 面板信号（INV-105）；标注高亮走
 * noteHighlight，它是呈现信号而不是另一套定位算法。
 * [F-LOCATE-01] 将 annotationId 透传至 target 顶层供 exact 层滚动、闪烁；
 * 缺席时只完成页级停驻。W8/S4 的 startOffset 仍随原锚传递。
 * 多段标注：anchor.multiAnchor 随锚对象原样交给 locateAnchor，本处不拆不抄；
 * 逐段原位核对、无 ID 只到页的规则都在 locateAnchor。
 */
import { locateAnchor, type LocateResult } from './anchor-locate'
import { openFormulaEntry } from './formula-entry'
import { paperApproval, type OpenPaperRequest } from '../../../shared/open-paper-bus'

/** 显式 null 是篇级定位，和未附锚的普通打开不同。 */
export function openFromBus(req: OpenPaperRequest): Promise<LocateResult> | undefined {
  const { paperId, anchor } = req
  if (anchor === undefined) return
  // 定位服务和公式选择按同一请求对象复核原批准，不重复发起导航。
  const current = paperApproval(req)
  const locate = () => locateAnchor({
    paperId, anchor,
    ...(current ? { current } : {}),
    ...(anchor === null ? {} : { annotationId: anchor.annotationId })
  })
  if (req.formulaTarget) return current && openFormulaEntry(req, locate, current)
  return locate()
}

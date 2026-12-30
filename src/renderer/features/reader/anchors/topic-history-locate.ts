/**
 * W8/S4：课题历史成功结算后的 reader 定位（提交以后只读 UI 效果——失败、目标
 * 消失、DOM 未挂或三层降级不回滚状态、不重做 SQL、不延迟连续确认、不再变更
 * 版本；导航异常不得冒充写失败）。触发单点=reader 共享执行体的提交后成功通知
 * （等待者不各自 locate）；载荷按计划 Q4 双向表从验证过的 apply/冻结 selected
 * 提取：paperId=unit.scopeId[0]（单项并核 row.paperId 一致），anchor(row)=quote
 * 三元组+0 基页（不加一）+startOffset。跨页呈现：reader 视图已挂直接 locateAnchor
 * 一次；未挂沿 requestOpenPaperAnchored 落地消费——仍只 locate 一次，不一边发
 * 总线一边自行调用。W2 撤新增取删前锚、不传 annotationId（不闪已删 rect）；
 * 重做重建传新行 id；无锚但篇可信传 anchor:null（篇级定位）。
 * 多段标注：锚随行带上 multiAnchor（与行同名字段，原样透传），删前行同样带各段；
 * 逐段原位核对、无 ID 只到页不闪的规则在 locateAnchor。
 */
import { locateAnchor } from './anchor-locate'
import { isReaderPageMounted } from '../view/reader-page-presence'
import { requestOpenPaperAnchored, type OpenPaperAnchor } from '../../../shared/open-paper-bus'
import { quoteAnchorOf } from '../../../shared/annotation-anchor-payload'
import { readerAnnotationDeleteChangeSchema } from '@shared/history/reader-topic-contract'
import { useReaderStore } from '../state/reader.store'
import type { Annotation } from '@shared/models/annotation'
import type { TopicHistoryUnit } from '@shared/history/topic-contract'
import type { TopicHistoryReverseApply } from '../../../shared/history/topic-reader-reverse-result'

/** 定位目标（anchor 形状=总线 OpenPaperAnchor——含 annotationId/startOffset）。 */
export interface TopicHistoryLocateTarget {
  paperId: string
  anchor: OpenPaperAnchor | null
}

/** Q4 锚行提取（0 基页码不加一；startOffset 原样保留；引文部分与各段取 quoteAnchorOf）。 */
function anchorOf(row: Annotation): OpenPaperAnchor {
  return { ...quoteAnchorOf(row), startOffset: row.startOffset }
}

/**
 * Q4 双向表→定位目标（不导航；返回 null=零定位：scope 非单项、行与篇不一致、
 * 上下文不允许显示）。upsert 行=既有判读验证过的权威行（重做重建=新 UUID 行、
 * W4 撤/重=before/after 行、W9③ 撤独立删除=重建实回显行）——传其现 id；
 * remove=撤销删除（W2）或重做独立删除（W9③）实际批注——锚取**本方向删前行**
 * （W2=create 单元 inverse.undo 的冻结删前行；W9③=删除单元 forward 的重建回
 * 显行），annotationId 不传（不闪已删 rect）。
 */
export function readerHistoryLocateTarget(
  apply: TopicHistoryReverseApply,
  selected: TopicHistoryUnit
): TopicHistoryLocateTarget | null {
  const paperId = selected.scopeId[0]
  if (selected.scopeId.length !== 1 || typeof paperId !== 'string' || paperId === '') return null
  if (apply.type === 'none') return null
  // W9①：总评按原篇篇级定位（anchor:null——不捏造批注锚，不塞批注身份）
  if (apply.type === 'note') {
    if (apply.note.paperId !== paperId) return null
    return { paperId, anchor: null }
  }
  if (apply.type === 'upsert') {
    const row = apply.annotation
    if (row.paperId !== paperId) return null
    return { paperId, anchor: { ...anchorOf(row), annotationId: row.id } }
  }
  // W9③ 重做独立删除：锚取 forward（=严格期望的最新重建行，即本方向删前行）
  if (selected.command === 'annotation-delete') {
    const deleted = readerAnnotationDeleteChangeSchema.safeParse(selected.forward)
    if (!deleted.success || deleted.data.paperId !== paperId) return { paperId, anchor: null }
    return { paperId, anchor: anchorOf(deleted.data.annotation) }
  }
  const deleted = readerAnnotationDeleteChangeSchema.safeParse(selected.inverse.undo)
  if (!deleted.success || deleted.data.paperId !== paperId) return { paperId, anchor: null }
  return { paperId, anchor: anchorOf(deleted.data.annotation) }
}

/**
 * 提交后定位的唯一派发口（执行体成功通知调用；一次执行至多一次）。reader 已挂
 * =locateAnchor 直接一次；未挂=总线请求（App 切视图→ReaderPage 落地消费→仍只
 * locate 一次）。定位是 void 的只读 UI 效果：结果层（exact/page/paper）不反改
 * 业务，也不向调用方冒充写失败。
 * [T6.2] 历史不重开已关闭实例：未挂分支先核实例仍在场且可定位（已关/关闭中/
 * error 实例不得借定位重开——零请求零广播）；在场实例沿核准链落地（请求端经
 * 统一进入判定，签自身 folderId 作目标提示）。
 */
export function dispatchReaderHistoryLocate(target: TopicHistoryLocateTarget): void {
  if (isReaderPageMounted()) {
    void locateAnchor({
      paperId: target.paperId,
      anchor: target.anchor,
      ...(target.anchor === null ? {} : { annotationId: target.anchor.annotationId })
    })
    return
  }
  const tab = useReaderStore.getState().tabs[target.paperId]
  if (tab === undefined) return // 已关实例：不重开（结算已由执行体完成）
  if (tab.closing !== undefined && tab.closing.phase !== 'none') return // 关闭中：不借定位重开
  if (tab.status === 'error') return // error 实例：不借定位重开
  requestOpenPaperAnchored({ paperId: target.paperId, anchor: target.anchor })
}

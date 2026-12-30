/**
 * annotation-anchor-payload —— 标注行到跳转锚载荷的投影。
 *
 * 图侧片段、研究面板片段和课题历史都把一条标注行交给 locateAnchor 回原文。锚的
 * 引文部分只在这里构造一次：引文三元组与 0 基页码；行带 multiAnchor（同栏多段
 * 标注）时原样随锚，调用方不逐字段重抄，也不另造一份各段。startOffset 与
 * annotationId 表达的是各入口自己的语义，由调用方补上。
 */
import type { Annotation } from '@shared/models/annotation'
import type { OpenPaperAnchor, OpenPaperRequest } from './open-paper-bus'

/** 图侧上抛的页码允许为空，进入总线时归一成可选字段。总评没有原文锚。 */
export interface FragmentJump extends Omit<OpenPaperRequest, 'anchor'> {
  anchor?: (Omit<OpenPaperAnchor, 'anchorPage'> & { anchorPage: number | null }) | null
}

/** 行 → 锚的引文部分：quoteText、prefixText、suffixText、anchorPage，多段行带 multiAnchor。 */
export function quoteAnchorOf(row: Annotation): OpenPaperAnchor & { anchorPage: number } {
  return {
    quoteText: row.quoteText,
    prefixText: row.prefixText,
    suffixText: row.suffixText,
    anchorPage: row.page,
    ...(row.multiAnchor === undefined ? {} : { multiAnchor: row.multiAnchor })
  }
}

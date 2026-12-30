/**
 * 标注（Annotation）模型 —— 位置采用 W3C Web Annotation Data Model 思路。
 * 同栏间断选文和跨栏选文用 multiAnchor 按阅读顺序保存原段；没有该字段的行仍按连续引文定位。
 *
 * 定位三要素（重开文档后高亮必须回到原位的依据）：
 * - quote/prefix/suffix：文本引文定位器（textQuote），排版变化也能恢复
 * - startOffset/endOffset：文本层偏移定位器（textPosition，页内序）
 * - rects：归一化矩形（0..1，相对页高宽），负责视觉渲染
 * - sortKey：文档序排序键（格式 "页码:序号"，同页多标注稳定排序）
 */
import { z } from 'zod'
import { ANNOTATION_COLORS } from '../constants'

export const annotationKindSchema = z.enum(['highlight', 'underline', 'note'])
export type AnnotationKind = z.infer<typeof annotationKindSchema>

export const annotationColorSchema = z.enum(ANNOTATION_COLORS)
export type AnnotationColor = z.infer<typeof annotationColorSchema>

export const annotationRectSchema = z
  .object({
    page: z.number().int().min(0),
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    w: z.number().min(0).max(1),
    h: z.number().min(0).max(1)
  })
  .strict()
export type AnnotationRect = z.infer<typeof annotationRectSchema>

const partSchema = z.strictObject({
  startOffset: z.number().int().min(0),
  endOffset: z.number().int().min(0),
  quoteText: z.string().min(1),
  prefixText: z.string(),
  suffixText: z.string()
}).refine(part => part.endOffset - part.startOffset === part.quoteText.length, '原段长度与引文不符')

/** 同栏相邻的 UTF-16 半开区间应已合并。只有右栏首段可以不接续前段的页内偏移。 */
function inColumnOrder(parts: z.infer<typeof partSchema>[], columnBreak?: number): boolean {
  return parts.every((part, i) => i === 0 || i === columnBreak || parts[i - 1]!.endOffset < part.startOffset)
}

const singleColumnAnchor = z.strictObject({
  version: z.literal(1),
  parts: z.array(partSchema).min(2)
}).refine(({ parts }) => inColumnOrder(parts), '各段须按页内偏移排列且有间隔')

const crossColumnAnchor = z.strictObject({
  version: z.literal(2),
  columnBreak: z.number().int().positive(),
  parts: z.array(partSchema.refine(part => part.quoteText.trim().length > 0, '原段须有正文')).min(2)
}).refine(({ parts, columnBreak }) => {
  if (columnBreak >= parts.length || !inColumnOrder(parts, columnBreak)) return false
  // 逐行交错时，跨栏重叠可能发生在不相邻的两段。只排序副本，不改变引文顺序。
  const byOffset = [...parts].sort((a, b) => a.startOffset - b.startOffset)
  return byOffset.every((part, i) => i === 0 || byOffset[i - 1]!.endOffset <= part.startOffset)
}, '两栏须各有原段，栏内递增且有间隔，跨栏不得重叠')

export const multiAnchorSchema = z.discriminatedUnion('version', [singleColumnAnchor, crossColumnAnchor])
export type MultiAnchor = z.infer<typeof multiAnchorSchema>

const annotationRow = z
  .object({
    id: z.string().min(1),
    paperId: z.string().min(1),
    page: z.number().int().min(0),
    kind: annotationKindSchema,
    color: annotationColorSchema,
    quoteText: z.string(),
    prefixText: z.string(),
    suffixText: z.string(),
    startOffset: z.number().int().min(0),
    endOffset: z.number().int().min(0),
    rects: z.array(annotationRectSchema),
    comment: z.string(),
    createdAt: z.string(),
    updatedAt: z.string(),
    multiAnchor: multiAnchorSchema.optional()
  })
  .strict()

/** 新建标注输入（id/paperId/时间戳由 repo 生成；paperId 是 insert 的独立参数） */
const inputRow = annotationRow.omit({ id: true, paperId: true, createdAt: true, updatedAt: true })

/** 顶层引文供复制、检索和显示；其余定位字段只记首段，不用包围区间冒充连续选文。 */
function matchesParts(row: z.infer<typeof inputRow>): boolean {
  if (!row.multiAnchor) return true
  const { parts } = row.multiAnchor
  const first = parts[0]
  return first !== undefined && row.startOffset === first.startOffset && row.endOffset === first.endOffset &&
    row.prefixText === first.prefixText && row.suffixText === first.suffixText &&
    row.quoteText === parts.map(part => part.quoteText).join('') && row.rects.length > 0 &&
    row.rects.every(rect => rect.page === row.page && rect.w > 0 && rect.h > 0)
}

export const annotationSchema = annotationRow.refine(matchesParts, '分段标注与原文或页码不符')
export type Annotation = z.infer<typeof annotationSchema>
export const annotationInputSchema = inputRow.refine(matchesParts, '分段标注与原文或页码不符')
export type AnnotationInput = z.infer<typeof annotationInputSchema>

export function sameMultiAnchor(a: MultiAnchor | undefined, b: MultiAnchor | undefined): boolean {
  if (a === b) return true
  if (!a || !b || a.version !== b.version || a.parts.length !== b.parts.length) return false
  if (a.version === 2 && b.version === 2 && a.columnBreak !== b.columnBreak) return false
  return a.parts.every((part, i) => {
    const other = b.parts[i]!
    return part.startOffset === other.startOffset && part.endOffset === other.endOffset &&
      part.quoteText === other.quoteText && part.prefixText === other.prefixText && part.suffixText === other.suffixText
  })
}

/** 批注写前核对和图侧投影用同一组不可变字段；不依赖跨进程对象的键顺序。 */
export function sameAnnotationOrigin(a: Annotation, b: Annotation): boolean {
  return a.id === b.id && a.paperId === b.paperId && a.createdAt === b.createdAt && a.kind === b.kind &&
    a.page === b.page && a.quoteText === b.quoteText && a.prefixText === b.prefixText &&
    a.suffixText === b.suffixText && a.startOffset === b.startOffset && a.endOffset === b.endOffset &&
    sameMultiAnchor(a.multiAnchor, b.multiAnchor) && a.rects.length === b.rects.length && a.rects.every((r, i) => {
      const other = b.rects[i]!
      return r.page === other.page && r.x === other.x && r.y === other.y && r.w === other.w && r.h === other.h
    })
}

/** 两层历史都重建一条记录；重建后的行与历史快照不共享可变的矩形和分段。 */
export function annotationInputOf(row: Annotation): AnnotationInput {
  const { id: _id, paperId: _paper, createdAt: _created, updatedAt: _updated, ...input } = row
  return structuredClone(input)
}

/**
 * FragmentNotesList —— 片段层列表（α 双层的片段面，纯展示+回调）。
 *
 * 排序=sortByDocumentOrder（C-01 单源——INV-24 消费方）；每条=kind 色点+
 * 引文摘要+批注摘要+1 基页码；UI04 回查→onLocate(annotation.id)（定位语义归
 * C-05 锚点定位服务，本组件只上抛）；highlightAnnotationId 条目高亮+经
 * scrollIntoNearestScroller('nearest') 滚入片段列表可见区（标注单击反向同步的
 * 消费面，C-05 信号位驱动）。
 */
import { useEffect, useMemo, useRef } from 'react'
import { FragmentEntry, FragmentList } from '../../../shared/FragmentEntry'
import type { AnnotationFormulaTarget } from '../../../shared/note-formula'
import type { Annotation } from '@shared/models/annotation'
import { sortByDocumentOrder } from '@shared/annotation-order'
import { COLOR_SWATCH } from '../anchors/annotation-style'
import { scrollIntoNearestScroller } from '../state/scroll-converge'

export function FragmentNotesList(props: {
  annotations: Annotation[]
  onLocate(annotationId: string): void
  onEditFormula?(target: AnnotationFormulaTarget): void
  highlightAnnotationId?: string | null
  highlightSeq?: number
}): JSX.Element {
  const { annotations, onLocate, highlightAnnotationId, highlightSeq } = props
  const sorted = useMemo(() => sortByDocumentOrder(annotations), [annotations])
  const highlightRef = useRef<HTMLLIElement | null>(null)

  // 高亮条目滚入可见区：只滚最近的滚动容器、只移刚好可见的距离，已完整可见或已覆盖
  // 整个可见区不写（INV-34）；不走原生 scrollIntoView（它连带滚外层滚动面）。仅随
  // (highlightAnnotationId, highlightSeq) 信号对变化触发——同 ID 新 seq（再次单击
  // 同一标注）重滚；sorted/annotations 新引用不重滚，防干扰用户滚动。seq 只承担
  // 重发触发，不参与目标判断（旧调用只传 ID 仍按 ID 滚动）。
  useEffect(() => {
    if (highlightAnnotationId != null && highlightRef.current !== null) {
      scrollIntoNearestScroller(highlightRef.current, 'nearest')
    }
  }, [highlightAnnotationId, highlightSeq])

  if (sorted.length === 0) {
    return (
      <p className="p-2 text-xs" style={{ color: 'var(--text-dim)' }}>
        在正文中划选即可添加片段笔记
      </p>
    )
  }

  return (
    <FragmentList testId="fragment-list">
      {sorted.map((a) => {
        const highlighted = a.id === highlightAnnotationId
        return (
          <FragmentEntry
            key={a.id} annotation={a} color={COLOR_SWATCH[a.color]}
            itemRef={highlighted ? highlightRef : undefined} highlighted={highlighted}
            style={{
              borderColor: highlighted ? 'var(--accent)' : 'var(--border)',
              background: highlighted ? 'var(--accent-soft)' : 'transparent'
            }}
            onLocate={row => onLocate(row.id)} onEditFormula={props.onEditFormula}
          />
        )
      })}
    </FragmentList>
  )
}

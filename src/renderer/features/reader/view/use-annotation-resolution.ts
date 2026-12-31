import { useEffect, useState } from 'react'
import type { Annotation } from '@shared/models/annotation'
import { bandsNearRects, normalizedLineHeight, type ResolvedAnnotation, type RowBand } from '../anchors/annotation-resolve'
import { resolveAnnotationRectsLayered } from '../anchors/annotation-resolve-layered'
import type { ColumnOrigin } from '../anchors/annotation-column-target'
import { usePageItemsStore } from '../anchors/page-items.store'
import { annotationCopyText } from '../interact/annotation-copy-text'
import { PAGE_TEXT_READY, readSelectionPage } from '../interact/selection-page-context'
import { useReaderStore } from '../state/reader.store'

/** 重锚后的显示矩形（id → { rects, bands }；缺项回退存量 rects） */
type ResolvedRects = Record<string, ResolvedAnnotation & { column?: ColumnOrigin }>

export function useAnnotationResolution(annotations: Annotation[], page: number, pageRoot: HTMLElement | null) {
  const [resolved, setResolved] = useState<ResolvedRects>({})
  // [F-A4 b①] 挂 B 行高感知 lineH（textLayer span 字号中位数/textLayer 盒高；量测退化 undefined=旧行为）
  const [lineH, setLineH] = useState<number | undefined>(undefined)
  // [F-A5 b] 存量回退 band：重锚失败条目（S3b/S6）的 rects 经 bandsNearRects 单源
  const [fallbackBands, setFallbackBands] = useState<RowBand[]>([])
  // [F-A8 门2 CR1] 页项 store 订阅（pages[page+1] 条目变化→resolve 重调度——
  // store 晚于 textLayer 就绪竞态由订阅兜底；CR3 键=当前渲染页，文档切换=clear
  // 重填；缺席归一 null——编排器 S0 判定口径）
  const pageEntry = usePageItemsStore((s) => s.pages[page + 1]) ?? null
  // ReaderPageView 按实例重挂文档子树。晚到的帧不能借用后来激活的签。
  const [instanceId] = useState(() => {
    const state = useReaderStore.getState()
    return state.tabs[state.activeId ?? '']?.instanceId
  })

  // 文本层就绪后重锚 [F-A8 门2]：三层编排（项几何→DOM→存量——layered 域；仅显示不回写）
  useEffect(() => {
    if (pageRoot === null) return
    const textLayer = pageRoot.querySelector<HTMLElement>('.textLayer')
    if (textLayer === null) return
    // [P4b②] 版本 2 一并进入三层编排（layered 内部分流分栏分支）；存量回退带
    // 的推导面仍限同栏行——跨栏行回退①用矩形自身四边，不走共享带（P4b①），
    // 也不能参与其他标注的回退带推导。
    const pageRows = annotations.filter(a => a.page === page)
    const singleColumn = pageRows.filter(a => a.multiAnchor?.version !== 2)
    const columns = pageRows.filter(a => a.multiAnchor?.version === 2)
    let frame: number | undefined
    const resolve = (): void => {
      frame = undefined
      const ready = columns.length > 0 && pageEntry !== null && readSelectionPage(textLayer)?.entry === pageEntry
      const rows = ready ? pageRows : singleColumn
      const next: ResolvedRects = rows.length === 0
        ? {}
        : resolveAnnotationRectsLayered({ textLayer, annotations: rows, page, entry: pageEntry })
      if (ready) {
        for (const row of columns) {
          const item = next[row.id]
          if (item?.source === 'item' && item.bound?.length) {
            item.column = { instanceId, pageRoot, textLayer, entry: pageEntry, row }
          }
        }
      }
      setResolved(next)
      setLineH(normalizedLineHeight(textLayer))
      const failed = singleColumn.filter((a) => next[a.id] === undefined && a.rects.length > 0)
      setFallbackBands(failed.length > 0 ? bandsNearRects(textLayer, failed.flatMap((a) => a.rects)) : [])
    }
    // 文本层 span 逐个入 DOM（pdf.js render() 异步）：rAF 合并成每帧一次
    const schedule = (): void => {
      frame ??= requestAnimationFrame(resolve)
    }
    resolve()
    const observer = new MutationObserver(schedule)
    observer.observe(textLayer, { childList: true, subtree: true })
    if (columns.length > 0) textLayer.addEventListener(PAGE_TEXT_READY, schedule)
    return () => {
      textLayer.removeEventListener(PAGE_TEXT_READY, schedule)
      observer.disconnect()
      if (frame !== undefined) cancelAnimationFrame(frame)
    }
  }, [annotations, page, pageRoot, pageEntry, instanceId])

  // 菜单打开后页面可能重绘。点击时只读本次挂载的当前页，不缓存排版后的引文。
  function textForCopy(row: Annotation): string {
    const state = useReaderStore.getState()
    if (!instanceId || state.activeId !== row.paperId || state.tabs[row.paperId]?.instanceId !== instanceId ||
        row.page !== page || !pageRoot || !pageEntry) return row.quoteText
    const layer = pageRoot.querySelector<HTMLElement>('.textLayer')
    const current = layer && readSelectionPage(layer)
    if (!current || current.pageNo !== page || current.entry !== pageEntry) return row.quoteText
    return annotationCopyText(current.layer, row)
  }

  return { resolved, lineH, fallbackBands, pageEntry, textForCopy }
}

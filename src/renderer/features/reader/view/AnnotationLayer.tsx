/**
 * [SR-RDR-06] AnnotationLayer —— 标注渲染与命中（工单：done / weak，依赖 annotation-anchor+anchor-serialize）
 *
 * ── 行为层 ──
 * - 按当前页过滤标注：rects 归一化坐标 → 绝对定位色块（颜色由 kind+color 决定；
 *   整层容器 mix-blend-mode:var(--annotation-blend)——两主题均 multiply；
 *   色块位于 canvas 上，PDF 自绘不透明背景不再遮死标注；
 *   下划线为收边后底缘 2px 实条，每行一条——rectStyle 已迁 annotation-style
 *   （F-11 顶/底收边修标注下偏；F-A4 b② 行盒自适应 band——重锚字形带在场
 *   时顶贴字形顶缘底贴底缘）；DOM 回退层行级合并=annotation-anchor.mergeLineRects
 *   （[F-A8 门2] 适用面收缩 INV-47）；
 *   单段与版本 1 的 DOM 和存量回退读时经 annotation-merge.mergeRects 归并（F-A1 挂 B，INV-E——
 *   F-A4 b① 注入行高和可用页盒比例；库数据零迁移）。项几何已在计算时
 *   按方向决定是否归并，旋转文字不可在视图中再按水平行合并。
 * - 打开文档/翻页时三层编排重锚（[F-A8 门2] 项几何主链→DOM 回退→存量兜底
 *   ——annotation-resolve-layered 域；仅显示不回写库；MutationObserver+rAF 合并）
 *   同栏多段标注只在各段都能在原偏移处核对出原引文与上下文时按段重画；
 *   任一段失配就显示存量矩形，不按拼接后的引文另找位置。
 *   [P4b] 跨栏存量矩形按阅读顺序直接显示，不进同栏重锚、归并或共享带匹配。
 *   [P4b②] 版本 2 进入三层编排后的分栏分支：逐段核文、两组各一次项核心、
 *   逐组校准绑定（selection-column-geometry）——完整才按 BoundRect 重画（与
 *   自绘灰块同基准的绑定与横向钳制）；任一段失配或任一组缺可靠材料仍走①
 *   存量回退（矩形自身四边，不拿部分几何保存）。
 * - 弹层块职责归 AnnotationPopups.tsx（四选项菜单+AnnotationEditor 编辑 JSX
 *   与 saveComment/copyQuote/deleteAnnotation 动作函数；menu/editing/busy
 *   状态归属本层不变——经 props 收值+set 函数回写；[F-SPLIT-01] 自本件拆出
 *   2026-09-05）：复制引文→剪贴板+失败 toast；删除→直接提交（R13）；添加笔记→
 *   批注编辑（保存 api.reader.updateAnnotation）；点击他条标注=切目标不残留
 *   双弹层；成功后经 reader.store 同步本地数组并回调 onChanged
 * - sortKey 由仓储层生成（"页码:页内序号"），渲染按 props 顺序即可
 *
 * ── 接口层 ──
 * - export function AnnotationLayer(props: { annotations: Annotation[];
 *     page: number; pageRoot: HTMLElement | null; onChanged(): void }): JSX.Element | null
 *
 * ── 架构层 ──
 * - 重锚根是页根内 .textLayer 容器（与 SelectionLayer 同口径）；annotation-anchor
 *   是唯一 DOM 遍历点；api 调用+store 三方法同步随弹层动作归 AnnotationPopups
 *   （[F-SPLIT-01] 随迁），AnnotationEditor 纯展示
 * - 色块层 pointer-events:none 仅矩形可命中——点击标注即开菜单；矩形上方能否
 *   发起文本重选由选择模式条件化（F-A3/INV-42，F-A2 根治）：常规=v1 约束
 *   保持（从矩形外起选）；选择模式=rect 穿透（拖选可在标注块上发起；rectStyle
 *   零改——覆盖在消费方）+进入即关已开弹层（S1/S5，paint 前收起；切回不恢复）
 *
 * ── 生命周期层 ── / ── 文化层 ──
 * - e2e：tests/e2e/reader-text.spec.ts 后半（选中→高亮→重开仍在原位）
 */
import { useLayoutEffect, useState, type CSSProperties } from 'react'
import { sameMultiAnchor, type Annotation } from '@shared/models/annotation'
import { matchBand } from '../anchors/annotation-resolve'
import { columnStartRef } from '../anchors/annotation-column-target'
import { useAnnotationResolution } from './use-annotation-resolution'
import { mergeRects } from '../anchors/annotation-merge'
import { rectStyle, boundRectStyle } from '../anchors/annotation-style'
import { PAGE_LAYER_Z } from '../state/page-layer-z'
import { useReaderStore } from '../state/reader.store'
import { flushAnnotationDraft, hasAnnotationDraft } from '../interact/annotation-draft-registry'
import { currentReaderAuthorityEpoch } from '../../../shared/history/reader-history-backend'
import { AnnotationPopups, type PopupTarget } from './AnnotationPopups'
import { takeFormulaEntry, useFormulaEntry } from '../anchors/formula-entry'

export function AnnotationLayer(props: {
  annotations: Annotation[]
  page: number
  pageRoot: HTMLElement | null
  onChanged: () => void
}): JSX.Element | null {
  const { annotations, page, pageRoot, onChanged } = props
  const { resolved, lineH, fallbackBands, pageEntry, textForCopy } = useAnnotationResolution(annotations, page, pageRoot)
  const [menu, setMenu] = useState<PopupTarget | null>(null)
  const [editing, setEditing] = useState<PopupTarget | null>(null)
  const [busy, setBusy] = useState(false)
  // F-A3（INV-42）：选择模式自订阅（per-tab，SelectionLayer color 先例；props 零变）
  const selectionMode = useReaderStore((s) => s.tabs[s.activeId ?? '']?.selectionMode ?? false)
  const authorityEpoch = currentReaderAuthorityEpoch()
  // 进入选择模式：关已开菜单/编辑器（S1/S5；useLayoutEffect=paint 前收起，票面 §4）
  useLayoutEffect(() => {
    if (selectionMode) { setMenu(null); setEditing(null) }
  }, [selectionMode])

  /** 权威目标必须在同一渲染边界交给弹层；先重锚后重挂，否则同键更新保留旧控制器初值。 */
  const reanchorPopup = (target: PopupTarget | null): PopupTarget | null => {
    if (target === null) return null
    const latest = annotations.find((a) => a.id === target.annotation.id)
    if (latest === undefined) return hasAnnotationDraft(target.annotation.id) ? target : null
    return latest === target.annotation ? target : { annotation: latest, rect: target.rect }
  }
  const currentMenu = reanchorPopup(menu)
  const currentEditing = reanchorPopup(editing)
  if (currentMenu !== menu) setMenu(currentMenu)
  if (currentEditing !== editing) setEditing(currentEditing)

  const pageAnnotations = annotations.filter((a) => a.page === page)
  function displayOf(a: Annotation) {
    const current = resolved[a.id]
    if (a.multiAnchor?.version === 2) {
      // [P4b②] 分栏重锚完整（两组每段有效几何、锚可构造）才按绑定矩形显示；
      // 否则①存量回退：矩形自身四边，不进同栏重锚、归并或共享带匹配（P4b① 语义零变）
      const column = current?.column
      if (column && column.pageRoot === pageRoot && column.entry === pageEntry &&
        column.row.paperId === a.paperId && column.row.page === page && sameMultiAnchor(column.row.multiAnchor, a.multiAnchor)) {
        return { rects: current.rects, bound: current.bound, bands: undefined, source: current.source, column }
      }
      return { rects: a.rects, bound: undefined, bands: 'rect' as const, source: undefined }
    }
    const rects = current?.source === 'item' ? current.rects : mergeRects(
      current?.rects ?? a.rects, lineH, pageEntry ? pageEntry.box.h / pageEntry.box.w : 1
    )
    return { rects, bound: undefined, bands: current?.bands ?? fallbackBands, source: current?.source }
  }

  // [F-VISFB-12] 菜单与公式编辑切换目标时都按旧标注交稿，不等回执才切换。
  function leaveOther(id: string): void {
    if (currentEditing && currentEditing.annotation.id !== id) void flushAnnotationDraft(currentEditing.annotation.id)
  }

  const choice = useFormulaEntry('annotation', page)
  useLayoutEffect(() => {
    // 同页上一笔反向写可以晚于精确定位。等弹层可切换后才复核并领取，期间另选仍会取消。
    if (!choice || busy || !takeFormulaEntry(choice) || selectionMode || !pageRoot?.isConnected) return
    const target = choice.target
    if (target.kind !== 'annotation') return
    const a = pageAnnotations.find(row => row.id === target.annotationId && row.paperId === choice.request.paperId)
    if (!a || a.comment !== target.source) return
    const rect = displayOf(a).rects[0]
    if (!rect) return
    leaveOther(a.id)
    setMenu(null)
    setEditing({ annotation: a, rect, formulaTarget: target })
  })

  // 本次挂载已将范围交给输入框；同一弹层因权威重读重挂时不得恢复它。
  useLayoutEffect(() => {
    if (currentEditing?.formulaTarget) setEditing({ annotation: currentEditing.annotation, rect: currentEditing.rect })
  }, [currentEditing])

  return (
    <>
      <div
        data-testid="annotation-layer"
        className="absolute inset-0"
        style={{ zIndex: PAGE_LAYER_Z.colorBlocks, pointerEvents: 'none', mixBlendMode: 'var(--annotation-blend)' as CSSProperties['mixBlendMode'] }}
      >
        {/* 色块位于 canvas 之上并按主题合成。项几何已经按书写方向归并，
            再按水平行处理会将竖向文字桥接。只有同栏的 DOM 和存量回退按 lineH 归并，
            重锚带优先，失败时使用同一 band 单源 fallbackBands。 */}
        {pageAnnotations.map((a) => {
          const { rects, bands, bound, source, column } = displayOf(a)
          const styleOf = (r: Annotation['rects'][number], i: number): CSSProperties => {
            // [P4b②] 绑定矩形：带+横向钳制与自绘灰块同基准（boundRectStyle——
            // 渲染映射，不二次匹配）；缺省仍走 matchBand/F-11 分数路径
            const b = bound?.[i]
            const style = b !== undefined
              ? boundRectStyle(a.kind, a.color, b)
              : rectStyle(a.kind, a.color, r, bands === 'rect' ? 'rect' : matchBand(bands, r))
            return selectionMode ? { ...style, pointerEvents: 'none' } : style
          }
          return rects.map((r, i) => (
            <div
              key={`${a.id}:${i}`}
              ref={i === 0 && column ? columnStartRef(column) : undefined}
              data-testid="annotation-rect"
              data-annotation-id={a.id}
              data-source={source}
              role="button"
              aria-label={`标注：${a.quoteText}`}
              title={a.comment !== '' ? a.comment : a.quoteText}
              className="absolute"
              style={styleOf(r, i)}
              onClick={() => {
                // 选择模式=穿透零副作用（pointerEvents:none+守卫兜一切点击——真鼠标同拦，C-2① 证）
                if (selectionMode) return
                // 点击他条=切目标（菜单接管收起编辑器）；反向同步侧栏高亮（C-05）
                useReaderStore.getState().notifyNoteHighlight(a.id)
                // [F-VISFB-12] 切目标先 flush（H6）：上一编辑目标的未落盘草稿
                // 经注册表句柄 fire-first 发起立存（不阻塞菜单即开——菜单开合
                // 即时反馈，写后台完成；失败由卸载注册表承接重挂载重试）
                leaveOther(a.id)
                setMenu({ annotation: a, rect: r })
                setEditing(null)
              }}
            />
          ))
        })}
      </div>
      <AnnotationPopups menu={currentMenu} editing={currentEditing} busy={busy} authorityEpoch={authorityEpoch}
        textForCopy={textForCopy} setMenu={setMenu} setEditing={setEditing} setBusy={setBusy} onChanged={onChanged} />
    </>
  )
}

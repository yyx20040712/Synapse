// b3: P7-F
/**
 * [SR-RDR-05] SelectionLayer —— 文本选择→定位器（工单：done / weak，依赖 anchor-serialize——F-ARCH4 拆件后经其间接消费 annotation-anchor）
 *
 * **F-02 四层多页化收口（动态锚定根；注册文件=anchor-locate.ts）**：锚定根=
 * 选区 anchorNode/focusNode 向上最近页盒（纯函数页盒遍历，selection-geometry），
 * 挂载盒≠选区所在页仍正确；选区态状态机：无选区→页内选区→工具条操作→清；
 * 跨页/跨出页盒→不创建+toast（mouseup 时刻，INV-02 禁静默；防抖路径静默防
 * 拖选中途刷屏）；选区所在页回收/文本层重建（zoom 同机制）→选区清→层与
 * 工具条收（防悬空锚）；页外选区静默收起。确认后冻结 pending.anchor 并落库
 * （保存页=0 基动态推导）→onSaved 刷新层；保存成功只清本次选区。[RW2] 同栏交错流的
 * 分段锚随 multiAnchor 走同一次写入（连续选文不带该字段）。隔离档保存流
 * （W2 冻结面+W4 失焦因果/RR4 回显语义）迁出至 selection-isolation-save.ts
 * （组件 ≤250 行预算，注释随代码迁移）。
 *
 * **F-A4 划选视觉=自绘并集层（ADR-0019 R1 修订——取代历史原生路线，
 * 修订依据=票面 §0a 用户根治令）**：SelectionPaint（selection-paint.tsx，
 * portal 进选区所在页盒，z3 灰 0.20——标注色块层位于 canvas 之上、经
 * --annotation-blend 主题混合〔ADR-0019 R4〕）渲染 evaluate 管线归并产物（与保存 rects 同源，所见即所存）；::
 * selection 转 transparent（text-layer.css）。层随**选区**真清除而消失
 * （INV-37 修订：Escape 只清 pending/工具条）。工具条定位 [c 面]：视口差值
 * ÷有效 zoom 归一到挂载盒本地+滚动容器可视区夹取+选区近顶下翻转
 * （selection-geometry 纯函数——修 ui-scale≠1 双重放大+偏远缺陷）。层叠序
 * 完整推演见 selection-paint.tsx 头注。
 *
 * **F-A6-b2 rects 产链切换（R-迁移主链+DOM 量测回退双路结构）**：evaluate
 * 域整体拆 selection-evaluate.ts（组件 ≤250 行红线触发——票面预判条款）：
 * 项几何链为主（pdf-item-geometry——基线分组并块+归一化同盒 INV-37+
 * mergeRects 终裁；bands 同源派生 C5；通道=page-items.store 单源注册表、
 * zoom 现读/viewport 现构）。页项缺失、对账失败或计算异常时告警。只有普通
 * 连续原文可回退到 DOM 量测显示，不能保存；分段范围不画首尾包围框。G2 几何
 * 异常时抑制渲染，松手提示（INV-02）。pending.anchor.rects 与 paint 同源；
 * AnnotationLayer 重开时按保存的原段重新核实项几何（INV-58）。
 *
 * **F-A6-c D2 调度（rAF 对齐，P3 统一求解）**：首事件即排帧，帧内合并
 * （取代 D2a 5Hz 步进）。selection-result 从当前原段核实几何及保存资格。
 * 预览、200ms 停顿与 mouseup 分时使用同一结果。端点或来源变化即重新核实，
 * 跨页与几何异常的提示留给松手。四道守卫仍检查空选区、跨页、来源和零宽盒。
 * 见 ADR-0019、INV-37、58、142、170 和 selection-result.test.tsx。
 *
 * **F-A12 划选释放点浅探 affinity（事件层重定向）**：mouseup 真划选（位移≥3px
 * ——程序化零触）且释放点在 focus 行上方间隙、更近上一视觉行 → focus 经
 * release-affinity.releaseAffinity 重定向上一行行尾（锚定侧原样）后 evaluate.full
 * 同帧照常（G2 文本位下探——完整判据/时间线=release-affinity.ts 头注）。
 *
 * **F-VISFB-52 指针授权拖选（态空间/探针结论=selection-drag-controller.ts 头注）**：
 * mousedown 记锚块（[F-SELBLK-01] 起 authorizeBlockPoint——缝带/零块不启动）/
 * mousemove 只写 ref/selectionchange 门（自写回声抑制——canonical signature
 * 精确匹配）/mouseup enforce×2+endSession；visual 与 full 共读 window
 * selection（共用单源）。
 *
 * **F-VISFB-53 闪烁收口（闸①拆件前置）**：事件接线段（selectionchange/
 * mousedown/mouseup/keydown 四监听+evaluate/scheduler/dragCtl 组装）整体迁
 * selection-events.ts（wireSelectionEvents——249/250 行临界拆件，零行为变更）；
 * 本件保留组件状态、保存与渲染。selection-effective-range 统一有效端点，
 * selection-evaluate 按来源和端点复用已经画过的结果，防止落定时重复绘制。
 *
 * ── 接口层 ── / ── 架构层 ──
 * - props 形状不变=挂载位契约零改；closestPageRoot/pageIndexOf 经本文件再导出
 *   （实现在 selection-geometry）；锚定根=选区所在页盒内 .textLayer 动态获取；
 *   annotation-anchor 仍是唯一 DOM 遍历点；工具条/自绘层落点以页盒为参照系
 *
 * ── 生命周期层 ── / ── 文化层 ──
 * - mouseup 即时、防抖兜底（程序化选选不触发 mouseup）；翻页/换文献/卸载
 *   收起退订。测试：selection-layer/paint/item-chain.test+selection-layer-f52
 *   （F-VISFB-52 接线面）+selection-flicker.test（F-VISFB-53 闪烁收口面）。
 */
import { ANNOTATION_SAVE_FAILED } from '../reader-write-copy'
import { useEffect, useRef, useState } from 'react'
import type { Annotation, AnnotationInput, AnnotationKind } from '@shared/models/annotation'
import { ApiClientError } from '../../../api/client'
import { showToast } from '../../../shared/ui/Toast'
import type { PaintSelection, PendingSelection } from './selection-evaluate'
import { SelectionToolbar } from './SelectionToolbar'
import { SelectionPaint } from './selection-paint'
import { wireSelectionEvents, type SelectionEventsHandle } from './selection-events'
import { useReaderStore } from '../state/reader.store'
import { quitWriteBlocked } from '../../../app/quit-closing-gate'
import { tabWriteBlocked } from '../state/tab-closing-gate'
import { currentReaderHistoryWorkspaceId } from '../../../shared/history/reader-history-backend'
import type { PreparedTopicAnnotationCreate } from '../../../shared/history/topic-history-client'
import {
  releaseSelectionCreateRead,
  saveSelectionViaTopicHistory,
  selectionCreateAwaitingVerify,
  selectionCreateKey,
  SELECTION_CREATE_PENDING
} from './selection-isolation-save'

// 纯函数页盒遍历（F-02）在 selection-geometry.ts——F-A4 拆件，导出面经本文件再导出（票面 §2）
export { closestPageRoot, pageIndexOf } from './selection-geometry'

export function SelectionLayer(props: {
  pageRoot: HTMLElement | null
  paperId: string
  page: number
  onSaved: (a: Annotation) => void
}): JSX.Element | null {
  const { pageRoot, paperId, onSaved } = props
  const [pending, setPendingState] = useState<PendingSelection | null>(null)
  const [paint, setPaint] = useState<PaintSelection | null>(null)
  const [busy, setBusy] = useState(false)
  // [W4] 选区意图镜像（ref）：等待/准备/提交各检查点复核——取消或替换即失效
  const pendingRef = useRef<PendingSelection | null>(null)
  const setPending = (value: PendingSelection | null): void => {
    pendingRef.current = value
    setPendingState(value)
  }
  // per-tab 选择器（TABS-01）：active tab 颜色（无 tab 回退默认黄）
  const color = useReaderStore((s) => s.tabs[s.activeId ?? '']?.color ?? 'yellow')
  const setColor = useReaderStore((s) => s.setColor)
  const tabInstanceId = useReaderStore((s) => s.tabs[paperId]?.instanceId)
  // W2：仅结果未知时保留同一用户输入的冻结请求；终态后释放。
  const unknownCreate = useRef<{ key: string; prepared: PreparedTopicAnnotationCreate } | null>(null)
  const toolbarRef = useRef<HTMLDivElement | null>(null)
  // [F-VISFB-53] 事件接线域件句柄（save 侧失效口消费——闸①拆件后 effect 外可达）
  const eventsRef = useRef<SelectionEventsHandle | null>(null)

  useEffect(() => {
    if (pageRoot === null) return
    const events = wireSelectionEvents({ pageRoot, paperId, setPaint, setPending, toolbarRef })
    eventsRef.current = events
    return () => {
      eventsRef.current = null
      events.dispose()
    }
    // 依赖=挂载盒+文献（F-02：page 不再参与——锚定根动态；挂载盒引用变化已覆盖锚定页切换重挂清理）
  }, [pageRoot, paperId])

  // [Task 8 / A] 选区创建未决读口随组件卸载释放（不留已卸载组件的保留请求引用）
  useEffect(() => () => { releaseSelectionCreateRead(paperId) }, [paperId])

  /** 按当前色+kind 落库（page=选区所在页 0 基——F-02）；成功后清选区刷新 store */
  async function save(kind: AnnotationKind): Promise<void> {
    // [F-VISFB-64·轮2 W-r1-03] closing gate：create 链用户命令入口（设计 §④
    // 「标注增删改」字面——冻结期拒绝零 api，选区保持）
    // [B4-A R2 §2.5 #2] 目标 tab 关闭在途同拒（命令通过 gate；按 paperId 寻址）
    if (pending === null || busy || quitWriteBlocked() || tabWriteBlocked(paperId)) return
    // [P5] ref 记录工具条意图，实际 Range 或页项可能已先于下一帧更换。保留原写链
    // 的每个读取时机，只有本次选区仍匹配时才交出意图；不会因此取消已派发的请求。
    const livePending = {
      get current(): PendingSelection | null {
        const value = pendingRef.current
        return value && eventsRef.current?.isCurrent(value) ? value : null
      }
    }
    if (livePending.current !== pending) return
    const selectionIntent = pending
    const input: AnnotationInput = {
      page: pending.pageNo, kind, color,
      quoteText: pending.anchor.quote, prefixText: pending.anchor.prefix,
      suffixText: pending.anchor.suffix, startOffset: pending.anchor.start,
      endOffset: pending.anchor.end,
      // [RW2] 同栏交错和跨栏的分段定位随同一次写入提交；连续选文不带该字段
      ...(pending.anchor.multiAnchor === undefined ? {} : { multiAnchor: pending.anchor.multiAnchor }),
      rects: pending.anchor.rects.map((r) => ({ ...r, page: pending.pageNo })),
      comment: ''
    }
    setBusy(true)
    // W2 冻结面：发起前先固定课题、tab 实例、篇、锚和完整输入；异步回显前复核
    // W12-E2 02b：唯一冻结（topicHistoryIsolationActive 判读删除——普通
    // saveAnnotation 与 pushUndo 路径删除；保留等候、同号重试、已派发后 Esc 回显、
    // 选区身份检查与错误态）
    const frozenWorkspaceId = currentReaderHistoryWorkspaceId()
    const frozenInstanceId = tabInstanceId
    const frozenInput: AnnotationInput = { ...input }
    try {
      // W2/W4 隔离保存流已迁出（组件 ≤250 行预算——selection-isolation-save.ts，
      // 注释随代码迁移）：aborted=等待失败/判废取消/换代/tab 更迭，跳过收尾
      const result = await saveSelectionViaTopicHistory({
        paperId,
        workspaceId: frozenWorkspaceId,
        instanceId: frozenInstanceId,
        frozenInput,
        selectionIntent,
        pendingRef: livePending,
        unknownCreate
      })
      if (result.kind === 'aborted') return
      const saved = result.annotation
      // W2：重做可能已显示同一当前 UUID；重试仍完成选区收尾。
      if (saved !== null && !useReaderStore.getState().tabs[paperId]?.annotations.some((item) => item.id === saved.id)) onSaved(saved)
      // [B4-A R2 §2.5 #2] 操作单元成功提交=新编辑事件：U=1
      useReaderStore.getState().markTabUnfinalized(paperId)
      // 保存落地即清除该面灰点（TABS-03 乐观清除语义）
      useReaderStore.getState().clearTabDirty(paperId)
      // [W4-RR4/REV6-2] 收尾清理按选区身份判定——派发后 Esc 或用户已开启新选区
      // 时，迟到回显不得清除/吞掉当前选区态；正常未换选区清至 0
      if (livePending.current === selectionIntent) {
        setPending(null)
        // 自绘层随本次 removeAllRanges 同步清除（不等防抖）
        setPaint(null)
        window.getSelection()?.removeAllRanges()
        // [F-VISFB-53] 保存清选区=签名缓存失效（同段再选不被旧签名吞——B4 锚）
        eventsRef.current?.invalidate()
      }
    } catch (e) {
      // 旧 tab 回执不写重开的同篇标签；失败提示也先复核同一实例。
      if (frozenInstanceId === undefined || useReaderStore.getState().tabs[paperId]?.instanceId === frozenInstanceId) {
        useReaderStore.getState().markTabDirty(paperId)
        // [Task 8 / A] 本次请求已派发、回执未知且原号保留 ≠ 明确失败：只换提示文字
        // （置脏与保留原请求的既有行为不变；文案与文件夹写投影对同一原件同一条）；
        // 明确失败沿用原提示
        const pendingCreate = selectionCreateAwaitingVerify(
          paperId, frozenInstanceId, selectionCreateKey({ workspaceId: frozenWorkspaceId, instanceId: frozenInstanceId, paperId, frozenInput })
        )
        showToast(pendingCreate ? SELECTION_CREATE_PENDING : e instanceof ApiClientError ? e.message : ANNOTATION_SAVE_FAILED, 'error')
      }
    } finally {
      setBusy(false)
    }
  }

  if (pending === null && paint === null) return null

  return (
    <>
      {/* 划选视觉=自绘并集层（F-A4/ADR-0019 R1 修订+F-A5 band 对齐——头注）；
          [P4b②] bound=分栏绑定帧整装透传；生命周期=选区 */}
      {paint !== null ? <SelectionPaint root={paint.root} rects={paint.rects} bands={paint.bands} bound={paint.bound} /> : null}
      {pending !== null ? (
        <SelectionToolbar
          containerRef={toolbarRef}
          x={pending.x}
          y={pending.y}
          busy={busy}
          color={color}
          onColor={setColor}
          onSave={(kind) => void save(kind)}
        />
      ) : null}
    </>
  )
}

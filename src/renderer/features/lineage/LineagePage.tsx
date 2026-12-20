// b3: P7-H
/**
 * [LG-02] LineagePage —— 「脉络」顶层视图宿主（E4）。
 *
 * 行为：图取数单点=lineage.store（registry loader——03 编辑层/04 侧板同经
 * store 消费**禁双取**，接缝双向锚定：本件+lineage.store 头注）。
 * [B5 设计稿 §3/§10.2——wave A 纯拆件 2026-11-25] 本件=挂载编排+组合根（侧板
 * 跳转三回调的编排体）；三态呈现（门一 N6：loading/error/ready）、选中详情、
 * folders 图名与 pane 组合驻 LineagePageBody（该件由本件在投影一致后渲染）。
 *
 * [F-FOLDERFLOW-01] 图页按已核夹显示。重挂、同图复用和 §8.1 离场写入
 * 见 useActiveGraphProjection。旧图缓存不是切夹依据；在渲染阶段隔离不一致的
 * 投影，不装旧画布、侧板或图快捷键，也不向 lineage-history-locate 登记页面可见。
 *
 * ── 跳转接缝三方头注锚定（回炉 R10 回锚）──本页+LineageSidePanel+open-paper-
 * bus（阅读器消费侧=open-paper-anchor.ts）。「去文献库」=选夹链同一入口（先核
 * 实目标、终态先置查询选中再广播——gotoLibraryPlan 单源；「回炉 R10 回锚」原
 * setQuery 直写范围链随 setQuery 剥除 folderScope 退役）。
 */
import { useEffect } from 'react'
import { requestOpenPaper, requestOpenPaperAnchored } from '../../shared/open-paper-bus'
import { useLibraryStore } from '../library/library.store'
import { useLineageStore } from './lineage.store'
import { useLineageViewStore } from './lineage-view.store'
import { gotoLibraryPlan } from './goto-library-plan'
import { requestFolderSelection } from '../../app/folder-navigation'
import { useActiveGraphProjection } from './use-active-graph-projection'
import { LineagePageBody } from './LineagePageBody'
import { lineagePageMounted, lineagePageUnmounted } from './lineage-page-presence'

export function LineagePage(): JSX.Element {
  // [B5 设计稿 §2.2 #23/§3.3] graph loading/error 只收 palette（mode、focusSet 与画线工具不动——
  // 状态切换不清内存会话）；write error 走独立告警，不与 graph load error 合并
  const graphStatus = useLineageStore((s) => s.status)
  useEffect(() => {
    if (graphStatus !== 'ready') useLineageViewStore.getState().closePalette()
  }, [graphStatus])

  // [T6.1-B] 已核 C 与投影 folderId 两标量（render 期判读——等待壳先于任何旧
  // 投影上屏）；ctxError=重核失败横幅实字（原因随等待面呈现，重试在库侧横幅）
  const ctxFolderId = useActiveGraphProjection()
  const projectedFolderId = useLineageStore((s) => s.folderId)
  const ctxError = useLibraryStore((s) => s.ctxError)
  const aligned = ctxFolderId !== null && projectedFolderId === ctxFolderId

  // [T6.1-B] 页可见性随投影一致沿成对注册/注销（W8/S4 消费口——可见性在投影
  // 一致前不入：旧图身份不可被历史定位/键盘端口当作当前可见图）
  useEffect(() => {
    if (!aligned) return
    lineagePageMounted()
    return () => lineagePageUnmounted()
  }, [aligned])

  useEffect(() => {
    // [F-LGRAPH-01②A1 兑现] 挂载恒走视图态 reset（只收 tool/paletteFor）；[B5 设计稿 §2.2 #2/#5、
    // §14 决策 1——原 P-1「进页缺省 browse」翻案] resetForMount 不读写 mode/focusSet：页面切换
    // 保留模式与聚焦集；数据暂存保留[P-2]正交——view 态 reset≠数据 discard
    useLineageViewStore.getState().resetForMount()
  }, [])

  /** 侧板跳转上抛→总线发送（payload 构造在 SidePanel，本页只转发归一；B2 AI 载荷
   *  字段退役——片段双击=唯一链；[F-LOCATE-01] anchor.annotationId 随 spread 透传） */
  const handleJumpToPaper = (payload: {
    paperId: string
    anchor?: { quoteText: string; prefixText: string; suffixText: string; anchorPage: number | null; annotationId?: string }
  }): void => {
    requestOpenPaperAnchored({
      paperId: payload.paperId,
      anchor:
        payload.anchor === undefined
          ? undefined
          : { ...payload.anchor, anchorPage: payload.anchor.anchorPage ?? undefined }
    }, projectedFolderId)
  }

  /** [F-UIRES-03 C3·v1.7→B5①] 「去文献库」钮编排（[T6.1-B] 选夹链同一入口——
   *  先核实目标与设置查询选中，成功终态才 requestOpenLibrary；原「plan→setQuery
   *  （先置数）→selectPaper→requestOpenLibrary」直写范围链随 setQuery 剥除
   *  folderScope 退役）：分支计划=gotoLibraryPlan 单源（[RR1-A] 抽件——分支
   *  单测面），paperId=null 主题节点不置选中、带篇经主端核实归属。被拒/核实
   *  失败=零换装零选中零广播（选择、视图均不变，原因经 toast 说明） */
  const handleCardGotoLibrary = (paperId: string | null, folderId: string): void => {
    const plan = gotoLibraryPlan(paperId, folderId)
    requestFolderSelection(plan.folderScope.folderId, { kind: 'library', paperId: plan.paperId })
  }

  /** [F-UIRES-03 C3·v1.7→B5①] 「去阅读器」钮编排（requestOpenPaper 单字段
   *  开篇语义——B2 已分流锚定态 requestOpenPaperAnchored，钮不带锚；B5① 自
   *  卡面迁 SidePanel 头部操作行——回调体零改动） */
  const handleCardGotoReader = (paperId: string): void => {
    requestOpenPaper(paperId, projectedFolderId)
  }

  if (!aligned) {
    // [T6.1-B] 等待/原因面：投影与已核 C 一致前不装任何旧正文与控件；重核失败
    // 的原因实字随面呈现（恢复沿=重核成功换装→ctx.folderId 变化沿重同步）
    return (
      <div
        className="flex h-full items-center justify-center"
        data-testid="lineage-context-pending"
        aria-busy="true"
      >
        <p className="p-4" role="status">
          {ctxError !== null ? `当前文件夹核实失败：${ctxError}` : '正在同步当前文件夹的脉络图…'}
        </p>
      </div>
    )
  }

  // [B5 wave A 纯拆件] 三态主体/选中详情/folders 图名/pane 组合=LineagePageBody
  // （投影一致期恒挂载——本地态生命周期同页面；侧板回调经 props 透传，编排体留
  // 本页，图快捷键接线随外壳驻该件——投影一致前不挂）。星标=非撤销维度直写
  // （乐观翻转+失败回滚——lineage.store）
  return (
    <LineagePageBody
      onJumpToPaper={handleJumpToPaper}
      onGotoLibrary={handleCardGotoLibrary}
      onGotoReader={handleCardGotoReader}
      onToggleStar={(node) => void useLineageStore.getState().toggleNodeStar(node)}
    />
  )
}

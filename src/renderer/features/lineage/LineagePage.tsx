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
 * 实目标、终态先置查询选中再广播——requestFolderSelection 直提；「回炉 R10 回
 * 锚」原 setQuery 直写范围链随 setQuery 剥除 folderScope 退役）。
 */
import { useEffect } from 'react'
import { requestOpenPaper, requestOpenPaperAnchored } from '../../shared/open-paper-bus'
import type { FragmentJump } from '../../shared/annotation-anchor-payload'
import { useLibraryStore } from '../library/library.store'
import { useLineageStore } from './lineage.store'
import { useLineageViewStore } from './lineage-view.store'
import { requestFolderSelection } from '../../app/folder-navigation'
import { useActiveGraphProjection } from './use-active-graph-projection'
import { LineagePageBody } from './LineagePageBody'
import { lineagePageMounted, lineagePageUnmounted } from './lineage-page-presence'

export function LineagePage(): JSX.Element {
  // [B5 设计稿 §2.2 #23/§3.3] graph loading/error 只收 palette（focusSet 与画线工具不动——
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
    // [F-LGRAPH-01②A1、B5 §2.2 #2/#5] 同图重挂只收色板，聚焦、线型与图内暂存不变。
    useLineageViewStore.getState().resetForMount()
  }, [])

  /** 侧板回查和公式编辑共用已核投影夹，B2 退役的 AI 载荷不恢复。
   *  [F-LOCATE-01] anchor.annotationId 随锚透传，全文笔记的 null 不转成页锚。 */
  const handleJumpToPaper = (payload: FragmentJump): void => {
    const { anchor, ...request } = payload
    requestOpenPaperAnchored({
      ...request, anchor: anchor == null ? anchor : { ...anchor, anchorPage: anchor.anchorPage ?? undefined }
    }, projectedFolderId)
  }

  /** [F-UIRES-03 C3、T6.1-B] 只提交节点所在夹与可选篇号。主题节点不选篇，
   *  主图也有真实文件夹。导航核实归属后才设置选中并通知回库，失败时保留原视图。 */
  const handleCardGotoLibrary = (paperId: string | null, folderId: string): void => {
    requestFolderSelection(folderId, { kind: 'library', paperId })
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
        {/* [UI01] 等待和失败原因使用普通正文档 */}
        <p className="p-4 text-xs" role="status">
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

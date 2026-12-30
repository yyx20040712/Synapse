// b3: B5 wave A 纯拆件（2026-11-25——自 LineagePage.tsx 拆出；代码与锚
// 注释同迁）/ B5 wave C 稳定外壳（单排工具栏＋三态共壳＋侧栏单态）
/**
 * [LG-02 / B5 设计稿 §3/§10.2] LineagePageBody —— 脉络页稳定外壳（自 LineagePage
 * 拆件：单排工具栏＋写失败告警＋三态主体＋选中详情＋folders 图名＋pane 组合）。
 *
 * [B5 设计稿 §3.3 loading/error/ready 共壳——wave C 2026-11-25 断言翻转] Page 始终渲染
 * 工具栏与主体框架（原 loading/error 早退丢工具栏、「正在加载脉络图…」可见文案、
 * 「该文件夹无脉络图」空态提示随 §3.3/§3.5 退役）：
 * - loading：中央保留画布占位宿主（[data-testid="lineage-timeline"]，aria-busy=true）＋sr-only
 *   「正在加载脉络图」；数据控件按 §2.3 禁用（各控件自判图 ready）。
 * - graph load error：同一工具栏仍在；中央 role=alert「脉络图加载失败：真实原因」＋独立
 *   lineage-load-retry（只调 store.load()，不复用保存/history 重试）；不与 write error 告警
 *   （工具栏下的 LineageWriteErrorAlert）合并。graph loading/error 只收 palette=LineagePage 编排层。
 * - ready：Board/Timeline；空图保留 .tl-content 与 FloatingNotes 层（LineageTimeline）。
 * - 不取第二次 graph：本件零 load/setFolder 调用——取数单点=LineagePage 挂载效应（接缝双向
 *   锚定：lineage.store 头注；INV-182）；error 态重试钮只转调 store.load()（用户触发）。
 * - [T6.1] 选中节点与图名清单由投影一致后的页面外壳持有，跨 loading/error 不复位。
 * - 编排（LG-03 接入）：selectedNodeId 驻本件 state——Board 的 onSelectNode 上抛落此（04 侧板
 *   LineageSidePanel 消费）。
 *
 * ── [UI02 脉络图直接操作·选卡面]（需求 §5 操作起点表；画布内手势归 LineageTimeline 链）──
 * - 卡身单击：选中并回到详情（详情栏收起则展开，停在「AI 会话」则切回；再点同一张
 *   同样回详情）。
 * - 卡身双击：Board 以 onOpenPaper 转发 props.onGotoReader（与侧板「去阅读器」同一回调）。
 * - Esc：有所选卡时才把清选回调接入 useLineageEscapeKey，无选中不传。
 * - 所选卡下发给工具栏的专用聚焦钮；聚焦集仍驻 lineage-view.store。
 *
 * ── [T6.1-B] 图快捷键接线随外壳驻本件（自 LineagePage 迁入，注释随逻辑迁移）
 * ─── [B4 L1 §10.3] Ctrl+S（显式保存→[W12-E2 02d] 文件夹定稿单飞）在图页生效（拆件内含 editable 分层）；[F-UIRES-03 C1] Esc 分层退出键盘接线（delta-W3a
 * ——拆件 use-lineage-esc）。本件由 LineagePage 在投影与已核 C 一致后渲染——
 * 投影一致前两键盘面不挂（不装旧图快捷键）。
 *
 * ── F-LGRAPH-01①U4 编排重构（顶栏并集切换器退役行 1）──
 * - 顶部=单排工具栏 LineageToolbar（[B5 §3.1] 图名由页面读取，
 *   不依赖左侧年月导航的显示状态）。
 * - [B5 §3.4] 左右侧栏控制=页面组合层 use-lineage-pane-controls（本件调用一次，同一对象喂工具栏
 *   开关与 LineageAsideHost）；收起的 pane 不占空 rail，从工具栏恢复时读回原宽。
 *
 * ── 接口层 ── export type LineagePageBodyProps；export function
 *   LineagePageBody(props: LineagePageBodyProps): JSX.Element
 *   （侧板跳转三回调与星标回调=LineagePage 组合根的编排体，经 props 透传——跳转接缝三方
 *   头注锚定〔LineagePage+LineageSidePanel+open-paper-bus〕仍指 LineagePage，不随本件迁移）
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useFinalizeInputGuard } from '../../app/topic-finalize/use-finalize-input-guard'
import { useFolderCommandsBlocked } from '../../app/folder-command-state'
import { RetryButton } from '../../shared/ui/RetryButton'
import { useLineageStore } from './lineage.store'
import { setLineageHistorySelectSink } from './lineage-history-locate'
import { useLineageEscapeKey } from './use-lineage-esc'
import { useLineageHistoryShortcuts } from './use-lineage-history-shortcuts'
import { LineageAsideHost, type LineageAsideHostProps } from './LineageAsideHost'
import { LineageBoard } from './LineageBoard'
import { LineageNavPane } from './LineageNavPane'
import { LineageToolbar } from './LineageToolbar'
import { useLineagePaneControls } from './use-lineage-pane-controls'
import { useLineageGraphName } from './use-lineage-graph-name'

/** 侧板编排回调面（=LineageAsideHost 同名 props——类型单源取自该件，不手写第二份） */
export type LineagePageBodyProps = Pick<
  LineageAsideHostProps,
  'onJumpToPaper' | 'onGotoLibrary' | 'onGotoReader' | 'onToggleStar'
>

export function LineagePageBody(props: LineagePageBodyProps): JSX.Element {
  const inputGuard = useFinalizeInputGuard()
  // React 18 通过空字符串传递 inert。只隔离原图操作区，保留编辑节点。
  const readOnly = useFolderCommandsBlocked() ? { inert: '' } : {}
  const status = useLineageStore((s) => s.status)
  const error = useLineageStore((s) => s.error)
  const load = useLineageStore((s) => s.load)
  const graphName = useLineageGraphName()
  // 选中节点 id（04 侧板数据源——Board 上抛落此，store 查找分发在下行 selector）
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const selectedNode = useLineageStore((s) => s.nodes.find((n) => n.id === selectedNodeId) ?? null)
  // [T3-P8→②U4] 侧板徽章分发单源：骑缝编号（INV-76 全图一次）+含金量摘要
  // （core 徽章消费面随行 9 退役——isCore 渲染链拆除，数据面留 lineage-classify）
  const paperMetrics = useLineageStore((s) => s.paperMetrics)
  // [F-FOLDER-01] 侧板徽章=该文献 pubNo（库级同源 INV-92——catalogNo 退役）
  const pubNos = useLineageStore((s) => s.pubNos)
  const selMetrics =
    selectedNode !== null && selectedNode.paperId !== null
      ? (paperMetrics[selectedNode.paperId] ?? null)
      : null
  // [B5 §3.4] 左右侧栏控制（页面组合层——无第二 collapsed 态；右栏 useSidebarPane 实例在此持有）
  const panes = useLineagePaneControls()

  // [UI02] 选卡回详情信号：每次卡身单击递增（再点同一张也递增），AsideHost 据此切回详情
  const [detailsRequest, setDetailsRequest] = useState(0)
  // 侧栏控制经 ref 取最新值，使 selectNode 引用恒定（卡链 memo 以该引用判定）
  const panesRef = useRef(panes)
  panesRef.current = panes
  const selectNode = useCallback((nodeId: string | null): void => {
    setSelectedNodeId(nodeId)
    if (nodeId === null) return
    const sidebar = panesRef.current.sidebar
    if (sidebar.collapsed) sidebar.expand()
    setDetailsRequest((n) => n + 1)
  }, [])
  // Esc 清选回调：只在有所选卡时接入（见下方 useLineageEscapeKey）
  const clearSelection = useCallback((): void => setSelectedNodeId(null), [])

  // [W8/S4/R13] 历史定位选中落点注册：selectHistoryNode 双置位之一的 selectedNodeId
  // 更新沿既有 setter（本件 state 单源，显示卡片/详情）；卸载清注册。
  useEffect(() => {
    setLineageHistorySelectSink(setSelectedNodeId)
    return () => setLineageHistorySelectSink(null)
  }, [])

  // [B4 L1 §10.3→W12-E2 02d] Ctrl+S=文件夹定稿单飞（撤销/重做三键唯一拥有者=
  // App keymap topic-history-global，本页零注册零拦截——快捷键说明随
  // 拆件头注）；[F-UIRES-03 C1] Esc 分层退出键盘接线。接线随外壳驻本件——投
  // 影一致前不挂（[T6.1-B] 不装旧图快捷键）。
  useLineageHistoryShortcuts()
  // [UI02] 无所选卡时不传回调：这一层不在没有可清对象时消费 Esc
  useLineageEscapeKey(selectedNode === null ? undefined : clearSelection)

  return (
    // min-w-0：外层页面不设最小宽度——工具栏横滚只发生在 .lg-toolbar-scroll（§3.2），不撑宽 body/画布/侧栏
    <div className="flex h-full min-w-0 flex-col" {...inputGuard}>
      {/* [B5 §3.1/§3.2] 单排工具栏=稳定外壳首子（三态常驻；写失败告警=其内横滚容器的兄弟节点） */}
      <LineageToolbar graphName={graphName} panes={panes} selectedNodeId={selectedNode?.id ?? null} />
      <div className="flex min-h-0 min-w-0 flex-1 gap-1 p-1">
        <LineageNavPane />
        <div className="min-w-0 flex-1" {...readOnly}>
          {status === 'loading' ? (
            // [B5 §3.3] loading：画布占位宿主（aria-busy＋sr-only），无可见教学式 loading 文案
            <div className="flex h-full items-center justify-center" data-testid="lineage-timeline" aria-busy="true">
              <span className="sr-only">正在加载脉络图</span>
            </div>
          ) : status === 'error' ? (
            // [B5 §3.3] graph load error：同一工具栏仍在；独立重试入口只调 load()
            <div className="flex h-full items-center justify-center p-8">
              <div
                className="flex min-w-0 max-w-full items-center gap-3 rounded border px-4 py-3 text-xs"
                role="alert"
                style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }}
              >
                <span className="min-w-0 break-words">脉络图加载失败：{error}</span>
                {/* [F-UIRES-02 批 B R2] 共享 RetryButton（textContent=「重试」）；testid 独立于
                    lineage-save-retry——保存/history 重试不复用本入口 */}
                <RetryButton testId="lineage-load-retry" onClick={() => void load()} />
              </div>
            </div>
          ) : (
            // [F-UIRES-03 B5①] 两钮编排改道：现有回调零改动复用——消费面自 Board→Timeline 卡链转 SidePanel 操作行
            // [UI02] 卡身双击经 Board 的 onOpenPaper 走侧板「去阅读器」的同一回调
            <LineageBoard onSelectNode={selectNode} selectedNodeId={selectedNodeId} onOpenPaper={props.onGotoReader} />
          )}
        </div>
        {/* [F-UIRES-03 B4③+F-DBCAMP-01 U3] aside 宿主拆件=LineageAsideHost：宽/调宽机制原语义
            迁驻（拖右缘 4px 手柄 clamp 200–480+localStorage 持久）+页签行「详情｜AI 会话」
            （详情缺省）；[B5 §3.4] 受控 SidebarPane 注入（同一 panes.sidebar）——收起=零 DOM */}
        <LineageAsideHost
          sidebar={panes.sidebar}
          node={selectedNode}
          onJumpToPaper={props.onJumpToPaper}
          pubNo={
            selectedNode !== null && selectedNode.paperId !== null
              ? (pubNos[selectedNode.paperId] ?? null)
              : null
          }
          metrics={selMetrics}
          onGotoLibrary={props.onGotoLibrary}
          onGotoReader={props.onGotoReader}
          onToggleStar={props.onToggleStar}
          detailsRequest={detailsRequest}
        />
      </div>
    </div>
  )
}

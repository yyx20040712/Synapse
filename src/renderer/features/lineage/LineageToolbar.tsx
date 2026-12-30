// b3: P7-H
/**
 * [T3-P7B→F-LGRAPH-01②U2] LineageToolbar —— 脉络工具栏。[UI02] 进图即可直接操作。
 * [F-ALIGN-01 2026-10-04] 建点钮随
 * 手动建点路径全退役删除（A11 组成员收窄——节点唯一来源=入库/移动两路，INV-NEW-1）。
 *
 * [B4 L1 / 设计稿 §10.1/§10.4/§11.2] 拆件+状态面：
 * - 保存槽与撤销/重做钮（[Task 8 / R22] 由 app/WorkspaceCommands 承接，三视图共用）：
 *   · 保存槽=FolderFinalizeButton 的图页形态（graphSaving 非 undefined）：文件夹定稿
 *     入口。普通保存在途（IO saving）只显 spinner、不禁用；只有定稿在途或冻结才禁用
 *     （finalize 在途禁用的原语义保留）。受控锚沿承：data-testid=lineage-save-btn、
 *     .lg-btn.save、.spinner。原 LineageSaveButton 件随承接退役。
 *   · 撤销/重做=WorkspaceHistoryButtons surface=lineage：课题级方向可执行态
 *     （canUndo/canRedo；在途仅作 busy 指示）。原 LineageHistoryButtons 件随承接退役。
 * - 命令状态单源=use-lineage-command-state（HistoryCommandState）——本件调用一次，
 *   Page 不另推导一份可用性；
 * - 工具组锁定面沿承：同会话 saving（任一在途写）=选择/线型交互钮禁用（INV-94 编辑锁）；
 *   全局历史快捷键由 App 处理；图页定稿快捷键由 use-lineage-history-shortcuts 接线。
 * 线型组 [F-UIRES-03 C1]：每 kind（solid/dashed）=图标钮（描边=该 kind 当前色 per-kind——INV-108）+右独立
 * 「展开」chevron 钮；列表=LineTypeMenu 拆件（6 色行+行内改名=一编辑单元——saveLineTypeNames）。
 *
 * [B5 设计稿 §3/§10.2——wave A 纯拆件 2026-11-25，行为零变] 选择/线型/色板=LineageEditTools 拆件。
 *
 * [B5 设计稿 §2.3/§3.1/§3.2/§6.2/§10.2——wave C 2026-11-25 单排工具栏与稳定页面外壳] 本件=父工具栏
 * （只排槽、共壳与组合；保存/编辑/缩放/侧栏/告警分件），自 LineageTimeline 渲染树迁驻页面顶部
 * （LineagePageBody 首子），loading/error/ready 三态常驻：
 * - [UI02] 文件夹定稿、历史、选择与线型、缩放、聚焦、图名、左右侧栏同排常驻。
 *   专用按钮只操作页面传入的选中卡，计数和清空按钮取当前图的聚焦集。
 * - 1024×768 横滚=原生横向滚动（§3.2 三层：.lg-toolbar-shell／.lg-toolbar-scroll〔role=toolbar、可键盘
 *   聚焦〕／.lg-toolbar 不折行）；不做第二排/溢出菜单/窗口最小宽度。命令钮的可见提示经
 *   command-tooltip 渲染在横滚容器之外，不被裁剪。
 * - 图名=父栏槽位（folders 单源经编排注入，真实图名属保留的数据文案）。
 * - 写失败告警=LineageWriteErrorAlert，横滚容器的兄弟节点（不占工具控件轨道、不触发 flex-wrap）。
 * - 左右侧栏开关=LineagePaneToggles（受控——页面组合层 use-lineage-pane-controls 同一对象喂开关与宿主）。
 *
 * [W11 片 F→W12-E2 02d 唯一语义] 主保存槽承载定稿当前文件夹（title/sr-only=「定稿当前
 * 文件夹」＋清双侧说明；W5 薄钮 LineageFinalizeButton 退役删除——一个清楚标明范
 * 围的图命令/结果行），命令=requestFolderFinalize（与图页/悬浮笔记框 Ctrl+S 同一
 * 入口函数，再到 runTopicGlobalFinalize 单飞）；saveActiveFolder/undo/redo 旧调用面删除。
 * 结果行=LineageFinalizeResultLine 只读呈现（原 W5b 槽位沿承）；工作区上沿已承接
 * 成功回执时，壳内只显示其余终态，不为成功回执留空行。
 */
import { LineageEditTools } from './LineageEditTools'
import { LineageFocusClearButton, LineageFocusCount } from './LineageFocusControls'
import { LineageFocusToggleButton } from './LineageFocusToggleButton'
import { LineagePaneToggles } from './LineagePaneToggles'
import { LineageWriteErrorAlert } from './LineageWriteErrorAlert'
import { LineageFinalizeResultLine } from './lineage-finalize-ui'
import { LineageZoomControls } from './LineageZoomControls'
import { useLineageCommandState } from './use-lineage-command-state'
import { useFolderCommandsBlocked } from '../../app/folder-command-state'
import { FolderFinalizeButton, WorkspaceHistoryButtons } from '../../app/WorkspaceCommands'
import type { LineagePaneControls } from './use-lineage-pane-controls'

export function LineageToolbar(props: {
  graphName: string
  panes: LineagePaneControls
  /** [UI02] 当前选中的卡（专用聚焦钮的作用对象）；缺省或 null=未选，聚焦钮禁用 */
  selectedNodeId?: string | null
}): JSX.Element {
  const command = useLineageCommandState()
  const panes = props.panes
  const blocked = useFolderCommandsBlocked()
  return (
    <div className="lg-toolbar-shell" data-testid="lineage-toolbar-shell" {...(blocked ? { inert: '' } : {})}>
      {/* 滚动容器可键盘聚焦（tabIndex=0）：按钮聚焦时浏览器原生 scroll-into-view 保证可达，零 JS 滚动状态机 */}
      <div className="lg-toolbar-scroll" role="toolbar" aria-label="脉络工具栏" tabIndex={0}>
        <div className="lg-toolbar" data-testid="lineage-toolbar">
          <LineagePaneToggles navCollapsed={panes.navCollapsed} onToggleNav={panes.toggleNav} sidebar={panes.sidebar}>
            {/* 主保存槽=定稿当前文件夹（图页形态：普通保存在途只显 spinner，不禁用） */}
            <FolderFinalizeButton graphSaving={command.saveState === 'saving'} />
            <WorkspaceHistoryButtons surface="lineage" />
            <span className="lg-sep" />
            <LineageEditTools />
            <span className="lg-sep" />
            <LineageZoomControls />
            <span className="lg-sep" />
            {/* [UI02] 专用聚焦钮：对选中卡添加或取消聚焦标记（聚焦集驻 view.store，本处只排槽位） */}
            <LineageFocusToggleButton nodeId={props.selectedNodeId ?? null} />
            {/* 清空聚焦=唯一用户显式清空当前图的入口（§2.2 #12/#13）：由父栏在规定槽位渲染，不为顺序复制 focus 状态 */}
            <LineageFocusClearButton />
            <LineageFocusCount />
            <span className="lg-sep" />
            {/* 图名=folders 单源（真实图名属保留的数据文案） */}
            <span className="lg-graph-name mono" data-testid="lineage-graph-title">
              {props.graphName}
            </span>
          </LineagePaneToggles>
        </div>
      </div>
      {/* 写失败告警=滚动区外的兄弟节点（§3.2：不占工具控件轨道，工具控件行 top/height 不因告警出现而变） */}
      <LineageWriteErrorAlert />
      {/* [W5b→片 F] 课题定稿结果行=同一 .lg-toolbar-shell 槽的独立只读行（主控裁决 1
          第三案：零 store 三字段写、零 retrySave 复用；定稿命令入口=主保存槽；
          idle/busy 不渲染） */}
      <LineageFinalizeResultLine />
    </div>
  )
}

/**
 * [SR-LIB-01→F-UIRES-01 批 A] LibraryPage —— 文献库页面（资源管理器形态：
 * 导入条→筛选行→FolderNav+主区+抽屉 三栏体；[F-VISFB-41] 双侧栏宽=可调
 * 〔--lib-fnav-w/--lib-drawer-w 页根变量，默认 224/316 视觉零变〕）。
 *
 * ── 行为层 ──
 * - 组装文献库主视图（.lib-page 容器）：ImportDropZone（导入条）→ 筛选行
 *   （FilterBar）→ error 行 → .lib-body（左=FolderNav 导航栏，中=表头+
 *   密度列表 flex-1，右=规格表抽屉；两侧 .lib-sep 分隔条=拖拽/键盘/双击
 *   复位调宽——useLibPaneWidths 会话，中列保底动态钳）
 * - 数据经 library.store（列表状态/筛选/选中）；页面自身无数据逻辑
 * - 挂载时拉取列表（useAsync + library.store.load()）；列表序号续页传
 *   query.offset（PaperRow ordinal 消费）
 * - [INV-87] guideHidden 由 App 组合根 isGuideState 注入（禁跨 feature import
 *   workspace.store——组合根 props 注入先例=StatusBar 哑件）→ FolderNav
 *   引导态隐藏面
 *
 * ── 接口层 ──
 * - export function LibraryPage(props: { guideHidden?: boolean }): JSX.Element
 *
 * ── 架构层 ──
 * - 只 import 本域组件与 store、shared/ui、shared/hooks、api/client；禁止 import 其他 features
 * - FilterBar/PaperDetailPanel 按冻结 props 契约接线（两者作为组合根跨域
 *   引用 notes/tags 子组件，见 check-quality 白名单）
 *
 * ── 生命周期层 ── / ── 文化层 ──
 * - 布局：FolderNav+列表+抽屉；测试见 tests/unit/renderer/folder-nav.test.tsx
 */
import { useEffect, useState } from 'react'
import type { PaperSummary } from '@shared/models/paper'
import { useAsync } from '../../shared/hooks/useAsync'
import { useImportBusyStore } from '../../shared/import-busy.store'
import { RetryButton } from '../../shared/ui/RetryButton'
import { requestActiveFolderRecheck, requestLibrarySelection } from '../../app/folder-navigation'
import { FilterBar } from './FilterBar'
import { FolderNav } from './FolderNav'
import { ImportDropZone } from './ImportDropZone'
import { LibraryDragGhost } from './LibraryDragGhost'
import { PaperDeleteDialog } from './PaperDeleteDialog'
import { PaperDetailPanel } from './PaperDetailPanel'
import { PaneSeparator } from './PaneSeparator'
import { PaperList } from './PaperList'
import { PaperRowMenu } from './PaperRowMenu'
import { useLibraryDnd } from './library-dnd.store'
import { canUseLibraryRows, useLibraryStore } from './library.store'
import { useDetailOpen } from './use-detail-open'
import { movePaperToFolder } from './paper-move'
import { togglePaperStar } from './paper-star'
import { useCascadeGuard } from './useCascadeGuard'
import { useLibPaneWidths } from './use-lib-pane-widths'
import {
  LIB_DRAWER_MAX_WIDTH,
  LIB_DRAWER_MIN_WIDTH,
  LIB_FNAV_MAX_WIDTH,
  LIB_FNAV_MIN_WIDTH
} from './use-lib-pane-widths'
import { usePaperDeleteFlow, type PaperDeletePrompt } from './usePaperDelete'
// 文献库皮肤（lib-* 类挂载点——feature 树全件共享；T3-P3 核心域+
// [F-UIRES-01] 资源管理器形态域分域拆件=library-explorer.css[CSS 450 上限]）
import './library.css'
import './library-explorer.css'

export function LibraryPage(props: { guideHidden?: boolean }): JSX.Element {
  const papers = useLibraryStore((s) => s.papers)
  const query = useLibraryStore((s) => s.query)
  const selectedId = useLibraryStore((s) => s.selectedId)
  const loading = useLibraryStore((s) => s.loading)
  const error = useLibraryStore((s) => s.error)
  const load = useLibraryStore((s) => s.load)
  const setQuery = useLibraryStore((s) => s.setQuery)
  const openPaper = useLibraryStore((s) => s.openPaper)
  // [T6.1-B] 已核 C 派生读数：导入目标/标签域按已核夹（不在组件猜主图——
  // 未核窗口页面本就不挂载，null 分支仅为类型收口的防御面）
  const ctxFolderId = useLibraryStore((s) => (s.ctx !== null ? s.ctx.folderId : null))
  const ctxError = useLibraryStore((s) => s.ctxError)
  // [T6.1-B] 旧行只读准入（canUseLibraryRows 单一谓词——行只读显示+行菜单
  // 准入；在途选夹/读未落定/失败窗内旧行仅展示，写权随行发布恢复）
  const rowsReady = useLibraryStore(canUseLibraryRows)
  // [F-TAGS-01] 标签颜色映射（tags 域数据经 TagDropdown→FilterBar 上抛——
  // 跨域白名单墙下的合规通道；下发 PaperRow 徽标着色，INV-86 三面之三）
  const [tagColorByName, setTagColorByName] = useState<ReadonlyMap<string, string | null>>(
    () => new Map()
  )
  // [F-UIRES-01 U4] 行右键菜单态（命中行=按下即高亮）
  const [rowMenu, setRowMenu] = useState<{
    paper: PaperSummary
    anchor: { x: number; y: number }
  } | null>(null)
  // [T6.1-B] 行菜单锚定行：只挂当前已发布行（快照兜底退役——原行失效即关菜单）
  const menuPaper =
    rowMenu !== null ? (papers.find((p) => p.id === rowMenu.paper.id) ?? null) : null
  // [F-UIRES-01 批 B] 删除流（预检分流 hook+保护弹窗态——FolderNav 挂
  // FolderDeleteDialog 宿主模式同型）；[F-DBCAMP-01 U6] 级联两次确认=弹窗
  // 路径 onGate（第一窗确认后预览）+静默路径 onSilentCascade（直删前预览），
  // 第二窗/错误窗=cascade.dialog 挂载；[T6.3] 弹窗态随载荷同存发起来源复核器
  // （onProtect 时捕获——确认支路级联等待后复核，甲→乙→甲旧意图拒绝）
  const [deleteDialog, setDeleteDialog] = useState<{ prompt: PaperDeletePrompt; stillCurrent(): boolean } | null>(null)
  const cascade = useCascadeGuard()
  const { requestDelete, handleDeleted } = usePaperDeleteFlow({
    onProtect: (prompt, stillCurrent) => setDeleteDialog({ prompt, stillCurrent }),
    onSilentCascade: (req) => cascade.runWithCascade(req)
  })

  // 挂载即拉取（useAsync 是显式 run 语义，故在 effect 中手动触发一次）
  const { run } = useAsync(load, [load])
  useEffect(() => {
    void run()
  }, [run])

  // [F-UIRES-01 U4 §2.5 N-2] 导入忙或原列表失效时清除拖影和高亮，不能等已撤下的行发 dragend。
  const importBusy = useImportBusyStore((s) => s.busy)
  useEffect(() => {
    if (importBusy) useLibraryDnd.getState().end()
  }, [importBusy])
  // 同夹目录刷新需保留目标消失的提示；真正离开来源范围才取消拖拽。
  useEffect(() => () => useLibraryDnd.getState().end(), [ctxFolderId])

  // [T6.1-B] 行菜单生命周期：原行失效（换装清行/筛选/删除后不在已发布行内）
  // 或行窗只读（canUseLibraryRows=false）即关菜单——不保留撤下的行快照，菜单
  // 呈现与回调（开/移/删/星标）同以本判定准入
  useEffect(() => {
    if (rowMenu === null) return
    if (!rowsReady || !papers.some((p) => p.id === rowMenu.paper.id)) setRowMenu(null)
  }, [rowsReady, papers, rowMenu])

  // [F-VISFB-41] 双侧栏拖宽会话（宽=页根 CSS 变量载体；拖拽期直写零 setState）
  const panes = useLibPaneWidths()
  // [v2 第二期] 详情抽屉收起/展开会话态（默认=首进视口推导；选择后 resize 不覆盖）
  const detail = useDetailOpen()

  return (
    <div className="lib-page" ref={panes.pageRef} style={panes.pageStyle}>
      {/* [RR1-1/d1-B1] 布局构图=设计稿 §3.1+mockup .frame 子序：FolderNav 与
          主区并列纵贯（顶带=导入条同高）；导入条/筛选行只横跨主区（右列内） */}
      <FolderNav
        query={query}
        onMutated={() => void load()}
        guideHidden={props.guideHidden ?? false}
      />
      <PaneSeparator
        label="左栏宽度"
        now={panes.fnavWidth}
        min={LIB_FNAV_MIN_WIDTH}
        max={LIB_FNAV_MAX_WIDTH}
        onPointerDown={(ev) => panes.onResizeStart('fnav', ev)}
        onKeyDown={(ev) => panes.onResizeKey('fnav', ev)}
        onReset={() => panes.onReset('fnav')}
      />
      <div className="lib-main">
        {/* [F-UIRES-01 R2→F-ALIGN-01 D3] 导入目标恒定=已核夹（[T6.1-B] 单跳
            落夹建节点；页面在已核 C 后挂载，folderId 恒非空） */}
        <ImportDropZone onImported={() => void load()} targetFolderId={ctxFolderId ?? ''} />
        <FilterBar
          query={query}
          onChange={setQuery}
          onTagColorMap={setTagColorByName}
          detailOpen={detail.open}
          onDetailToggle={detail.toggle}
        />
        {/* [T6.1-B] 重核失败横幅（首核失败走组合根失败面；本横幅=已核后的
            重核失败——显原因+重试，页面与输入保留不卸载） */}
        {ctxError !== null && (
          <div
            className="mx-[18px] mb-2 flex items-center justify-between rounded border px-3 py-2 text-xs"
            style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }}
            role="alert"
          >
            <span>当前文件夹核实异常：{ctxError}</span>
            <RetryButton onClick={() => void requestActiveFolderRecheck()} />
          </div>
        )}
        {error !== null && (
          <div
            className="mx-[18px] mb-2 flex items-center justify-between rounded border px-3 py-2 text-xs"
            style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }}
            role="alert"
          >
            <span>{error}</span>
            {/* [F-UIRES-02 批 B R2] 文字重试钮→共享 RetryButton */}
            <RetryButton onClick={() => void load()} />
          </div>
        )}
        <div className="lib-body">
          <div className="lib-main-col">
          {loading && (
            <p className="px-1 py-0.5 text-xs" style={{ color: 'var(--text-dim)' }}>
              正在加载文献列表…
            </p>
          )}
            <PaperList
              papers={papers}
              offset={query.offset}
              selectedId={selectedId}
              onSelect={requestLibrarySelection}
              onOpen={openPaper}
              tagColorByName={tagColorByName}
              hitPaperId={rowMenu?.paper.id ?? null}
              onRowContextMenu={(paper, pos) => setRowMenu({ paper, anchor: pos })}
              disabled={!rowsReady}
            />
          </div>
          {detail.open && (
            <>
              <PaneSeparator
                label="右栏宽度"
                now={panes.drawerWidth}
                min={LIB_DRAWER_MIN_WIDTH}
                max={LIB_DRAWER_MAX_WIDTH}
                onPointerDown={(ev) => panes.onResizeStart('drawer', ev)}
                onKeyDown={(ev) => panes.onResizeKey('drawer', ev)}
                onReset={() => panes.onReset('drawer')}
              />
              <aside className="lib-drawer">
                <PaperDetailPanel paperId={selectedId} onCollapse={detail.close} />
              </aside>
            </>
          )}
        </div>
      </div>
      {/* [T6.1-B] 菜单只挂当前已发布行（原行失效即关——上方 effect 收口；
          不保留撤下的行快照；呈现准入=canUseLibraryRows） */}
      {rowMenu !== null && rowsReady && menuPaper !== null && (
        <PaperRowMenu
          paper={menuPaper}
          anchor={rowMenu.anchor}
          onClose={() => setRowMenu(null)}
          onOpen={openPaper}
          onMove={(paperId, toFolderId) => void movePaperToFolder(paperId, toFolderId)}
          onDelete={(paperId) => void requestDelete(paperId)}
          onToggleStar={(paperId, starred) => void togglePaperStar(paperId, starred)}
        />
      )}
      {deleteDialog !== null && (
        <PaperDeleteDialog
          key={deleteDialog.prompt.paperId}
          paperId={deleteDialog.prompt.paperId}
          graphName={deleteDialog.prompt.graphName}
          edgeCount={deleteDialog.prompt.edgeCount}
          stillCurrent={deleteDialog.stillCurrent}
          onGate={() => cascade.gate({ scope: 'paper', anchorId: deleteDialog.prompt.paperId })}
          onClose={() => setDeleteDialog(null)}
          onDone={handleDeleted}
        />
      )}
      {cascade.dialog}
      <LibraryDragGhost />
    </div>
  )
}

/**
 * [B2 §3.1] ViewHost —— 装配视图路由、文献库工具位和另两页的工作区上沿，不订阅任何域 store。
 * 图页有上沿时，定稿成功回执占用已有的夹状态位置，不增减画布上方的行数。
 *
 * - [F-WS-02 / B4-A R2 §2.5 #38] 文献库目录的切换检查和全量准备由
 *   workspaceActions 注入，quitDirty 和引导态由 App 投影传入，不重复订阅。
 *   视图切换仍由 App/Rail 驱动。
 * - ErrorBoundary 位置随迁：四视图共同包裹在 main 内——reader 子树边界与旧
 *   App main 内边界等价（整页异常不炸壳层）。
 * - ReaderPage 经模块顶层 lazy 动态装配，Suspense 仅提供无文字的一帧占位；
 *   pdfjs 保留在 reader 动态 chunk，其余三视图仍静态 import。
 * - React.memo：纯 props 件——App 根因值型信号（quitDirty 投影）重渲时，
 *   props 未变不得连坐视图子树重渲（app-b2-host-isolation 探针锁）。
 */
import { lazy, memo, Suspense, useState } from 'react'
import { createPortal } from 'react-dom'
import { LibraryPage } from '../features/library/LibraryPage'
import { SettingsPage } from '../features/settings/SettingsPage'
import type { SnapshotImportProps } from '../features/settings/SnapshotImportButton'
import { LineagePage } from '../features/lineage/LineagePage'
import { LineageSuccessInWorkspace } from '../features/lineage/lineage-finalize-ui'
import { ErrorBoundary } from './ErrorBoundary'
import { WorkspaceBar } from './WorkspaceBar'
import { useFinalizeInputGuard } from './topic-finalize/use-finalize-input-guard'
import { WorkspaceDirectory } from '../features/workspaces/WorkspaceDirectory'
import { workspaceActions } from './workspace-actions'
import type { ViewId } from './Rail'

const ReaderPage = lazy(() => import('../features/reader/view/ReaderPage').then((module) => ({ default: module.ReaderPage })))

export interface ViewHostProps extends SnapshotImportProps {
  view: ViewId
  hidden?: boolean
  changeView: (next: ViewId) => void
  quitDirty: boolean
  guideHidden: boolean
  /** [F-FOLDERFLOW-01] App 提供的导航通知；独立挂载视图时没有外层导航。 */
  onSwitchPending?: (pending: boolean) => void
}

/** 历史按钮订阅活动图。只将 DOM 放进筛选区，图写入不触发 LibraryPage 子树更新（B2）。 */
function LibraryView(props: ViewHostProps): JSX.Element {
  const [host, setHost] = useState<HTMLDivElement | null>(null)
  const actions = workspaceActions(props.quitDirty, props.onSwitchPending)
  return (
    <>
      <LibraryPage
        guideHidden={props.guideHidden}
        workspace={!props.guideHidden && <div className="contents" ref={setHost} />}
        renderDirectory={(folders) => <WorkspaceDirectory {...actions} {...folders} />}
      />
      {!props.guideHidden && host && createPortal(<WorkspaceBar view="library" />, host)}
    </>
  )
}

export const ViewHost = memo(function ViewHost(props: ViewHostProps): JSX.Element {
  const { view } = props
  const business = !props.guideHidden && (view === 'library' || view === 'reader' || view === 'lineage')
  const inputGuard = useFinalizeInputGuard(view === 'library' || view === 'reader')
  return (
    <main hidden={props.hidden} className={`app-main min-w-0 flex-1 overflow-auto${business ? ' workspace-main' : ''}`} {...inputGuard}>
      <ErrorBoundary>
        {view === 'library' && <LibraryView {...props} />}
        {view === 'settings' && <SettingsPage guardSnapshotImport={props.guardSnapshotImport} />}
        {/* 上沿与正文一起移出 DOM。先移除上沿会撑高研究面板，在卸载收账前夹小 scrollTop（INV-34）。 */}
        {(view === 'reader' || view === 'lineage') && (
          <div className="workspace-page contents">
            {business && <WorkspaceBar view={view} />}
            {view === 'reader' ? (
              <Suspense fallback={<div data-reader-lazy="true" />}>
                <ReaderPage />
              </Suspense>
            ) : (
              <LineageSuccessInWorkspace.Provider value={business}>
                <LineagePage />
              </LineageSuccessInWorkspace.Provider>
            )}
          </div>
        )}
      </ErrorBoundary>
    </main>
  )
})

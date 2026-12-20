/**
 * [B2 §3.1] ViewHost —— 视图路由和工作区上沿装配，不订阅任何域 store。
 * 图页有上沿时，定稿成功回执占用已有的夹状态位置，不增减画布上方的行数。
 *
 * - props：view（当前视图）+ changeView（视图切换回调，随契约保留；四视图内部
 *   当前无切换消费，路由回调仍由 App/Rail 持有）+ quitDirty（WorkspacesPage
 *   退出拦截值直注）+ guideHidden（LibraryPage 引导态布尔——App 侧 isGuideState
 *   投影注入，本件不订阅 workspace store，§3.2 纯 props/禁双层订阅）。
 * - [B4-A R2 §2.5 #38] WorkspacesPage 注入全量 prepare（workspace-switch 编排
 *   单源）——本件不持编排状态。
 * - ErrorBoundary 位置随迁：四视图共同包裹在 main 内——reader 子树边界与旧
 *   App main 内边界等价（整页异常不炸壳层）。
 * - ReaderPage 经模块顶层 lazy 动态装配，Suspense 仅提供无文字的一帧占位；
 *   pdfjs 保留在 reader 动态 chunk，其余四视图仍静态 import。
 * - React.memo：纯 props 件——App 根因值型信号（quitDirty 投影）重渲时，
 *   props 未变不得连坐视图子树重渲（app-b2-host-isolation 探针锁）。
 */
import { lazy, memo, Suspense } from 'react'
import { LibraryPage } from '../features/library/LibraryPage'
import { SettingsPage } from '../features/settings/SettingsPage'
import { LineagePage } from '../features/lineage/LineagePage'
import { LineageSuccessInWorkspace } from '../features/lineage/lineage-finalize-ui'
import { WorkspacesPage } from '../features/workspaces/WorkspacesPage'
import { ErrorBoundary } from './ErrorBoundary'
import { WorkspaceBar } from './WorkspaceBar'
import { useFinalizeInputGuard } from './topic-finalize/use-finalize-input-guard'
import { clearAllMemoryHistoryForSwitch, prepareWorkspaceSwitch } from './workspace-switch'
import { blockWorkspaceEntry, recheckWorkspaceEntry } from './workspace-entry'
import { checkWorkspaceAfterFailure } from './useAppNavigation'
import type { ViewId } from './Rail'

const ReaderPage = lazy(() => import('../features/reader/view/ReaderPage').then((module) => ({ default: module.ReaderPage })))

export interface ViewHostProps {
  view: ViewId
  hidden?: boolean
  folderError?: string | null
  changeView: (next: ViewId) => void
  quitDirty: boolean
  guideHidden: boolean
  snapshotImportBlocked?: () => boolean
  /** [F-FOLDERFLOW-01] App 提供的导航通知；独立挂载视图时没有外层导航。 */
  onSwitchPending?: (pending: boolean) => void
}

export const ViewHost = memo(function ViewHost(props: ViewHostProps): JSX.Element {
  const { view } = props
  const business = !props.guideHidden && (view === 'library' || view === 'reader' || view === 'lineage')
  const inputGuard = useFinalizeInputGuard(view === 'library' || view === 'reader')
  return (
    <main hidden={props.hidden} className={`app-main min-w-0 flex-1 overflow-auto${business ? ' workspace-main' : ''}`} {...inputGuard}>
      <ErrorBoundary>
        {business && <WorkspaceBar view={view} />}
        {props.view === 'library' && <LibraryPage guideHidden={props.guideHidden} />}
        {props.view === 'reader' && (
          <Suspense fallback={<div data-reader-lazy="true" />}>
            <ReaderPage />
          </Suspense>
        )}
        {props.view === 'settings' && <SettingsPage snapshotImportBlocked={props.snapshotImportBlocked} />}
        {props.view === 'lineage' && (
          <LineageSuccessInWorkspace.Provider value={business}>
            <LineagePage />
          </LineageSuccessInWorkspace.Provider>
        )}
        {props.view === 'workspaces' && (
          <WorkspacesPage
            dirty={props.quitDirty}
            onSwitchPending={props.onSwitchPending}
            prepare={prepareWorkspaceSwitch}
            // [F-UNDOHIST-02 W6→W12-E2 02d 常接] 定稿门与清史后移注入（C4——
            // prepare 注入零改动；afterSwitch 恒注入——仅异课题 switch 成功路径
            // 执行，清史单点在成功后、reload 前）
            gate={blockWorkspaceEntry}
            recheck={recheckWorkspaceEntry}
            afterSwitch={clearAllMemoryHistoryForSwitch}
            onSwitchFailed={checkWorkspaceAfterFailure}
            folderError={props.folderError}
          />
        )}
      </ErrorBoundary>
    </main>
  )
})

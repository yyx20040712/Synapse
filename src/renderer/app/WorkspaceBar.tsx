import { useSyncExternalStore } from 'react'
import type { FolderContext } from '@shared/history/folder-context'
import type { FolderPaperWriteIssue } from '../features/reader/state/folder-paper-writes'
import { SAVE_LABEL } from '../shared/save-status'
import { getToastItems, subscribeToasts } from '../shared/ui/toast-store'
import { useFolderCatalog } from '../features/library/folder-catalog.store'
import { useLibraryStore } from '../features/library/library.store'
import { useVisibleReaderTab } from '../features/reader/state/useActiveTab'
import { selectCurrentName, useWorkspaceStore } from '../features/workspaces/workspace.store'
import { requestOpenPaper } from '../shared/open-paper-bus'
import { useFolderCommandsBlocked } from './folder-command-state'
import { requestFolderSelection } from './folder-navigation'
import { FolderFinalizeButton, WorkspaceHistoryButtons } from './WorkspaceCommands'
import { useWorkspaceStatus } from './use-workspace-status'
import './workspace-bar.css'

type BusinessView = 'library' | 'reader' | 'lineage'

/** 同一原因只读一次。通知撤下后由原篇行接续显示，任何时候都保留处理入口。 */
function PaperIssueText({ issue }: { issue: FolderPaperWriteIssue }): JSX.Element {
  const notified = useSyncExternalStore(subscribeToasts, () =>
    getToastItems().some((item) => item.kind !== 'success' && item.message === issue.message))
  const summary = SAVE_LABEL[issue.state]
  return <span>《{issue.title}》：{notified ? summary : issue.message}</span>
}

/** 空页、加载和出错时没有 PDF 工具栏。正常阅读仍由原栏承载历史键。 */
function ReaderHistoryFallback(): JSX.Element | null {
  const tab = useVisibleReaderTab()
  return tab?.status === 'ready' && tab.fileUrl !== '' ? null : <WorkspaceHistoryButtons surface="workspace" />
}

/** [F-FOLDERFLOW-01] 只按已核实的夹显示路径。选中检索结果和待选夹都不改变归属。 */
export function WorkspaceBar({ view }: { view: BusinessView }): JSX.Element | null {
  const source = useLibraryStore((s) => s.ctx)
  return source && <WorkspaceStatus view={view} source={source} />
}

function WorkspaceStatus({ view, source }: { view: BusinessView; source: FolderContext }): JSX.Element {
  // 课题名位=实名：工具位和只读上沿只在非引导态挂载，「待选择」由目录引导说明承担。
  const topic = useWorkspaceStore(selectCurrentName)
  const folder = useFolderCatalog((s) => s.folders?.find((f) => f.id === source.folderId)?.name)
  const { writeState, writeLabel, status, issues, graphIssue, result, recheck } = useWorkspaceStatus(source)
  const blocked = useFolderCommandsBlocked() || result.kind === 'busy'
  const showGraphIssue = view !== 'lineage' && graphIssue !== null
  // 改稿当帧夹状态先变化，上次成功回执随后才清除。
  const graphSuccess = view === 'lineage' && status === '已定稿' && result.kind === 'success' ? result.message : null
  const resultMessage = view !== 'lineage' && result.kind !== 'success' && 'message' in result ? result.message : null
  return (
    <section
      className={view === 'library' ? 'workspace-tools' : 'workspace-bar'}
      data-testid={view === 'library' ? undefined : 'workspace-bar'}
      aria-label="当前工作区"
    >
      <div className="workspace-line">
        <div className="workspace-path">
          <span title={topic}>{topic}</span>
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
            <path d="M4 2.5 7.5 6 4 9.5" stroke="currentColor" fill="none" strokeWidth="1.4" />
          </svg>
          <span title={folder}>{folder ?? '当前文件夹'}</span>
        </div>
        <div className="workspace-controls">
          <div className="workspace-progress" aria-live="polite" data-save-state={writeState}>
            {writeLabel && <span>本地{writeLabel}</span>}
            {graphSuccess !== null ? (
              <span className="workspace-folder-state" role="status" data-testid="lineage-finalize-result">{graphSuccess}</span>
            ) : <span className="workspace-folder-state">{status}</span>}
            {status === '无法核实' && (
              <button type="button" aria-label="重试核实定稿状态" onClick={recheck}>重试</button>
            )}
          </div>
          {view !== 'lineage' && (
            <div className="workspace-actions">
              {view === 'library' ? <WorkspaceHistoryButtons surface="workspace" /> : <ReaderHistoryFallback />}
              <FolderFinalizeButton />
            </div>
          )}
        </div>
      </div>
      {(resultMessage || showGraphIssue || issues.length > 0) && (
        <div className="workspace-issues" role="alert">
          {issues.map((item) => (
            <div key={item.paperId}>
              <PaperIssueText issue={item} />
              <button type="button" disabled={blocked} onClick={() => requestOpenPaper(item.paperId, source.folderId)}>
                返回原篇处理
              </button>
            </div>
          ))}
          {showGraphIssue && (
            <div>
              <span>脉络图「{folder ?? '当前文件夹'}」：{graphIssue}</span>
              <button type="button" disabled={blocked} onClick={() => requestFolderSelection(source.folderId, { kind: 'lineage' })}>
                返回原图处理
              </button>
            </div>
          )}
          {resultMessage && <div>{resultMessage}</div>}
        </div>
      )}
    </section>
  )
}

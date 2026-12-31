import type { ComponentProps } from 'react'
import { requestLibrarySelection } from '../../app/folder-navigation'
import { canUseLibraryRows, useLibraryStore } from './library.store'
import { PaneSeparator } from './PaneSeparator'
import { PaperDetailPanel } from './PaperDetailPanel'
import { PaperList } from './PaperList'
import type { DetailOpenControl } from './use-detail-open'
import { LIB_DRAWER_MAX_WIDTH, LIB_DRAWER_MIN_WIDTH, type LibPaneWidths } from './use-lib-pane-widths'

/** 普通行和详情始终只接当前夹。检索时撤行，隐藏而不卸载原详情，保留失焦后待处理的标签输入。 */
export function LibraryBody(props: {
  panes: LibPaneWidths
  detail: DetailOpenControl
} & Pick<ComponentProps<typeof PaperList>, 'tagColorByName' | 'hitPaperId' | 'onRowContextMenu'>): JSX.Element {
  const { detail, panes } = props
  const searching = useLibraryStore((s) => s.topicSearch !== null)
  const papers = useLibraryStore((s) => s.papers)
  const selectedId = useLibraryStore((s) => s.selectedId)
  const offset = useLibraryStore((s) => s.query.offset)
  const loading = useLibraryStore((s) => s.loading)
  const openPaper = useLibraryStore((s) => s.openPaper)
  const rowsReady = useLibraryStore(canUseLibraryRows)
  return (
    <div className="lib-body" hidden={searching}>
      {!searching && (
        <div className="lib-main-col">
          {loading && (
            <p className="px-1 py-0.5 text-xs" style={{ color: 'var(--text-dim)' }}>
              正在加载文献列表…
            </p>
          )}
          <PaperList
            papers={papers}
            offset={offset}
            selectedId={selectedId}
            onSelect={requestLibrarySelection}
            onOpen={openPaper}
            tagColorByName={props.tagColorByName}
            hitPaperId={props.hitPaperId}
            onRowContextMenu={props.onRowContextMenu}
            disabled={!rowsReady}
          />
        </div>
      )}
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
  )
}

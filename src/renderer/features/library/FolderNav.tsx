/**
 * [F-UIRES-01 批 A] FolderNav —— 左栏资源管理器导航（FolderFilter 退役承接
 * 件，设计稿 §2.1/§2.2+§3.1；mockup .fnav 逐值）。拆件：FolderNavRows.tsx
 * （列表段渲染——250 行红线 R9 预案）+useFolderDrop.ts（拖放目标逻辑）。
 *
 * ── 行为层 ──（详注释契约见拆件 FolderNavRows/useFolderDrop 头）
 * - 导航行=真实夹清单（paperCount=行计数单源 folders.list——RR1-2；[T6.1-B]
 *   「全部文献」虚拟行与隐式全库回退退役：普通列表只查已核真实夹）+引导态
 *   隐藏面（INV-87）；
 *   右键三件=行内重命名（三键+F2+双击等价——批 α 2026-10-03 用户裁决翻转）
 *   /静默判据删除/脉络跳转；
 *   CONFLICT→toast+保留输入；行内编辑×folders.changed=输入保留；busy 禁用
 *   清单（§2.1）；[T6.1-B] folders.changed 失效沿=重核信号：选中夹消失只触发
 *   活动夹 resolve 重核（主端结构回退裁决），不按通知擅自切夹；未消失沿保留
 *   onMutated 联动（计数/列表刷新）
 *
 * ── 接口层 ──
 * - export function FolderNav(props: { query; onMutated; guideHidden?; renderDirectory })
 *   （[T6.1-B] onChange 随范围收紧退役——行点击/右键进图改走
 *   app/folder-navigation 的 requestFolderSelection 唯一请求入口）
 *   [UI01] renderDirectory 必传：课题目录由组合根装配（ViewHost 恒注入
 *   WorkspaceDirectory）；本件只给出文件夹行、新建文件夹入口与其在途，
 *   不自带「文件夹」标题行与「新建文件夹」按钮
 *
 * ── 架构层 ──
 * - 目录数据=folder-catalog.store 共享读面（B2①收口——folders.list 域内单飞
 *   单点）；写路径 api 直调（hook 内）；计数=folders.list 载荷单源（RR1-2）
 * - 选夹/进图意图=feature→app 薄 import（switch-gate 同先例）；范围不在组件猜
 *
 * ── 生命周期层 ── / ── 文化层 ──
 * - 测试：tests/unit/renderer/folder-nav.test.tsx（迁移中——active-folder-* 为
 *   T6.1-B 行为对照）
 */
import { useEffect, useRef, useState } from 'react'
import type { Folder } from '@shared/models/folder'
import type { LibraryQuery } from '@shared/models/paper'
import { useImportBusyStore } from '../../shared/import-busy.store'
import { requestFolderSelection, requestActiveFolderRecheck } from '../../app/folder-navigation'
import { useDirectoryFolderRecheck } from '../../app/use-directory-folder-recheck'
import { FolderDeleteDialog } from './FolderDialogs'
import { FolderMenu } from './FolderMenu'
import { FolderNavRows } from './FolderNavRows'
import { DirectoryPane, type RenderDirectory } from './DirectoryPane'
import { RetryButton } from '../../shared/ui/RetryButton'
import { useFolderCatalog } from './folder-catalog.store'
import { useCascadeGuard } from './useCascadeGuard'
import { useFolderDeleteFlow } from './useFolderDelete'
import { useFolderNavEdit } from './useFolderNavEdit'
import { useFolderDrop } from './useFolderDrop'
import { useLibraryDnd } from './library-dnd.store'

interface MenuState {
  folder: Folder
  anchor: { x: number; y: number }
}

export function FolderNav(props: {
  query: LibraryQuery
  /** 文件夹域变更后上抛（LibraryPage 注入 library load——计数/列表联动） */
  onMutated: () => void
  /** [INV-87] 引导态（App isGuideState 注入）——隐藏分隔线/列表/新建 */
  guideHidden?: boolean
  /** [UI01] 课题目录（组合根装配，必传）：收文件夹行、新建文件夹入口（引导态
   *  不给）与其在途、当前课题实时篇数；本件不另出标题行或按钮。 */
  renderDirectory: RenderDirectory
}): JSX.Element {
  const { query, onMutated } = props
  const guideHidden = props.guideHidden ?? false
  // 共享目录读面（B2①收口——changed 订阅单点在 store；写路径收口链的 reload
  // 同走 catalog 单飞口）
  const { folders, invalidations, loading: catalogLoading, load: loadFolders } = useFolderCatalog()
  const catalogError = useFolderCatalog((s) => s.error)
  const importBusy = useImportBusyStore((s) => s.busy)
  const dndOver = useLibraryDnd((s) => s.over)
  const { rowDragOver, rowDragLeave, rowDrop, navDragOver, navDrop } = useFolderDrop(folders)
  const [menu, setMenu] = useState<MenuState | null>(null)
  const [deleteDialog, setDeleteDialog] = useState<Folder | null>(null)

  // [F-DBCAMP-01 U6] 级联两次确认=弹窗路径 onGate+静默路径 onSilentCascade
  //（第二窗/错误窗=cascade.dialog 挂载——LibraryPage 同型）
  const cascade = useCascadeGuard()
  // [T6.1-B] 删除流收尾只触发重核不按通知切夹（scope 回退判定随 useFolderDelete
  // 收紧退役——被删夹若为当前夹，主端结构回退后由重核按实夹安装）
  const { requestDelete, handleDeleted } = useFolderDeleteFlow({
    onMutated,
    reload: loadFolders,
    onHasAssets: (f) => setDeleteDialog(f),
    onSilentCascade: (req) => cascade.runWithCascade(req)
  })

  useEffect(() => {
    void loadFolders()
  }, [loadFolders])

  // [UI01 / E4] 图页回库时即使没收到通知，也要用首次成功的新清单检查缺夹。
  // 首帧可能仍持有上次目录；上面的挂载效应已同步置 loading，不能提前消费旧快照。
  // [T6.1-B] 首拉和自驱重载不触发列表联动。之后只处理 folders.changed 失效沿，
  // 缺夹只请主端重核；未消失才联动篇数和列表（移动、删除、新建共用该广播）。
  const recheckOpening = useDirectoryFolderRecheck()
  const seenInvRef = useRef<number | null>(null)
  useEffect(() => {
    if (catalogLoading || catalogError !== null || folders === null) return
    const first = seenInvRef.current === null
    if (first && useFolderCatalog.getState().loading) return
    if (invalidations === seenInvRef.current) return
    seenInvRef.current = invalidations
    const scope = query.folderScope
    if (scope?.kind === 'folder' && !folders.some((f) => f.id === scope.folderId)) {
      if (!first) requestActiveFolderRecheck()
      else if (!guideHidden) recheckOpening(scope.folderId)
      return
    }
    if (!first) onMutated()
  }, [folders, invalidations, catalogLoading, catalogError, onMutated, query.folderScope, guideHidden, recheckOpening])

  // [RR1] 行内编辑流拆件（新建/重命名/提交门/在途守卫——useFolderNavEdit）
  const edit = useFolderNavEdit({
    onMutated,
    reloadFolders: loadFolders
  })

  const scope = query.folderScope

  function openInLineageGraph(folderId: string): void {
    // [T6.1] 右键与普通选夹共用 W6a；按当前实夹而非上次图投影判断，核成才广播。
    setMenu(null)
    requestFolderSelection(folderId, { kind: 'lineage' })
  }

  const rows = !guideHidden && (
    <>
      {catalogError !== null && (
        <div role="alert" className="directory-load-error">
          <span>{catalogError}</span>
          <RetryButton onClick={() => void loadFolders()} />
        </div>
      )}
      <FolderNavRows
        folders={folders ?? []}
        scope={scope}
        importBusy={importBusy}
        renaming={edit.renaming}
        creating={edit.creating}
        dndOver={dndOver}
        setRenaming={edit.setRenaming}
        setCreating={edit.setCreating}
        openRenaming={edit.openRenaming}
        submitCreate={edit.commitCreate}
        submitRename={edit.commitRename}
        skipBlur={edit.skipBlur}
        onSelectFolder={(folderId) => requestFolderSelection(folderId)}
        onFolderContextMenu={(f, pos) => setMenu({ folder: f, anchor: pos })}
        onRowDragOver={rowDragOver}
        onRowDragLeave={rowDragLeave}
        onRowDrop={rowDrop}
      />
    </>
  )

  return (
    <DirectoryPane activeId={scope?.kind === 'folder' ? scope.folderId : undefined} onDragOver={navDragOver} onDrop={navDrop}>
      {props.renderDirectory({
        children: rows,
        onCreateFolder: guideHidden ? undefined : edit.openCreating,
        folderBusy: importBusy || edit.creating,
        currentCount: folders?.reduce((sum, f) => sum + f.paperCount, 0)
      })}

      {menu !== null && (
        <FolderMenu
          folder={menu.folder}
          anchor={menu.anchor}
          busy={importBusy}
          onClose={() => setMenu(null)}
          onRename={(f) => {
            setMenu(null)
            edit.openRenaming({ folderId: f.id, value: f.name })
          }}
          onDelete={(f) => {
            setMenu(null)
            void requestDelete(f)
          }}
          onOpenLineage={(f) => openInLineageGraph(f.id)}
        />
      )}

      {deleteDialog !== null && (
        <FolderDeleteDialog
          key={deleteDialog.id}
          folder={deleteDialog}
          onGate={() => cascade.gate({ scope: 'folder', anchorId: deleteDialog.id })}
          onClose={() => setDeleteDialog(null)}
          onDone={handleDeleted}
        />
      )}
      {cascade.dialog}
    </DirectoryPane>
  )
}

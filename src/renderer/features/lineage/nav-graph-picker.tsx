// b3: P7-H
/**
 * [F-LGRAPH-01①U4] NavGraphPicker —— 导航窗格图/文件夹下拉（mockup §3.2-1；
 * 自 LineageGraphSwitcher 迁移：S2 导入 busy 禁切/S3 folders.changed 联动/
 * S4 当前图删除回退主图——语义行为面沿承，**并集首项退役**：每图只显示自身）。
 *
 * - 下拉形态=当前图名+▾；点开=文件夹平铺列表（图名=文件夹名单一真相源
 *   ——本件不自持名）；T5 点一下开/再点收起/点外部收起。
 * - [F-FOLDERFLOW-01] 图页选夹与库共用已核范围。跨夹先按 W6b 检查，核成
 *   再同步图和库；选夹期间可点回来源。没有在途选择时重选本图保留原图
 *   flush-first，已有可用会话不重取。清单缺夹须核实后才能回退。
 * - folders 上抛 onFoldersChange（宿主链路：NavPane→LineagePageBody→ModeBar
 *   图名消费——图名单源不破）。
 * - [B4 L2 断言翻转·RR14 退役] 原 saving×切图互锁（flushing/saving 态禁切图+
 *   禁用态样式 .nav-graph-btn:disabled 沿承+确认框不可达）随 per-folder 写链
 *   独立而退役：A 的在飞写只回写 A（挂起会话），saving 不阻切；同值重选=既有
 *   会话不双取（§8.3）。
 * - [B4 L2 断言翻转·②U1 退役] 原 dirty 切图两分支（暂存在场先挂起「未保存的
 *   修改」确认框——取消留守/「放弃修改」弃暂存）随 §2.5 #32 flush-first 语义
 *   替换：切换=提交草稿+A 未落定写即发落库（不弹弃改框）；原 [F-VISFB-63 S1]
 *   未收口草稿维（dirty∨pending 挂起）同并入 flush-first（草稿先 commit 入队）。
 * - [B4 L2] folders.changed 后的活动图重拉+dirty 跳过（S7 退化态）由 §2.6 #41
 *   和解链替代（结构事件→全 registry 失效+活动会话单飞和解）；已删夹会话处置
 *   （#42/#40）沿 lineage-folder-reconcile。
 * - [B4 L2 回炉 E4] 打开下拉即重拉活夹清单：无结构事件的后台变更（页面外直写
 *   库等）之后清单停在旧值，打开时重拉。
 * - [T6.1-B] 清单落定判据改已核 C：清单缺当前夹（含无广播开下拉的重拉）=先共
 *   用 B 重核（requestActiveFolderRecheck——主端核实删除与结构回退），过期清单
 *   不得自行换主图、不处置会话；清单含已核 C 才沿 lineage-folder-reconcile 的
 *   clean/kept 处置（IO clean 清会话+活动被清回退主图；有未决写保留走既有冲突
 *   径——未决不清、不把原稿投给主图）。C 未核（测试/装配窗）沿投影判读（既有
 *   #42/#40 路径不变）。
 */
import { useEffect, useRef, useState } from 'react'
import { api, unwrap, apiEvents } from '../../api/client'
import { useAsync } from '../../shared/hooks/useAsync'
import { useImportBusyStore } from '../../shared/import-busy.store'
import { requestActiveFolderRecheck, requestFolderSelection } from '../../app/folder-navigation'
import { useActiveFolderId } from '../../app/folder-command-state'
import { useLineageStore } from './lineage.store'
import { lineageFolderReconcile } from './lineage-folder-reconcile'

export interface NavFolder {
  id: string
  name: string
}

export function NavGraphPicker(props: {
  onFoldersChange?(folders: NavFolder[] | null): void
}): JSX.Element {
  const folderId = useLineageStore((s) => s.folderId)
  const importBusy = useImportBusyStore((s) => s.busy)
  const ctxFolderId = useActiveFolderId()
  const { data: folders, run: loadFolders } = useAsync(() => unwrap(api.folders.list({})), [])
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    void loadFolders()
  }, [loadFolders])

  // folders 上抛（图名消费链——首拉/重拉落定均上抛最新值）
  useEffect(() => {
    props.onFoldersChange?.(folders)
  }, [folders]) // 注：上抛回调经 props 每渲染新引用，仅随 folders 变化触发

  // folders.changed→重拉列表（S3 改名联动）。[B4 L2 §2.6 #41] 活动图重拉职责移交
  // 和解链：结构事件→全 registry 失效+活动会话单飞和解（App 级事件接线——
  // lineage-folder-reconcile bindLineageFolderEvents，脉络页不在场时挂起会话同样
  // 失效）；本件不再在事件后 load()，dirty 跳过（S7 退化态）随之退役。
  useEffect(
    () =>
      apiEvents.onFoldersChanged(() => {
        void loadFolders()
      }),
    [loadFolders]
  )

  // [T6.1] 首拉、事件及打开下拉重拉发现缺夹时，只请主端核实。回退后的
  // 会话清理仍走 #42/#40：IO clean 才清，未决稿保留给原有冲突处置。
  useEffect(() => {
    if (folders === null || ctxFolderId === null) return
    const alive = folders.map((f) => f.id)
    if (!alive.includes(ctxFolderId)) {
      requestActiveFolderRecheck()
      return
    }
    lineageFolderReconcile.onFoldersRefreshed(alive)
  }, [folders, ctxFolderId])

  // T5 外点收起（通用浮层规则）
  useEffect(() => {
    if (!open) return
    const onDoc = (e: MouseEvent): void => {
      if (rootRef.current !== null && !rootRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('click', onDoc)
    return () => {
      document.removeEventListener('click', onDoc)
    }
  }, [open])

  const currentName = folders?.find((f) => f.id === folderId)?.name ?? '主图'

  return (
    <div className="nav-graph" ref={rootRef} data-testid="lineage-nav-graph-root">
      <button
        type="button"
        className="nav-graph-btn"
        data-testid="lineage-nav-graph"
        disabled={importBusy}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => {
          // [B4 L2 回炉 E4·S4 恢复沿] 打开即重拉活夹清单：切到缓存会话零 graph IPC、
          // 不经 loading 重挂载——无结构事件的后台变更（页面外直写库等）之后，清单
          // 经此落定，由上方 [folders] effect 判定（缺当前夹=B 重核；含当前夹=交
          // lineage-folder-reconcile 处置已删会话）
          void loadFolders()
          setOpen((o) => !o)
        }}
      >
        <span className="nm">{currentName}</span>
        <span className="caret">▾</span>
      </button>
      {open && (
        <div className="nav-graph-menu" role="listbox" aria-label="图与文件夹" data-testid="lineage-nav-graph-menu">
          {(folders ?? []).map((f) => (
            <button
              type="button"
              role="option"
              key={f.id}
              aria-selected={f.id === folderId}
              data-folder-id={f.id}
              className={f.id === folderId ? 'nav-graph-item on' : 'nav-graph-item'}
              onClick={() => {
                // [T6.1] 同值重选保留 §8.3 的先提交后复用（不双取）。等待中
                // 点回来源夹仍是新意图，由选夹入口按第一笔实际结果处理。
                setOpen(false)
                requestFolderSelection(f.id, {
                  kind: 'picker', reselect: () => useLineageStore.getState().setFolder(f.id)
                })
              }}
            >
              {f.name}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/**
 * [SR-LIB-06→F-UIRES-01 批 A U2] ImportDropZone —— 导入条（42px 横条形态，
 * mockup .ibar 逐值；ImportTargetSelect 随批退役——「仅入文献库」选项退役
 * 2026-09-30 用户裁决，目标恒定语义 R2：folder 态=该文件夹；无筛选=主图
 * MAIN_GRAPH_ID，由 LibraryPage 投影注入）。
 * [F-ALIGN-01 D3 2026-10-04] main 侧单跳：三调用点（fromDialog/fromFolder/
 * apiDrag.importDropped）必携 targetFolderId——导入产物在 main 侧落夹建节点；
 * 原「导入成功逐 imported 论文 papers.moveFolder 挂接」后挂接链删除（中间
 * 失败窗口与逐个挂接的未落夹中间态消亡）。
 *
 * ── 行为层 ──
 * - 两按钮：「导入 PDF」→ api.import_.fromDialog({targetFolderId})；「导入
 *   文件夹」→ api.import_.fromFolder({targetFolderId})（R4 文案——hint=
 *   「或将 PDF 拖到此处导入」）
 * - 拖拽（P7E-02）：drop → window.apiDrag.importDropped(files, targetFolderId)
 *   ——File 经 preload webUtils 解析（.pdf 滤+数量上限）→ import/from-paths，
 *   renderer 全程不接触路径串；busy 期 drop 短路提示（零 invoke）
 * - drop 热区=导入条本体 div 级保持零变（R3——div 级热区语义不变）
 * - 目标徽标（.lib-import-target）：恒显「导入到：X」——X=当前夹名或主图名
 *   （catalog 名解析=每渲染 find；取数=挂载单飞，changed 失效沿自动保鲜——
 *   订阅收口 folder-catalog.store）
 * - 进行中：订阅 apiEvents.onImportProgress 显示进度（文件名 current/total）
 * - 进度事件会话身份过滤（F-D4 B 面，INV-52）：busy=false 忽略+sessionRef
 *   首事件锚定异身份忽略（本实例会话面——T6.3 原样保留）
 * - [T6.3] 并发单源=useImportBusyStore 全局：发起守卫/按钮禁用读全局——重挂
 *   窗不重复发起、不提前解忙（释放点唯一=发起闭包 finally）；切换/重核在途
 *   （folderTransitionBlocked）不新接冲突导入（info 告知零 invoke）
 * - 完成后 toast 汇总（成功 n/重复 m/失败 k）并经 onImported 通知父级刷新
 *   library.store；取消（空结果）静默
 * - [F-FOLDERFLOW-01 T6.3] 部分中止（ApiClientError.reason===IMPORT_PARTIAL——
 *   已有文献入库但来源夹失效）：失败反馈单口（import-feedback）先单发无载荷
 *   通知让 App 提取桥补查已建任务（原发起组件已换页/卸载时闭包仍可达），
 *   原错误 toast 展示一次；成功回调与重放零变
 *
 * ── 接口层 ──
 * - export function ImportDropZone(props: { onImported(): void;
 *     targetFolderId: string }): JSX.Element
 * - targetFolderId=LibraryPage 传入的已核实文件夹 ID（INV-NEW-2）。
 *   首次进入和结构回退也使用真实 ID，不在导入时另选主图。
 *
 * ── 架构层 ── / ── 生命周期层 ── / ── 文化层 ──
 * - 路径合法来源=main 侧系统对话框 + 拖拽 File 经 preload webUtils 解析
 *   （apiDrag 单口，INV-07 修订）；renderer 无路径字面量（INV-09 不变）
 * - 进度订阅在卸载时退订；busy 期间按钮禁点防重复发起
 */
import { useEffect, useRef, useState } from 'react'
import type { DragEvent } from 'react'
import { api, apiEvents, unwrap } from '../../api/client'
import type { Result } from '@shared/app-error'
import type { ImportProgressEvent, ImportResult } from '@shared/ipc/schemas'
import { useImportBusyStore } from '../../shared/import-busy.store'
import { folderTransitionBlocked } from '../../app/folder-command-state'
import { Button } from '../../shared/ui/Button'
import { showToast } from '../../shared/ui/Toast'
import { useFolderCatalog } from './folder-catalog.store'
import { reportImportError, reportImportResult } from './import-feedback'

/** 拖拽悬停提示（P7E-02 已接线：松手即经 preload 桥导入） */
const DROP_HINT = '松开以导入 PDF 文件'

/** busy 期再拖入的短路提示（D5——不发起第二次导入） */
const IMPORT_BUSY_HINT = '导入进行中，请稍候'

/** [T6.3] 切库在途（选夹回执未落定）新接导入的拒绝告知（动作型 info） */
const IMPORT_SWITCH_PENDING = '文件夹切换中，请稍候再导入'

/** [R4] hint 文案（div 级热区事实口径——非 mockup「窗口任意位置」勘误版） */
const DRAG_HINT = '或将 PDF 拖到此处导入'

/** 进度阶段中文标签（与 ImportProgressEvent.phase 一一对应） */
const PHASE_LABEL: Record<ImportProgressEvent['phase'], string> = {
  scanning: '扫描文件',
  copying: '复制文件',
  extracting: '提取元数据',
  done: '完成'
}

type ImportMode = 'dialog' | 'folder'

/** 导入调用形态：dialog/folder/drag 三入口共用 runImport 壳（P7E-02 泛化，壳行为零变） */
type ImportCall = () => Promise<Result<ImportResult>>

/** 组装进度文案：阶段 + （current/total）+ 文件名 */
function progressText(e: ImportProgressEvent): string {
  const pos = e.total > 0 ? `（${e.current}/${e.total}）` : ''
  return e.fileName !== '' ? `${PHASE_LABEL[e.phase]}${pos} ${e.fileName}` : `${PHASE_LABEL[e.phase]}${pos}`
}

export function ImportDropZone(props: {
  onImported: () => void
  /** [F-UIRES-01 R2→F-ALIGN-01 D3] 导入目标文件夹 id（folder 态=该夹；无筛选
   *  =主图 '__main__'——LibraryPage 投影单源；三调用点必携，恒非空 INV-NEW-2） */
  targetFolderId: string
}): JSX.Element {
  const { onImported, targetFolderId } = props
  // [T6.3] 并发单源=useImportBusyStore 全局：发起守卫/按钮禁用读全局——组件
  // 重挂窗不重复发起、不提前解忙（本地 state 快照随挂卸丢失）
  const busy = useImportBusyStore((s) => s.busy)
  const [progress, setProgress] = useState<ImportProgressEvent | null>(null)
  // 本实例会话显示态（F-D4 契约原样保留：进度行/事件过滤按本实例发起的会话
  // 走——重挂窗不显示他实例会话的进度行，INV-52 B 面 busy=false 忽略+不锚定）
  const [sessionBusy, setSessionBusy] = useState(false)
  const [dragging, setDragging] = useState(false)
  // [RR1-9/d1-N7 勘正] 文件夹名解析（catalog 共享读面——仅取名）：取数=挂载
  // 单飞，changed 失效沿自动保鲜（他页变更/导入链 moveFolder 广播）；名解析=
  // 每渲染 find（targetFolderId 切换不重取——数据已覆盖全部文件夹行）
  const folders = useFolderCatalog((s) => s.folders)
  const loadCatalog = useFolderCatalog((s) => s.load)
  useEffect(() => {
    void loadCatalog()
  }, [loadCatalog])
  const targetName = folders?.find((f) => f.id === targetFolderId)?.name
  // busy 全局信号（S2：目录夹行与进图菜单禁用，离夹时仍查在途导入）
  const setImportBusy = useImportBusyStore((s) => s.setBusy)
  // busy 镜像（订阅回调读旧闭包问题——state 与 ref 双写，F-D4；本实例会话面）
  const busyRef = useRef(false)
  // 会话身份锚点：本会话首个进度事件建立；runImport 入口重置（F-D4）
  const sessionRef = useRef<string | null>(null)

  // 订阅 main 侧导入进度推送；卸载时退订，避免泄漏回调。
  // 三滤（F-D4 B 面，INV-52）：busy=false 忽略 + 异身份忽略 + 首事件锚定
  useEffect(() => {
    const unsubscribe = apiEvents.onImportProgress((e) => {
      // 终局后迟到事件不改在途相（busy 门挡渲染之外，state 写也挡住）
      if (!busyRef.current) return
      if (sessionRef.current === null) sessionRef.current = e.sessionId
      else if (sessionRef.current !== e.sessionId) return
      setProgress(e)
    })
    return unsubscribe
  }, [])

  async function runImport(call: ImportCall): Promise<void> {
    // [T6.3] 发起守卫读全局 busy——重挂窗不重复发起；释放唯一=发起方闭包
    // finally（不提前解忙）
    if (useImportBusyStore.getState().busy) return
    // [T6.3] 切换/重核在途不新接冲突导入（folderTransitionBlocked 单源）
    if (folderTransitionBlocked()) {
      showToast(IMPORT_SWITCH_PENDING, 'info')
      return
    }
    sessionRef.current = null
    busyRef.current = true
    setSessionBusy(true)
    setImportBusy(true)
    setProgress(null)
    try {
      const result = await unwrap(call())
      // [F-ALIGN-01 D3] main 侧单跳：落夹+建节点在 importOne 事务内完成——
      // renderer 无后挂接链（逐个 moveFolder 的中间失败窗口消亡）
      reportImportResult(result, onImported)
    } catch (e) {
      // 失败反馈单口（import-feedback）：部分中止先单发通知，再按原错误面 toast
      reportImportError(e)
    } finally {
      busyRef.current = false
      setSessionBusy(false)
      setImportBusy(false)
      setProgress(null)
    }
  }

  function startButtonImport(mode: ImportMode): void {
    void runImport(
      mode === 'dialog'
        ? () => api.import_.fromDialog({ targetFolderId })
        : () => api.import_.fromFolder({ targetFolderId })
    )
  }

  // 拖拽悬停高亮（D1）；[F-UIRES-01 §2.5] 两域判别——仅响应 OS 文件拖入
  // （types 含 Files）；内部行拖拽（自定义 MIME）不触发导入辉光/热区
  function handleDragOver(e: DragEvent<HTMLDivElement>): void {
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    setDragging(true)
  }

  // 拖拽导入（P7E-02）：busy 短路提示（D5，零 invoke）；否则 File 列表交 preload 桥
  // ——解析/.pdf 滤/数量上限全在 preload 堆内，路径串零接触 renderer（INV-54）
  function handleDrop(e: DragEvent<HTMLDivElement>): void {
    e.preventDefault() // 同时阻止浏览器默认打开文件
    setDragging(false)
    // [F-UIRES-01 §2.5] 内部行拖拽释放在导入条=非导入语义（无 Files）→忽略
    if (!e.dataTransfer.types.includes('Files')) return
    if (useImportBusyStore.getState().busy) {
      showToast(IMPORT_BUSY_HINT, 'info')
      return
    }
    const files = [...e.dataTransfer.files]
    void runImport(() => window.apiDrag.importDropped(files, targetFolderId))
  }

  return (
    <div
      onDragOver={handleDragOver}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
      className={`lib-dropzone${dragging ? ' lib-dropzone-dragging' : ''}`}
    >
      <div className="lib-ibar-main">
        <Button variant="secondary" size="sm" disabled={busy} onClick={() => startButtonImport('dialog')}>
          导入 PDF
        </Button>
        <Button variant="secondary" size="sm" disabled={busy} onClick={() => startButtonImport('folder')}>
          导入文件夹
        </Button>
        <span className="lib-ibar-hint">{dragging ? DROP_HINT : DRAG_HINT}</span>
      </div>
      <span className="lib-import-target">
        <svg aria-hidden="true" viewBox="0 0 24 24">
          <path d="M4 6c0-1 1-2 2-2h4l2 2h6c1 0 2 1 2 2v9c0 1-1 2-2 2H6c-1 0-2-1-2-2z" />
        </svg>
        {`导入到：`}
        <b title={targetName ?? undefined}>{targetName ?? '…'}</b>
      </span>
      {sessionBusy && (
        <span role="status" className="lib-ibar-progress">
          {progress !== null ? progressText(progress) : '正在打开选择窗口…'}
        </span>
      )}
    </div>
  )
}

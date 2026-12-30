/**
 * [T3-P2 / UI01] 72px 窄轨只提供视图、下载和设置。课题操作在文献库目录中，
 * 清单或活动夹未就绪、默认课题仍在引导态时，所有按钮原生禁用（INV-35、87）。
 * [B4-A R2 §10.1] 两个未定稿角标由 App 注入，不订阅读器或脉络图的域 store。
 * [前端四期 B2] 图标沿用 v2，皮肤在 theme-shell.css；下载仍提示尚未实现。
 * 验证：app-shell.test.tsx、ws-guide-state.test.tsx、shell-rail.spec.ts。
 */
import { showToast } from '../shared/ui/Toast'
import { ICON_READER, ICON_SETTINGS } from '../shared/icons'
import brand from './synapse.svg'
import { isGuideState, useWorkspaceStore } from '../features/workspaces/workspace.store'

export type ViewId = 'library' | 'reader' | 'lineage' | 'settings'

/** 下载占位文案（[v2 第二期] 入口语义统一「下载文献 PDF 到相应文件夹」——
 *  功能未完成仍如实标规划中，不假装已下载） */
const DL_TOAST_TEXT = '下载文献 PDF 到相应文件夹 · 规划中（未实现）'

/** 视图四项（顺序=mockup rail：文献库→阅读器→脉络；设置贴底独立渲染） */
const VIEWS: Array<{ id: ViewId; label: string; icon: JSX.Element }> = [
  {
    id: 'library',
    label: '文献库',
    icon: (
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <path d="M5 4h4v16H5zM10 4h4v16h-4zM15.5 5l3.6-.8 3 14.8-3.6.8z" />
      </svg>
    )
  },
  {
    id: 'reader',
    label: '阅读器',
    // [前端四期 B2] i-reader 上收 shared/icons（设置五类导航共用——单源不留两套）
    icon: ICON_READER
  },
  {
    id: 'lineage',
    label: '脉络',
    icon: (
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <circle cx="6" cy="6" r="2" />
        <circle cx="18" cy="6" r="2" />
        <circle cx="12" cy="18" r="2" />
        <path d="m7.5 7.5 3 8.5M16.5 7.5l-3 8.5M8 6h8" />
      </svg>
    )
  }
]

/** 下载图标（v2 i-download——落盘箭头；A8 文献搜索与下载引擎占位） */
const ICON_DL = (
  <svg aria-hidden="true" viewBox="0 0 24 24">
    <path d="M12 3v12M7 10l5 5 5-5M4 17v4h16v-4" />
  </svg>
)

export function Rail(props: {
  view: ViewId
  onView: (v: ViewId) => void
  /** [B4-A R2 §10.1] 阅读器角标=全部打开 tab 的 unfinalized OR（App 注入） */
  readerUnfinalized?: boolean
  /** [B4-A R2 §10.1/§15] 脉络角标=全部 folder 会话 unfinalized OR（R2 阶段
   *  App 侧恒 false 占位——主控终裁 7；L1 换真值） */
  lineageUnfinalized?: boolean
  /** 课题库或当前夹尚未核实。 */
  businessLocked?: boolean
}): JSX.Element {
  const locked = useWorkspaceStore((s) => !s.currentId || isGuideState(s))
  const viewLocked = locked || props.businessLocked === true

  return (
    <nav className="rail" aria-label="主导航">
      {/* [UI01] 轨顶与安装图标同图形；沿用 v2 第二期对 A15 的决定，仅标识、不可点击。 */}
      <div className="rail-brand" aria-hidden="true">
        <img src={brand} width="28" height="28" alt="" />
      </div>
      <button
        type="button"
        className="rail-item"
        aria-label="下载"
        title="下载文献 PDF 到相应文件夹（规划中）"
        disabled={viewLocked}
        onClick={() => showToast(DL_TOAST_TEXT, 'info')}
      >
        {ICON_DL}
        <span className="lb">下载</span>
      </button>
      {VIEWS.map((item) => (
        <button
          key={item.id}
          type="button"
          className={`rail-item${props.view === item.id ? ' active' : ''}`}
          aria-label={item.label}
          aria-current={props.view === item.id ? 'page' : undefined}
          disabled={viewLocked}
          onClick={() => props.onView(item.id)}
        >
          {item.icon}
          <span className="lb">{item.label}</span>
          {/* [B4-A R2 §10.1] U 角标（未定稿 OR——值经 props 注入；reader=真值
              翻转、lineage=R2 恒 false 占位）；角标不参与可点性 */}
          {item.id === 'reader' && props.readerUnfinalized === true && (
            <span className="rail-dot" data-testid="rail-reader-dot" aria-hidden="true" />
          )}
          {item.id === 'lineage' && props.lineageUnfinalized === true && (
            <span className="rail-dot" data-testid="rail-lineage-dot" aria-hidden="true" />
          )}
        </button>
      ))}
      <button
        type="button"
        className={`rail-item rail-foot${props.view === 'settings' ? ' active' : ''}`}
        aria-label="设置"
        aria-current={props.view === 'settings' ? 'page' : undefined}
        disabled={viewLocked}
        onClick={() => props.onView('settings')}
      >
        {ICON_SETTINGS}
        <span className="lb">设置</span>
      </button>
    </nav>
  )
}

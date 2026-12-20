/**
 * [F-WS-02] WorkspacesPage —— 课题管理独立视图页（Rail 课题钮路由至此，
 * 取代退役弹层 WsRailPopover；[B4-A R2 §11.1] 拆件：列表=WorkspaceList、
 * 新建行=WorkspaceCreateRow——本件留页面骨架+切换/新建/改名编排）。
 *
 * ── 行为层 ──
 * - 列表/新建/改名经拆件呈现（纯受控）；点卡（目标 id）/创建即切（目标 name）
 *   走共用切换编排 runSwitch（页内 busy 锁+切换处理中通知宿主）→switchTo(id,
 *   {dirty, prepare, gate, afterSwitch})。[B4-A R2 §2.5 #38] prepare 全量收口，
 *   失败留本页重试；切换成功才由 afterSwitch 清史，随后 reload。
 * - 改名：行内编辑（确定→rename IPC+store items 即时改名；取消还原）；空名
 *   =既有 toast
 * - 引导态窗口（INV-87 三条件成立）：页首引导提示行；卡片仍显实名
 * - 失败面：store error 非空→错误行+「重试」（load() 重跑）
 *
 * ── 接口层 ──
 * - WorkspacesPage 的 dirty 与切换回调由 App 组合根注入，禁跨域 store 互引。
 *
 * ── 架构层 ──
 * - 本域 store（workspace.store）+ shared/ui；动作型失败 catch 后 toast
 * - 皮肤住 workspace.css（.ws-page 族；theme.test.ts wsCss 读取面）
 *
 * ── 生命周期层 ──
 * - 不做：删除课题（ADR-0018 v1 边界）；跨课题检索；色标持久化
 *
 * ── 文化层 ──
 * - 测试：tests/unit/renderer/workspaces-page.test.tsx（always-active）
 *   +tests/e2e/workspaces.spec.ts（真 Chromium 切换链）
 */
import { useEffect, useRef, useState } from 'react'
import { ApiClientError } from '../../api/client'
import { showToast } from '../../shared/ui/Toast'
import { RetryButton } from '../../shared/ui/RetryButton'
import { OP_FAILED } from '../../shared/ui-constants'
import { isGuideState, useWorkspaceStore } from './workspace.store'
import { WorkspaceList } from './WorkspaceList'
import { WorkspaceCreateRow } from './WorkspaceCreateRow'
import './workspace.css'

// [B4-A R2 §11.1 拆件] WS_DOT_PALETTE 单源迁驻 WorkspaceList.tsx——此处再导出
// 保持既有 import 面（workspaces-page.test 锚）零迁移
export { WS_DOT_PALETTE } from './WorkspaceList'

/** 引导态提示文案（D2：课题图标进管理页引导新建——仅三条件成立时渲染） */
const GUIDE_HINT = '尚未选择课题（待选择）——新建一个课题即可开始使用；重命名默认课题也会解除引导'

export function WorkspacesPage(props: {
  dirty: boolean
  /** [F-FOLDERFLOW-01] 通知 App 限制离页；页内 busy 还包括不限制离页的改名。 */
  onSwitchPending?: (pending: boolean) => void
  /** [B4-A R2 §2.5 #38] 全量 flush 和落定后复查（App 注入 workspace-switch） */
  prepare?: () => Promise<boolean>
  /** [F-UNDOHIST-02 W6、T6.2] App 注入来源工作检查，准备后复查。true=拦。 */
  gate?: (targetId: string) => boolean | Promise<boolean>
  recheck?: (targetId: string) => Promise<boolean>
  /** [F-UNDOHIST-02 W6] App 注入 clearAllMemoryHistoryForSwitch，
   *  仅在 switch 成功后、reload 前清史。 */
  afterSwitch?: () => void
  onSwitchFailed?: () => Promise<void>
  folderError?: string | null
}): JSX.Element {
  const items = useWorkspaceStore((s) => s.items)
  const currentId = useWorkspaceStore((s) => s.currentId)
  const error = useWorkspaceStore((s) => s.error)
  const load = useWorkspaceStore((s) => s.load)
  const create = useWorkspaceStore((s) => s.create)
  const rename = useWorkspaceStore((s) => s.rename)
  const switchTo = useWorkspaceStore((s) => s.switchTo)
  const [newName, setNewName] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)

  /** [F-UIRES-02 R2] 进入重命名会话（「重命名」钮与 R4 双击共用口） */
  function openRename(w: { id: string; name: string }): void {
    setEditingId(w.id)
    setDraft(w.name)
  }

  // [W2 小挂账] 挂载重拉一次（仅非引导态）：导入后计数会话内陈旧——专职管理页
  // 使陈旧性升格为主数据面可见，挂载沿自愈（成本一次 IPC）
  const guide = isGuideState({ items, currentId })
  const mountPulledRef = useRef(false)
  useEffect(() => {
    if (mountPulledRef.current) return
    mountPulledRef.current = true
    if (!guide) void load()
  }, [guide, load])

  /** [B4-A R2 / F-UNDOHIST-02 W6 C4] 两个入口共用 gate、全量 prepare 和 afterSwitch。
   *  在第一次等待前限制离页，覆盖新建及清单刷新。取消、拦截或失败时留在原课题，
   *  恢复导航；成功后由 store 重载，新页面接手导航。 */
  async function runSwitch(target: { id: string } | { name: string }): Promise<void> {
    if (busy || ('id' in target && target.id === currentId)) return
    setBusy(true)
    props.onSwitchPending?.(true)
    let switched = false
    try {
      const id = 'id' in target ? target.id : await create(target.name)
      switched = await switchTo(id, {
        dirty: props.dirty,
        prepare: props.prepare,
        gate: props.gate,
        recheck: props.recheck,
        afterSwitch: props.afterSwitch,
        onSwitchFailed: props.onSwitchFailed
      })
      // 输入框清空时点不变：switchTo 完成（含门拒/取消）才清，抛错保留草稿
      if ('name' in target) setNewName('')
    } catch (e) {
      showToast(e instanceof ApiClientError ? e.message : OP_FAILED, 'error')
    } finally {
      setBusy(false)
      if (!switched) props.onSwitchPending?.(false)
    }
  }

  /** 新建=创建即切（IO dirty 确认在 store.switchTo 内；取消时清单已刷新可见）。
   *  [F-UNDOHIST-02 W6] 新建即切走同一 store 门位（C4 双透传）：被拦不删除
   *  新课题（create 已成功、清单已刷新——本来无删除路径） */
  function submitCreate(): void {
    const trimmed = newName.trim()
    if (trimmed === '') {
      showToast('请输入课题名称', 'info')
      return
    }
    void runSwitch({ name: trimmed })
  }

  /** 行内改名（value=子件 DOM 定案值；成功后 store items 即时改名） */
  async function submitRename(id: string, value: string): Promise<void> {
    const trimmed = value.trim()
    if (trimmed === '') {
      showToast('课题名称不能为空', 'info')
      return
    }
    if (busy) return
    setBusy(true)
    try {
      await rename(id, trimmed)
      setEditingId(null)
    } catch (e) {
      showToast(e instanceof ApiClientError ? e.message : OP_FAILED, 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="ws-page">
      <h2>课题管理</h2>
      {/* [B4-A R2 §2.5 #38] 弃改语义退役——切换前先保存全部修改（失败留旧课题） */}
      <p className="ws-sub">每个课题拥有独立的文献库与发展脉络；切换即整体切换，切换前将先保存全部修改。</p>
      {guide && <p className="ws-guide">{GUIDE_HINT}</p>}
      {props.folderError && (
        <div className="ws-error" role="alert">
          <span>{props.folderError}。请刷新清单后重新选择课题。</span>
          <button type="button" className="ws-retry" disabled={busy} onClick={() => void load()}>刷新课题清单</button>
        </div>
      )}
      {error !== null ? (
        // 失败面：store error 契约的壳层兑现点
        <div className="ws-error" role="alert">
          <span>课题列表加载失败：{error}</span>
          <RetryButton className="ws-retry" onClick={() => void load()} />
        </div>
      ) : (
        <WorkspaceList
          items={items}
          currentId={currentId}
          editingId={editingId}
          draft={draft}
          onDraftChange={setDraft}
          onPick={(id) => void runSwitch({ id })}
          onOpenRename={openRename}
          onSubmitRename={(id, value) => void submitRename(id, value)}
          onCancelRename={() => setEditingId(null)}
        />
      )}
      <WorkspaceCreateRow
        name={newName}
        onNameChange={setNewName}
        onSubmit={() => void submitCreate()}
        onClear={() => setNewName('')}
      />
    </div>
  )
}

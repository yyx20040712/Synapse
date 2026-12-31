/**
 * [UI01] 文献库目录的课题切换、新建与改名。普通目录和故障回选使用同一切换流程。
 *
 * ── 行为层 ──
 * - 选择课题（目标 id）与创建即切（目标 name）走同一切换编排 runSwitch（页内
 *   busy 锁+切换处理中通知宿主）→switchTo(id, {dirty, prepare, gate, recheck,
 *   afterSwitch})。[B4-A R2 §2.5 #38] prepare 全量收口，失败留原地重试；
 *   切换成功才由 afterSwitch 清史，随后 reload。当前课题行只收展、不上抛选择
 *   （WorkspaceTreeTopics），本件不另订阅 currentId 或判断当前项；同值由
 *   store.switchTo 幂等直返。
 * - 新建输入的清空时点不变：switchTo 完成（含门拒/取消）才清，抛错保留草稿。
 * - 改名：行内编辑（确定→rename IPC+store items 即时改名；取消还原）；空名
 *   =既有 toast。改名在途也占页内 busy，但不限制离页。
 *
 * ── 接口层 ──
 * - export interface WorkspaceActionProps / WorkspaceActions
 * - export function useWorkspaceActions(props: WorkspaceActionProps): WorkspaceActions
 * - 清单首次装载由 App 发起，目录挂载不重拉。
 *
 * ── 架构层 ──
 * - 本域 store（workspace.store）+ shared/ui；动作型失败 catch 后 toast
 * - dirty 与切换回调由 App 组合根注入，禁跨域 store 互引
 *
 * ── 文化层 ──
 * - 测试：workspaces-page*.test.tsx、workspace-directory.test.tsx。
 */
import { useState } from 'react'
import { ApiClientError } from '../../api/client'
import { showToast } from '../../shared/ui/Toast'
import { OP_FAILED } from '../../shared/ui-constants'
import { useWorkspaceStore } from './workspace.store'

/** 课题动作的宿主注入面（App 组合根提供） */
export interface WorkspaceActionProps {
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
}

export interface WorkspaceActions {
  /** 新建课题名称草稿（创建或切换抛错时保留） */
  newName: string
  setNewName(name: string): void
  /** 行内改名会话：editingId=正在改名的课题，draft=该行输入 */
  editingId: string | null
  draft: string
  setDraft(draft: string): void
  /** 页内 busy：切换或改名在途（切换在途另经 onSwitchPending 限制离页） */
  busy: boolean
  /** [F-UIRES-02 R2] 进入重命名会话（双击、F2 与行菜单共用口） */
  openRename(w: { id: string; name: string }): void
  runSwitch(target: { id: string } | { name: string }): Promise<void>
  submitCreate(): void
  submitRename(id: string, value: string): Promise<void>
  cancelRename(): void
}

export function useWorkspaceActions(props: WorkspaceActionProps): WorkspaceActions {
  const create = useWorkspaceStore((s) => s.create)
  const rename = useWorkspaceStore((s) => s.rename)
  const switchTo = useWorkspaceStore((s) => s.switchTo)
  const [newName, setNewName] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)

  function openRename(w: { id: string; name: string }): void {
    setEditingId(w.id)
    setDraft(w.name)
  }

  /** [B4-A R2 / F-UNDOHIST-02 W6 C4] 两个入口共用 gate、全量 prepare 和 afterSwitch。
   *  在第一次等待前限制离页，覆盖新建及清单刷新。取消、拦截或失败时留在原课题，
   *  恢复导航；成功后由 store 重载，新页面接手导航。
   *  当前行单击只收展（WorkspaceTreeTopics），不会以当前项进入本口；同值由
   *  store.switchTo 幂等直返。 */
  async function runSwitch(target: { id: string } | { name: string }): Promise<void> {
    if (busy) return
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

  return {
    newName,
    setNewName,
    editingId,
    draft,
    setDraft,
    busy,
    openRename,
    runSwitch,
    submitCreate,
    submitRename,
    cancelRename: () => setEditingId(null)
  }
}

/**
 * [R1-WS2] workspace.store —— 课题域状态（ADR-0018 库级分目录）。
 *
 * ── 行为层（状态机前置）──
 * - { items: WorkspaceItem[]; currentId: string; loading: boolean; error: string | null }
 * - load()：list 驻留 items+currentId（列表型：失败不抛、写 error——App 组合根挂载
 *   即调，受锁 App 级测试 stubApi 无 workspaces 域靠本契约兜住不炸）；带请求
 *   序号 stale-guard（StrictMode 双挂载/library.store 同型）
 * - create(name)：透传 IPC 返回新 id，成功后自动 load 刷新清单（「创建即切」
 *   若被 dirty 取消，新课题仍须出现在侧栏/设置面列表）
 * - rename(id, name)：成功后 items 内即时改名（侧栏与设置面同源生效）
 * - switchTo(id, { dirty, prepare, gate, afterSwitch })（[B4-A R2 §2.5 #38]）：
 *   dirty 聚合值与全量 prepare 编排均由 App 经 props/回调注入（禁跨域 store
 *   互引——本文件不 import reader/lineage/notes 域；旧「确认后
 *   discardAllPendingEdits 弃改收口」随 R2 退役：U 单独不触发确认，确认通过
 *   后必须全量 flush 成功才请求切换，不执行 discard）。
 *   流程：同课题直接返回；[W6] gate 拦截、用户取消或 prepare 失败均不发 switch。
 *   prepare 只收口待写，不清历史。切换成功后按以下顺序执行：
 *   [W12-E2 02d] afterSwitch?.()（App 注入清史回调）→
 *   window.location.reload()（ADR-0018 裁决：全新 stores 零 stale 态）→ true
 *
 * ── 接口层 ──
 * - export const useWorkspaceStore / selectCurrentName（当前课题名推导 helper）
 * - [F-WS-02] isGuideState / selectDisplayWsName / WS_GUIDE_LABEL（默认课题
 *   引导态判定与显示名推导——INV-87；rail 标签消费[B5 C 2026-11-25 状态条消费面整删退役]）
 *
 * ── 架构层 ──
 * - 只 import api/client 与 shared 模型；禁止 import 组件
 * - 错误契约（全 store 统一）：load 列表型失败不抛写 error；create/rename/
 *   switchTo 动作型失败上抛（unwrap 的 ApiClientError），由调用组件 catch toast
 *
 * ── 生命周期层 ──
 * - 不做：切换动画/课题色标/快捷键（票面 P5）；删除课题（ADR-0018 v1 边界）
 *
 * ── 文化层 ──
 * - 测试：tests/unit/renderer/workspace.store.test.ts（always-active，api 桩）
 */
import { create } from 'zustand'
import { api, ApiClientError, unwrap } from '../../api/client'
import { setReaderHistoryWorkspaceId } from '../../shared/history/reader-history-backend'
import type { FolderContext } from '@shared/history/folder-context'
import type { WorkspaceItem } from '@shared/ipc/schemas'
import { DEFAULT_WS_ID, DEFAULT_WS_NAME } from '@shared/constants'

/** dirty 确认文案（[B4-A R2 §2.5 #38]「先保存全部修改再切换」——弃改语义退役） */
export const SWITCH_DIRTY_TEXT = '有未落库修改，切换前将先保存全部修改。确认切换？'

/** 列表加载失败的兜底中文消息（仅捕获到非 ApiClientError 的意外异常时使用） */
const WS_LIST_FAILED = '课题列表加载失败'

export interface WorkspaceStore {
  items: WorkspaceItem[]
  currentId: string
  loading: boolean
  error: string | null
  load(): Promise<void>
  /** 首次核实装配后绑定历史身份；清单已变则不接收旧回执。 */
  bindVerifiedWorkspace(ctx: FolderContext): boolean
  /** 动作型：失败上抛；返回新课题 id */
  create(name: string): Promise<string>
  /** 动作型：失败上抛；成功后 items 即时改名 */
  rename(id: string, name: string): Promise<void>
  /**
   * 动作型：失败上抛。返回 true=已切换（reload 已触发）；false=幂等、门拦、
   * 用户在 IO dirty 确认中取消、或全量 prepare 失败（留旧课题零副作用——
   * §2.5 #38）。
   * [B4-A R2 §2.5 #38] 确认通过后由 prepare（App 注入的 prepareWorkspaceSwitch）
   * 等待全量写入并复查。失败留旧课题，不弃改、不清史；通过才发 switch。
   * [F-UNDOHIST-02 W6、T6.2] gate=true=拦。当前卡幂等后、confirm 前由
   * App 只读核来源工作。未放行不发切换 IPC；全量准备后再复查。
   * 本 store 保持回调注入，不 import reader/lineage/notes 域。
   * [W12-E2 02d] App 注入 clearAllMemoryHistoryForSwitch 作为 afterSwitch，
   * 仅在 switch 成功后、reload 前同步清史。未提供回调的调用方仍会 reload。
   */
  switchTo(
    id: string,
    opts: {
      dirty: boolean
      prepare?: () => Promise<boolean>
      gate?: (targetId: string) => boolean | Promise<boolean>
      recheck?: (targetId: string) => Promise<boolean>
      afterSwitch?: () => void
      onSwitchFailed?: () => Promise<void>
    }
  ): Promise<boolean>
}

export function createWorkspaceStoreInitialState() {
  return { items: [] as WorkspaceItem[], currentId: '', loading: false, error: null as string | null }
}

/** 当前课题名（items+currentId 推导——L0 态 list 合成 default 亦走同一路径） */
export function selectCurrentName(s: Pick<WorkspaceStore, 'items' | 'currentId'>): string {
  return s.items.find((w) => w.id === s.currentId)?.name ?? ''
}

// ── [F-WS-02] 默认课题引导态（INV-87——D2 批语「默认课题显示为待选择」）──
/** 引导态显示名（三条件成立时的课题名显示位取值；管理页卡片显示实名不受
 *  此影响——本页外显示位=rail 标签） */
export const WS_GUIDE_LABEL = '待选择'

/** 引导态三条件判定（纯推导无独立存储）：当前课题=default ∧ paperCount=0
 *  ∧ name=默认名单源常量（DEFAULT_WS_NAME——shared/constants）。任一打破
 *  即升格实名显示（改名/导入计数/切非 default 三路，升格后可逆回——用户
 *  把 default 改回默认名且 0 篇即回引导态，按三条件字面诚实判定）。 */
export function isGuideState(s: Pick<WorkspaceStore, 'items' | 'currentId'>): boolean {
  const cur = s.items.find((w) => w.id === s.currentId)
  return (
    cur !== undefined &&
    cur.id === DEFAULT_WS_ID &&
    cur.paperCount === 0 &&
    cur.name === DEFAULT_WS_NAME
  )
}

/** 课题名显示位推导（rail 标签消费）：引导态=待选择，否则当前实名；
 *  无当前课题=空串（调用方各自兜底） */
export function selectDisplayWsName(s: Pick<WorkspaceStore, 'items' | 'currentId'>): string {
  return isGuideState(s) ? WS_GUIDE_LABEL : selectCurrentName(s)
}

export const useWorkspaceStore = create<WorkspaceStore>()((set, get) => {
  // 请求序号（模块内闭包）：只认最后一次发起的 load（stale-guard）
  let loadSeq = 0
  return {
    ...createWorkspaceStoreInitialState(),
    // 列表型错误契约：失败不抛、保留旧 items，写 error 供内联展示
    load: async () => {
      const seq = ++loadSeq
      set({ loading: true, error: null })
      try {
        const { items, currentId } = await unwrap(api.workspaces.list({}))
        if (seq !== loadSeq) return
        // 清单读到的是磁盘指针，装配失败后它可能与当前历史会话不同。
        set({ items, currentId, loading: false })
      } catch (e) {
        if (seq !== loadSeq) return
        set({
          loading: false,
          error: e instanceof ApiClientError ? e.message : WS_LIST_FAILED
        })
      }
    },
    bindVerifiedWorkspace: (ctx) => {
      if (get().currentId !== ctx.workspaceId) return false
      setReaderHistoryWorkspaceId(ctx.workspaceId)
      return true
    },
    create: async (name) => {
      const { id } = await unwrap(api.workspaces.create({ name }))
      // 刷新清单（load 列表型内部自吞错——刷新失败不遮蔽 create 的成功返回）
      await get().load()
      return id
    },
    rename: async (id, name) => {
      await unwrap(api.workspaces.rename({ id, name }))
      set({ items: get().items.map((w) => (w.id === id ? { ...w, name } : w)) })
    },
    switchTo: async (id, { dirty, prepare, gate, recheck, afterSwitch, onSwitchFailed }) => {
      if (id === get().currentId) return false
      // [F-UNDOHIST-02 W6] 幂等后、confirm 前。核实期间清单刷新也可能改变当前卡。
      const source = get().currentId
      if (gate && await gate(id)) return false
      if (get().currentId !== source) return false
      // [B4-A R2 §2.5 #38/§17 终裁 6] IO dirty 才触发既有确认（U 单独不触发）；
      // 确认通过或无 IO 脏后必须全量 flush 成功才发 switch
      if (dirty && !window.confirm(SWITCH_DIRTY_TEXT)) return false
      // 全量 prepare（App 注入）：flush 失败=留旧课题（不 discard 不清史——
      // 用户重试保存后再切换；零副作用）
      if (prepare !== undefined && !(await prepare())) return false
      if (recheck && await recheck(id)) return false
      if (get().currentId !== source) return false
      try {
        await unwrap(api.workspaces.switch({ id }))
      } catch (error) {
        await onSwitchFailed?.()
        throw error
      }
      // [F-UNDOHIST-02 W6] afterSwitch=清史后移（仅成功路径执行——
      // switch 抛错时本段与 reload 均不达=失败窗历史未清的机器边界）。
      // [裁决 10/N8 防御] try/finally：afterSwitch 抛错不得吞掉 reload——
      // main 已切库后 renderer 不得滞留旧课题
      try {
        afterSwitch?.()
      } finally {
        // ADR-0018：reload 出全新 stores，跨课题零 stale 态
        window.location.reload()
      }
      return true
    }
  }
})

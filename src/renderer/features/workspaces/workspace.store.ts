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
 * - switchTo(id, { dirty, prepare, onConfirmed })（[B4-A R2 §2.5 #38]）：
 *   dirty 聚合值与全量 prepare 编排均由 App 经 props/回调注入（禁跨域 store
 *   互引——本文件不 import reader/lineage/notes 域；旧「确认后
 *   discardAllPendingEdits 弃改收口」随 R2 退役：U 单独不触发确认，确认通过
 *   后必须全量 flush 成功才清史切换——失败留旧课题零副作用，不执行 discard）。
 *   流程：幂等（id===currentId 直返）→ [W6] gate（true=拦，false 零副作用）→
 *   IO dirty 且未确认 → 取消（false 零
 *   IPC）→ prepare()（全量 flush+按档清史编排）false → 留旧课题（false）→
 *   onConfirmed()（恢复副本 release——携旧 ws id）→ api.switch →
 *   [W6] afterSwitch?.()（隔离档清史；仅成功路径）→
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
import type { WorkspaceItem } from '@shared/ipc/schemas'
import { DEFAULT_WS_ID, DEFAULT_WS_NAME } from '@shared/constants'
import { setReaderHistoryWorkspaceId } from '../../shared/history/reader-history-backend'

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
  /** 动作型：失败上抛；返回新课题 id */
  create(name: string): Promise<string>
  /** 动作型：失败上抛；成功后 items 即时改名 */
  rename(id: string, name: string): Promise<void>
  /**
   * 动作型：失败上抛。返回 true=已切换（reload 已触发）；false=幂等、门拦、
   * 用户在 IO dirty 确认中取消、或全量 prepare 失败（留旧课题零副作用——
   * §2.5 #38）。
   * [F-VISFB-65 回炉 R3] onConfirmed=确认通过后、api.switch **之前**调用并
   * await（恢复副本弃置 release 携旧 ws id 时 main 侧未切=guardWorkspace
   * 放行；await 收束再 switch=零竞窗）。
   * [B4-A R2 §2.5 #38] prepare=确认通过后先行的全量 flush+清史编排（App 注入
   * workspace-switch.prepareWorkspaceSwitch）；false=flush 失败留旧课题（不
   * discard 不清史）。
   * [F-UNDOHIST-02 W6] gate=true=拦（返回 false 零副作用零 IPC）——调用序=
   * 幂等后、confirm 前（App 注入 blockTopicSwitchUnlessFinalized；本 store
   * 零 import 门件，回调注入保持「不 import reader/lineage/notes 域」契约）。
   * afterSwitch=switch **成功后**、reload 前同步调用（App 隔离档条件注入
   * clearAllMemoryHistoryForSwitch——清史后移形态 A；常规/off 为 undefined
   * 零操作=B8 零行为变化）。
   */
  switchTo(
    id: string,
    opts: {
      dirty: boolean
      prepare?: () => Promise<boolean>
      onConfirmed?: () => void | Promise<void>
      gate?: () => boolean
      afterSwitch?: () => void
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
        setReaderHistoryWorkspaceId(currentId)
        set({ items, currentId, loading: false })
      } catch (e) {
        if (seq !== loadSeq) return
        set({
          loading: false,
          error: e instanceof ApiClientError ? e.message : WS_LIST_FAILED
        })
      }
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
    switchTo: async (id, { dirty, prepare, onConfirmed, gate, afterSwitch }) => {
      if (id === get().currentId) return false
      // [F-UNDOHIST-02 W6] 定稿门（App 注入；幂等后、confirm 前——裁决书已决
      // 门位）：true=拦（false 返回零副作用——confirm 弹窗不出现）
      if (gate?.() === true) return false
      // [B4-A R2 §2.5 #38/§17 终裁 6] IO dirty 才触发既有确认（U 单独不触发）；
      // 确认通过或无 IO 脏后必须全量 flush 成功才清史并切换
      if (dirty && !window.confirm(SWITCH_DIRTY_TEXT)) return false
      // 全量 prepare（App 注入）：flush 失败=留旧课题（不 discard 不清史——
      // 用户重试保存后再切换；零副作用）
      if (prepare !== undefined && !(await prepare())) return false
      // [F-VISFB-65 回炉 R3] 确认通过→恢复副本弃置收口先于 api.switch 完成
      // （release 现位——[W6] 清史后移不涉及本段，onConfirmed 链零改动）
      await onConfirmed?.()
      await unwrap(api.workspaces.switch({ id }))
      // [F-UNDOHIST-02 W6] afterSwitch=清史后移（隔离档；仅成功路径执行——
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

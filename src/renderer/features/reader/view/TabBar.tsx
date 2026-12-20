// b3: P7-B
/**
 * [SR2-TABS-02] TabBar —— 阅读器多标签栏（工单：open / strong）
 *
 * ── 行为层 ──
 * - 消费 useReaderStore：order（排列序）/ activeId / tabs（每 tab 的
 *   fileName/title/status）——纯展示+回调上交，不持有本地状态
 * - 每个 tab 项：标题（title 优先——file_ref 为内容寻址哈希名不可读，2026-08-27
 *   用户视检缺陷②；fileName 去扩展名兜底，超长截断省略）、激活态高亮、
 *   loading 态 spinner、error 态红字、关闭叉（closeTab）
 * - [B4-A R2 §10.1→R21] 灰点=tab.unfinalized（U 轴单源——「未征得主动确认」
 *   非「未落库」；idle-flush 落库后灰点仍在，显式保存清）；旧
 *   annoDirty||notesPending 双源灰点语义退役；title/aria-label 共用同一 R21
 *   提示常量
 * - 点击 tab 体 = requestReaderTabActivation(id)（[T6.2] 同夹保留同步 flush-first
 *   激活——换 tab 暂停非卸载；跨夹先经统一进入判定核准，签自身 folderId 作目标
 *   提示；缺失身份不放行不从当前夹猜）
 * - 空态：无 tab（order 空）时整栏不渲染
 * - 键盘可达：容器 role="tablist"，tab 项 role="tab" + roving tabindex
 *   （ArrowLeft/Right 在项间循环移动焦点——TabBar 组件主语管理；焦点内按键
 *   属 DOM 语义非全局快捷键，不经 keymap）
 * - [B4-A R2 §10.2→R08] 关闭确认/失败 Dialog 宿主=CloseTabDialogHost（自本件拆出，
 *   常规业务常接）
 *
 * ── 接口层 ──
 * - export function TabBar(): JSX.Element | null（空态返回 null）
 *   （数据自取 store；无 props——装配点是 ReaderPage 返回根 div 顶部）
 *
 * ── 架构层 ──
 * - renderer features/reader 域内组件；只 import reader.store/reader-close-tab；
 *   接缝：ReaderPage.tsx 顶部装配
 *
 * ── 生命周期层 ──
 * - 预留：tab 拖拽排序（P8+）；不做：多行 tab 折叠（单行滚动即可）
 *
 * ── 文化层 ──
 * - 无异步无 IO（全部数据来自 store）——错误反馈面不适用，规约记录依据
 * - 测试：tests/unit/renderer/tab-bar.test.tsx（受锁）：渲染序=order、
 *   激活高亮、点击 activate、关闭叉 closeTab、loading/error 态呈现、空态隐藏、
 *   role="tablist"/"tab" 语义、roving 键盘（左右+循环）
 * - [T3-P4] tab 条=.rdr-tabbar；active=.rdr-tab-active；灰点=.rdr-dirty-dot；
 *   关闭叉=.rdr-tab-close；role/aria/tabIndex/.truncate 结构零变（tab-bar.test
 *   断言面）
 */
import { folderTransitionBlocked, useFolderTransitionBlocked } from '../../../app/folder-command-state'
import { useState } from 'react'
import { useVisibleReaderTab } from '../state/useActiveTab'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { ICON_X } from '../../../shared/icons'
import { useReaderStore } from '../state/reader.store'
import { requestCloseTab } from '../state/reader-close-tab'
import { currentReaderHistoryWorkspaceId } from '../../../shared/history/reader-history-backend'
import {
  peekTopicHistorySession
} from '../../../shared/history/topic-history-client'
import { commitReaderScopeClosedInstance } from '../../../shared/history/topic-scope-boundary'
// [T6.2] 旧签激活核准门（同夹同步 flush-first/跨夹核准/缺失身份不猜）+真关 D2 候选
import { requestReaderTabActivation, resumeAfterActiveClose } from '../reader-navigation'
import { CloseTabDialogHost } from './CloseTabDialogHost'
import type { TabState } from '../state/reader.store'

/** [R21] 灰点提示单源（title 与 aria-label 共用；只表示尚未主动确认，不表示未落库） */
const TAB_UNFINALIZED_HINT = '本篇有新修改，尚未主动确认。'

/** tab 项标题：title 优先（文献名——缺陷②）；空 title 兜底 fileName 去扩展名
 *  （防御位）；loading/error 态的占位文案 */
function tabTitle(tab: TabState): string {
  if (tab.status === 'suspended') return tab.title || '待打开'
  if (tab.status === 'loading') return '加载中…'
  if (tab.status === 'error') return '打开失败'
  return tab.title !== '' ? tab.title : tab.fileName.replace(/\.pdf$/i, '')
}

export function TabBar(): JSX.Element | null {
  const changingFolder = useFolderTransitionBlocked()
  const order = useReaderStore((s) => s.order)
  const activeId = useVisibleReaderTab()?.paperId ?? null
  const tabs = useReaderStore((s) => s.tabs)
  const closeTab = useReaderStore((s) => s.closeTab)
  // roving 焦点位：焦点所在项 tabIndex=0（未聚焦时=激活项）；Arrow 移动后随焦点走
  const [focusedId, setFocusedId] = useState<string | null>(null)

  if (order.length === 0) {
    return null
  }
  // 焦点残留守卫：focusedId 指向已关闭 tab（鼠标点叉场景）时回退激活项——
  // roving 不变量「tablist 内恰一项 tabIndex=0」不得因此全 -1 退出 Tab 序；
  // 末位兜底 order[0]：防御 store 异常态（order 非空而 activeId 失配/null）
  const effectiveFocused = focusedId !== null && order.includes(focusedId) ? focusedId : null
  const rovingId = effectiveFocused ?? activeId ?? order[0] ?? null

  /** roving 键盘导航：ArrowLeft/Right 循环移动焦点（DOM 语义，不经 keymap） */
  const onKeyDown = (ev: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (ev.key !== 'ArrowRight' && ev.key !== 'ArrowLeft') return
    ev.preventDefault()
    const items = [...ev.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')]
    const idx = items.indexOf(document.activeElement as HTMLElement)
    if (idx === -1) return
    const delta = ev.key === 'ArrowRight' ? 1 : -1
    const next = items[(idx + delta + items.length) % items.length]
    next?.focus()
  }

  /** [W7d/R3→W12-E2 02d 常接] 关页收尾编排（requestCloseTab 的 onAccepted 回
   *  调，常规业务常接）：取得关闭许可后在本回调内完成交接——读取原实例身份（回调同
   *  步段执行，无 await 空档）→closeTab（store 移除单点）→确认原实例已移除→
   *  [T6.2] 活动篇真关后发起 D2 同夹候选核选（同步起步，不延迟边界提交）→
   *  按绑定代/原实例单相 commit 作用域边界（closedInstance=该 tab instanceId；
   *  真关闭点=移除后的 commit）。留页（U=1「取消」）、flush 失败留下、重试途中
   *  零调用；命令起步后同 id 被重开（实例身份不符）=原实例已消亡，零关闭零 D2
   *  零 commit（不按 id 误伤新实例）；未绑定 W1 会话或无实例身份=不自建会话、
   *  零受控工作免请求（R3）；边界提交失败不回滚关闭（R3.3 良性降级——客户端按
   *  原号续试，传输耗尽保留原号原载荷、同范围下轮先续试且不置全局锁；主端 evict
   *  异常另置 historyFault）。 */
  const scopeHandover = (capturedInstance: string | undefined): ((paperId: string) => void) => {
    return (paperId: string) => {
      const tab = useReaderStore.getState().tabs[paperId]
      if (tab === undefined) return
      if (capturedInstance !== undefined && tab.instanceId !== capturedInstance) return
      const instanceId = tab.instanceId
      const state = useReaderStore.getState()
      const wasActive = state.activeId === paperId
      const closedIndex = state.order.indexOf(paperId)
      closeTab(paperId)
      if (useReaderStore.getState().tabs[paperId] !== undefined) return
      // [T6.2/D2] 仅关闭时正在展示的活动篇发起；同步起步，不延迟边界提交
      if (wasActive) resumeAfterActiveClose(closedIndex)
      if (instanceId === undefined) return
      const session = peekTopicHistorySession()
      if (session === null) return
      void commitReaderScopeClosedInstance({
        workspaceId: currentReaderHistoryWorkspaceId(),
        sessionGeneration: session.generation,
        paperId,
        closedInstance: instanceId
      })
    }
  }

  /** 关闭命令（关闭叉/Delete 键两位）：requestCloseTab 确认/失败状态机收口——
   *  true 才执行 closeTab（清史接缝在 store）。关闭流程在途期间的重复请求拿到的
   *  是同一 promise（§2.5 #24），多个等待方同获 true——tab 仍在才收口，store 接缝
   *  只执行一次。[W7d/R3] 隔离成功路径：onAccepted 回调已完成 store 移除，本守卫
   *  不再重复 close（F6）；常规路径与回调异常回退仍由本守卫执行 closeTab（boolean
   *  语义零改动）。[T6.2] 命令起步捕获原实例身份，兜底限原实例：close 允许后同 id
   *  已被新实例顶替时不按 id 再删（回调兜底不得命中关闭后重开的同篇新实例）。 */
  const runClose = (id: string): void => {
    if (folderTransitionBlocked()) return
    const capturedInstance = useReaderStore.getState().tabs[id]?.instanceId
    void requestCloseTab(id, scopeHandover(capturedInstance))
      .then((allow) => {
        const current = useReaderStore.getState().tabs[id]
        if (allow && current !== undefined && current.instanceId === capturedInstance) closeTab(id)
      })
      .catch(() => undefined)
  }

  return (
    <div
      role="tablist"
      aria-label="打开的文献"
      // [T3-P4] tab 条皮肤=.rdr-tabbar；overflow-x 单行滚动（单行滚动即可）
      className="rdr-tabbar shrink-0 overflow-x-auto"
      onKeyDown={onKeyDown}
    >
      {order.map((id) => {
        const tab = tabs[id]
        if (tab === undefined) return null
        const active = id === activeId
        const title = tabTitle(tab)
        // [B4-A R2 §10.1] 灰点=未定稿轴（idle-flush 落库不清；显式保存清）
        const unfinalized = tab.unfinalized === true
        return (
          <div
            key={id}
            role="tab"
            aria-selected={active}
            tabIndex={id === rovingId ? 0 : -1}
            data-tab-id={id}
            className={`rdr-tab min-w-0 shrink-0 cursor-pointer${active ? ' rdr-tab-active' : ''}`}
            style={{ color: tab.status === 'error' ? 'var(--danger)' : undefined }}
            onClick={() => requestReaderTabActivation(id)}
            onFocus={() => setFocusedId(id)}
            onKeyDown={(ev) => {
              // 键盘激活（div[role=tab] 无内建行为）：Enter/Space 等价点击 tab 体；
              // Delete 关闭（关闭叉已退出 Tab 序——纯键盘用户的关闭替代路径）。
              // 激活两径经 requestReaderTabActivation（[T6.2] 同夹同步 flush-first
              // 立存；跨夹先核准；缺失身份不猜）；关闭经 requestCloseTab
              // （[B4-A R2→R08] closing 状态机——确认/失败 Dialog）
              if (ev.key === 'Enter' || ev.key === ' ') {
                ev.preventDefault()
                requestReaderTabActivation(id)
              } else if (ev.key === 'Delete') {
                ev.preventDefault()
                runClose(id)
              }
            }}
          >
            {unfinalized && (
              <span
                title={TAB_UNFINALIZED_HINT}
                aria-label={TAB_UNFINALIZED_HINT}
                data-testid="tab-dirty-dot"
                // [T3-P4] 6px 圆灰点（.rdr-dirty-dot）
                className="rdr-dirty-dot"
              />
            )}
            <span className="truncate">{title}</span>
            <button
              type="button"
              aria-label={`关闭 ${title}`}
              title={`关闭 ${title}`}
              disabled={changingFolder}
              tabIndex={-1}
              // [T3-P4] 关闭叉语汇住皮肤类；[F-UIRES-02 批 B] ✕ 字符→ICON_X
              className="rdr-tab-close syn-icon-btn ml-1 shrink-0 leading-none"
              onClick={(ev) => {
                ev.stopPropagation()
                runClose(id)
              }}
            >
              {ICON_X}
            </button>
          </div>
        )
      })}
      {/* [B4-A R2 §10.2→R08] 关闭确认/失败 Dialog 宿主（fixed 定位——随本栏挂载，
          关闭中的 tab 恒在 order 内故空态 null 不吞对话框） */}
      <CloseTabDialogHost />
    </div>
  )
}

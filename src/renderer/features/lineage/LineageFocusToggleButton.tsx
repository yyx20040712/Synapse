/**
 * [UI02 脉络图直接操作] LineageFocusToggleButton —— 专用聚焦按钮：给当前选中的卡片
 * 添加或取消聚焦标记。
 *
 * 需求=docs/design/2026-12-14_folder-workflow-requirements.md §5「选卡后操作专用聚焦按钮」：
 * 添加或取消该卡的聚焦标记，保留清除聚焦操作（清除=LineageFocusClearButton）；聚焦不降低
 * 其他文献的可读性，不代表文献多选。
 *
 * ── 行为层 ──
 * - 聚焦集仍是 lineage-view.store 的 focusSet（按图挂起恢复、清除只清当前图——ADR-0033）；
 *   本件只对选中卡调 toggleFocus，不另存状态。选中卡由页面组合层传入（选中态驻
 *   LineagePageBody，与侧栏详情同一来源）。
 * - 只有图已就绪且有选中卡时可用。
 * - 受控锚：testid=lineage-focus-toggle；aria-pressed=该卡已在聚焦集；文字恒为「聚焦此卡」
 *   （切换钮不随状态改名）；已聚焦时挂 .on（同排 ghost 钮的选中态皮肤）。
 * - 可见提示经 useCommandTip：悬停或键盘聚焦时显示名称与作用；提示文字不进按钮
 *   textContent，不改可访问名称；禁用态同样显示。
 *
 * ── 接口层 ── export function LineageFocusToggleButton(props: { nodeId: string | null }): JSX.Element
 *
 * ── 架构层 ── renderer/features/lineage 域内聚；直连 view.store（聚焦集与动作）和
 * lineage.store（图状态），零 IPC。宿主 LineageToolbar 在清空聚焦之前的同一槽位渲染。
 */
import { useCommandTip } from '../../shared/ui/command-tooltip'
import { useLineageStore } from './lineage.store'
import { useLineageViewStore } from './lineage-view.store'

/** 按钮文字：不随按下态改名，状态由 aria-pressed 与 .on 表达 */
const LABEL = '聚焦此卡'

export function LineageFocusToggleButton(props: { nodeId: string | null }): JSX.Element {
  const tip = useCommandTip()
  const nodeId = props.nodeId
  const focused = useLineageViewStore((s) => nodeId !== null && s.focusSet.includes(nodeId))
  const toggleFocus = useLineageViewStore((s) => s.toggleFocus)
  const graphReady = useLineageStore((s) => s.status === 'ready')
  const disabled = nodeId === null || !graphReady
  // 提示在整次停驻期间保留。切换后仍应准确，不能只描述按下前的动作。
  const tipText = `${LABEL}：添加或取消所选卡的聚焦标记`
  return (
    <>
      <button
        type="button"
        ref={tip.bind([tipText]).ref}
        className={focused ? 'lg-btn ghost lg-focus-toggle on' : 'lg-btn ghost lg-focus-toggle'}
        data-testid="lineage-focus-toggle"
        aria-pressed={focused}
        disabled={disabled}
        onClick={() => {
          if (nodeId !== null) toggleFocus(nodeId)
        }}
      >
        {LABEL}
      </button>
      {tip.node}
    </>
  )
}

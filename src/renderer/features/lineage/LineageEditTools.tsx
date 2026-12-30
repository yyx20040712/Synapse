// b3: B5 wave A 纯拆件（2026-11-25——自 LineageToolbar.tsx 拆出；代码与锚
// 注释同迁，行为零变）
/**
 * [B5 设计稿 §3.1/§10.2] LineageEditTools —— 编辑工具组（mockup §3.3：[小手选择]
 * [— 实线(色)][╌ 虚线(色)]；自 LineageToolbar 拆件）。
 *
 * [B5 wave A 纯拆件] 自 LineageToolbar 拆出（代码与锚注释同迁，行为零变）。
 * [B5 设计稿 §2.3/§3.1——wave C 2026-11-25] 本件驻页面顶部单排工具栏 LineageToolbar 的规定槽位
 * （保存/撤销重做之后、缩放之前）；片段返回——不包节点，直接子序=选择│实线+展开│虚线+展开。
 * [UI02] 线型只决定下一笔样式，控件与其他工具同排常驻。
 *
 * - 线型组 [F-UIRES-03 C1]：每 kind（solid/dashed）=图标钮（描边=该 kind 当前色
 *   per-kind——INV-108）+右独立「展开」chevron 钮；列表=LineTypeMenu 拆件（6 色行+
 *   行内改名=一编辑单元——saveLineTypeNames）。
 * - 工具组锁定面：同会话 saving（任一在途写）=选择/线型交互钮禁用（INV-94 编辑锁）；
 *   [B5 §2.3、closeout B1] loading/error 五控件可见且禁用。色板行、行内改名经
 *   LineTypeMenu 的 lock 同门，避免通过已经打开的列表写入未就绪的图。
 * - 工具态取 view.store；保存状态和色行名取 lineage.store。定稿和历史各自判定可用性。
 *
 * ── 接口层 ── export function LineageEditTools(): JSX.Element
 *
 * ── 架构层 ── 直连 view.store（工具态）+lineage.store（色行名）；写路径全部经
 * store 动作（registry 单一写路径），零直写。
 */
import { useLineageStore } from './lineage.store'
import { useLineageViewStore } from './lineage-view.store'
import { LINE_TYPE_COLORS } from '@shared/models/lineage'
import { ICON_HAND } from '../../shared/icons'
import { useCommandTip } from '../../shared/ui/command-tooltip'
import { ExpandButton, LineTypeMenu } from './LineTypeMenu'

/** 线型图标（13×9 线样——实/虚两态；描边载体=SVG **表现属性** stroke={color}
 *  非 inline style（[RR1 d1-N2] 口径勘正——全仓无 CSS stroke 竞争者；边界声明：
 *  表现属性可被未来 CSS `line { stroke }` 类选择器静默压制，新增 stroke 相关
 *  CSS 须排查本钮）；色=该 kind 当前色 [F-UIRES-03 C1 per-kind]） */
function LineToolIcon({ kind, color }: { kind: 'solid' | 'dashed'; color: string }): JSX.Element {
  return (
    <svg width="26" height="12" viewBox="0 0 26 12" aria-hidden="true">
      <line
        x1="2"
        y1="6"
        x2="24"
        y2="6"
        stroke={color}
        strokeWidth="2.2"
        strokeDasharray={kind === 'dashed' ? '5 3' : undefined}
      />
    </svg>
  )
}

function LineStyleButton({ kind, color, active, disabled }: {
  kind: 'solid' | 'dashed'
  color: string
  active: boolean
  disabled: boolean
}): JSX.Element {
  const tip = useCommandTip()
  const label = kind === 'solid' ? '实线' : '虚线'
  return (
    <>
      <button
        type="button"
        ref={tip.bind([`${label}：从卡边锚点拖到另一张卡的锚点`]).ref}
        className={active ? 'lg-btn ghost on' : 'lg-btn ghost'}
        data-testid={`lineage-tool-${kind}`}
        disabled={disabled}
        aria-label={label}
        aria-pressed={active}
        onClick={() => useLineageViewStore.getState().toggleLineTool(kind)}
      >
        <LineToolIcon kind={kind} color={color} />
      </button>
      {tip.node}
    </>
  )
}

export function LineageEditTools(): JSX.Element {
  const lineTypeNames = useLineageStore((s) => s.lineTypeNames)
  const flushing = useLineageStore((s) => s.flushing)
  const status = useLineageStore((s) => s.status)
  const tool = useLineageViewStore((s) => s.tool)
  const currentLineColor = useLineageViewStore((s) => s.currentLineColor)
  const paletteFor = useLineageViewStore((s) => s.paletteFor)

  const store = useLineageStore.getState
  const view = useLineageViewStore.getState
  const lock = status !== 'ready' || flushing
  const listOpen = paletteFor !== null
  const dashed = paletteFor === 'dashed'
  // [回炉 R6] 列表单例（渲染进当前展开钮的锚槽内——[F-UIRES-03 C1] paletteFor
  // 归属维；per-kind 选色行写）；[closeout B1] lock 同门下行（选色/改名/进入编辑）
  const linetypeMenu = listOpen ? (
    <LineTypeMenu
      names={lineTypeNames}
      currentColor={currentLineColor[dashed ? 'dashed' : 'solid']}
      anchorKind={dashed ? 'dashed' : 'solid'}
      lock={lock}
      onPick={(color) => view().pickLineColor(dashed ? 'dashed' : 'solid', color)}
      onRename={(index, name) => {
        // 行内改名=一编辑单元：整批写（恰 6——index 定位色行；属当前 folder 会话）
        const next = LINE_TYPE_COLORS.map((_, i) => lineTypeNames[i] ?? '')
        next[index] = name
        store().saveLineTypeNames(next)
      }}
      onOutside={() => view().closePalette()}
    />
  ) : null

  return (
    <>
      {/* [F-UIRES-02 批 B R6] ✋ 字符→手掌 SVG（title 保活+sr-only 保 accessible
          name「选择」） */}
      <button
        type="button"
        className={tool === 'select' ? 'lg-btn ghost on syn-icon-btn' : 'lg-btn ghost syn-icon-btn'}
        data-testid="lineage-tool-select"
        disabled={lock}
        aria-pressed={tool === 'select'}
        title="取消线型选择"
        onClick={() => view().resetTool()}
      >
        {ICON_HAND}
        <span className="sr-only">选择</span>
      </button>
      {/* [F-UIRES-03 C1] 线型组锚槽（relative）：图标钮（描边=该 kind 当前色
          per-kind）+右独立「展开」chevron 钮——列表挂 paletteFor 指向 kind 的锚槽
          （[回炉 R6] 槽位方案沿承；delta-W5 错位态根除） */}
      <span className="lg-tool-anchor" data-testid="lineage-tool-anchor-solid">
        <LineStyleButton kind="solid" active={tool === 'draw-solid'} color={currentLineColor.solid} disabled={lock} />
        <ExpandButton kind="solid" open={paletteFor === 'solid'} lock={lock} onToggle={view().togglePalette} />
        {listOpen && paletteFor === 'solid' && linetypeMenu}
      </span>
      <span className="lg-tool-anchor" data-testid="lineage-tool-anchor-dashed">
        <LineStyleButton kind="dashed" active={tool === 'draw-dashed'} color={currentLineColor.dashed} disabled={lock} />
        <ExpandButton kind="dashed" open={paletteFor === 'dashed'} lock={lock} onToggle={view().togglePalette} />
        {listOpen && paletteFor === 'dashed' && linetypeMenu}
      </span>
      {/* [F-UIRES-03 C1] 线型列表：挂 paletteFor 指向 kind 的展开钮锚槽内 */}
    </>
  )
}

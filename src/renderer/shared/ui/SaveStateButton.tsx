/**
 * [F-VISFB-13] SaveStateButton —— 四态保存钮（共享元件，工单：F-VISFB-13 / strong）。
 *
 * ── 行为层 ──
 * - 消费方：ReaderToolbarCommands（阅读器工具栏）；批注编辑器不再渲染本钮。
 *   ReaderNotesPanel 的 B6 面板保存钮已退役，只保留状态文字。落位
 *   renderer/shared/ui 与 save-status.ts 推导单源同层。
 * - 四态（§0-2 锁定裁决，呈现单源=save-status.ts deriveSaveButtonView——本件
 *   零 if-else 态逻辑）：dirty=彩色可点/saved=灰色 disabled/saving=spinner
 *   展示；显式传入 disabled 的命令门可让 saving 保持可点（B6：普通写在途不
 *   排斥界面级 finalize）。failed=红+短文本「重试」可点。
 * - 双编码（§0-2 禁仅颜色区分）：每态图形编码=icon/spinner 形状互异+文本
 *   编码=态语（dirty/saving/saved sr-only〔A4：删「已保存」类可见字样，
 *   textContent/accessible name 双面保活〕；failed 可见「重试」）。
 * - busy 透传：消费方在途手动链（保存/删除）互斥——busy=true 呈现 saving
 *   格（disabled+spinner）；与 state='saving' 同型归一。
 * - 无障碍：title/aria-label 恒同源单值（F-UIRES-02 批 B 同源条款；failed
 *   =RETRY_A11Y 可见文字「重试」开头形——WCAG 2.5.3 label-in-name）；钮面
 *   aria-live=polite（态语文本变化即 AT 播报状态迁移——四态迁移与态语一一
 *   对应）；type=button（Tab 聚焦/Enter/Space 触发=原生 button 语义；disabled
 *   态浏览器原生不可聚焦不可激活）。鼠标按下不转移焦点，避免失焦普通写抢先
 *   禁用后续 click。
 * - [Task 8 / R20] 可见提示：传 tip 即在指针停驻或键盘聚焦时显示真实
 *   role=tooltip（宿主=command-tooltip；全局单例、渲染在工具栏之外、禁用态同样
 *   可见）。提示文字不进入按钮 textContent；不传 tip 的消费方行为不变。
 *
 * ── 接口层 ──
 * - export function SaveStateButton(props: { state: SaveUiState; busy?: boolean;
 *     testId?: string; className?: string; disabled?: boolean; labelOverride?: string;
 *     tip?: readonly string[]; onClick(): void }): JSX.Element
 *
 * ── 架构层 ──
 * - 皮肤走 theme-buttons.css .syn-btn-<variant> 类（静态+hover 同层先例）+
 *   .syn-icon-btn（svg 规格 16px/stroke currentColor）；颜色一律 var(--*)
 *   经变体类，禁内联硬编码。
 *
 * ── 生命周期层 ── / ── 文化层 ──
 * - 组件级测试 tests/unit/renderer/save-state-button.test.tsx ②③（always-active：
 *   四态全格/disabled 不可操作/editor 集成 A1·A4·A5·busy/N-1 逃生径）。
 */
import { ICON_CHECK, ICON_RETRY, ICON_SAVE } from '../icons'
import { useCommandTip } from './command-tooltip'
import { keepNativeButtonSpace } from './native-button-keys'
import { deriveSaveButtonView, type SaveUiState } from '../save-status'

/** 未传 tip 时不显示提示（空文字＝不显示）。 */
const NO_TIP: readonly string[] = []

/** 图标名→JSX（模块级单例常量——icons.tsx 形态同源） */
const ICONS: Record<'save' | 'check' | 'retry', JSX.Element> = {
  save: ICON_SAVE,
  check: ICON_CHECK,
  retry: ICON_RETRY
}

export function SaveStateButton(props: {
  /** 四态规范态（save-status.ts 单源推导——消费方不得自行拼装视图） */
  state: SaveUiState
  /** 消费方在途手动链互斥（busy=true→saving 格呈现） */
  busy?: boolean
  /** 锚位（消费方 testid 透传，如 annotation-editor-save） */
  testId?: string
  /** 布局类透传（如 ml-auto 右对齐——皮肤类由态单源，禁经此注入颜色） */
  className?: string
  /** [B6] 显式命令门优先；未传时沿用四态视图禁用——显示态仍由 state 单源 */
  disabled?: boolean
  /** [W5b 裁决 10、R07] 范围名称覆盖 title、aria-label 和 sr-only 态语。
   *  阅读器传「保存本篇」，按钮可见面恒为图标（含 failed 态：「重试」也退
   *  sr-only）。实际写入问题另有可见文字；未传时沿用通用四态语义与图标。 */
  labelOverride?: string
  /** [Task 8 / R20] 可见提示的各行文字（名称与有效快捷键）；不传则不显示。 */
  tip?: readonly string[]
  onClick(): void
}): JSX.Element {
  const { state, busy = false, testId, className, onClick } = props
  const view = deriveSaveButtonView(busy ? 'saving' : state)
  const title = props.labelOverride ?? view.title
  const commandTip = useCommandTip()
  const { ref: tipRef } = commandTip.bind(props.tip ?? NO_TIP)
  return (
    <>
      <button
        ref={tipRef}
        type="button"
        data-testid={testId}
        disabled={props.disabled ?? view.disabled}
        title={title}
        aria-label={title}
        aria-live="polite"
        className={`syn-btn-${view.variant} syn-icon-btn rounded border px-2 py-0.5 text-xs disabled:cursor-not-allowed disabled:opacity-50${className !== undefined ? ` ${className}` : ''}`}
        onMouseDown={(event) => event.preventDefault()}
        onKeyDown={keepNativeButtonSpace}
        onClick={onClick}
      >
        {view.spinner && (
          <span aria-hidden="true" className="inline-block animate-spin">
            ⟳
          </span>
        )}
        {!view.spinner && ICONS[view.icon]}
        <span
          className={
            view.visibleText && props.labelOverride === undefined ? '' : 'sr-only'
          }
        >
          {props.labelOverride ?? view.text}
        </span>
      </button>
      {commandTip.node}
    </>
  )
}

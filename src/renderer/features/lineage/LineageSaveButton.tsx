// b3: P7-H
/**
 * [B4 L1 / 设计稿 §10.1/§11.2] LineageSaveButton —— 保存钮纯受控件（自
 * LineageToolbar 拆出；B4 状态面：IO+U 聚合四态）。
 *
 * 四态（SaveUiState——save-status aggregateSaveUiState 单源推导，本件零态逻辑）：
 * - dirty：软盘角点标记、可点（即使 Q0——idle-flush 落库后 U 仍可定稿）；
 * - saving：spinner+禁用；
 * - saved：灰暗禁用；
 * - failed：可点。[B5 设计稿 §6.2——wave C 2026-11-25 断言翻转] title/aria 恒为「保存全部修改
 *   （Ctrl+S——落库并标记为已保存）」——原 failed 态「重试保存」退役：主保存钮只表示显式保存，
 *   不自动代替 history 重试；保存失败的重试入口=告警内 lineage-save-retry（LineageWriteErrorAlert，
 *   只随 save 来源渲染）。
 * - [B5 §2.3] 三模式同一判据（工具栏常驻；保存钮不随 browse/focus 消失）。
 * 可用性：disabled=saved ∨ saving ∨ !canSave（finalize/history/reconcile 在途、
 * 图未 ready、冻结——§10.4 canSave）。
 * 受控锚（testid/类名/sr-only 文本沿承）：data-testid=lineage-save-btn、
 * .lg-btn.save、sr-only「保存」。
 *
 * [W11 片 F] 隔离档定稿模式（finalize prop 在场=工具栏按档传入；undefined=常规
 * 档四态原语义逐位不变——负锚）：主保存钮=当前夹定稿入口（取代 W5 薄钮旁路，
 * 一个清楚标明范围的图命令/结果行）。title/aria=「定稿当前文件夹」（原薄钮名称迁驻），
 * 清双侧说明沿 aria-describedby 承载（说明含「撤销」子串不进 title——避免与既有
 * 撤销钮 title 选择器子串碰撞）。可用性=定稿单飞 busy ∨ quit 冻结才禁用：不依赖
 * 当前图 ready/Q/U/tab、不以两侧空禁用——有全局历史但无脏 IO 也能显式定稿清两侧
 * （计划 §2 定稿行合约；busy=IO saving∨定稿 flight 同槽指示，与原薄钮同口径）。
 * 点击命令由工具栏路由（本件零命令逻辑）。
 */
import type { SaveUiState } from '../../shared/save-status'

/** [B5 §6.2] 保存钮恒定名称（title 与 aria-label 同源单值） */
const SAVE_ALL_TITLE = '保存全部修改（Ctrl+S——落库并标记为已保存）'

/** [W11 片 F] 隔离档定稿钮恒定名称（title 与 aria-label 同源单值——原 W5 薄钮名称迁驻主钮） */
const FINALIZE_TITLE = '定稿当前文件夹'
/** 清双侧说明（accessible description 经 aria-describedby——原 W5 薄钮说明迁驻） */
const FINALIZE_DESC = '定稿成功后清空当前文件夹的撤销和重做'
const FINALIZE_DESC_ID = 'lineage-finalize-desc'

export function LineageSaveButton(props: {
  state: SaveUiState
  canSave: boolean
  onSave: () => void
  /** 隔离档定稿模式（工具栏按档传入；undefined=常规档四态原语义）。 */
  finalize?: { busy: boolean; frozen: boolean }
}): JSX.Element {
  const { state, canSave, onSave, finalize } = props
  const finalizeMode = finalize !== undefined
  const saving = state === 'saving'
  // [B5 §6.2] 名称恒定（failed 态不变通用重试——重试入口在告警内，按失败源分流）
  const title = finalizeMode ? FINALIZE_TITLE : SAVE_ALL_TITLE
  const disabled = finalizeMode
    ? (finalize.busy || finalize.frozen)
    : (state === 'saved' || saving || !canSave)
  // busy 指示：常规=IO saving；隔离档=定稿 flight ∨ IO saving（收口期同槽指示）
  const busy = finalizeMode ? (finalize.busy || saving) : saving
  // [W11 片 F] 说明 span=按钮兄弟位（原薄钮同形状——按钮内 sr-only 恒一个，
  // 「span.sr-only」选择器/textContent 断言面不变）
  return (
    <>
      <button
        type="button"
        className="lg-btn save"
        data-testid="lineage-save-btn"
        disabled={disabled}
        title={title}
        aria-label={title}
        aria-describedby={finalizeMode ? FINALIZE_DESC_ID : undefined}
        onClick={onSave}
      >
        {busy ? (
          <span className="spinner" aria-label={finalizeMode ? '定稿中' : '保存中'} />
        ) : (
          <SaveIcon marked={state === 'dirty'} />
        )}
        <span className="sr-only">{finalizeMode ? FINALIZE_TITLE : '保存'}</span>
      </button>
      {finalizeMode && <span id={FINALIZE_DESC_ID} className="sr-only">{FINALIZE_DESC}</span>}
    </>
  )
}

/** 软盘保存图标（dirty=角点标记） */
function SaveIcon({ marked }: { marked: boolean }): JSX.Element {
  return (
    <svg width="13" height="13" viewBox="0 0 13 13" aria-hidden="true">
      <path d="M1.5 1.5h8.5L11.5 3v8.5h-10z" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <path d="M3.5 1.5v3.5h5V1.5" fill="none" stroke="currentColor" strokeWidth="1" />
      <rect x="3.5" y="7" width="6" height="4.5" fill="none" stroke="currentColor" strokeWidth="1" />
      {marked && <circle cx="10" cy="10" r="1.6" fill="currentColor" />}
    </svg>
  )
}

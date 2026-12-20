/**
 * WorkspaceCommands —— 三个视图共用的顶部命令钮（Task 8 / R20–R22）。
 *
 * ── 行为层 ──
 * - FolderFinalizeButton({ graphSaving? })＝「定稿当前文件夹」。
 *   graphSaving 非 undefined 即图页：占脉络图原保存槽（data-testid=lineage-save-btn、
 *   .lg-btn.save、.spinner），普通保存在途时 spinner 可见但不禁用——只有定稿在途
 *   或冻结才禁用；spinner 的名称随在途的种类给出（普通保存「保存中」、文件夹
 *   定稿「定稿中」）。其余面（阅读器与文献库的顶部公共栏）
 *   data-testid=folder-finalize。
 *   两形态的名称与可访问说明相同：title/aria-label/sr-only「定稿当前文件夹」，
 *   说明「定稿成功后清空当前文件夹的撤销和重做」。提示只在图页列 Ctrl+S：
 *   图页 Ctrl+S 与本钮同一入口，其余面没有定稿快捷键。
 * - 可用性＝定稿在途（结果 store 的 busy 投影）∨ 文件夹命令受阻（范围未公布、
 *   交换或重核中）∨ 退出冻结。不以两侧历史为空禁用：无 IO 工作也可显式定稿。
 * - 点击＝requestFolderFinalize——与图页 Ctrl+S 同一函数（先判受阻、退出、组词、
 *   在途，接受时收起切换通知再交协调器）。本件不另写判据。
 * - 鼠标按下不转移焦点：编辑器不因点击定稿钮而失焦，后续点击的可用性不被抢先
 *   改变。非图页形态保留按钮的原生 Space 激活，且不把 Space 冒泡给页面级滚动。
 * - 图标＝文件夹加勾，与「保存本篇」的软盘不同形：两个后果不靠颜色区分。
 * - WorkspaceHistoryButtons({ surface })＝撤销｜重做。三个面同源
 *   useTopicToolbarHistory（课题级方向可执行态与同一入场槽）。各面的原名称、
 *   testid、样式类与可用性逐位保留：
 *     reader=reader-toolbar-undo/redo，名称「撤销」「重做」，Space 保留原生激活
 *       且不冒泡给页面滚动；
 *     lineage=lineage-undo/redo，名称「撤销（Ctrl+Z）」「重做（Ctrl+Y）」，在途
 *       aria-busy；
 *     workspace=workspace-undo/redo，名称「撤销」「重做」。
 *   提示三面相同：撤销列 Ctrl+Z，重做列 Ctrl+Y 与 Ctrl+Shift+Z。
 *
 * ── 接口层 ──
 * - export type HistorySurface = 'reader' | 'lineage' | 'workspace'
 * - export function FolderFinalizeButton(props: { graphSaving?: boolean }): JSX.Element
 * - export function WorkspaceHistoryButtons(props: { surface: HistorySurface }): JSX.Element
 *
 * ── 架构层 ──
 * app 组合根件：命令与判据取 topic-finalize/folder-command、folder-command-state、
 * quit-closing-gate 与 topic-history 的工具栏接线；提示与 Space 键处理取 shared
 * 既有件。本件不持状态、不另推导可用性；不在 reader 命令栏挂定稿钮（阅读器的
 * 定稿钮由顶部公共栏承载）。
 */
import { useSyncExternalStore } from 'react'
import { subscribeQuitFreezeChanged } from '../shared/command-freeze-events'
import { ICON_REDO, ICON_UNDO } from '../shared/icons'
import { useCommandTip } from '../shared/ui/command-tooltip'
import { keepNativeButtonSpace } from '../shared/ui/native-button-keys'
import { useFolderCommandsBlocked } from './folder-command-state'
import { quitUserCommandFrozen } from './quit-closing-gate'
import { useTopicToolbarHistory } from './topic-history/use-topic-history-toolbar'
import { requestFolderFinalize } from './topic-finalize/folder-command'
import { useTopicFinalizeView } from './topic-finalize/result-store'

const FOLDER_FINALIZE_NAME = '定稿当前文件夹'
const FOLDER_FINALIZE_DESC = '定稿成功后清空当前文件夹的撤销和重做'
/** 非图页形态的外框（与 SaveStateButton 同族；secondary＝不与「保存本篇」的主色钮争主位）。 */
const FOLDER_FINALIZE_SKIN = 'syn-btn-secondary syn-icon-btn rounded border px-2 py-0.5 text-xs disabled:cursor-not-allowed disabled:opacity-50'

/** 文件夹加勾：与「保存本篇」的软盘（ICON_SAVE）不共用任何路径。 */
function FolderFinalizeGlyph(): JSX.Element {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4.6l2.2 2.5h8.2A1.5 1.5 0 0 1 21 10v7.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path
        d="m8.4 13.6 2.5 2.5 4.7-4.9"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function FolderFinalizeButton(props: { graphSaving?: boolean }): JSX.Element {
  const graph = props.graphSaving !== undefined
  const descId = graph ? 'lineage-finalize-desc' : 'workspace-finalize-desc'
  const blocked = useFolderCommandsBlocked()
  // 退出冻结：按钮持续读用户冻结事实（收口豁免只属于原命令入口，不在此重启用钮）。
  const quitFrozen = useSyncExternalStore(subscribeQuitFreezeChanged, quitUserCommandFrozen)
  const finalizing = useTopicFinalizeView().kind === 'busy'
  const busy = finalizing || props.graphSaving === true
  const tip = useCommandTip()
  const bind = tip.bind(graph ? [`${FOLDER_FINALIZE_NAME}（Ctrl+S）`, FOLDER_FINALIZE_DESC] : [FOLDER_FINALIZE_NAME, FOLDER_FINALIZE_DESC])
  return (
    <>
      <button
        type="button"
        ref={bind.ref}
        className={graph ? 'lg-btn save' : FOLDER_FINALIZE_SKIN}
        data-testid={graph ? 'lineage-save-btn' : 'folder-finalize'}
        disabled={finalizing || blocked || quitFrozen}
        aria-busy={busy || undefined}
        title={FOLDER_FINALIZE_NAME}
        aria-label={FOLDER_FINALIZE_NAME}
        aria-describedby={descId}
        onMouseDown={(event) => event.preventDefault()}
        onKeyDown={graph ? undefined : keepNativeButtonSpace}
        onClick={() => {
          void requestFolderFinalize()
        }}
      >
        {busy ? (
          graph ? (
            // 两种在途各自具名：普通保存在途「保存中」，文件夹定稿在途「定稿中」。
            <span className="spinner" aria-label={finalizing ? '定稿中' : '保存中'} />
          ) : (
            <span className="syn-cmd-spinner" aria-hidden="true" />
          )
        ) : (
          <FolderFinalizeGlyph />
        )}
        <span className="sr-only">{FOLDER_FINALIZE_NAME}</span>
      </button>
      <span id={descId} className="sr-only">{FOLDER_FINALIZE_DESC}</span>
      {tip.node}
    </>
  )
}

export type HistorySurface = 'reader' | 'lineage' | 'workspace'

interface HistorySkin {
  className: string
  testIds: readonly [string, string]
  names: readonly [string, string]
  /** 是否呈现 aria-busy（在途指示）——沿用各面原有属性集。 */
  busyAttribute: boolean
  /** 是否拦截 Space 冒泡（页面级滚动快捷键所在的面）。 */
  keepSpace: boolean
}

const HISTORY_SKIN = {
  reader: {
    className: 'rdr-tool-btn shrink-0 disabled:opacity-50',
    testIds: ['reader-toolbar-undo', 'reader-toolbar-redo'],
    names: ['撤销', '重做'],
    busyAttribute: false,
    keepSpace: true
  },
  lineage: {
    className: 'lg-btn ghost syn-icon-btn',
    testIds: ['lineage-undo', 'lineage-redo'],
    names: ['撤销（Ctrl+Z）', '重做（Ctrl+Y）'],
    busyAttribute: true,
    keepSpace: false
  },
  workspace: {
    className: 'syn-icon-btn disabled:opacity-50',
    testIds: ['workspace-undo', 'workspace-redo'],
    names: ['撤销', '重做'],
    busyAttribute: true,
    keepSpace: true
  }
} as const satisfies Record<HistorySurface, HistorySkin>

const HISTORY_NAME = { undo: '撤销', redo: '重做' } as const
const HISTORY_SHORTCUT = { undo: 'Ctrl+Z', redo: 'Ctrl+Y / Ctrl+Shift+Z' } as const

function HistoryButton(props: {
  surface: HistorySurface
  direction: 'undo' | 'redo'
  enabled: boolean
  inFlight: boolean
  run(direction: 'undo' | 'redo'): void
}): JSX.Element {
  const skin: HistorySkin = HISTORY_SKIN[props.surface]
  const index = props.direction === 'undo' ? 0 : 1
  const tip = useCommandTip()
  const bind = tip.bind([`${HISTORY_NAME[props.direction]}（${HISTORY_SHORTCUT[props.direction]}）`])
  return (
    <>
      <button
        type="button"
        ref={bind.ref}
        className={skin.className}
        data-testid={skin.testIds[index]}
        disabled={!props.enabled}
        aria-busy={skin.busyAttribute ? props.inFlight : undefined}
        title={skin.names[index]}
        aria-label={skin.names[index]}
        onKeyDown={skin.keepSpace ? keepNativeButtonSpace : undefined}
        onClick={() => props.run(props.direction)}
      >
        {props.direction === 'undo' ? ICON_UNDO : ICON_REDO}
        <span className="sr-only">{HISTORY_NAME[props.direction]}</span>
      </button>
      {tip.node}
    </>
  )
}

export function WorkspaceHistoryButtons(props: { surface: HistorySurface }): JSX.Element {
  const history = useTopicToolbarHistory()
  return (
    <>
      <HistoryButton surface={props.surface} direction="undo" enabled={history.canUndo} inFlight={history.busy} run={history.run} />
      <HistoryButton surface={props.surface} direction="redo" enabled={history.canRedo} inFlight={history.busy} run={history.run} />
    </>
  )
}

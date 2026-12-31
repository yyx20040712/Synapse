/**
 * [F-STRUCTGATE-01 → RW4/D8 B1] structural-write-gate —— 结构写（文献移动、快照导入）
 * 的共用前置门。两处入口只读判定，不代用户定稿、不清历史、不增加确认；被拒方经
 * onBlocked 自行提示一次。
 *
 * ── 行为层 ──
 * - structuralWriteBlocked()：不能直接发起结构写的同步纯谓词。B8 = quitDirty ∨
 *   readerUnfinalized ∨ lineageUnfinalized；任一打开篇写链未落定只经 pendingEdit
 *   （folder-work 的 hasPendingEditWork 含 laneDepth>0），门内不重复查深度；阻断 = 交换在途 ∨
 *   退出冻结或切库 ∨ 定稿在途 ∨ B8 ∨ 编辑与历史相关的待处理 ∨ 未入史修改或历史任一侧
 *   ∨ 旧 W6 不放行（结果未知，或参与者非空且无有效凭证）。在首个业务动作、任何
 *   await/IPC 之前只读现态（readSaveAggregates 即时入口——非上一次 render/拖拽开始时
 *   的布尔），不 toast、不结算 IO/U 任一轴、不自动 flush/保存/定稿。普通导航不消费它。
 * - runStructuralWrite()：R13 移动与快照导入（D8）按 D1 核实没有需要定稿的工作且操作
 *   本身的条件满足，才进入业务回调。来源已核实且无同步硬拒时，下列情况直接进入：有效
 *   定稿凭证；旧 W6 放行且本页未建历史客户端（session 为空）或已绑定而确属初始零版
 *   （快照版本为 0）。已绑定而缺快照不在此列。「未绑定」本身不是零版证据：只读打开
 *   其他篇、查看存量图使参与者非空，或已绑定非零版而两侧为空时，无凭证就须本次
 *   readFolderWork 核实——移动带 target（只传 targetFolderId，归属由主进程核），快照
 *   导入只查来源。
 * - 回包后的末查与业务回调在同一同步段：来源四元组、范围未进入交换或重核、已绑定
 *   版本、同步硬拒；移动另查被移篇真关闭、来源行仍可用且仍是来源夹的已发布行。不符即
 *   结束本次操作——不自动重试，解除限制后由用户重新发起；被移篇重新打开时沿先关篇门
 *   提示一次。
 * - 查询失败不降级：桥缺席、错包、范围不符一律不进入；桥的有无、构建档位、是否测试都
 *   不是放行依据。主端明确拒绝时把主端文案作为 reason 交调用方提示，其余沿原提示。
 * - 只读查询不计在途写：observePreparingWrite 由业务回调自己包实际写入。
 *
 * ── 架构层 ──
 * - app 组合件：复用既有导出（switch-gate 纯谓词、use-save-aggregates 只读聚合、
 *   folder-work 的编辑历史待处理判据、folder-verdict 的历史事实谓词、folder-command-state
 *   范围判定）；不以普通导航放行代替结构写检查，不新设全局锁。
 * - 消费方=App 注入设置页的快照导入门与 paper-move 移动门（INV-91 renderer 侧前置
 *   检查；main 侧 lineagePending 互斥独立兜底不动）。
 * - 测试：readonly-structural-move.test.ts、readonly-structural-write.test.tsx；paper-move-
 *   gate.test.ts（常规档）+ paper-move-gate-isolation.test.ts（隔离档——文件级 vi.mock
 *   一文件一档位）；w7-snapshot-gate 两档。
 */
import type { FolderContext, FolderWork } from '../../shared/history/folder-context'
import { ApiClientError } from '../api/client'
import { readFolderWork } from '../shared/folder-context-client'
import { peekTopicHistorySession } from '../shared/history/topic-history-client'
import { currentRendererHistorySource, sameFolderContext } from '../shared/history/renderer-history-source'
import { canUseLibraryRows, useLibraryStore } from '../features/library/library.store'
import { lineageRegistry } from '../features/lineage/lineage-session-registry'
import { useReaderStore } from '../features/reader/state/reader.store'
import { folderCommandsBlocked, folderTransitionBlocked } from './folder-command-state'
import { workspaceNavigationPending } from './folder-navigation'
import { hasPendingEditWork } from './folder-work'
import { quitUserCommandFrozen } from './quit-closing-gate'
import { isCurrentFinalized, topicFinalizeBusy } from './topic-finalize/finalize-coordinator'
import { hasFolderHistory } from './topic-finalize/folder-verdict'
import { topicSwitchGateVerdict, type TopicSwitchGateVerdict } from './topic-finalize/switch-gate'
import { isWorkspaceSwitchPreparing } from './workspace-switch'
import { readSaveAggregates } from './use-save-aggregates'

/** [R13] 先关篇门文案：起步判定与核实回包后发现重开共用，被拒方各提示一次。 */
export const MOVE_TAB_OPEN = '请先关闭该文献，再移动'

export interface StructuralMove {
  paperId: string
  targetFolderId: string
}

/** 本次判定的即时只读值：各项只读一次，同步硬拒与能否直接发起共用。 */
interface Immediate {
  /** 退出冻结、切库准备或切换在途 */
  frozen: boolean
  busy: boolean
  b8: boolean
  /** 编辑与历史相关的待处理——定稿要处理的工作 */
  pendingEdit: boolean
  /** 未入史修改，或历史任一侧有有效单元 */
  historyWork: boolean
  /** 有效定稿凭证 */
  finalized: boolean
  verdict: TopicSwitchGateVerdict
}

/** B8：退出脏 ∨ 两域未定稿；篇写链深度只经 pendingEdit 的 hasPendingEditWork（含任一打开篇 laneDepth>0）。 */
function b8Blocked(): boolean {
  const a = readSaveAggregates()
  return a.quitDirty || a.readerUnfinalized || a.lineageUnfinalized
}

const historySidesPresent = (): boolean => {
  const snapshot = peekTopicHistorySession()?.projection.snapshot
  return (snapshot?.past.length ?? 0) > 0 || (snapshot?.future.length ?? 0) > 0
}

/** 已绑定历史的当前版本；null=本页未建历史客户端或尚无快照。 */
const historyVersion = (): number | null => peekTopicHistorySession()?.projection.snapshot?.version ?? null

function readImmediate(): Immediate {
  const finalized = isCurrentFinalized()
  const outsideHistory = lineageRegistry.sessions().some(({ data }) => data.savedOutsideHistory === true)
  return {
    frozen: quitUserCommandFrozen() || workspaceNavigationPending() || isWorkspaceSwitchPreparing(),
    busy: topicFinalizeBusy(),
    b8: b8Blocked(),
    pendingEdit: hasPendingEditWork(),
    historyWork: outsideHistory || historySidesPresent(),
    finalized,
    verdict: topicSwitchGateVerdict(finalized)
  }
}

/** 同步硬拒：任一成立即不进入业务回调，回包后同样复核。 */
const hardRejected = (now: Immediate): boolean => now.frozen || now.busy || now.b8 || now.pendingEdit || now.historyWork

/** 不能直接发起结构写（同步纯谓词，语义见头注）。now 缺省读现态；同一判定内传入已算出的值。 */
export function structuralWriteBlocked(now: Immediate = readImmediate()): boolean {
  return folderTransitionBlocked() || hardRejected(now) || now.verdict !== 'pass'
}

/** 回包后的末查结论（内部流程）：可进入／本次操作结束／被移篇已重新打开。 */
type Landing = 'enter' | 'cancelled' | 'reopened'

/** 末查：来源四元组、已绑定版本与范围未变（未进入交换或重核）；移动另查被移篇真关闭。结论与随后的业务回调处于同一同步段。 */
function landing(source: FolderContext, version: number | null, move?: StructuralMove): Landing {
  if (!sameFolderContext(currentRendererHistorySource(), source) || historyVersion() !== version) return 'cancelled'
  if (folderTransitionBlocked()) return 'cancelled'
  return move !== undefined && readerTabPresent(move.paperId) ? 'reopened' : 'enter'
}

/**
 * 结构写共用门。start 在放行的同一同步段立即发出业务 IPC 并返回其 Promise，自身的
 * 业务异常原样抛给调用方；本件只包只读查询。onBlocked 至多一次：硬拒、查到有效历史、
 * 可恢复的重做资格或主端在途时不带 reason；主端明确拒绝查询时带主端文案；移动遇到
 * 被移篇重新打开时带先关篇门文案。回包时来源、版本或来源行已不符则静默结束，不重试。
 */
export async function runStructuralWrite(
  start: () => Promise<void>,
  onBlocked: (reason?: string) => void,
  move?: StructuralMove
): Promise<void> {
  const source = currentRendererHistorySource()
  const now = readImmediate()
  if (source === null || folderCommandsBlocked() || hardRejected(now)) {
    onBlocked()
    return
  }
  const session = peekTopicHistorySession()
  const initialHistory = session === null || session.projection.snapshot?.version === 0
  if (!structuralWriteBlocked(now) && (now.finalized || initialHistory)) {
    await start()
    return
  }
  const version = historyVersion()
  const landed = (): boolean => {
    const state = landing(source, version, move)
    if (state === 'reopened') onBlocked(MOVE_TAB_OPEN)
    return state === 'enter'
  }
  let work: FolderWork
  try {
    work = await readFolderWork({
      expected: source,
      ...(move === undefined ? {} : { target: { targetFolderId: move.targetFolderId } })
    })
  } catch (error) {
    if (landed()) {
      // 桥缺席、错包、范围不符没有可展示的业务原因，沿原提示；主端拒绝给出它的说明
      onBlocked(error instanceof ApiClientError ? error.message : undefined)
    }
    return
  }
  if (!landed()) return
  if (move !== undefined) {
    const library = useLibraryStore.getState()
    const listed = library.papers.some((paper) => paper.id === move.paperId && paper.folderId === source.folderId)
    if (!canUseLibraryRows(library) || !listed) return
  }
  if (hardRejected(readImmediate())) {
    onBlocked()
    return
  }
  if (version !== null && work.version !== version) return
  if (work.hasInFlight || hasFolderHistory(work)) {
    onBlocked()
    return
  }
  await start()
}

/** [R13 移动前先关篇] 目标篇阅读器签是否在场（任意相位：活动/非活动/关闭中/
 *  关闭失败都算打开；定稿与保存不等于关闭）。同步只读现态查询，供移动门在
 *  首个业务动作前判「请先关闭该文献，再移动」，以及核实回包后末查重开。 */
export function readerTabPresent(paperId: string): boolean {
  return useReaderStore.getState().tabs[paperId] !== undefined
}

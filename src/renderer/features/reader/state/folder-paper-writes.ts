/**
 * folder-paper-writes —— 文件夹写投影的纯计算（Task 8 / A，R21「状态分开」；
 * 工单 F-FOLDERFLOW-01）。类型与本件同驻；React 订阅装配驻 use-folder-paper-writes。
 *
 * ── 行为层 ──
 * - 只读投影当前夹已打开 tab（同实例）的原篇 IO：总评、批注、挂载编辑器、离体
 *   稿与后台篇。不建正文副本，不触发写入、保存、退出与历史。
 * - 五档与优先级：未确认 > 失败 > 在途 > 待写 > 已落定（逐篇取最高档，再取全夹
 *   最高档）。
 * - 未确认只认原请求未决的事实，按序取首个原因：批注／总评原号未决（tabIoIssue：
 *   批注同实例待核实原件；总评原号未决且该篇总评不在途）→ 删除原号保留 → 选区
 *   创建原号保留 → 逆向原号待核账。后三处与各自写路径的复用判据同口径（原篇、
 *   原 tab 实例、当前课题）。删除与选区创建的原号在该篇写链有任务在途期间（含
 *   按原号核账的提交本身，也含同篇其他写）按在途计，出链后仍无终态才报未确认；
 *   逆向执行在途同理。已取号但仍在传输的普通在途不算未确认。删除、选区创建的
 *   文案与各自提示共用同一条文字。
 * - 失败依次取：离体失败稿的真实原因 → 挂载控制器的 failed 态（原因取挂载失败
 *   身份的真实原因——失败稿重挂后由挂载身份接管离体记录，不随整篇脏位被他稿清掉
 *   而误判为已落定；无具体原因沿用 tabIoIssue 文字或标注面兜底）→ tabIoIssue 的
 *   标注写失败／笔记保存失败。有未决原请求的挂载失败稿已在上方按未确认报，不
 *   并入失败；恢复为待写的重挂稿按待写计。
 * - 在途=总评写在途、该篇写链非空（删除与选区创建的提交入链后计入）、显式保存在
 *   途、操作层历史在途、关闭预写在途、挂载控制器 saving、逆向执行在途（含占号前
 *   的准备）。删除与选区创建在入链前的等待与占号不另计。待写=总评待写、挂载
 *   控制器 dirty（空闲窗内尚未派发）。
 * - 未定稿标记（unfinalized）不是 IO：仅余 U 时普通写已落定，夹仍可未定稿。
 * - 当前夹=tab.folderId 严格相等（缺失不当同夹）；只计已打开的 tab 实例，已关
 *   tab 的残留与旧实例的离体身份不计。issues 每篇至多一条（最高档的首个原因）；
 *   title 与 reader/view/TabBar 的 tabTitle 同规则（文献名优先，空则文件名去扩展名）。
 * - 总评三态经 reader-close-tab 白名单面取（reader 域不直连 notes.store）。
 *
 * ── 接口层 ──
 * - export type FolderPaperWriteState / FolderPaperWriteIssue / FolderPaperWrites
 * - export function readFolderPaperWrites(folderId): FolderPaperWrites（非订阅即时读）
 *
 * ── 架构层 ──
 * reader/state 域件；只读消费 reader-close-tab、写链、协调器在途读数、逆向 IO
 * 读数与 interact 的只读呈报面，无 React 依赖。
 */
import { laneDepth } from '../../../shared/tab-write-lane'
import { annotationDeleteAwaitingVerify, DELETE_SAVE_PENDING } from '../interact/annotation-delete-isolation'
import { mountedDraftSaveStates } from '../interact/annotation-draft-registry'
import { peekDetachedDraftFailures, peekMountedDraftFailure } from '../interact/annotation-draft-retry'
import { selectionCreateAwaitingVerify, SELECTION_CREATE_PENDING } from '../interact/selection-isolation-save'
import { opHistoryInFlight } from './reader-history-commands'
import {
  ANNOTATION_WRITE_FAILED,
  detachedDraftHost,
  tabIoIssue,
  tabNotePending,
  tabNoteSaving
} from './reader-close-tab'
import { finalizeInFlight } from './reader-save-coordinator'
import { readerReverseIo } from './topic-reader-reverse'
import { useReaderStore } from './reader.store'
import type { TabState } from './tab-state'

export type FolderPaperWriteState = 'saved' | 'pending' | 'saving' | 'failed' | 'unknown'

export interface FolderPaperWriteIssue {
  paperId: string
  title: string
  message: string
  state: 'failed' | 'unknown'
}

export interface FolderPaperWrites {
  state: FolderPaperWriteState
  issues: FolderPaperWriteIssue[]
}

const RANK: Record<FolderPaperWriteState, number> = { saved: 0, pending: 1, saving: 2, failed: 3, unknown: 4 }

/** 逆向原请求未决的投影文案（撤销与重做各一条，指明重试的原动作） */
const REVERSE_SAVE_PENDING = {
  undo: '撤销结果待确认，请再按一次撤销，按原请求确认',
  redo: '重做结果待确认，请再按一次重做，按原请求确认'
} as const

/** 篇标题：文献名优先，空则文件名去扩展名（TabBar 的 tabTitle 同规则） */
function titleOf(tab: TabState): string {
  return tab.title !== '' ? tab.title : tab.fileName.replace(/\.pdf$/i, '')
}

interface PaperWrite {
  state: FolderPaperWriteState
  issue: FolderPaperWriteIssue | null
}

/** 篇级档位与问题：取最高档，问题每篇至多一条 */
function paperWrite(paperId: string, tab: TabState): PaperWrite {
  const title = titleOf(tab)
  const reported = (state: 'failed' | 'unknown', message: string): PaperWrite =>
    ({ state, issue: { paperId, title, message, state } })
  const issue = tabIoIssue(paperId)
  if (issue?.state === 'unknown') return reported('unknown', issue.message)
  // 原号保留的未决：同篇写链有任务在途（含按原号核账的提交本身）时按在途计，
  // 出链后仍无终态才报未确认——与总评「在途即普通写」同一口径，复用写链深度
  const instanceId = tab.instanceId
  const reverse = readerReverseIo(paperId, instanceId)
  if (laneDepth(paperId) === 0) {
    if (tab.annotations.some((row) => annotationDeleteAwaitingVerify(paperId, row.id, instanceId))) {
      return reported('unknown', DELETE_SAVE_PENDING)
    }
    if (selectionCreateAwaitingVerify(paperId, instanceId)) return reported('unknown', SELECTION_CREATE_PENDING)
  }
  if (reverse.awaitingVerify) return reported('unknown', REVERSE_SAVE_PENDING[reverse.direction ?? 'undo'])
  // 失败：真实原因优先于通用脏位文字（关页首次呈报同序）
  const detached = peekDetachedDraftFailures(paperId, detachedDraftHost)[0]?.reason
  if (detached !== undefined) return reported('failed', detached ?? ANNOTATION_WRITE_FAILED)
  // 挂载控制器自身的失败态：失败稿重挂后由挂载身份接管离体记录，不再随整篇脏位
  // 被他稿清掉而误判为已落定。原因取该挂载失败身份的真实原因
  const mounted = mountedDraftSaveStates(paperId)
  if (mounted.includes('failed')) {
    return reported('failed', peekMountedDraftFailure(paperId, detachedDraftHost)?.reason ?? issue?.message ?? ANNOTATION_WRITE_FAILED)
  }
  if (issue !== null) return reported('failed', issue.message)
  const saving =
    tabNoteSaving(paperId) || laneDepth(paperId) > 0 || finalizeInFlight(paperId) ||
    opHistoryInFlight(paperId) || tab.closing?.phase === 'flushing' || mounted.includes('saving') ||
    reverse.saving
  if (saving) return { state: 'saving', issue: null }
  if (tabNotePending(paperId) || mounted.includes('dirty')) return { state: 'pending', issue: null }
  return { state: 'saved', issue: null }
}

/** 当前夹已打开 tab 的原篇 IO 投影（按打开顺序；非订阅即时读） */
export function readFolderPaperWrites(folderId: string): FolderPaperWrites {
  const { tabs, order } = useReaderStore.getState()
  let state: FolderPaperWriteState = 'saved'
  const issues: FolderPaperWriteIssue[] = []
  for (const paperId of order) {
    const tab = tabs[paperId]
    if (tab === undefined || tab.folderId !== folderId) continue
    const paper = paperWrite(paperId, tab)
    if (RANK[paper.state] > RANK[state]) state = paper.state
    if (paper.issue !== null) issues.push(paper.issue)
  }
  return { state, issues }
}

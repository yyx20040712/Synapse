/**
 * [T6.2/F-FOLDERFLOW-01] reader 侧统一进入判定的桥绑定与核准门（工单域：进入链；
 * 不改写请求、历史准入与关闭协议）。
 *
 * ── 行为层 ──
 * - bindReaderNavigation(ports)：装配统一导航端口（主控 App 组合根以 app 层薄导入
 *   实装：requestFolderNavigation/currentNavigationId/canLeaveEditor/activeFolderId）
 *   并把 open-paper-bus 的请求端接上发布端口——请求经核准链，核准提交段才离场
 *   flush-first + openPaper/activateTab 同步准备目标（loading+folderId 身份，旧
 *   activeId 不先渲染）并 dispatchApprovedOpenPaper 广播已核准事件。未装配端口=
 *   请求拒绝（不广播、不定位、不临时激活），绝不退回直接广播；缺目标提示不猜。
 * - 一篇一核（无后门）：同夹与跨夹带篇一律经主端实库核篇（select 完整
 *   {expected,targetFolderId,paperId}），不以签的 folderId 一致、无范围或无端口
 *   恢复任何同步直达。旧「点击即激活」观察点的等强迁移由 folder-reader-* 测试组
 *   承接，旧合约矛盾清单交主控裁迁。
 * - requestReaderTabActivation：旧签标题快选入口。目标提示=签自身 folderId
 *   （不从当前夹重新签发）；缺失身份不放行、不从当前夹猜；核准提交段
 *   flush-first 原位激活。
 * - restoreReaderFromRail(change)：裸 Rail 恢复。未开篇=正常空页；已有活动篇一律
 *   按「当前已核夹+该篇」请求（不要求签旧夹提示——错属由主端按 W6 提示）；核准
 *   才 change，错属/缺端口/编辑不可离留页。
 * - resumeAfterActiveClose（D2）：真关活动篇后按原位右侧→左侧近到远筛「同夹提示
 *   +未关闭」候选，逐候选经核准链实核（quietMissing=true）：确证缺失/错属换下一个；
 *   核不清停止（原因由判定层提示）；激活条件=原意图仍在、active 仍空、实例未换；
 *   无可用同夹签按已核夹回库（requestOpenLibrary），不选主图、不清查询。
 *
 * ── 接口层 ──
 * - export bindReaderNavigation / restoreReaderFromRail / requestReaderTabActivation
 *   / requestReaderTabEntry / resumeAfterActiveClose / readerNavPorts（reader 域内
 *   read 口——anchor-locate/topic-reader-reverse）
 * - 共享类型单源：NavigationResult/PaperNavigation import type 自 app/folder-navigation
 *   （主控实装处）；FolderContext 自 @shared/history/folder-context。本件不手写
 *   第二套目标形状。
 *
 * ── 架构层 ──
 * - 单向依赖：本件 → reader state/view 接缝 + shared + app（类型与 quit-closing-gate）；
 *   主控入口经端口注入，不运行时 import app/folder-navigation。
 * - 正文不短暂跨夹露出：激活只发生在核准提交段（enter 同步步），本件不提供任何
 *   先展示后核实的路径。
 */
import { quitUserCommandFrozen, quitWriteBlocked } from '../../app/quit-closing-gate'
import { requestOpenLibrary } from '../../shared/open-library-bus'
import { showToast } from '../../shared/ui/toast-store'
import {
  bindOpenPaperPublisher,
  dispatchApprovedOpenPaper,
  type OpenPaperPublishPort,
  type OpenPaperRequest
} from '../../shared/open-paper-bus'
import type { NavigationResult, PaperNavigation } from '../../app/folder-navigation'
import { useReaderStore } from './state/reader.store'
import { flushDepartingTab, switchTabFlushFirst } from './state/tab-dirty'
import { prepareFormulaEntry } from './anchors/formula-entry'

/** 统一导航端口（主控 App 薄导入实装；activeFolderId=当前已核夹只读投影） */
export interface ReaderNavPorts {
  requestFolderNavigation(target: PaperNavigation): Promise<NavigationResult>
  currentNavigationId(): number
  canLeaveEditor(): boolean
  activeFolderId(): string | null
}

let ports: ReaderNavPorts | null = null

/** reader 域内只读口（anchor-locate 定位门、topic-reader-reverse 迟到判据消费） */
export function readerNavPorts(): ReaderNavPorts | null {
  return ports
}

/** 缺目标提示/缺端口的统一兜底文案（不猜归属——从列表重新打开是唯一核实路径） */
const FOLDER_HINT_MISSING = '无法核实该文献所属文件夹，请从文献列表重新打开'

/**
 * 目标实例/状态检查（valid 单源，进入语义）：签须在场、实例身份与请求时一致
 * （重开即失效）、不在关闭相位（closing 相位不是可进入目标）。
 */
function entryTargetValid(paperId: string, captured: string | undefined): boolean {
  const tab = useReaderStore.getState().tabs[paperId]
  if (tab === undefined) return false
  return tab.instanceId === captured && (tab.closing?.phase ?? 'none') === 'none'
}

/**
 * open 语义的 valid（核准链请求端）：captured.instance=undefined 时只接受「签不
 * 在场」（新开语义——已有人开了即失效）；在场签按实例身份+关闭相位复核。
 */
function openTargetValid(paperId: string, claimed: { instance?: string }): boolean {
  const tab = useReaderStore.getState().tabs[paperId]
  if (tab === undefined) return claimed.instance === undefined
  return tab.instanceId === claimed.instance && (tab.closing?.phase ?? 'none') === 'none'
}

/** 核准后才恢复失效装载；失败态只有显式打开或点击该签才重试。 */
function prepareReaderTab(paperId: string, folderId: string, retry: boolean): void {
  const store = useReaderStore.getState()
  const existing = store.tabs[paperId]
  if (!existing || existing.status === 'suspended' || (retry && existing.status === 'error')) {
    flushDepartingTab(paperId)
    void store.openPaper(paperId, folderId).catch((error: unknown) => {
      showToast(error instanceof Error ? error.message : '打开文献失败', 'error')
    })
  } else {
    switchTabFlushFirst(paperId)
  }
}

/** open-paper-bus 请求端 → 统一进入判定（核准前零广播零准备） */
async function enterOpenPaperRequest(req: OpenPaperRequest, targetFolderId?: string): Promise<void> {
  const nav = ports
  const hint = targetFolderId ?? useReaderStore.getState().tabs[req.paperId]?.folderId
  if (nav === null || hint === undefined) {
    showToast(FOLDER_HINT_MISSING, 'error')
    return
  }
  const choice = req.formulaTarget && prepareFormulaEntry(req)
  if (req.formulaTarget && !choice) return
  // 请求时捕获的目标实例身份：valid 切前切后一致；enter 新建后更新为真实实例
  const claimed: { instance?: string } = { instance: useReaderStore.getState().tabs[req.paperId]?.instanceId }
  const target: PaperNavigation = {
    kind: 'paper',
    targetFolderId: hint,
    paperId: req.paperId,
    valid: () => openTargetValid(req.paperId, claimed) && (choice?.current() ?? true),
    enter: (ctx, current) => {
      if (!current()) return
      prepareReaderTab(req.paperId, ctx.folderId, true)
      claimed.instance = useReaderStore.getState().tabs[req.paperId]?.instanceId
      dispatchApprovedOpenPaper(req, () => ports === nav && current() &&
        useReaderStore.getState().activeId === req.paperId && entryTargetValid(req.paperId, claimed.instance))
    }
  }
  const outcome = await nav.requestFolderNavigation(target)
  // blocked/failed/missing/cancelled 的原因与提示由统一判定层负责——此处不重复 toast
  if (outcome !== 'entered') choice?.cancel()
}

const publishPort: OpenPaperPublishPort = {
  requestOpenPaper: (req, targetFolderId) => {
    void enterOpenPaperRequest(req, targetFolderId)
  }
}

/**
 * 装配统一导航端口并接上 open-paper-bus 发布端口（App 组合根一次性调用；测试可
 * 传夹具端口重复绑定）。返回解绑（幂等）。
 */
export function bindReaderNavigation(navPorts?: ReaderNavPorts): () => void {
  if (navPorts !== undefined) ports = navPorts
  const unbindBus = bindOpenPaperPublisher(publishPort)
  return () => {
    unbindBus()
    // 无参解绑（测试清理/幂等重入）同样撤端口——不残留上一装配的判定口
    if (navPorts === undefined || ports === navPorts) ports = null
  }
}

/** 既有签的核准进入（enter=flush-first 原位激活；closing/重开在 valid 拦下） */
export function requestReaderTabEntry(paperId: string, hintFolderId: string): Promise<NavigationResult> {
  const nav = ports
  if (nav === null) return Promise.resolve('failed')
  const instanceId = useReaderStore.getState().tabs[paperId]?.instanceId
  const target: PaperNavigation = {
    kind: 'paper',
    targetFolderId: hintFolderId,
    paperId,
    valid: () => entryTargetValid(paperId, instanceId),
    enter: (_ctx, current) => {
      if (!current()) return
      if (useReaderStore.getState().tabs[paperId]?.instanceId === instanceId) prepareReaderTab(paperId, hintFolderId, false)
    }
  }
  return nav.requestFolderNavigation(target)
}

/** 旧签标题快选入口：一律经核准（一篇一核）；缺端口/缺身份拒绝，不猜不直达 */
export function requestReaderTabActivation(paperId: string): void {
  const nav = ports
  if (nav === null) {
    showToast(FOLDER_HINT_MISSING, 'error')
    return
  }
  const tabFolder = useReaderStore.getState().tabs[paperId]?.folderId
  if (tabFolder === undefined) {
    showToast(FOLDER_HINT_MISSING, 'error')
    return
  }
  if (useReaderStore.getState().tabs[paperId]?.status === 'error') {
    void enterOpenPaperRequest({ paperId }, tabFolder)
  } else {
    void requestReaderTabEntry(paperId, tabFolder)
  }
}

/**
 * 裸 Rail 恢复（主控 useAppNavigation 消费）：未开篇=正常空页；已有活动篇一律按
 * 「当前已核夹+该篇」请求（不要求签旧夹提示——错属由主端按 W6 文案拒绝留页）；
 * 缺端口/未核范围/编辑不可离留页；核准才 change。
 */
export function restoreReaderFromRail(change: () => void): void {
  const nav = ports
  const reader = useReaderStore.getState()
  const paperId = reader.activeId
  if (paperId === null) {
    change()
    return
  }
  if (nav === null) return
  const entry = reader.tabs[paperId]
  const currentFolder = nav.activeFolderId()
  if (entry === undefined || currentFolder === null) return
  if (!nav.canLeaveEditor()) return
  const instanceId = entry.instanceId
  const target: PaperNavigation = {
    kind: 'paper',
    targetFolderId: currentFolder,
    paperId,
    valid: () => entryTargetValid(paperId, instanceId),
    enter: (_ctx, current) => {
      if (current()) prepareReaderTab(paperId, currentFolder, false)
    }
  }
  void nav.requestFolderNavigation(target).then((outcome) => {
    // 错属/被拒/核不清均留页——change 只在真实进入后执行
    if (outcome === 'entered') change()
  })
}

/** D2 候选筛选与实核（真关活动篇的交接面——TabBar scopeHandover 在确认原实例已移除后调用） */
export function resumeAfterActiveClose(closedIndex: number): void {
  const nav = ports
  if (nav === null) return
  void walkCloseCandidates(closedIndex, nav)
}

async function walkCloseCandidates(closedIndex: number, nav: ReaderNavPorts): Promise<void> {
  // 原位右侧→左侧由近到远（快照=确认移除后的 order）
  const initial = useReaderStore.getState()
  const candidates = [...initial.order.slice(closedIndex), ...initial.order.slice(0, closedIndex).reverse()]
  for (const id of candidates) {
    if (quitUserCommandFrozen()) return
    if (useReaderStore.getState().activeId !== null) return
    const tab = useReaderStore.getState().tabs[id]
    if (tab === undefined) continue
    if (tab.closing !== undefined && tab.closing.phase !== 'none') continue // 未关闭实例不作候选
    const hint = tab.folderId
    if (hint === undefined) continue // 缺提示不猜
    const currentFolder = nav.activeFolderId()
    if (currentFolder === null || hint !== currentFolder) continue // 只筛同夹提示
    const instanceId = tab.instanceId
    const target: PaperNavigation = {
      kind: 'paper',
      targetFolderId: hint,
      paperId: id,
      quietMissing: true,
      valid: () => entryTargetValid(id, instanceId),
      enter: (_ctx, current) => {
        const state = useReaderStore.getState()
        if (!current()) return
        if (state.activeId !== null) return // active 仍空才激活（不抢用户已选项）
        if (!entryTargetValid(id, instanceId)) return // 实例未换
        prepareReaderTab(id, hint, false)
      }
    }
    // 请求在同步段领号。末候选的缺失回执也不能覆盖等待期间的离页或另选。
    const pending = nav.requestFolderNavigation(target)
    const requestId = nav.currentNavigationId()
    if (await pending !== 'missing') return
    if (ports !== nav || nav.currentNavigationId() !== requestId || nav.activeFolderId() !== hint) return
    // missing=确证缺失/错属——换下一个候选
  }
  // 无可用同夹签：按已核夹回库（不选主图、不清查询、不真关别人）
  if (!quitWriteBlocked() && useReaderStore.getState().activeId === null) requestOpenLibrary()
}

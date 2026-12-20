/**
 * W8/S3：reader 逆向共享执行体（自 topic-isolation-commands 迁出 runDirection、
 * ReverseEntry 及随附注释——行为逐位一致，另按计划「装配与竞态」补已派发/未
 * 派发分界）。pending 是共用 owner 的单源：[W11-T] W2 受控对象已随消费者清零
 * 退役；键盘全局命令（app/topic-history/global-history-command 注入端口）经
 * 共享执行体与同一 pending 单源，键同为 [workspaceId,paperId,instanceId,direction]；
 * 相同在途返回同一执行，领取已有 entry（含其原冻结请求）再占新号。S4 的成功
 * 通知只能由本执行体（底层实际执行体）发一次——等待者不得各自 .then(locate)。
 * [W8/S4] 提交走 detailed 判读出口（真实 status/定位资格）；合法回显完成后按
 * R11 资格（committed 且 reason 无零写标记）经 topic-history-locate 一次定位，
 * 结构代推进/apply none/零写 committed 只结算不导航。
 * [W8 返工 F1] 同上下文（同 workspace）已派发未获终态的 entry（dispatched 且回
 * 执未知）由 reconcileUnresolvedReaderDispatches 原号原载荷核账：全局命令在读顶
 * 前先经本口，不以 fresh top 发起新业务（计划「未知窗专门验」——重试不是对新
 * 顶的第二次操作；新请求与原号核账分别计数，重复终态不重复定位——核账送达即
 * 该请求首次终态交付，回显/定位恰一次）。
 * [W8 返工 r2 R2-1/R2-2] 分派口升级三态＋方向门（running 同向领取共享执行 /
 * unknown 原号核账 / 反向安全拒绝；裁定=复审 r1-focus 回执＋主控 r2），详见函数
 * 头注。
 * [W8 返工 F2] 定位派发前按回执代次/提交版本核对定稿封口边界（commitCoveredBy
 * FinalizeBoundary——W5 peekTopicFinalizeBoundary 判读口径）：已被定稿覆盖的迟
 * 到回执只结算不导航；W5 合法回显（含边界判读的权威行回显）保留。
 * [Task 8 / A] readerReverseIo：按原篇原实例的逆向 IO 读数（在途／原号待核账），
 * 供文件夹写投影只读消费；执行起步与结束经 draft-io-state 发布通知。
 */
import { currentReaderAuthorityEpoch, currentReaderHistoryWorkspaceId } from '../../../shared/history/reader-history-backend'
import {
  cancelTopicHistoryRequest,
  prepareTopicHistoryReverseFromTop,
  submitPreparedTopicHistoryReverseDetailed,
  type PreparedTopicHistoryReverse,
  type TopicHistoryReverseDetailedResult
} from '../../../shared/history/topic-history-client'
import { commitCoveredByFinalizeBoundary } from '../../../shared/history/topic-finalize-boundary'
import { echoNoteReverseWrite } from '../../../shared/history/note-topic-ports'
import { publishPaperFragmentInvalidation } from '../../../shared/paper-fragment-invalidation'
import type { FrozenReverseTop } from '../../../shared/history/topic-reverse-top'
import type { TopicHistoryReverseApply } from '../../../shared/history/topic-reader-reverse-result'
import { enqueueTabTask } from '../../../shared/tab-write-lane'
import { dispatchReaderHistoryLocate, readerHistoryLocateTarget } from '../anchors/topic-history-locate'
import { readerNavPorts } from '../reader-navigation'
import { useReaderStore } from './reader.store'
import { hasPendingCommentSave } from '../interact/annotation-comment-receipt'
import { notifyDraftIo } from '../interact/draft-io-state'

interface ReverseEntry {
  prepared?: PreparedTopicHistoryReverse
  running?: Promise<boolean>
  /**
   * [F-UNDOHIST-02 W7b/R6] 意图冻结时的结构代（reader 权威 epoch）。真实派发
   * 紧前复核：结构代已推进（如快照导入）而本意图未派发→按原冻结载荷取消原号
   * （零逆写、栈不移、确认水位不缺口）；已提交的回执在结构代推进后只跳过旧
   * UI 上下文应用（observe/ack 照常、不重发 SQL、不构造 W1 快照代次）。
   */
  epochAtFreeze?: number
  /**
   * [W8/S3 计划「装配与竞态」] 原冻结请求是否已真实派发。已派发未知（响应丢
   * 失）只能原号原载荷重提交核账，不按新 epoch 中途 cancel 后当已撤；首次尚未
   * 派发的失效意图才走既有原号 cancel/确认逻辑。
   */
  dispatched?: boolean
  /**
   * [T6.2] 意图起步时冻结的导航序号（统一导航 currentNavigationId——端口未装配
   * 时为 0 恒等）。成功回显的提交后定位派发前复核：用户已另导航（序号前进）→
   * 只结算不派发（迟到不抢焦）；序号未变=恰一次定位。与 epochAtFreeze 分工：
   * 后者管结构代、本序号管导航意图。
   */
  navIdAtFreeze?: number
}

/** [T6.2] 导航序号已前进（迟到的提交后定位不派发）；端口未装配=不启用该判据 */
function navigationMovedSinceFreeze(entry: ReverseEntry): boolean {
  const nav = readerNavPorts()
  if (nav === null) return false
  return entry.navIdAtFreeze !== nav.currentNavigationId()
}

const pending = new Map<string, ReverseEntry>()

type ReverseKey = [workspaceId: string, paperId: string, instanceId: string, direction: 'undo' | 'redo']

/** 旧请求的执行、核账和只读提示使用同一份冻结身份。 */
function readReverseKey(key: string): ReverseKey {
  return JSON.parse(key) as ReverseKey
}

function hasDispatchedRequest(entry: ReverseEntry): boolean {
  return entry.dispatched === true && entry.prepared !== undefined
}

/** 同一标注尚待核实时，不能先逆写再把原结算行当成当前行。其他标注不受影响。 */
export function reverseNeedsCommentReceipt(unit: FrozenReverseTop['selected'], instanceId: string): boolean {
  const paperId = unit.scopeId[0]
  return paperId !== undefined && unit.entityDeps?.inverse.some((dep) =>
    dep.kind === 'annotation' && hasPendingCommentSave(paperId, dep.id, instanceId)
  ) === true
}

/**
 * [W10-F 返工2] 片段域 apply 判定：remove/upsert=批注数组回显域（补发片段失效）；
 * none=零业务变化、note=总评域（经组合端口回喂 notes 权威基线，非片段分节）——
 * 两类零发布。
 */
function applyTouchesAnnotationArray(apply: TopicHistoryReverseApply): boolean {
  return apply.type === 'remove' || apply.type === 'upsert'
}

/** 入口占位与执行挂接（W2 形态：异步准备前占住入口；未知结果只保留冻结请求；
 *  [T6.2] 同步段冻结导航序号——迟到回显的定位判据）。 */
function startEntryRun(key: string, entry: ReverseEntry, frozenTop?: FrozenReverseTop): Promise<boolean> {
  if (entry.running !== undefined) return entry.running
  if (entry.navIdAtFreeze === undefined) entry.navIdAtFreeze = readerNavPorts()?.currentNavigationId() ?? 0
  pending.set(key, entry)
  const [, paperId] = readReverseKey(key)
  entry.running = executeEntry(key, entry, frozenTop).finally(() => {
    entry.running = undefined
    if (entry.prepared === undefined && pending.get(key) === entry) pending.delete(key)
    notifyDraftIo(paperId)
  })
  // [Task 8 / A] 逆向执行起步发布一次只读通知（running 已置位后发——读到即在途）；
  // 结束通知放 finally——提交抛出（回执未知、冻结请求保留）同样送达
  notifyDraftIo(paperId)
  return entry.running
}

function runDirection(
  pending: Map<string, ReverseEntry>, paperId: string, direction: 'undo' | 'redo',
  frozenTop?: FrozenReverseTop
): Promise<boolean> {
  const tabInstance = useReaderStore.getState().tabs[paperId]
  if (tabInstance === undefined || tabInstance.instanceId === undefined) return Promise.resolve(false)
  const instanceId: string = tabInstance.instanceId
  const workspaceId = currentReaderHistoryWorkspaceId()
  const key = JSON.stringify([workspaceId, paperId, instanceId, direction])
  const entry = pending.get(key) ?? {}
  return startEntryRun(key, entry, frozenTop)
}

async function executeEntry(key: string, entry: ReverseEntry, frozenTop?: FrozenReverseTop): Promise<boolean> {
  // 键=入口同步段冻结的 [workspaceId,paperId,instanceId,direction]——prepare 与
  // 回显段的上下文取值都来自本次解析（W7d/R3-补编：不随现时 store/workspace
  // 重读；同键重试/核账复用同一冻结上下文）。
  const [workspaceId, paperId, instanceId, direction] = readReverseKey(key)
  let frozen = entry.prepared
  if (frozen === undefined) {
    // W7d/R3-补编：originInstance=入口同步段读取的 tab 实例（第一次异步等待
    // 前绑定）；同号重试复用冻结信封（同号同载荷）。[W11-T] W2 指名入口退役：
    // 新执行只用已冻结 FromTop 顶——重领/核账从现有 prepared 起步；无新顶
    // 不读现顶、不占新号（fail-closed 零结算，即返回 false）。
    if (frozenTop === undefined || reverseNeedsCommentReceipt(frozenTop.selected, instanceId)) return false
    const prepared = await prepareTopicHistoryReverseFromTop({ workspaceId, top: frozenTop, originInstance: instanceId })
    if (!prepared.done) return false
    frozen = prepared.prepared
    entry.prepared = frozen
    entry.epochAtFreeze = currentReaderAuthorityEpoch()
    entry.dispatched = false
  }
  const request = frozen
  const epochAtFreeze = entry.epochAtFreeze
  const outcome: TopicHistoryReverseDetailedResult = await enqueueTabTask(paperId, () => {
    // W8/S3：已派发未知不得按新 epoch 中途 cancel 后当已撤——原号原载荷重
    // 提交核账；从未派发的失效意图走既有原号 cancel/确认逻辑（W7b/R6）。
    // W8/S4：执行体经 detailed 出口提交（真实 status/定位资格）——通知由本执
    // 行体发一次，等待者不各自 locate。
    if (entry.dispatched === true) return submitPreparedTopicHistoryReverseDetailed(request)
    const stale = epochAtFreeze !== undefined && currentReaderAuthorityEpoch() !== epochAtFreeze
    if (stale || reverseNeedsCommentReceipt(request.selected, instanceId)) {
      return cancelTopicHistoryRequest(request).then(
        (): TopicHistoryReverseDetailedResult => ({
          done: false, reason: 'stale', detail: stale ? 'structure-epoch-stale' : 'comment-result-pending'
        })
      )
    }
    entry.dispatched = true
    return submitPreparedTopicHistoryReverseDetailed(request)
  })
  entry.prepared = undefined
  entry.epochAtFreeze = undefined
  entry.dispatched = undefined
  // 成功与失败都不把旧标签页回执写入重开的同篇 tab。
  // [W10-F 返工2] committed 逆写无处回显（实例不符/已关）＝按冻结篇补发片段失效；
  // done:false（失败/取消零写）与 none/note 零发布。
  if (useReaderStore.getState().tabs[paperId]?.instanceId !== instanceId) {
    if (outcome.done && applyTouchesAnnotationArray(outcome.apply)) publishPaperFragmentInvalidation(paperId)
    return false
  }
  if (!outcome.done) return false
  // W7b/R6：提交后照常 observe/ack（submitPrepared 内完成）；结构代已推进=
  // 旧回执只跳过旧 UI 上下文应用（权威值已随结构和解重读；不重发 SQL、不
  // 构造 W1 快照代次）——只结算不导航。命令本体已提交，返回 true。
  // [W10-F 返工2] committed 写在结构代推进后同样无处回显——按冻结篇补发片段失效。
  if (epochAtFreeze !== undefined && currentReaderAuthorityEpoch() !== epochAtFreeze) {
    if (applyTouchesAnnotationArray(outcome.apply)) publishPaperFragmentInvalidation(paperId)
    return true
  }
  const tab = useReaderStore.getState().tabs[paperId]
  if (tab === undefined) return true
  const apply = outcome.apply
  if (apply.type === 'none') return true
  // W9①：总评回显不塞 tab.annotations——经组合端口回喂 notes 权威基线与显示
  //（新草稿在场只更新基线不覆盖输入）
  if (apply.type === 'note') {
    echoNoteReverseWrite(apply.note, direction)
    // 总评真写逆写同样使目标篇 U/r 前进：总评回显只更新 notes 基线，不等于
    // 用户新编辑，需在已核实 committed 且非零写（定位资格单源）、未被封口覆盖
    // 时置位一次。零写 committed 只回显基线不置位；不以定位目标可派发或面板
    // 是否挂载作为置位条件，不改变批注分支语义。
    if (outcome.locateEligible && !commitCoveredByFinalizeBoundary(frozen.session.generation, outcome.response.committedVersion)) {
      useReaderStore.getState().markTabUnfinalized(paperId)
      // [T6.2] 导航序号已前进=用户已另导航：只结算不派发（迟到不抢焦）
      if (!navigationMovedSinceFreeze(entry)) {
        const target = readerHistoryLocateTarget(apply, frozen.selected)
        if (target !== null) dispatchReaderHistoryLocate(target)
      }
    }
    return true
  }
  const next =
    apply.type === 'remove'
      ? tab.annotations.filter((item) => item.id !== apply.id)
      : tab.annotations.some((item) => item.id === apply.annotation.id)
        ? tab.annotations.map((item) => item.id === apply.annotation.id ? apply.annotation : item)
        : [...tab.annotations, apply.annotation]
  useReaderStore.setState({
    tabs: {
      ...useReaderStore.getState().tabs,
      [paperId]: { ...tab, annotations: next, unfinalized: true, editRevision: (tab.editRevision ?? 0) + 1 }
    }
  })
  // [W8/S4] 合法回显完成后的提交后定位：资格=committed 且 reason 无零写标记
  // （outcome.locateEligible——R11 判读单源）；载荷按 Q4 双向表提取。本执行体
  // 一次执行至多派发一次；定位失败/降级不反改业务终态（只读 UI 效果）。
  // [W8 返工 F2] 已被定稿封口覆盖的迟到回执（同代提交版本≤封口版本）只结算
  // 不导航——W5 合法回显保留，仅抑制定位派发（含 open-paper 闩锁）。
  if (outcome.locateEligible && !commitCoveredByFinalizeBoundary(frozen.session.generation, outcome.response.committedVersion)) {
    // [T6.2] 导航序号已前进=只结算不派发（迟到不抢焦——命令起点冻结序号）
    if (!navigationMovedSinceFreeze(entry)) {
      const target = readerHistoryLocateTarget(apply, frozen.selected)
      if (target !== null) dispatchReaderHistoryLocate(target)
    }
  }
  return true
}

/**
 * W8/S3 键盘形入口：冻结顶变体——顶内 scope[0] 即 paperId、顶内方向即请求
 * 方向，pending 与全局命令面同 owner 同键（W11-T 起 W2 测试专口退役）。只允许 reader、单元素 scope（与 FromTop
 * prepare 同一口径；不符零占号零逆写）。
 */
export function runReaderReverseFromTop(top: FrozenReverseTop): Promise<boolean> {
  const selected = top.selected
  const paperId = selected.scopeId[0]
  if (selected.domain !== 'reader' || selected.scopeId.length !== 1 || paperId === undefined) {
    return Promise.resolve(false)
  }
  return runDirection(pending, paperId, top.direction, top)
}

/**
 * [W8 返工 F1→r2 R2-1/R2-2] 同上下文（同 workspace）未决 reader 意图的三态分派
 * 口（供全局命令在读顶前调用；裁定来源=复审 r1-focus 回执两阻断项＋主控 r2 裁
 * 定），携带本次按键 direction。按 entry 状态三态闭环：
 * ① running（IPC 在途）→ 领取同一执行作等待者——不占新号、不读 fresh top，响
 *   应到达由原执行处理终态（回显/ack/定位恰一次）；
 * ② unknown（running 已结束、无终态——dispatched 且冻结请求仍在）→ 原号核账
 *   （r1 口径保持：原号原载荷重提交查终态）；
 * ③ 无未决 → 返回 null（调用方继续正常读顶流程）。
 * [R2-2] 候选按本次按键 direction 分两支：同向＝领取或原号核账；反向＝安全拒
 * 绝（返回 false——本次按键零写、栈不动、不重发旧动作、不读 fresh top）。
 * 理由：renderer 隔离桥无只读 request query，「原号核账」实为幂等重发、会执行
 * 未抵 main 的动作，反向不能靠重发核账；用户解卡路径=再按同向键领取/核账，终
 * 态落账后反向键恢复正常。entry 方向取冻结键第 4 位（键即入口同步段冻结的上
 * 下文）。running 与 unknown 并存时先领取 running（unknown 保留待下次同向按
 * 键）。核账提交仍可能传输异常——异常原样上抛（与既有丢响应语义一致，entry
 * 保留待下次重试）。
 * [W8 返工 r3 同向优先] 反向拒绝收窄为「无同向候选且存在反向」才整键拒绝（裁
 * 定=复审 r2-focus 回执 F1b＋主控 r3：r2 的「任一反向未决即拒绝」把互为反向的
 * 双 unknown 全部锁死、无解卡路径）：混合未决集合存在同向→领取/核账同向；双
 * unknown 互反向按同向逐键解卡——先落账一条，另一条重发时由 W1 expectedUnitId
 * /version 栈守卫裁决，栈不匹配自然拒绝，无误写面。
 */
export function reconcileUnresolvedReaderDispatches(direction: 'undo' | 'redo'): Promise<boolean | null> {
  const workspaceId = currentReaderHistoryWorkspaceId()
  let runningClaim: Promise<boolean> | null = null
  const orphans: Array<[string, ReverseEntry]> = []
  let oppositePending = false
  for (const [key, entry] of pending) {
    const parsed = readReverseKey(key)
    if (parsed[0] !== workspaceId) continue
    if (parsed[3] !== direction) {
      // [W8 返工 r3 同向优先] 反向未决（含 running 在途）只登记不即刻拒绝：混合
      // 未决集合存在同向时先领取/核账同向（双 unknown 互反向逐键解卡——先落账
      // 一条，另一条重发由 W1 expectedUnitId/version 栈守卫裁决，栈不匹配自然拒
      // 绝，无误写面）；仅当无同向候选且存在反向才整键拒绝（r2 R2-2 口径收窄
      // ——原「任一反向未决即拒绝」把两个方向都锁死，复审 F1b）。
      if (entry.running !== undefined || hasDispatchedRequest(entry)) oppositePending = true
      continue
    }
    if (entry.running !== undefined) {
      // [R2-1] running（IPC 在途）＝领取同一执行作等待者：不占新号、不读 fresh top。
      runningClaim ??= entry.running
      continue
    }
    if (hasDispatchedRequest(entry)) orphans.push([key, entry]) // ② unknown：原号核账
  }
  if (runningClaim !== null) return runningClaim
  if (orphans.length > 0) {
    return (async () => {
      let settled = true
      for (const [key, entry] of orphans) {
        if (await startEntryRun(key, entry) !== true) settled = false
      }
      return settled
    })()
  }
  // [R2-2] 仅当无同向候选且存在反向＝安全拒绝：本键零写、栈不动、不重发旧动作、不读 fresh top。
  if (oppositePending) return Promise.resolve(false)
  return Promise.resolve(null)
}

/** 测试隔离锚：清空共用 pending（生产不调用——装配单次安装）。 */
export function resetReaderReverseForTests(): void {
  pending.clear()
}

/**
 * [W11 片 U] 方向可执行态读面（只读零派发）：同 workspace 是否存在本次方向的
 * 未决意图——running（IPC 在途，可领取共享执行）∨已派发回执未知的 unknown（原
 * 号核账路径）。判据与 reconcileUnresolvedReaderDispatches 的分派门同口径；工
 * 具栏按钮据此不把同向核账路径双禁（按钮 disabled 与该方向实际可执行性一致）。
 */
export function hasUnresolvedReaderDispatches(direction: 'undo' | 'redo'): boolean {
  const workspaceId = currentReaderHistoryWorkspaceId()
  for (const [key, entry] of pending) {
    const parsed = readReverseKey(key)
    if (parsed[0] !== workspaceId || parsed[3] !== direction) continue
    if (entry.running !== undefined) return true
    if (hasDispatchedRequest(entry)) return true
  }
  return false
}

/** 该篇逆向的 IO 读数：saving=执行在途（准备或提交）；awaitingVerify=已派发回执未知的原号待核账 */
export interface ReaderReverseIo {
  saving: boolean
  awaitingVerify: boolean
  direction: 'undo' | 'redo' | null
}

/**
 * [Task 8 / A] 该篇逆向（撤销/重做）的 IO 读数（只读零派发，文件夹写投影消费）。
 * 未决判据与 hasUnresolvedReaderDispatches 同口径，另按原篇原实例：键中冻结的 tab
 * 实例须等于当前实例。running 条目计在途；已派发且冻结请求仍在的非 running 条目计
 * 待核账。direction=首个命中条目的方向。
 */
export function readerReverseIo(paperId: string, instanceId: string | undefined): ReaderReverseIo {
  const io: ReaderReverseIo = { saving: false, awaitingVerify: false, direction: null }
  if (instanceId === undefined) return io
  const workspaceId = currentReaderHistoryWorkspaceId()
  for (const [key, entry] of pending) {
    const parsed = readReverseKey(key)
    if (parsed[0] !== workspaceId || parsed[1] !== paperId || parsed[2] !== instanceId) continue
    if (entry.running === undefined && !hasDispatchedRequest(entry)) continue
    if (entry.running !== undefined) io.saving = true
    else io.awaitingVerify = true
    io.direction ??= parsed[3]
  }
  return io
}

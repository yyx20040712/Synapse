/**
 * W8/S3+S2：App 内全局课题历史命令（计划「S3 先建可独测的命令，不接键」——键面
 * 归 S1）。命令不 import 域组件：view/reader/图端口经依赖注入。首次 await 之前
 * 同步捕获 workspace、reader 权威 epoch、起步 tabs 引用（防刷新期间同篇重开；
 * 不预扫 tabs）及可见图身份（S2：图页挂载∧活动会话 ready 才有值）。读顶后按
 * 域分发：reader 走共享执行体（pending 与共享执行体同 owner 同键）；lineage 先过唯一
 * 所属图判断（domain+单项 scope+scopeId===冻结 folderId——在 prepare 同一口径
 * 核对）再按冻结身份入同一活动 entry 的图 lane。分配号前对照现时同实例/会话/
 * epoch（reader 侧）；没有原 tab 直接拒，不打开一篇来取得执行许可；切 active
 * tab 不等于关页（实例不变即原 tab）。错图立即拒绝：零占号、零业务写、不
 * setFolder、不开图、不读图猜。
 * [W8 返工 F1→r2] 读顶之前的同上下文未决三态分派门（裁定=复审 r1-focus 回执
 * 两阻断项＋主控 r2 裁定）：reader/lineage 任一域存在（同 workspace）未决 entry
 * 时按 entry 状态分派——running（IPC 在途）→ 领取同一执行作等待者；unknown
 * （running 结束无终态）→ 原号核账（r1 口径）；无未决才继续正常读顶流程。
 * [W8 返工 r2 R2-2/R2-3] 两域核账口携带本次按键 direction：同向＝领取或原号核
 * 账；反向＝安全拒绝（本次按键零写、栈不动、不重发旧动作、不读 fresh top——
 * renderer 隔离桥无只读 request query，「原号核账」实为幂等重发、会执行未抵
 * main 的动作，反向不能靠重发核账）。不以 fresh top 发起新命令（计划「未知窗
 * 专门验」）。图域凭据=当前可见图身份（离图不代发：无可见本图不向图 lane 核
 * 账，不同图/不可见时不代另一图发写）。
 * [W8 返工 r3] 入口级同步在途槽（裁定=复审 r2-focus 回执 F1a/F1b＋主控 r3）：
 * r2 的核账门是 check-then-act——第一键创建 entry 前有 snapshot await 窗，双
 * 同向各自过空门误用两个顶（探针 [3,4]/P 误删/v4）。修法=第一次 await 之前同
 * 步领取短命在途槽（同步段内完成检查与占槽，无异步间隙）：槽空→领取后继续读
 * 顶；同向 running→并入作等待者；同向 unknown→走域 owner 原号核账；反向→安
 * 全拒绝。槽域无关、只管理短命键盘执行的共享、不复制冻结请求（首次取顶尚未
 * 归域）——图域经同一入口对称获得同向并入/反向拒绝；unknown 核账仍归原域
 * owner 的既有机制。
 */
import {
  currentReaderAuthorityEpoch,
  currentReaderHistoryWorkspaceId
} from '../../shared/history/reader-history-backend'
import { peekTopicHistorySession, type PreparedTopicHistoryUnitReverse } from '../../shared/history/topic-history-client'
import { prepareTopicHistoryUnitReverse } from '../../shared/history/topic-history-client'
import { readTopicReverseTop, type FrozenReverseTop } from '../../shared/history/topic-reverse-top'
import type { LineageGraphIdentity } from '../../features/lineage/lineage-session-model'

/** reader 域端口：起步 tabs 引用、现时实例对照、共享执行体入口（与共享执行体同 owner）与原号核账口。 */
export interface GlobalHistoryReaderPort<Tabs = unknown> {
  /** 首次 await 前捕获的不可变 tabs 引用（查找按需，不预扫）。 */
  captureTabsRef(): Tabs
  /** 在起步 tabs 引用内按 paperId 找原实例（无 tab=undefined）。 */
  instanceIn(tabs: Tabs, paperId: string): string | undefined
  /** 现时（分配号前对照）同 paperId 的 tab 实例身份。 */
  currentInstance(paperId: string): string | undefined
  /** 共享执行体（pending 与 W2 受控对象同 owner）。 */
  runFromTop(top: FrozenReverseTop): Promise<boolean>
  /**
   * [W8 返工 F1→r2 R2-1/R2-2] 同 workspace 未决意图三态分派（携带本次按键
   * direction——主控 r2 裁定）：null=无未决（继续正常读顶流程）；否则=分派结果
   * （同向=running 领取共享执行或 unknown 原号核账；反向=安全拒绝 false——本次
   * 键零写、栈不动、不重发旧动作、不读 fresh top）。分派完成即本次命令结算，
   * 不再读顶。
   */
  reconcileUnresolved(direction: 'undo' | 'redo'): Promise<boolean | null>
}

/** [W8/S2] 图域端口：可见图身份捕获、冻结顶入 lane 与可见图原号核账（生产适配=lineage 全局历史端口件）。 */
export interface GlobalHistoryLineagePort {
  /** 图页挂载且活动会话 ready 时冻结实际活动会话身份；否则 undefined（R12：无可见本图的界面对图顶零写拒绝）。 */
  captureVisibleGraph(): LineageGraphIdentity | undefined
  /** 冻结顶经归属门后按冻结身份入同一活动 entry 的图 lane（原图唯一 owner）。 */
  runFromTop(prepared: PreparedTopicHistoryUnitReverse, identity: LineageGraphIdentity): Promise<boolean>
  /**
   * [W8 返工 F1→r2 R2-3] 当前可见本图未决意图三态分派（携带本次按键 direction
   * ——主控 r2 裁定；同向=running 领取/unknown 原号核账，反向=安全拒绝 false）：
   * null=无未决/无可见凭据（离图不代发——不同图/不可见时不代另一图发写）。
   */
  reconcileUnresolved(direction: 'undo' | 'redo'): Promise<boolean | null>
}

export interface GlobalHistoryContext {
  reader: GlobalHistoryReaderPort
  /** [W8/S2] 图端口可缺省（reader-only 过渡期/reader 独测）；缺省时图顶零写拒绝。 */
  lineage?: GlobalHistoryLineagePort
}

/**
 * [W8 返工 r3] 入口级短命在途槽（域无关；裁定=复审 w8-implementation-review-
 * r2-focus.json 两阻断项＋主控 r3 裁定）。running 态携共享执行 promise；unknown
 * 态（命令结束且回执未知）只留方向——不复制冻结请求，unknown 核账仍归原域
 * owner 的既有机制。
 */
interface KeyboardFlightSlot {
  direction: 'undo' | 'redo'
  running?: Promise<boolean>
}
let keyboardFlight: KeyboardFlightSlot | null = null

/** 测试隔离锚：清空入口级在途槽（生产不调用——装配单次安装）。 */
export function resetGlobalHistoryCommandForTests(): void {
  keyboardFlight = null
}

/**
 * [W8 返工 r3] 在途槽分派（第一次 await 之前同步调用；裁定=复审 r2-focus 回执
 * F1a＋主控 r3 裁定）：null=槽空或同向 unknown——前者领取（由调用方以本次命令
 * promise 占槽），后者放行到域 owner 原号核账；非 null=本次按键直接结算——同向
 * running 返回在途 promise（并入作等待者），反向返回 false（安全拒绝：零写、
 * 栈不动、不重发旧动作、不读 fresh top）。
 */
function joinKeyboardFlight(direction: 'undo' | 'redo'): Promise<boolean> | null {
  if (keyboardFlight === null) return null
  if (keyboardFlight.direction !== direction) return Promise.resolve(false)
  if (keyboardFlight.running !== undefined) return keyboardFlight.running
  return null
}

export function runGlobalHistory(
  direction: 'undo' | 'redo', context: GlobalHistoryContext, reconcileOnly = false
): Promise<boolean> {
  // 首次 await 之前同步捕获（计划 S3「装配与竞态」；S2 增可见图身份）。
  const workspaceId = currentReaderHistoryWorkspaceId()
  const epochAtEntry = currentReaderAuthorityEpoch()
  const startTabs = context.reader.captureTabsRef()
  const visibleGraph = context.lineage?.captureVisibleGraph()
  // [W8 返工 r3] 入口级同步在途槽：检查发生在第一次 await 之前；领取与占槽在
  // 同一同步段完成（executeFromTop() 调用同步起步至首个 await，随后的占槽赋值
  // 不让出事件循环）——r2 核账门的 check-then-act 窗（第一键创建 entry 前有
  // snapshot await，双同向各自过空门误用两个顶）由此闭合。图域经同一入口共享
  // 同一槽（首次取顶尚未归域，槽域无关；unknown 核账仍归原域 owner 既有机制）。
  const joined = joinKeyboardFlight(direction)
  if (joined !== null) return joined
  const command = executeFromTop()
  keyboardFlight = { direction, running: command }
  // 结算清理：resolve（含 false——门拒绝/权威拒绝等已知终态）＝槽清空；reject
  // （回执丢失，域 owner 保留已派发 unknown entry）＝槽转 unknown（只留方向，
  // 不复制冻结请求）。守卫防迟到回调覆盖后继命令的占槽。
  void command.then(
    () => { if (keyboardFlight !== null && keyboardFlight.running === command) keyboardFlight = null },
    () => { if (keyboardFlight !== null && keyboardFlight.running === command) keyboardFlight = { direction } }
  )
  return command

  async function executeFromTop(): Promise<boolean> {
    // [W8 返工 F1→r2 R2-1/R2-2/R2-3] 同上下文未决三态分派门（先 reader 后可见
    // 图；携带本次按键 direction——同向领取/原号核账，反向安全拒绝；任一域返回
    // 非 null 即本次命令结算——不以 fresh top 发起新命令）。
    const readerReconciled = await context.reader.reconcileUnresolved(direction)
    if (readerReconciled !== null) return readerReconciled
    if (context.lineage !== undefined) {
      const lineageReconciled = await context.lineage.reconcileUnresolved(direction)
      if (lineageReconciled !== null) return lineageReconciled
    }
    if (reconcileOnly) return false
    const top = await readTopicReverseTop(direction)
    if (!top.done) return false
    const selected = top.top.selected
    const paperId = selected.scopeId[0]
    if (selected.domain === 'reader') {
      // 图域执行是 S2 之前的 reader 口径逐位不动；scope 非单项（含空 scope 防御）无法定位 paperId，同拒。
      if (selected.scopeId.length !== 1 || paperId === undefined) return false
      if (top.top.session.workspaceId !== workspaceId) return false
      // 据 scope 在起步 tabs 中找原实例；没有原 tab 直接拒。
      const startInstance = context.reader.instanceIn(startTabs, paperId)
      if (startInstance === undefined) return false
      if (selected.sourceInstance !== undefined && selected.sourceInstance !== startInstance) return false
      // 分配号前对照现时同实例/会话/epoch（同篇重开窄窗、读顶期间结构代推进）。
      if (context.reader.currentInstance(paperId) !== startInstance) return false
      if (peekTopicHistorySession()?.generation !== top.top.generation) return false
      if (currentReaderAuthorityEpoch() !== epochAtEntry) return false
      return context.reader.runFromTop(top.top)
    }
    // [W8/S2] 图域：可见图身份缺失（非图页/未 ready/缺端口）→零写拒绝；唯一所属图
    // 判断在 prepare（domain+单项 scope+scopeId===冻结 folderId）——错图立即 empty，
    // 不占请求号、不查较深层、不 setFolder、不开图、不读图猜。originInstance=冻结
    // 图会话身份（逆向信封必填；Task 4（R23）图恢复替换边界退役后不再充当清除匹配键）。
    if (selected.domain !== 'lineage') return false
    const identity = visibleGraph
    if (context.lineage === undefined || identity === undefined) return false
    const prepared = await prepareTopicHistoryUnitReverse({
      workspaceId, domain: 'lineage', scopeId: identity.folderId, direction,
      originInstance: String(identity.sessionGeneration), top: top.top
    })
    if (!prepared.done) return false
    return context.lineage.runFromTop(prepared.prepared, identity)
  }
}

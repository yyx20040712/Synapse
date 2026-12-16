/**
 * [B4-A R2 §2.5 #38/§11.1] workspace-switch —— 课题切换全量 flush 编排
 * （app 组合层：确认通过后、api.switch 之前的唯一准备段）。
 *
 * ── 行为层（§2.5 #38）──
 * - 全量 flush：notes 全量立存（flushAllNow）→ 批注/总评挂载句柄全量 flush
 *   （并行 await；终态查态——fulfilled≠落库；异常/非字符串归 'failed'，
 *   非 clean/saved 当即 false 留页、不做后段）→ 悬浮笔记草稿 fire-first commit
 *   → 挂起写等待段=共享单源 pending-writes（pendingWriteSteps 逐步 await：无
 *   句柄残留 settle→lineage 全 registry→已派发正向写→reader 各打开 tab 写链
 *   drain；等待名单、settle 交接、drain 判据与注释随其迁移，见 pending-writes.ts
 *   ——拒绝不吞、不执行后段）。
 * - 查态=hasPendingWrites（同步只读末查，判据单源）：任一面待写 → false
 *   （留旧课题：不 switch、不清任何历史/草稿——失败零副作用，可重试）。
 * - 全 IO clean 后经确认水位判定放行（[F-FOLDERFLOW-01] workspace-switch-ack）：
 *   未绑定或本地已确认末号=已分配末号 → true（常态零新增 IPC）；欠确认（含未核
 *   账定稿）本轮 false——补核成功也留原处提示「已核实保存结果，请再次选择目标
 *   课题」（W12-E2 02d：prepare 不清史——清史单点=switch 成功后 workspace.store
 *   afterSwitch 注入 clearAllMemoryHistoryForSwitch；失败窗三路径〔confirm 拒/
 *   prepare false/switch 抛错〕零失效动作）；随后调用方（workspace.store.switchTo）
 *   switch→afterSwitch→reload。
 *
 * ── 接口层 ──
 * - export async function prepareWorkspaceSwitch(): Promise<boolean>（唯一注入
 *   面——ViewHost prepare 注入零改动；[F-FOLDERFLOW-01] 定稿 flight 与自身在途
 *   均拒重入）
 * - export function clearAllMemoryHistoryForSwitch(): void（[W6] 清史两行迁出
 *   ——ViewHost afterSwitch 恒注入消费）
 *
 * ── 架构层 ──
 * - app 组合根件（quit-flush 同层先例——可跨 feature 聚合）。
 */
import { useNotesStore } from '../features/notes/notes.store'
import { useReaderStore } from '../features/reader/state/reader.store'
import { lineageRegistry } from '../features/lineage/lineage-session-registry'
import { useWorkspaceStore } from '../features/workspaces/workspace.store'
import { allDraftFlushHandles } from '../features/reader/interact/annotation-draft-registry'
import { fireLineageNoteCommit } from '../features/lineage/lineage-note-draft'
import { topicFinalizeBusy } from './topic-finalize/finalize-coordinator'
import { confirmSwitchWriteConfirmations } from './workspace-switch-ack'
import { hasPendingWrites, pendingWriteSteps } from './pending-writes'

/**
 * W5r1（审核 #6）：课题切换准备与 W5 定稿 flight 互斥——双向拒并发（切换准备
 * 在途时定稿发令前复核取消；定稿 flight 在途时切换准备拒绝并留旧课题可重试）。
 */
let prepareInFlight = false

export function isWorkspaceSwitchPreparing(): boolean {
  return prepareInFlight
}

/** 挂载句柄全量 flush（异常归 'failed'——查态面统一） */
async function flushAllDraftHandles(): Promise<boolean> {
  const states = await Promise.all(
    allDraftFlushHandles().map((flush) =>
      Promise.resolve()
        .then(() => flush())
        .then((s) => (typeof s === 'string' ? s : 'failed'), () => 'failed')
    )
  )
  return !states.some((s) => s !== 'saved' && s !== 'clean')
}

/**
 * 课题切换准备段（单一入口；W12-E2 02d：prepare 不清史——清史只经
 * clearAllMemoryHistoryForSwitch 在 switch 成功后由 workspace.store afterSwitch
 * 执行）：全量 flush 成功且全部 IO clean 后按确认水位判定（[F-FOLDERFLOW-01]
 * workspace-switch-ack）——常态放行；欠确认补核本轮返回 false 留旧课题
 * （零副作用——不 discard 不清史，用户可重试）。
 */
export async function prepareWorkspaceSwitch(): Promise<boolean> {
  // W5r1（审核 #6）：定稿 flight 在途——拒并发（留旧课题，用户可重试）。
  if (topicFinalizeBusy()) return false
  // [F-FOLDERFLOW-01] 拒重入：补核分支等待窗内的再次点击不重跑 flush、不并发 ACK。
  if (prepareInFlight) return false
  prepareInFlight = true
  try {
    return await runPrepare()
  } finally {
    prepareInFlight = false
  }
}

async function runPrepare(): Promise<boolean> {
  // ① notes 全量立存（串行逐篇——flushAllNow）
  await useNotesStore.getState().flushAllNow()
  // ② 批注/总评挂载句柄全量 flush（clean 编辑器 no-op；failed=收口失败）
  const handlesClean = await flushAllDraftHandles()
  if (!handlesClean) return false
  // ③ 悬浮笔记编辑草稿 fire-first commit（入队后由 ④ 正道落库）
  fireLineageNoteCommit()
  // ③–⑤ 共享等待段：逐步 await 原 Promise（残留 settle 交接、lineage 等待
  // 名单、正向写与 reader drain 判据注释单源驻 pending-writes.ts——拒绝不吞，
  // 不执行后段）
  for (const step of pendingWriteSteps()) await step
  // ⑥ 查态：任一面仍 IO 脏 → 留旧课题（失败零副作用）
  //    [W12-E2 02d] prepare 不清史：任何失败/取消路径旧栈/U/focusSet 全保——
  //    清史单点=afterSwitch（仅异课题 switch 成功后；reload 承接最终失效）
  if (hasPendingWrites()) return false
  // [F-FOLDERFLOW-01] IO 查净后的确认水位判定（同步面直达结论，见
  // workspace-switch-ack）：未绑定或 L===N 常态零新增 IPC 直接 true；欠确认
  // 才进入异步补核 Promise<false>——本轮总返回 false，成功也停在原处提示
  // 「已核实保存结果，请再次选择目标课题」，不自动续切（下次走原门）。
  return confirmSwitchWriteConfirmations()
}

/**
 * [F-UNDOHIST-02 W6] 清全部内存历史（workspace-switch :125-126 原两行迁出为
 * 导出函数——注释随代码迁移）：reader 两层历史+操作栈+U（close）+lineage 全
 * registry 会话（resetWorkspace）。纯内存 store 复位——workspace.store 的
 * afterSwitch 在 switch 成功后、reload 前同步调用（契约=不得抛错，N8 防御
 * 另在 store 层 try/finally 保证 reload 必达）。
 */
export function clearAllMemoryHistoryForSwitch(): void {
  useReaderStore.getState().close()
  lineageRegistry.resetWorkspace(useWorkspaceStore.getState().currentId)
}

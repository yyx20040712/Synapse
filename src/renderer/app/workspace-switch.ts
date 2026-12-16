/**
 * [B4-A R2 §2.5 #38/§11.1] workspace-switch —— 课题切换全量 flush 编排
 * （app 组合层：确认通过后、api.switch 之前的唯一准备段）。
 *
 * ── 行为层（§2.5 #38）──
 * - 全量 flush：notes 全量立存（flushAllNow）→ 批注/总评挂载句柄全量 flush
 *   （并行 await；终态查态——fulfilled≠落库）→ 悬浮笔记草稿 fire-first commit
 *   → [B4 L2] lineage=全 registry：拖拽两态有界收口→取消 idle timer→有未落定写
 *   的会话各自 await save()（写队列正道——不旁路队列；等待名单=Q∨在途 F——
 *   [回炉 W-B2·R-B3] history-unit/和解读在途的会话必在其中，#38「全量 flush 成功」
 *   含在途链任务落定；[B5 设计稿 §7 C2=B] 相位不入：Q0/F0 的 error 会话不进等待
 *   名单、不中止切换——告警状态在 reset 前仍存在，成功后的全域 reset 清内存错误）。
 * - reader 各打开 tab 的写链 drain（tab-write-lane）：在途 history-unit 与普通写
 *   属 IO（§2.5 #38「全量 flush 成功」含在途链任务）——放行前落定，在途 undo/redo
 *   的回显先写回原 tab；
 * - 查态：任一面 Q/F、课题 forwardWrite 或草稿未决 → false（留旧课题：不 switch、
 *   不清任何历史/草稿——失败零副作用，可重试）。正常 pending 只等已派发写/重读；
 *   U、普通历史拒绝与裸 error 不单独构成待写。[回炉 W-B2b] 编辑器已卸载的草稿残留
 *   （无收口句柄）在 ③ 之后经内部 settle 写路径落库（lineage-note-draft-settle）——
 *   否则残留会让本段恒返回 false 而用户在课题页看不到任何提示。[B5 设计稿 §7 C2=B]
 *   Q0/F0 的既往 error 不单独把会话判脏；forwardWrite 只来自真实正向写状态。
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
import { ioUnsettled } from '../features/lineage/lineage-io-phase'
import { useWorkspaceStore } from '../features/workspaces/workspace.store'
import {
  allDraftFlushHandles,
  hasPendingAnnotationDrafts
} from '../features/reader/interact/annotation-draft-registry'
import { fireLineageNoteCommit, hasNoteDraftFlushHandle, noteDraftPending } from '../features/lineage/lineage-note-draft'
import { settleNoteDraftResidual } from '../features/lineage/lineage-note-draft-settle'
import { laneDrain } from '../shared/tab-write-lane'
import { awaitLineageForwardWrites, lineageCommandOutstanding } from '../features/lineage/lineage-forward-exit'
import { topicFinalizeBusy } from './topic-finalize/finalize-coordinator'
import { confirmSwitchWriteConfirmations } from './workspace-switch-ack'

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

/** 收口后查态：Q/F、forwardWrite 或草稿未决即 false；U 与裸 error 不单独判脏 */
function allIoClean(): boolean {
  const notes = useNotesStore.getState().noteByPaper
  const notesDirty = Object.values(notes).some((d) => d.pending || d.saveFailed)
  if (notesDirty) return false
  const reader = useReaderStore.getState()
  if (reader.order.some((id) => reader.tabs[id]?.dirty === true)) return false
  if (hasPendingAnnotationDrafts()) return false
  if (lineageRegistry.ioDirty()) return false
  if (lineageCommandOutstanding()) return false
  if (noteDraftPending()) return false
  return true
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
  // [回炉 W-B2b] 编辑器已卸载的草稿残留（无收口句柄——③ no-op）：经内部 settle 写路径落库后再查态
  if (!hasNoteDraftFlushHandle()) await settleNoteDraftResidual()
  // ④ [B4 L2] lineage 全 registry 收口：两态有界先行→取消 idle timer→各会话正道 flush
  await Promise.all(lineageRegistry.sessions().map((entry) => lineageRegistry.awaitDragSettle(entry.key)))
  lineageRegistry.cancelAllIdle()
  // 等待名单=实际待写的会话（Q∨F——[B5 C2=B] 相位不入）——[回炉 W-B2·R-B3] 含 history-unit/和解读在途（F）
  await Promise.all(
    lineageRegistry
      .sessions()
      .filter((entry) => ioUnsettled(entry.data))
      .map((entry) => entry.lane.save())
  )
  await awaitLineageForwardWrites()
  // ⑤ reader 各打开 tab 的写链 drain：在途 history/普通写属 IO——放行前落定
  //    （§2.5 #38；各 tab 链互不阻塞，并行等待）
  await Promise.all(useReaderStore.getState().order.map((id) => laneDrain(id)))
  // ⑥ 查态：任一面仍 IO 脏 → 留旧课题（失败零副作用）
  //    [W12-E2 02d] prepare 不清史：任何失败/取消路径旧栈/U/focusSet 全保——
  //    清史单点=afterSwitch（仅异课题 switch 成功后；reload 承接最终失效）
  if (!allIoClean()) return false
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
